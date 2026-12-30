// Package server is the Jacky-D game server. Everyone has their own shuffled
// deck; flip cards from the top of your deck onto your pile as fast as you
// can, and the first to lay down the jack of diamonds wins. Built on the
// generic card table in server/cards; bots fill empty seats.
package server

import (
	"fmt"
	"math"
	"time"

	"github.com/plainsight/slopframework/server/cards"
	"github.com/plainsight/slopframework/server/game"
)

// MaxSeats is how many people fit at the table. Bots only fill it up to
// BotSeats; with more people than that there are no bots.
const (
	MaxSeats = 8
	BotSeats = 4
)

// Layout returns where a seat's deck (-x) and pile (+x) stand, in seat-local
// table units (the seat's edge is at y=+500). Each seat has a wedge of the
// table; when it gets narrow the piles move outwards and closer together.
func Layout(seats int) (x, y float64) {
	const halfW, halfH, gap = 42, 60, 4 // a card, and the space to the wedge's edge
	x, y = 90, 330
	if seats > 6 {
		y = 350
	}
	if seats > 2 {
		x = math.Min(x, (y-halfH)*math.Tan(math.Pi/float64(seats))-halfW-gap)
	}
	return x, y
}

// BotNames for the bots that fill the table.
var BotNames = []string{"Dealer Dee", "Shuffles", "Lucky Lou", "Flip", "Ace", "Snap", "Penny", "Riffle"}

// Rules are the Jacky-D rules.
type Rules struct{}

// DeckID and PileID name a seat's piles.
func DeckID(seat int) string { return fmt.Sprintf("deck%d", seat) }
func PileID(seat int) string { return fmt.Sprintf("pile%d", seat) }

// Setup gives every seat a shuffled deck and an empty pile.
func (Rules) Setup(t *cards.Table) {
	x, y := Layout(len(t.Seats))
	for i := range t.Seats {
		d := t.AddSeatPile(i, DeckID(i), -x, y, cards.Pile{Vis: cards.FaceDown, Show: 3, Label: "Deck"})
		d.Push(cards.StandardDeck()...)
		d.Shuffle(t.Rng)
		t.AddSeatPile(i, PileID(i), x, y, cards.Pile{Vis: cards.FaceUp, Show: 3, Label: "Pile"})
	}
}

// CanTake: only from your own deck.
func (Rules) CanTake(t *cards.Table, seat int, from *cards.Pile) bool {
	return from.ID == DeckID(seat)
}

// CanDrop: only onto your own pile.
func (Rules) CanDrop(t *cards.Table, seat int, c *cards.Card, from, to *cards.Pile) bool {
	return to.ID == PileID(seat)
}

// Dropped: the jack of diamonds wins.
func (Rules) Dropped(t *cards.Table, seat int, c *cards.Card, from, to *cards.Pile) {
	if c.Is(cards.Diamonds, cards.Jack) {
		t.Win(seat, "laid down the Jack of Diamonds")
	}
}

// BotPlan: deck to pile, over and over.
func (Rules) BotPlan(t *cards.Table, seat int) (from, to *cards.Pile, ok bool) {
	from, to = t.Pile(DeckID(seat)), t.Pile(PileID(seat))
	return from, to, len(from.Cards) > 0
}

// RoomConfig is the table room configuration (exported for tests).
func RoomConfig() cards.Config {
	return cards.Config{
		NewRules: func() cards.Rules { return Rules{} },
		Lobby: game.LobbyConfig{
			MinPlayers:      1,
			ReadyCountdown:  3 * time.Second,
			AutoCountdown:   8 * time.Second,
			ResultsDuration: 7 * time.Second,
		},
		FillBots: BotSeats,
		BotNames: BotNames,
		BotThink: [2]time.Duration{350 * time.Millisecond, 750 * time.Millisecond},
		BotSpeed: 1500,
	}
}

// New builds the Jacky-D server.
func New(cfg game.Config) (*game.Server, error) {
	if cfg.Name == "" {
		cfg.Name = "jackyd"
	}
	srv := game.New(cfg)
	srv.DefineRoom("table", MaxSeats, func() game.RoomHandler { return cards.NewRoom(RoomConfig()) })
	return srv, nil
}
