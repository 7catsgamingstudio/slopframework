// Package cards is a generic multiplayer card table: piles of cards at
// positions on a shared table, seats that pick cards up, carry them under
// their cursor and drop them on other piles, per-seat visibility (face-down
// decks, private hands), and game rules plugged in through the Rules
// interface. Room (room.go) runs a Table in a game.Room with a lobby, bots
// and real-time cursor sync; the client half is client/src/cards.
//
// Table coordinates: a square TableSize units wide centred on (0, 0), y down.
// Seat 0 sits at the bottom edge; the other seats are spread around the
// table, and each client rotates its view so that its own seat is at the
// bottom. Rules place piles in seat-local coordinates with Table.SeatPos.
package cards

import (
	"math"
	"math/rand/v2"
)

// TableSize is the width and height of the table in table units.
const TableSize = 1000

// Suits.
const (
	Clubs = iota
	Diamonds
	Hearts
	Spades
)

// Ranks (2..10 are their own value).
const (
	Ace   = 1
	Jack  = 11
	Queen = 12
	King  = 13
)

// Card is one physical card. ID is unique on the table and stable while the
// card moves between piles; it is only revealed to players who can see the
// card's face.
type Card struct {
	ID   int
	Suit int
	Rank int
}

// Is reports whether the card has this suit and rank.
func (c *Card) Is(suit, rank int) bool { return c != nil && c.Suit == suit && c.Rank == rank }

// StandardDeck returns the 52 cards of a standard deck (IDs not set).
func StandardDeck() []*Card {
	out := make([]*Card, 0, 52)
	for s := Clubs; s <= Spades; s++ {
		for r := Ace; r <= King; r++ {
			out = append(out, &Card{Suit: s, Rank: r})
		}
	}
	return out
}

// Visibility says who can see the faces of a pile's cards.
type Visibility int

const (
	FaceDown  Visibility = iota // nobody (a deck)
	FaceUp                      // everybody (a discard pile)
	OwnerOnly                   // the owning seat only (a hand)
)

// Layouts tell the client how to draw a pile.
const (
	Stack = "stack" // squared up; only the top few cards matter
	Fan   = "fan"   // spread sideways (a hand)
	Row   = "row"   // laid out in a row with gaps (a tableau)
)

// Pile is a place on the table that holds cards (bottom first).
type Pile struct {
	ID     string
	Owner  int // seat index, or -1 for a shared pile
	X, Y   float64
	Rot    float64 // radians; cards are drawn upright for a viewer at this angle
	Layout string
	Vis    Visibility
	Label  string
	// Show is how many top cards are sent to clients for Stack piles (the
	// rest is only a count). 0 = all.
	Show  int
	Cards []*Card
	// Data is free for the rules to use.
	Data any
}

// Top returns the top card, or nil.
func (p *Pile) Top() *Card {
	if len(p.Cards) == 0 {
		return nil
	}
	return p.Cards[len(p.Cards)-1]
}

// Push puts cards on top.
func (p *Pile) Push(cs ...*Card) { p.Cards = append(p.Cards, cs...) }

// Pop takes the top card off (nil if empty).
func (p *Pile) Pop() *Card {
	c := p.Top()
	if c != nil {
		p.Cards = p.Cards[:len(p.Cards)-1]
	}
	return c
}

// Shuffle shuffles the pile.
func (p *Pile) Shuffle(rng *rand.Rand) {
	rng.Shuffle(len(p.Cards), func(i, j int) { p.Cards[i], p.Cards[j] = p.Cards[j], p.Cards[i] })
}

// Seat is a place at the table: a person or a bot.
type Seat struct {
	Index int
	ID    string // player ID ("" for bots)
	Name  string
	Bot   bool
	// Cursor position in table coordinates.
	X, Y float64
	// Held is the card the seat is carrying (nil = empty hand) and From the
	// pile it came from.
	Held *Card
	From *Pile
	// Ack counts the take/drop actions processed for this seat (clients use
	// it to know when their predictions have been answered).
	Ack int
	// Data is free for the rules to use.
	Data any

	cursorDirty bool
}

// Rules define a card game on a Table.
type Rules interface {
	// Setup creates the piles and deals. t.Seats is filled in.
	Setup(t *Table)
	// CanTake reports whether seat may pick up the top card of from.
	CanTake(t *Table, seat int, from *Pile) bool
	// CanDrop reports whether seat may put card c (taken from from) on to.
	CanDrop(t *Table, seat int, c *Card, from, to *Pile) bool
	// Dropped is told after c landed on to; call t.Win to end the game.
	Dropped(t *Table, seat int, c *Card, from, to *Pile)
}

// BotRules is implemented by rules that bots can play: the next move for a
// seat (take the top of from, drop it on to). ok=false: wait.
type BotRules interface {
	BotPlan(t *Table, seat int) (from, to *Pile, ok bool)
}

// Move is one finished drop, reported to clients for animation.
type Move struct {
	Seat int
	Card *Card
	From *Pile
	To   *Pile
	OK   bool // false: the drop was refused and the card went back to From
}

