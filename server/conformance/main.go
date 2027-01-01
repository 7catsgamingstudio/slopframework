// Command conformance is the Go half of the tests in
// server-js/test/conformance.test.js, which run the same checks against this
// program and its Node twin (server-js/test/conformance-server.js) to keep the
// two server libraries interchangeable. Change them together.
package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"time"

	jackyd "github.com/plainsight/slopframework/games/jackyd/server"
	"github.com/plainsight/slopframework/server/auth"
	"github.com/plainsight/slopframework/server/cards"
	"github.com/plainsight/slopframework/server/game"
	"github.com/plainsight/slopframework/server/rating"
	"github.com/plainsight/slopframework/server/store"
	"github.com/plainsight/slopframework/server/wire"
)

// basic: relay, messages, binary messages, room RPCs and rollback.
type basic struct{ last []uint32 }

func (h *basic) Init(r *game.Room) {
	r.SetTickRate(60)
	r.EnableRelay()
	r.HandleRPC("echo", func(c *game.Call) (any, error) { return c.Player.Name, nil })
	r.HandleRPC("refuse", func(c *game.Call) (any, error) { return nil, errors.New("not today") })
	r.HandleRPC("last", func(c *game.Call) (any, error) { return h.last, nil })
}
func (h *basic) OnJoin(r *game.Room, p *game.Player) error {
	if p.ID == "banned" {
		return errors.New("you are banned")
	}
	return nil
}
func (h *basic) OnMessage(r *game.Room, p *game.Player, e string, d json.RawMessage) {
	switch e {
	case "say":
		r.Broadcast("said", map[string]any{"from": p.Slot, "d": d})
	case "kick":
		var id string
		json.Unmarshal(d, &id)
		r.Kick(r.PlayerByID(id))
	case "go":
		r.StartRollback(game.RollbackConfig{Delay: 50 * time.Millisecond, HashEvery: 10, Hash: func() uint32 { return 0xdeadbeef }, Params: map[string]int{"seed": 5}, Spectators: true})
	case "stop":
		r.StopRollback(map[string]int{"winner": 1})
	}
}
func (h *basic) OnBinary(r *game.Room, p *game.Player, typ uint16, b []byte) {
	r.BroadcastUser(typ+1, b)
}
func (h *basic) OnFrame(r *game.Room, f uint32, in []uint32) { h.last = append([]uint32(nil), in...) }

// lobby: the match flow; "end" finishes the match.
type lobby struct {
	*game.Lobby
	meta struct {
		game.LobbyMeta
		Extra string `json:"extra"`
	}
}

func (l *lobby) Init(r *game.Room) {
	r.SetTickRate(30)
	l.Lobby = game.NewLobby(game.LobbyConfig{MinPlayers: 1, ReadyCountdown: 100 * time.Millisecond, AutoCountdown: 300 * time.Millisecond, ResultsDuration: 200 * time.Millisecond}, &l.meta.LobbyMeta)
	l.Lobby.Init(r)
	l.meta.Extra = "x"
	r.Meta = &l.meta
}
func (l *lobby) OnMessage(r *game.Room, p *game.Player, e string, d json.RawMessage) {
	if !l.Handle(r, p, e, d) && e == "end" {
		l.Finish(r)
	}
}

// predict: queued inputs, snapshotting the last one applied.
type predict struct{ last uint32 }

func (h *predict) Init(r *game.Room) {
	r.SetTickRate(60)
	r.EnableInputQueue(game.InputConfig{Buffer: 1})
	r.EnableStateSync(2, false, func() []byte { w := wire.NewWriter(4); w.U32(h.last); return w.B })
	r.HandleRPC("stats", func(c *game.Call) (any, error) {
		s := r.InputStats(c.Player)
		return map[string]any{"applied": s.Applied, "ack": r.InputAck(c.Player)}, nil
	})
}
func (h *predict) OnTick(r *game.Room, tick uint64) {
	for _, p := range r.Players() {
		if in, ok := r.NextInput(p); ok {
			h.last = in
		}
	}
}

