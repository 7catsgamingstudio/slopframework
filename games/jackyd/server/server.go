// Package server is the Jacky-D game server. Everyone has their own shuffled
// deck; flip cards from the top of your deck onto your pile as fast as you
// can, and the first to lay down the jack of diamonds wins. Built on the
// generic card table in server/cards; bots fill empty seats.
package server

import (
	"fmt"
	"time"

	"github.com/plainsight/slopframework/server/cards"
	"github.com/plainsight/slopframework/server/game"
)

// MaxSeats is the size of the table (bots fill the empty seats).
const MaxSeats = 4

// Pile positions in seat-local table units (the seat's edge is at y=+500).
const (
	DeckX = -90.0
	PileX = 90.0
	RowY  = 330.0
)

// BotNames for the bots that fill the table.
var BotNames = []string{"Dealer Dee", "Shuffles", "Lucky Lou", "Flip", "Ace", "Snap", "Penny", "Riffle"}

// Rules are the Jacky-D rules.
type Rules struct{}

// DeckID and PileID name a seat's piles.
func DeckID(seat int) string { return fmt.Sprintf("deck%d", seat) }
func PileID(seat int) string { return fmt.Sprintf("pile%d", seat) }

// Setup gives every seat a shuffled deck and an empty pile.
func (Rules) Setup(t *cards.Table) {
	for i := range t.Seats {
		d := t.AddSeatPile(i, DeckID(i), DeckX, RowY, cards.Pile{Vis: cards.FaceDown, Show: 3, Label: "Deck"})
		d.Push(cards.StandardDeck()...)
		d.Shuffle(t.Rng)
		t.AddSeatPile(i, PileID(i), PileX, RowY, cards.Pile{Vis: cards.FaceUp, Show: 3, Label: "Pile"})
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
		FillBots: MaxSeats,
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