// Table is the state of one game: seats, piles and the winner.
type Table struct {
	Rules  Rules
	Seats  []*Seat
	Piles  []*Pile
	Rng    *rand.Rand
	Winner int // seat index, -1 while playing
	// WinText describes the win ("laid the Jack of Diamonds").
	WinText string
	// Game numbers the games played in a room (set by the room).
	Game int
	// Rev increases with every change clients need to see.
	Rev   int
	Moves []Move // since the last ClearMoves

	byID   map[string]*Pile
	nextID int
}

// NewTable seats the players, runs rules.Setup and numbers the cards.
func NewTable(rules Rules, seats []*Seat, rng *rand.Rand) *Table {
	t := &Table{Rules: rules, Seats: seats, Rng: rng, Winner: -1, byID: map[string]*Pile{}}
	for i, s := range seats {
		s.Index = i
		s.X, s.Y, _ = t.SeatPos(i, 0, TableSize*0.25)
	}
	rules.Setup(t)
	// Number the cards in a random order so IDs say nothing about faces.
	var all []*Card
	for _, p := range t.Piles {
		all = append(all, p.Cards...)
	}
	for _, i := range rng.Perm(len(all)) {
		t.nextID++
		all[i].ID = t.nextID
	}
	return t
}

// SeatAngle is the rotation of seat i around the table (seat 0 = 0, at the bottom).
func (t *Table) SeatAngle(i int) float64 {
	if len(t.Seats) == 0 {
		return 0
	}
	return float64(i) * 2 * math.Pi / float64(len(t.Seats))
}

// SeatPos turns seat-local coordinates (x right, y towards the seat's own
// table edge, as if the seat were at the bottom) into table coordinates and
// the rotation that makes cards upright for that seat.
func (t *Table) SeatPos(seat int, lx, ly float64) (x, y, rot float64) {
	a := t.SeatAngle(seat)
	c, s := math.Cos(a), math.Sin(a)
	return lx*c - ly*s, lx*s + ly*c, a
}

// AddPile adds a pile (its ID must be unique) and returns it.
func (t *Table) AddPile(p *Pile) *Pile {
	t.Piles = append(t.Piles, p)
	t.byID[p.ID] = p
	return p
}

// AddSeatPile adds a pile owned by seat at seat-local (lx, ly).
func (t *Table) AddSeatPile(seat int, id string, lx, ly float64, p Pile) *Pile {
	p.ID, p.Owner = id, seat
	p.X, p.Y, p.Rot = t.SeatPos(seat, lx, ly)
	if p.Layout == "" {
		p.Layout = Stack
	}
	return t.AddPile(&p)
}

// Pile returns the pile with this ID, or nil.
func (t *Table) Pile(id string) *Pile { return t.byID[id] }

// Over reports whether the game has a winner.
func (t *Table) Over() bool { return t.Winner >= 0 }

// Win ends the game.
func (t *Table) Win(seat int, text string) {
	if t.Winner < 0 {
		t.Winner, t.WinText = seat, text
		t.Rev++
	}
}

func (t *Table) seat(i int) *Seat {
	if i < 0 || i >= len(t.Seats) {
		return nil
	}
	return t.Seats[i]
}

// Cursor moves a seat's cursor (clamped to the table).
func (t *Table) Cursor(seat int, x, y float64) {
	s := t.seat(seat)
	if s == nil || math.IsNaN(x) || math.IsNaN(y) {
		return
	}
	h := TableSize / 2.0
	s.X, s.Y = math.Max(-h, math.Min(h, x)), math.Max(-h, math.Min(h, y))
	s.cursorDirty = true
}

// Take picks up the top card of pile for seat. It fails while the seat is
// holding a card, after the game ended, or when the rules refuse.
func (t *Table) Take(seat int, pile string) bool {
	s, p := t.seat(seat), t.Pile(pile)
	if s == nil {
		return false
	}
	s.Ack++
	t.Rev++ // the ack changed even when the take fails
	if p == nil || s.Held != nil || t.Over() || len(p.Cards) == 0 || !t.Rules.CanTake(t, seat, p) {
		return false
	}
	s.Held, s.From = p.Pop(), p
	return true
}

// Drop puts the held card on pile. Dropping on the pile it came from, on an
// unknown pile ("" included) or where the rules refuse puts it back where it
// came from; only a real move returns true.
func (t *Table) Drop(seat int, pile string) bool {
	s := t.seat(seat)
	if s == nil {
		return false
	}
	s.Ack++
	t.Rev++
	if s.Held == nil {
		return false
	}
	c, from, to := s.Held, s.From, t.Pile(pile)
	ok := to != nil && to != from && !t.Over() && t.Rules.CanDrop(t, seat, c, from, to)
	if !ok {
		to = from
	}
	to.Push(c)
	s.Held, s.From = nil, nil
	t.Moves = append(t.Moves, Move{Seat: seat, Card: c, From: from, To: to, OK: ok})
	if ok {
		t.Rules.Dropped(t, seat, c, from, to)
	}
	return ok
}

// Release puts a seat's held card back where it came from (a player left).
func (t *Table) Release(seat int) {
	if s := t.seat(seat); s != nil && s.Held != nil {
		s.From.Push(s.Held)
		s.Held, s.From = nil, nil
		t.Rev++
	}
}

