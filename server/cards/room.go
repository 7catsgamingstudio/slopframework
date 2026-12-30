package cards

import (
	"encoding/json"
	"math"
	"math/rand/v2"
	"time"

	"github.com/plainsight/slopframework/server/game"
)

// Config configures a card table room.
type Config struct {
	// NewRules makes the rules for each game.
	NewRules func() Rules
	// Lobby configures the match flow (OnStart is set by the room).
	Lobby game.LobbyConfig
	// FillBots seats bots until the table has this many seats (0 = no bots).
	// The rules must implement BotRules.
	FillBots int
	// BotNames to pick from.
	BotNames []string
	// BotThink is the bot's pause before each move (min, max).
	BotThink [2]time.Duration
	// BotSpeed is how fast a bot's cursor travels (table units per second).
	BotSpeed float64
	// TickRate of the room (default 30): bots and cursor updates run per tick.
	TickRate int
	// Seed returns the seed for each game's shuffle (default: random).
	Seed func() uint64
	// OnFinish is told when a game ends (after Meta.Result is set).
	OnFinish func(r *game.Room, t *Table)
}

// SeatInfo describes a seat in the room meta.
type SeatInfo struct {
	Seat int    `json:"seat"`
	ID   string `json:"id,omitempty"`
	Name string `json:"name"`
	Bot  bool   `json:"bot,omitempty"`
}

// Result is published in the room meta when a game ends.
type Result struct {
	Winner int    `json:"winner"`
	Name   string `json:"name"`
	Text   string `json:"text"`
}

// Meta is the room meta of a card table room.
type Meta struct {
	game.LobbyMeta
	Seats []SeatInfo `json:"seats,omitempty"`
	// Fill is how many seats bots fill the table up to (Config.FillBots).
	Fill   int     `json:"fill,omitempty"`
	Result *Result `json:"result,omitempty"`
}

// Room is a game.RoomHandler that runs a Table: lobby -> game -> results.
//
// Client room messages:
//
//	"cur"  {x, y}  move your cursor (table coordinates)
//	"take" {p}     pick up the top card of pile p
//	"drop" {p}     put the held card on pile p ("" = back where it came from)
//
// Server events: "table" (the View for you, sent whenever it changes) and
// "cur" ([[seat, x, y], ...] cursors that moved, every tick).
type Room struct {
	*game.Lobby
	Cfg   Config
	Meta  Meta
	Table *Table

	seats   map[string]int // player ID -> seat
	bots    map[int]*bot
	rng     *rand.Rand
	sentRev int
	done    bool
	games   int
}

// NewRoom returns a card table room handler.
func NewRoom(cfg Config) *Room {
	if cfg.TickRate <= 0 {
		cfg.TickRate = 30
	}
	if cfg.BotSpeed <= 0 {
		cfg.BotSpeed = 1600
	}
	if cfg.BotThink[1] <= 0 {
		cfg.BotThink = [2]time.Duration{250 * time.Millisecond, 600 * time.Millisecond}
	}
	if cfg.Seed == nil {
		cfg.Seed = rand.Uint64
	}
	if len(cfg.BotNames) == 0 {
		cfg.BotNames = []string{"Bot"}
	}
	return &Room{Cfg: cfg, Meta: Meta{Fill: cfg.FillBots}}
}

// Init implements game.RoomHandler.
func (g *Room) Init(r *game.Room) {
	r.SetTickRate(g.Cfg.TickRate)
	lc := g.Cfg.Lobby
	lc.OnStart = g.start
	g.Lobby = game.NewLobby(lc, &g.Meta.LobbyMeta)
	g.Lobby.Init(r)
	r.Meta = &g.Meta
}

func (g *Room) start(r *game.Room) {
	seed := g.Cfg.Seed()
	g.rng = rand.New(rand.NewPCG(seed, seed^0x9e3779b97f4a7c15))
	var seats []*Seat
	g.seats = map[string]int{}
	for _, p := range r.Players() {
		g.seats[p.ID] = len(seats)
		seats = append(seats, &Seat{ID: p.ID, Name: p.Name})
	}
	g.bots = map[int]*bot{}
	if _, ok := g.Cfg.NewRules().(BotRules); ok {
		names := g.rng.Perm(len(g.Cfg.BotNames))
		for i := 0; len(seats) < g.Cfg.FillBots; i++ {
			name := g.Cfg.BotNames[names[i%len(names)]]
			g.bots[len(seats)] = g.newBot()
			seats = append(seats, &Seat{Name: name, Bot: true})
		}
	}
	g.Table = NewTable(g.Cfg.NewRules(), seats, g.rng)
	g.games++
	g.Table.Game = g.games
	g.Meta.Seats = nil
	for _, s := range seats {
		g.Meta.Seats = append(g.Meta.Seats, SeatInfo{Seat: s.Index, ID: s.ID, Name: s.Name, Bot: s.Bot})
	}
	g.Meta.Result = nil
	g.done = false
	g.sentRev = -1
	g.flush(r)
}

func (g *Room) newBot() *bot {
	lo, hi := g.Cfg.BotThink[0].Seconds(), g.Cfg.BotThink[1].Seconds()
	return &bot{think: 1 + g.rng.Float64(), lo: lo, hi: hi, speed: g.Cfg.BotSpeed * (0.8 + 0.4*g.rng.Float64())}
}

