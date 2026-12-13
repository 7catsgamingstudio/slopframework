package cards

import (
	"math/rand/v2"
	"testing"
)

// testRules: take from your own "hand", drop on the shared "middle"; a king wins.
type testRules struct{}

func (testRules) Setup(t *Table) {
	t.AddPile(&Pile{ID: "middle", Owner: -1, Vis: FaceUp, Layout: Stack})
	for i := range t.Seats {
		h := t.AddSeatPile(i, "hand"+string(rune('0'+i)), 0, 400, Pile{Vis: OwnerOnly, Layout: Fan})
		h.Push(&Card{Suit: Hearts, Rank: 2 + i}, &Card{Suit: Spades, Rank: King})
	}
}
func (testRules) CanTake(t *Table, seat int, p *Pile) bool { return p.Owner == seat }
func (testRules) CanDrop(t *Table, seat int, c *Card, from, to *Pile) bool {
	return to.ID == "middle"
}
func (testRules) Dropped(t *Table, seat int, c *Card, from, to *Pile) {
	if c.Rank == King {
		t.Win(seat, "king")
	}
}

func newTestTable() *Table {
	return NewTable(testRules{}, []*Seat{{Name: "a"}, {Name: "b"}}, rand.New(rand.NewPCG(1, 2)))
}

func TestVisibilityAndSeats(t *testing.T) {
	tb := newTestTable()
	h0, h1 := tb.Pile("hand0"), tb.Pile("hand1")
	if h0.Y != 400 || h1.Y > -399 {
		t.Fatalf("seat 1 should sit opposite seat 0: %v %v", h0.Y, h1.Y)
	}
	v0 := tb.ViewFor(0)
	pv := func(v View, id string) PileView {
		for _, p := range v.Piles {
			if p.ID == id {
				return p
			}
		}
		t.Fatalf("no pile %s", id)
		return PileView{}
	}
	if c := pv(v0, "hand0").Cards[0]; c.R != 2 || c.ID == 0 {
		t.Fatalf("own hand should be visible: %+v", c)
	}
	if c := pv(v0, "hand1").Cards[0]; c.R != 0 || c.ID != 0 {
		t.Fatalf("other hand leaked: %+v", c)
	}
	if !pv(v0, "hand0").Take || pv(v0, "hand1").Take {
		t.Fatal("take flags")
	}
	spec := tb.ViewFor(-1)
	if c := pv(spec, "hand0").Cards[0]; c.R != 0 {
		t.Fatalf("spectator sees a hand: %+v", c)
	}
}

func TestTakeDropAndWin(t *testing.T) {
	tb := newTestTable()
	if tb.Take(0, "hand1") {
		t.Fatal("took from another seat's hand")
	}
	if !tb.Take(0, "hand0") || tb.Take(0, "hand0") {
		t.Fatal("take once, not twice")
	}
	// The carried card is private.
	if v := tb.ViewFor(1); v.Seats[0].Held == nil || v.Seats[0].Held.R != 0 {
		t.Fatalf("held card leaked: %+v", v.Seats[0].Held)
	}
	if v := tb.ViewFor(0); v.Seats[0].Held.R != King {
		t.Fatalf("own held card: %+v", v.Seats[0].Held)
	}
	// A refused drop goes home.
	if tb.Drop(0, "hand1") || len(tb.Pile("hand0").Cards) != 2 {
		t.Fatal("refused drop should return the card")
	}
	if m := tb.Moves[0]; m.OK || m.To.ID != "hand0" {
		t.Fatalf("move %+v", m)
	}
	tb.Take(0, "hand0")
	if !tb.Drop(0, "middle") || tb.Winner != 0 || tb.WinText != "king" {
		t.Fatalf("king should win: %d", tb.Winner)
	}
	if tb.Take(1, "hand1") {
		t.Fatal("no takes after the game ended")
	}
	if v := tb.ViewFor(1); v.Piles[0].Cards[0].R != King || v.Ack != 1 {
		t.Fatalf("face-up middle / ack: %+v", v)
	}
}

func TestCardIDsAreShuffled(t *testing.T) {
	ids := map[int]bool{}
	tb := newTestTable()
	for _, p := range tb.Piles {
		for _, c := range p.Cards {
			if c.ID == 0 || ids[c.ID] {
				t.Fatalf("bad id %d", c.ID)
			}
			ids[c.ID] = true
		}
	}
}
