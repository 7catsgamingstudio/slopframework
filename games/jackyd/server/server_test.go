package server

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"math"
	mrand "math/rand/v2"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/plainsight/slopframework/server/auth"
	"github.com/plainsight/slopframework/server/cards"
	"github.com/plainsight/slopframework/server/game"
)

type client struct {
	t    *testing.T
	c    *websocket.Conn
	ctx  context.Context
	in   chan map[string]any
	id   int
	view cards.View
}

func dial(t *testing.T, url string, priv ed25519.PrivateKey, sub string) *client {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	t.Cleanup(cancel)
	c, _, err := websocket.Dial(ctx, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	c.SetReadLimit(1 << 20)
	tok, _ := auth.Sign(priv, auth.Claims{Sub: sub, Name: "N" + sub, Aud: "jackyd", Exp: time.Now().Add(time.Minute).Unix()})
	cl := &client{t: t, c: c, ctx: ctx, in: make(chan map[string]any, 4096)}
	go func() {
		for {
			typ, data, err := c.Read(ctx)
			if err != nil {
				return
			}
			if typ == websocket.MessageText {
				var m map[string]any
				json.Unmarshal(data, &m)
				cl.in <- m
			}
		}
	}()
	cl.send(map[string]any{"t": "hello", "token": tok, "v": 1})
	cl.wait(func(m map[string]any) bool { return m["t"] == "welcome" })
	return cl
}

func (c *client) send(v any) {
	b, _ := json.Marshal(v)
	c.c.Write(c.ctx, websocket.MessageText, b)
}

func (c *client) msg(e string, d any) { c.send(map[string]any{"t": "msg", "e": e, "d": d}) }

// wait reads messages until match returns true, keeping the latest table view.
func (c *client) wait(match func(m map[string]any) bool) map[string]any {
	for {
		select {
		case m := <-c.in:
			if m["t"] == "evt" && m["e"] == "table" {
				b, _ := json.Marshal(m["d"])
				c.view = cards.View{}
				json.Unmarshal(b, &c.view)
			}
			if match(m) {
				return m
			}
		case <-c.ctx.Done():
			c.t.Fatal("timeout")
		}
	}
}

func (c *client) rpc(method string, a any) map[string]any {
	c.id++
	id := float64(c.id)
	c.send(map[string]any{"t": "rpc", "id": c.id, "m": method, "a": a})
	return c.wait(func(m map[string]any) bool { return m["t"] == "res" && m["id"] == id })
}

func (c *client) table() cards.View {
	c.wait(func(m map[string]any) bool { return m["e"] == "table" })
	return c.view
}

func pile(v cards.View, id string) cards.PileView {
	for _, p := range v.Piles {
		if p.ID == id {
			return p
		}
	}
	return cards.PileView{}
}

func TestJackyDGame(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	srv, err := New(game.Config{Name: "jackyd", PublicKey: pub})
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	url := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws"

	a, b := dial(t, url, priv, "a"), dial(t, url, priv, "b")
	code := a.rpc("room.create", map[string]any{"kind": "table", "private": true})["r"].(map[string]any)["code"].(string)
	if r := b.rpc("room.join", map[string]any{"id": code}); r["ok"] == false {
		t.Fatalf("join: %v", r)
	}
	a.msg("ready", map[string]any{"ready": true})
	b.msg("ready", map[string]any{"ready": true})

	va := a.table()
	if va.Seat != 0 || len(va.Seats) != BotSeats || !va.Seats[2].Bot {
		t.Fatalf("seats: %+v", va.Seats)
	}
	b.table()
	sb := b.view.Seat
	if d := pile(va, DeckID(0)); d.N != 52 || !d.Take || d.Cards[0].R != 0 || len(d.Cards) != 3 {
		t.Fatalf("own deck: %+v", d)
	}
	if pile(va, DeckID(sb)).Take {
		t.Fatal("may not take from another deck")
	}

	// a takes a card: a sees its face, b only sees that a holds something.
	a.msg("take", map[string]any{"p": DeckID(0)})
	held := func(v cards.View) *cards.CardView { return v.Seats[0].Held }
	a.wait(func(m map[string]any) bool { return m["e"] == "table" && a.view.Ack == 1 })
	if h := held(a.view); h == nil || h.R == 0 {
		t.Fatalf("a should see its card: %+v", h)
	}
	b.wait(func(m map[string]any) bool { return m["e"] == "table" && held(b.view) != nil })
	if h := held(b.view); h.R != 0 || h.ID != 0 {
		t.Fatalf("b sees a's held card: %+v", h)
	}
	if !pile(a.view, PileID(0)).Drop || pile(a.view, PileID(sb)).Drop {
		t.Fatal("drop flags")
	}
	// Cursor moves reach the other player.
	a.msg("cur", map[string]any{"x": 12.5, "y": 250})
	b.wait(func(m map[string]any) bool {
		if m["e"] != "cur" {
			return false
		}
		for _, c := range m["d"].([]any) {
			if c := c.([]any); c[0].(float64) == 0 && c[1].(float64) == 12.5 {
				return true
			}
		}
		return false
	})
	// Dropping on someone else's pile sends the card home.
	a.msg("drop", map[string]any{"p": PileID(sb)})
	a.wait(func(m map[string]any) bool { return m["e"] == "table" && a.view.Ack == 2 })
	if pile(a.view, DeckID(0)).N != 52 || len(a.view.Moves) != 1 || a.view.Moves[0].OK {
		t.Fatalf("refused drop: %+v", a.view.Moves)
	}

	// Both people flip as fast as they can; the bots race them. Somebody lays
	// down the jack of diamonds and the room shows the result.
	ack := 2
	for a.view.Winner < 0 {
		a.msg("take", map[string]any{"p": DeckID(0)})
		a.msg("drop", map[string]any{"p": PileID(0)})
		ack += 2
		a.wait(func(m map[string]any) bool { return m["e"] == "table" && (a.view.Ack >= ack || a.view.Winner >= 0) })
		time.Sleep(20 * time.Millisecond)
	}
	w := a.view.Winner
	if w == 0 {
		top := pile(a.view, PileID(0)).Cards
		if c := top[len(top)-1]; c.S != cards.Diamonds || c.R != cards.Jack {
			t.Fatalf("winner's top card %+v", c)
		}
	}
	res := a.wait(func(m map[string]any) bool {
		if m["e"] != "room.update" {
			return false
		}
		meta := m["d"].(map[string]any)["meta"].(map[string]any)
		return meta["result"] != nil
	})
	r := res["d"].(map[string]any)["meta"].(map[string]any)["result"].(map[string]any)
	if int(r["winner"].(float64)) != w || r["text"] != "laid down the Jack of Diamonds" {
		t.Fatalf("result %v", r)
	}
	t.Logf("winner seat %d (%v)", w, r["name"])
}

func TestFullTableOfPeople(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	srv, err := New(game.Config{Name: "jackyd", PublicKey: pub})
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	url := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws"
	var cs []*client
	code := ""
	for i := 0; i < MaxSeats; i++ {
		c := dial(t, url, priv, string(rune('a'+i)))
		if i == 0 {
			code = c.rpc("room.create", map[string]any{"kind": "table", "private": true})["r"].(map[string]any)["code"].(string)
		} else if r := c.rpc("room.join", map[string]any{"id": code}); r["ok"] == false {
			t.Fatalf("join %d: %v", i, r)
		}
		cs = append(cs, c)
	}
	if r := dial(t, url, priv, "z").rpc("room.join", map[string]any{"id": code}); r["ok"] != false {
		t.Fatal("a ninth player got a seat")
	}
	for _, c := range cs {
		c.msg("ready", map[string]any{"ready": true})
	}
	taken := map[int]bool{}
	for _, c := range cs {
		v := c.table()
		if len(v.Seats) != MaxSeats || len(v.Piles) != 2*MaxSeats || taken[v.Seat] || v.Seats[v.Seat].Bot {
			t.Fatalf("seat %d of %+v", v.Seat, v.Seats)
		}
		taken[v.Seat] = true
	}
	// The last seat can play.
	c := cs[MaxSeats-1]
	c.msg("take", map[string]any{"p": DeckID(c.view.Seat)})
	c.msg("drop", map[string]any{"p": PileID(c.view.Seat)})
	c.wait(func(m map[string]any) bool { return m["e"] == "table" && c.view.Ack == 2 })
	if n := pile(c.view, PileID(c.view.Seat)).N; n != 1 {
		t.Fatalf("pile has %d cards", n)
	}
}

func TestLayoutFits(t *testing.T) {
	// Cards (84 x 120) stay inside their seat's wedge and on the table, and
	// deck and pile do not touch.
	for n := 1; n <= MaxSeats; n++ {
		x, y := Layout(n)
		if n > 2 && x+42 > (y-60)*math.Tan(math.Pi/float64(n)) {
			t.Errorf("%d seats: cards reach into the next seat", n)
		}
		if math.Hypot(x+42, y+60) > 490 || 2*x < 84+20 {
			t.Errorf("%d seats: bad layout %v, %v", n, x, y)
		}
	}
}

func TestBotsFinishAGame(t *testing.T) {
	// A table of four bots always ends with the jack of diamonds on a pile.
	for seed := uint64(1); seed <= 20; seed++ {
		seats := []*cards.Seat{{Name: "1", Bot: true}, {Name: "2", Bot: true}, {Name: "3", Bot: true}, {Name: "4", Bot: true}}
		tb := cards.NewTable(Rules{}, seats, randFor(seed))
		for n := 0; !tb.Over(); n++ {
			s := n % 4
			from, to, ok := Rules{}.BotPlan(tb, s)
			if !ok || n > 4*52 {
				t.Fatalf("seed %d: stuck", seed)
			}
			tb.Take(s, from.ID)
			tb.Drop(s, to.ID)
		}
		if top := tb.Pile(PileID(tb.Winner)).Top(); !top.Is(cards.Diamonds, cards.Jack) {
			t.Fatalf("seed %d: winner's top %+v", seed, top)
		}
	}
}

func randFor(seed uint64) *mrand.Rand { return mrand.New(mrand.NewPCG(seed, seed+1)) }