// lock: lockstep with rejoining.
type lock struct{}

func (lock) Init(r *game.Room) { r.SetTickRate(20) }
func (lock) OnMessage(r *game.Room, p *game.Player, e string, d json.RawMessage) {
	switch e {
	case "go":
		r.StartLockstep(game.LockstepConfig{TurnEvery: 2, Delay: 50 * time.Millisecond, HashEvery: 5, Params: "map1", MaxTurnBytes: 10,
			RejoinWindow: 700 * time.Millisecond, ResumeDelay: 200 * time.Millisecond, SyncTimeout: 2 * time.Second})
	case "stop":
		r.StopLockstep("done")
	}
}
func (lock) OnTurn(r *game.Room, turn uint32, cmds []game.LockstepCmd) {
	r.Broadcast("turn", map[string]any{"turn": turn, "n": len(cmds)})
}
func (lock) OnDrop(r *game.Room, p *game.Player)   { r.Broadcast("dropped", p.ID) }
func (lock) OnRejoin(r *game.Room, p *game.Player) { r.Broadcast("rejoined", p.ID) }

func main() {
	key := flag.String("key", "", "identity public key")
	dbPath := flag.String("db", "", "database")
	flag.Parse()
	pub, err := auth.DecodePublicKey(*key)
	if err != nil {
		log.Fatal(err)
	}
	db, err := store.Open(*dbPath)
	if err != nil {
		log.Fatal(err)
	}
	if err := rating.Setup(db); err != nil {
		log.Fatal(err)
	}
	srv := game.New(game.Config{Name: "test", PublicKey: pub, DB: db, OriginPatterns: []string{"*.friend.example"}})
	srv.DefineRoom("basic", 2, func() game.RoomHandler { return &basic{} })
	srv.DefineRoom("lobby", 4, func() game.RoomHandler { return &lobby{} })
	srv.DefineRoom("predict", 2, func() game.RoomHandler { return &predict{} })
	srv.DefineRoom("lock", 3, func() game.RoomHandler { return &lock{} })
	srv.DefineRoom("table", jackyd.MaxSeats, func() game.RoomHandler {
		c := jackyd.RoomConfig()
		c.Lobby.ReadyCountdown = 100 * time.Millisecond
		return cards.NewRoom(c)
	})
	srv.HandleRPC("add", func(c *game.Call) (any, error) {
		var a struct{ A, B int }
		c.Bind(&a)
		return a.A + a.B, nil
	})
	srv.HandleRPC("bug", func(c *game.Call) (any, error) { var m map[string]int; m["x"] = 1; return nil, nil })
	srv.HandleRPC("nothing", func(c *game.Call) (any, error) { return nil, nil })
	srv.HandleRPC("kv", func(c *game.Call) (any, error) { // stores args, returns what was there
		var old, v any
		db.PlayerGet(c.Session.PlayerID, "k", &old)
		c.Bind(&v)
		return old, db.PlayerSet(c.Session.PlayerID, "k", v)
	})
	srv.HandleRPC("record", func(c *game.Call) (any, error) {
		return rating.Record(db, []rating.Entry{{ID: "a", Name: "A", Place: 1, Team: 1}, {ID: "b", Name: "B", Place: 2, Team: 2}, {ID: "c", Name: "C", Place: 1, Team: 1}, {ID: "", Name: "bot", Place: 2}})
	})
	srv.HandleRPC("leaderboard", func(c *game.Call) (any, error) { return rating.Leaderboard(db, 10) })
	srv.HandleRPC("profile", func(c *game.Call) (any, error) { return rating.Profile(db, "nobody") })

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println("port", ln.Addr().(*net.TCPAddr).Port)
	log.Fatal(http.Serve(ln, srv.Handler()))
}