// SeatOf returns the seat of a player, or -1.
func (g *Room) SeatOf(p *game.Player) int {
	if s, ok := g.seats[p.ID]; ok && g.Table != nil && !g.Table.Seats[s].Bot {
		return s
	}
	return -1
}

// OnJoined sends the current table to whoever joins (spectators mid-game).
func (g *Room) OnJoined(r *game.Room, p *game.Player) {
	g.Lobby.OnJoined(r, p)
	if g.Table != nil {
		p.Session.SendEvent("table", g.Table.ViewFor(g.SeatOf(p)))
	}
}

// OnLeave hands a leaving player's seat to a bot.
func (g *Room) OnLeave(r *game.Room, p *game.Player) {
	g.Lobby.OnLeave(r, p)
	s := g.SeatOf(p)
	if s < 0 || r.Phase != game.PhasePlaying {
		return
	}
	t := g.Table
	t.Release(s)
	t.Seats[s].Bot = true
	t.Seats[s].Name += " (bot)"
	t.Rev++
	g.Meta.Seats[s].Bot = true
	if _, ok := t.Rules.(BotRules); ok {
		g.bots[s] = g.newBot()
	}
	r.Publish()
	g.flush(r)
}

// OnMessage handles lobby and table messages.
func (g *Room) OnMessage(r *game.Room, p *game.Player, event string, data json.RawMessage) {
	if g.Lobby.Handle(r, p, event, data) || r.Phase != game.PhasePlaying || g.Table == nil {
		return
	}
	s := g.SeatOf(p)
	if s < 0 {
		return
	}
	var d struct {
		X, Y float64
		P    string
	}
	if json.Unmarshal(data, &d) != nil {
		return
	}
	switch event {
	case "cur":
		g.Table.Cursor(s, d.X, d.Y)
	case "take":
		g.Table.Take(s, d.P)
		g.flush(r)
	case "drop":
		g.Table.Drop(s, d.P)
		g.flush(r)
	}
}

// OnTick runs the lobby, the bots and cursor sync.
func (g *Room) OnTick(r *game.Room, tick uint64) {
	g.Lobby.OnTick(r, tick)
	if r.Phase != game.PhasePlaying || g.Table == nil {
		return
	}
	dt := 1 / float64(g.Cfg.TickRate)
	for i, b := range g.bots {
		b.step(g.Table, i, dt, g.rng)
	}
	if cs := g.Table.DirtyCursors(); len(cs) > 0 {
		r.Broadcast("cur", cs)
	}
	g.flush(r)
}

// flush sends every member its view if the table changed, and ends the game
// once there is a winner.
func (g *Room) flush(r *game.Room) {
	t := g.Table
	if t.Rev != g.sentRev {
		g.sentRev = t.Rev
		for _, p := range r.Members() {
			p.Session.SendEvent("table", t.ViewFor(g.SeatOf(p)))
		}
		t.ClearMoves()
	}
	if t.Over() && !g.done && r.Phase == game.PhasePlaying {
		g.done = true
		g.Meta.Result = &Result{Winner: t.Winner, Name: t.Seats[t.Winner].Name, Text: t.WinText}
		if g.Cfg.OnFinish != nil {
			g.Cfg.OnFinish(r, t)
		}
		g.Lobby.Finish(r)
	}
}

// bot plays a seat through BotRules, moving its cursor like a person would.
type bot struct {
	think, lo, hi float64
	speed         float64
	phase         int // 0 thinking, 1 reaching for from, 2 carrying to to
	from, to      *Pile
	jx, jy        float64
}

func (b *bot) step(t *Table, i int, dt float64, rng *rand.Rand) {
	if t.Over() {
		return
	}
	s := t.Seats[i]
	jitter := func() { b.jx, b.jy = (rng.Float64()-0.5)*30, (rng.Float64()-0.5)*40 }
	switch b.phase {
	case 0:
		if b.think -= dt; b.think > 0 {
			return
		}
		from, to, ok := t.Rules.(BotRules).BotPlan(t, i)
		if !ok {
			b.think = 0.3
			return
		}
		b.from, b.to, b.phase = from, to, 1
		jitter()
	case 1:
		if b.reach(t, s, b.from, dt) {
			if t.Take(i, b.from.ID) {
				b.phase = 2
				jitter()
			} else {
				b.phase, b.think = 0, b.lo
			}
		}
	case 2:
		if b.reach(t, s, b.to, dt) {
			t.Drop(i, b.to.ID)
			b.phase, b.think = 0, b.lo+(b.hi-b.lo)*rng.Float64()
		}
	}
}

// reach moves the cursor towards p (eased) and reports arrival.
func (b *bot) reach(t *Table, s *Seat, p *Pile, dt float64) bool {
	tx, ty := p.X+b.jx, p.Y+b.jy
	dx, dy := tx-s.X, ty-s.Y
	d := math.Hypot(dx, dy)
	step := b.speed * dt * math.Min(1, 0.25+d/200)
	if d <= step {
		t.Cursor(s.Index, tx, ty)
		return true
	}
	t.Cursor(s.Index, s.X+dx/d*step, s.Y+dy/d*step)
	return false
}
