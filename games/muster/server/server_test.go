package server

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/plainsight/slopframework/server/auth"
	"github.com/plainsight/slopframework/server/game"
)

type client struct {
	t   *testing.T
	c   *websocket.Conn
	ctx context.Context
	in  chan map[string]any
	id  int
}

func dial(t *testing.T, url string, priv ed25519.PrivateKey, sub string) *client {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	t.Cleanup(cancel)
	c, _, err := websocket.Dial(ctx, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	c.SetReadLimit(1 << 20)
	tok, _ := auth.Sign(priv, auth.Claims{Sub: sub, Name: "N" + sub, Aud: "muster", Exp: time.Now().Add(time.Minute).Unix()})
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
func (c *client) wait(match func(m map[string]any) bool) map[string]any {
	for {
		select {
		case m := <-c.in:
			if match(m) {
				return m
			}
		case <-c.ctx.Done():
			c.t.Fatal("timeout")
		}
	}
}
func (c *client) evt(e string) map[string]any {
	return c.wait(func(m map[string]any) bool { return m["t"] == "evt" && m["e"] == e })["d"].(map[string]any)
}
func (c *client) rpc(method string, a any) map[string]any {
	c.id++
	id := float64(c.id)
	c.send(map[string]any{"t": "rpc", "id": c.id, "m": method, "a": a})
	return c.wait(func(m map[string]any) bool { return m["t"] == "res" && m["id"] == id })
}

func setup(t *testing.T) (string, ed25519.PrivateKey) {
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	srv, err := New(game.Config{Name: "muster", PublicKey: pub})
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)
	return "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws", priv
}

func TestDuel(t *testing.T) {
	url, priv := setup(t)
	a, b := dial(t, url, priv, "a"), dial(t, url, priv, "b")
	code := a.rpc("room.create", map[string]any{"kind": "duel", "private": true})["r"].(map[string]any)["code"].(string)
	if r := b.rpc("room.join", map[string]any{"id": code}); r["ok"] == false {
		t.Fatalf("join: %v", r)
	}
	a.msg("race", map[string]any{"race": 2})
	b.msg("race", map[string]any{"race": 7}) // out of range: ignored (random)
	a.msg("deck", map[string]any{"deck": []int{0, 0, 1, 2, 3, 4, 4, 4, 5, 5, 7, 6, 8, 13, 18}})
	b.msg("deck", map[string]any{"deck": make([]int, 16)}) // too many cards: ignored
	a.msg("ready", map[string]any{"ready": true})
	b.msg("ready", map[string]any{"ready": true})
	st := a.evt("ls.start")
	b.evt("ls.start")
	p := st["params"].(map[string]any)
	races := p["races"].([]any)
	if races[0].(float64) != 2 || races[1].(float64) != -1 || p["humans"].(float64) != 2 || p["plan"].(float64) != PlanSeconds {
		t.Fatalf("params: %v", p)
	}
	decks := p["decks"].([]any)
	if d := decks[0].([]any); len(d) != 15 || d[13].(float64) != 13 || decks[1] != nil || p["map"].(float64) != -1 {
		t.Fatalf("decks: %v", p)
	}
	if st["slot"].(float64) != 0 {
		t.Fatalf("slot: %v", st["slot"])
	}
	a.msg("result", map[string]any{"winner": 1})
	b.msg("result", map[string]any{"winner": 1})
	end := a.evt("ls.end")
	if end["winner"].(float64) != 1 || end["reason"] != "finished" {
		t.Fatalf("end: %v", end)
	}
}

func TestSoloVsCPUAndDispute(t *testing.T) {
	url, priv := setup(t)
	a := dial(t, url, priv, "a")
	a.rpc("room.create", map[string]any{"kind": "duel", "private": true})
	a.msg("ready", map[string]any{"ready": true})
	p := a.evt("ls.start")["params"].(map[string]any)
	if p["humans"].(float64) != 1 {
		t.Fatalf("one player readied alone: %v", p)
	}
	a.msg("result", map[string]any{"winner": 0})
	if end := a.evt("ls.end"); end["winner"].(float64) != 0 {
		t.Fatalf("end: %v", end)
	}

	// Two players who disagree: no winner.
	b, c := dial(t, url, priv, "b"), dial(t, url, priv, "c")
	code := b.rpc("room.create", map[string]any{"kind": "duel", "private": true})["r"].(map[string]any)["code"].(string)
	c.rpc("room.join", map[string]any{"id": code})
	b.msg("ready", map[string]any{"ready": true})
	c.msg("ready", map[string]any{"ready": true})
	b.evt("ls.start")
	c.evt("ls.start")
	b.msg("result", map[string]any{"winner": 0})
	c.msg("result", map[string]any{"winner": 1})
	if end := b.evt("ls.end"); end["winner"].(float64) != -1 || end["reason"] != "disputed" {
		t.Fatalf("end: %v", end)
	}
}