// ClearMoves forgets the reported moves.
func (t *Table) ClearMoves() { t.Moves = t.Moves[:0] }

// --- views ----------------------------------------------------------------------

// CardView is a card as one viewer sees it. Hidden cards have R = 0 and no ID.
type CardView struct {
	ID int `json:"i,omitempty"`
	S  int `json:"s"`
	R  int `json:"r"`
}

// PileView is a pile as one viewer sees it.
type PileView struct {
	ID     string     `json:"id"`
	Owner  int        `json:"o"`
	X      float64    `json:"x"`
	Y      float64    `json:"y"`
	Rot    float64    `json:"r"`
	Layout string     `json:"l"`
	Label  string     `json:"lb,omitempty"`
	N      int        `json:"n"`           // total cards
	Cards  []CardView `json:"c"`           // the top len(Cards) cards, bottom first
	Take   bool       `json:"t,omitempty"` // the viewer may take from it now
	Drop   bool       `json:"d,omitempty"` // the viewer may drop its held card here
}

// SeatView is a seat as one viewer sees it.
type SeatView struct {
	Name string    `json:"name"`
	Bot  bool      `json:"bot,omitempty"`
	Held *CardView `json:"held,omitempty"`
	From string    `json:"from,omitempty"`
	X    float64   `json:"x"`
	Y    float64   `json:"y"`
}

// MoveView is a finished drop as one viewer sees it.
type MoveView struct {
	Seat int      `json:"s"`
	Card CardView `json:"c"`
	From string   `json:"f"`
	To   string   `json:"to"`
	OK   bool     `json:"ok"`
}

// View is the table as seen from one seat (-1: a spectator).
type View struct {
	Seat    int        `json:"seat"`
	Game    int        `json:"game"`
	Rev     int        `json:"rev"`
	Ack     int        `json:"ack"`
	Seats   []SeatView `json:"seats"`
	Piles   []PileView `json:"piles"`
	Moves   []MoveView `json:"moves,omitempty"`
	Winner  int        `json:"winner"`
	WinText string     `json:"winText,omitempty"`
	Size    int        `json:"size"`
}

func (t *Table) cardFor(c *Card, visible bool) CardView {
	if !visible {
		return CardView{}
	}
	return CardView{ID: c.ID, S: c.Suit, R: c.Rank}
}

func (t *Table) canSee(p *Pile, viewer int) bool {
	switch p.Vis {
	case FaceUp:
		return true
	case OwnerOnly:
		return viewer >= 0 && p.Owner == viewer
	}
	return false
}

// ViewFor builds what viewer (a seat index, or -1) may see.
func (t *Table) ViewFor(viewer int) View {
	v := View{Seat: viewer, Game: t.Game, Rev: t.Rev, Winner: t.Winner, WinText: t.WinText, Size: TableSize}
	me := t.seat(viewer)
	if me != nil {
		v.Ack = me.Ack
	}
	for _, s := range t.Seats {
		sv := SeatView{Name: s.Name, Bot: s.Bot, X: s.X, Y: s.Y}
		if s.Held != nil {
			// A carried card is private to its carrier.
			cv := t.cardFor(s.Held, s.Index == viewer)
			sv.Held, sv.From = &cv, s.From.ID
		}
		v.Seats = append(v.Seats, sv)
	}
	for _, p := range t.Piles {
		pv := PileView{ID: p.ID, Owner: p.Owner, X: p.X, Y: p.Y, Rot: p.Rot, Layout: p.Layout, Label: p.Label, N: len(p.Cards)}
		from := 0
		if p.Layout == Stack && p.Show > 0 && len(p.Cards) > p.Show {
			from = len(p.Cards) - p.Show
		}
		see := t.canSee(p, viewer)
		pv.Cards = make([]CardView, 0, len(p.Cards)-from)
		for _, c := range p.Cards[from:] {
			pv.Cards = append(pv.Cards, t.cardFor(c, see))
		}
		if me != nil && !t.Over() {
			if me.Held == nil {
				pv.Take = len(p.Cards) > 0 && t.Rules.CanTake(t, viewer, p)
			} else {
				pv.Drop = p != me.From && t.Rules.CanDrop(t, viewer, me.Held, me.From, p)
			}
		}
		v.Piles = append(v.Piles, pv)
	}
	for _, m := range t.Moves {
		v.Moves = append(v.Moves, MoveView{Seat: m.Seat, Card: t.cardFor(m.Card, m.Seat == viewer || t.canSee(m.To, viewer)), From: m.From.ID, To: m.To.ID, OK: m.OK})
	}
	return v
}

// DirtyCursors returns [seat, x, y] for every cursor that moved since the
// last call (and clears the flags).
func (t *Table) DirtyCursors() [][3]float64 {
	var out [][3]float64
	for _, s := range t.Seats {
		if s.cursorDirty {
			s.cursorDirty = false
			out = append(out, [3]float64{float64(s.Index), math.Round(s.X*10) / 10, math.Round(s.Y*10) / 10})
		}
	}
	return out
}
