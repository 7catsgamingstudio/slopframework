// Package server is the Muster game server: 1v1 duel rooms with a race-pick
// lobby (game.Lobby) and a lockstep command relay (game.StartLockstep). The
// deterministic simulation and the CPU commander run in the clients; a side
// with no player (one player readied up alone, or a player left) is commanded
// by the CPU inside the sim. The server clocks turns, relays the once-a-round
// commits, keeps the turn log for rejoins and observers, cross-checks state
// hashes and publishes the result once the players agree on it.
package server

import (
	"encoding/json"
	"math/rand/v2"
	"time"

	"github.com/plainsight/slopframework/server/game"
)

// Timing: 20 room ticks per second, a turn every 2 ticks (the client sim runs
// 20 ticks per second, 2 per turn). PlanSeconds is the planning time limit.
const (
	TickRate     = 20
	TurnEvery    = 2
	HashEvery    = 50 // turns (5 s)
	PlanSeconds  = 60
	MaxMatch     = 40 * time.Minute
	ReportWait   = 15 * time.Second
	RejoinWindow = 60 * time.Second
	// Races is the number of playable races (0..Races-1, -1 = random).
	Races = 3
	// DeckSize is the most cards a deck message may hold.
	DeckSize = 15
)

// New builds the Muster server.
func New(cfg game.Config) (*game.Server, error) {
	if cfg.Name == "" {
		cfg.Name = "muster"
	}
	srv := game.New(cfg)
	srv.DefineRoom("duel", 2, func() game.RoomHandler { return &match{} })
	return srv, nil
}

// Result is published in ls.end and the room meta after a match.
type Result struct {
	Winner  int      `json:"winner"` // side 0 or 1, -1 a draw or no agreement
	Reason  string   `json:"reason"` // "finished", "timeout", "disputed"
	Minutes float64  `json:"minutes"`
	Players []string `json:"players"`
}

type meta struct {
	game.LobbyMeta
	Races   map[string]int `json:"races"` // player id -> race (missing or -1 = random)
	Result  *Result        `json:"result,omitempty"`
	Desyncs int            `json:"desyncs,omitempty"`
}

type report struct {
	Winner int `json:"winner"`
}

type match struct {
	*game.Lobby
	meta     meta
	names    []string
	ids      []string
	started  time.Time
	reports  map[int]report
	reportAt time.Time
	running  bool
	decks    map[string][]int // player id -> deck (card indexes; the client checks it and falls back to a ready-made one)
}

func (m *match) Init(r *game.Room) {
	r.SetTickRate(TickRate)
	m.meta.Races = map[string]int{}
	m.decks = map[string][]int{}
	m.Lobby = game.NewLobby(game.LobbyConfig{
		MinPlayers:      1,
		MinHostStart:    1,
		ReadyCountdown:  3 * time.Second,
		AutoCountdown:   10 * time.Second,
		ResultsDuration: 8 * time.Second,
		OnStart:         m.start,
	}, &m.meta.LobbyMeta)
	m.Lobby.Init(r)
	r.Meta = &m.meta
}

func (m *match) OnMessage(r *game.Room, p *game.Player, event string, data json.RawMessage) {
	if m.Lobby.Handle(r, p, event, data) {
		return
	}
	switch event {
	case "race":
		if r.Phase != game.PhaseLobby || p.Spectator {
			return
		}
		var a struct{ Race int }
		json.Unmarshal(data, &a)
		if a.Race >= -1 && a.Race < Races {
			m.meta.Races[p.ID] = a.Race
			r.Publish()
		}
	case "deck":
		if r.Phase != game.PhaseLobby || p.Spectator {
			return
		}
		var a struct{ Deck []int }
		if json.Unmarshal(data, &a) != nil || len(a.Deck) > DeckSize {
			return
		}
		for _, c := range a.Deck {
			if c < 0 || c > 255 {
				return
			}
		}
		m.decks[p.ID] = a.Deck
	case "result":
		slot := r.LockstepSlot(p)
		if !m.running || slot < 0 {
			return
		}
		var a report
		if json.Unmarshal(data, &a) != nil || a.Winner < -1 || a.Winner > 1 {
			return
		}
		if m.reports == nil {
			m.reports = map[int]report{}
			m.reportAt = time.Now()
		}
		m.reports[slot] = a
		m.checkReports(r)
	}
}

func (m *match) OnLeave(r *game.Room, p *game.Player) {
	if r.Phase == game.PhaseLobby {
		delete(m.meta.Races, p.ID)
	}
	m.Lobby.OnLeave(r, p)
}

// OnTurn: a player who leaves is replaced by the CPU inside the sim (the
// server injects a surrender); the match goes on while anyone is connected.
func (m *match) OnTurn(r *game.Room, turn uint32, cmds []game.LockstepCmd) {}

func (m *match) OnDesync(r *game.Room, turn uint32, hashes map[int]uint32) {
	m.meta.Desyncs++
	r.Server().Log().Warn("muster desync", "room", r.Code, "turn", turn, "hashes", hashes)
	r.Publish()
}

func (m *match) OnTick(r *game.Room, tick uint64) {
	m.Lobby.OnTick(r, tick)
	if !m.running {
		return
	}
	if time.Since(m.started) > MaxMatch {
		m.finish(r, report{Winner: -1}, "timeout")
		return
	}
	if m.reports != nil && time.Since(m.reportAt) > ReportWait {
		m.checkReports(r)
	}
}

func (m *match) checkReports(r *game.Room) {
	var first *report
	for _, a := range m.reports {
		if first != nil && a != *first {
			m.finish(r, report{Winner: -1}, "disputed")
			return
		}
		first = &a
	}
	all := true
	for i, id := range m.ids {
		if _, ok := m.reports[i]; !ok && r.PlayerByID(id) != nil {
			all = false
		}
	}
	if all || time.Since(m.reportAt) > ReportWait {
		m.finish(r, *first, "finished")
	}
}

func (m *match) start(r *game.Room) {
	ps := r.Players()
	if len(ps) < 1 || len(ps) > 2 {
		r.Phase, r.Open = game.PhaseLobby, true
		return
	}
	races := []int{-1, -1}
	decks := [][]int{nil, nil}
	m.names, m.ids = nil, nil
	for i, p := range ps {
		if rc, ok := m.meta.Races[p.ID]; ok {
			races[i] = rc
		}
		decks[i] = m.decks[p.ID]
		m.names = append(m.names, p.Name)
		m.ids = append(m.ids, p.ID)
	}
	m.meta.Result, m.meta.Desyncs = nil, 0
	m.reports = nil
	m.running = true
	m.started = time.Now()
	r.StartLockstep(game.LockstepConfig{
		TurnEvery:    TurnEvery,
		Delay:        1500 * time.Millisecond,
		HashEvery:    HashEvery,
		RejoinWindow: RejoinWindow,
		// Slot k commands side k; a side without a player is the CPU's.
		Params: map[string]any{"seed": rand.Uint32(), "races": races, "decks": decks, "map": -1, "difficulty": 1, "humans": len(ps), "plan": PlanSeconds},
	})
}

func (m *match) finish(r *game.Room, a report, reason string) {
	if !m.running {
		return
	}
	m.running = false
	res := &Result{Winner: a.Winner, Reason: reason, Minutes: time.Since(m.started).Minutes(), Players: m.names}
	r.StopLockstep(res)
	m.meta.Result = res
	m.Lobby.Finish(r)
}
