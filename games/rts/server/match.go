package server

// How a match ends (D-09, D-13, D-14, D-16, planning default 15). The server never runs the game, so it knows only
// what it is told: the two result reports, the fingerprints the framework compares, whose surrender stood in a
// turn, and who is still there. A winner is named only for a finished match. Nothing here says who caused a
// desync, and log lines name the room, the turn and the reason, never a player.
//
// A match is finished when both games report the same result, or when one does and the other player's surrender
// stood in a turn and that player is gone. Until this server has said so, a lost connection ends the match with no
// winner, whatever the games have seen by then.

import (
	"encoding/json"
	"time"

	"github.com/plainsight/slopframework/server/game"
)

const (
	// checkEvery is how often, in real time, a running match is looked at for silence and for a missing report.
	checkEvery = time.Second
	// refuseTurns bounds how late a game may refuse the start. 50 turns are 5 seconds at 20 ticks a second:
	// enough for a slow connection to answer the start, and too early for anything to have been lost.
	refuseTurns = 50
	// maxLost is the largest loss count a result report may name, far above any army.
	maxLost = 1 << 20
	// maxCommandBytes is the longest command a match goes on with. A command names at most 512 units, about
	// 1.5 KB. The framework puts one command of any size up to 1 MiB into a turn and keeps every turn until the
	// match ends, so a program that sends such commands could fill the server's memory (T-07-34).
	maxCommandBytes = 8192
)

// report is what one computer says about how the match ended. Both must say exactly the same.
type report struct {
	winner int64 // the winning seat, -1 for a draw
	turn   int64 // the turn that decided the match
	lost   [MaxPlayers]int64
	hash   int64 // fingerprint of the game state at the decision
}

// running is what the room knows about the match being played, everything by lockstep seat.
type running struct {
	// ids are the players' ids: the framework forgets the seat of a player whose connection dropped.
	ids [MaxPlayers]string
	// heard is when a room message of this player last arrived.
	heard [MaxPlayers]time.Time
	// left is set for a player who left on purpose, closed for one whose connection closed.
	left   [MaxPlayers]bool
	closed [MaxPlayers]bool
	// surrendered is set once an empty command of this seat stood in a turn, ordered once any other did.
	surrendered [MaxPlayers]bool
	ordered     [MaxPlayers]bool
	refused     [MaxPlayers]bool
	reports     [MaxPlayers]*report
	reportedAt  time.Time // when the first report arrived
	desync      bool
	desyncTurn  int64
	over        bool
}

// begin starts the bookkeeping of a match; players are in the order of their seats.
func (m *match) begin(r *game.Room, players []*game.Player) {
	m.running = running{}
	now := time.Now()
	for i, p := range players {
		m.ids[i], m.heard[i] = p.ID, now
	}
	m.watch(r, m.generation)
}

// watch looks at the match once a second of real time, so that it does not depend on the tick rate.
func (m *match) watch(r *game.Room, generation int) {
	r.After(checkEvery, func() {
		if generation != m.generation || m.over {
			return
		}
		m.settle(r)
		if !m.over {
			m.watch(r, generation)
		}
	})
}

// matchSeat is the seat a player has in the match, or -1.
func (m *match) matchSeat(p *game.Player) int {
	if m.started {
		for i, id := range m.ids {
			if id == p.ID {
				return i
			}
		}
	}
	return -1
}

// matchMessage takes what a player's computer sends once the match has started. Every message shows that the
// player is still there; "alive" is sent for nothing else.
func (m *match) matchMessage(r *game.Room, p *game.Player, event string, data json.RawMessage) {
	if seat := m.matchSeat(p); seat >= 0 {
		m.heard[seat] = time.Now()
	}
	switch event {
	case "result":
		m.result(r, p, data)
	case "refuse":
		m.refuse(r, p)
	}
}

// result takes one player's report. The first one of each player stands.
func (m *match) result(r *game.Room, p *game.Player, data json.RawMessage) {
	seat := r.LockstepSlot(p) // -1 when no match is running
	if seat < 0 || seat >= MaxPlayers || m.reports[seat] != nil {
		return
	}
	var msg struct {
		Winner *int64  `json:"winner"`
		Turn   *int64  `json:"turn"`
		Lost   []int64 `json:"lost"`
		Hash   *int64  `json:"hash"`
	}
	if json.Unmarshal(data, &msg) != nil || msg.Winner == nil || msg.Turn == nil || msg.Hash == nil || len(msg.Lost) != MaxPlayers {
		return
	}
	// A match can only have been decided in a turn the server has already sent.
	if !within(*msg.Winner, -1, MaxPlayers-1) || !within(*msg.Turn, 0, int64(r.LockstepTurn())-1) || !within(*msg.Hash, 0, 1<<32-1) {
		return
	}
	rep := report{winner: *msg.Winner, turn: *msg.Turn, hash: *msg.Hash}
	for i, lost := range msg.Lost {
		if !within(lost, 0, maxLost) {
			return
		}
		rep.lost[i] = lost
	}
	if m.reports == [MaxPlayers]*report{} {
		m.reportedAt = time.Now()
	}
	m.reports[seat] = &rep
	m.settle(r)
}

// refuse: this player's game found at the start that it cannot play the match (tools/online/lobby.ts,
// refuseStart). That is not a surrender: nobody wins. The message carries nothing. It counts only at the very
// start, before this player has had an order or a surrender in a turn, so it is no way out of a lost match.
func (m *match) refuse(r *game.Room, p *game.Player) {
	seat := r.LockstepSlot(p)
	if seat < 0 || seat >= MaxPlayers || r.LockstepTurn() >= refuseTurns {
		return
	}
	if m.ordered[seat] || m.surrendered[seat] || m.reports[seat] != nil {
		return
	}
	m.refused[seat] = true
	m.settle(r)
}

// OnTurn sees the turns that carry commands. An empty command is a surrender, chosen or added for a player who left.
// A command longer than any the game writes ends the match without a winner and names its sender; ending it also
// frees the turns the framework has kept.
func (m *match) OnTurn(r *game.Room, turn uint32, cmds []game.LockstepCmd) {
	gaveUp := false
	for _, c := range cmds {
		if c.Slot < 0 || c.Slot >= MaxPlayers {
			continue
		}
		if len(c.Data) > maxCommandBytes {
			m.end(r, "dropped", map[string]any{"slot": c.Slot})
			return
		}
		if len(c.Data) == 0 {
			m.surrendered[c.Slot], gaveUp = true, true
		} else {
			m.ordered[c.Slot] = true
		}
	}
	if gaveUp {
		m.settle(r)
	}
}

// OnDesync is told when the two games report different fingerprints for a turn (D-14).
func (m *match) OnDesync(r *game.Room, turn uint32, _ map[int]uint32) {
	m.desync, m.desyncTurn = true, int64(turn)
	m.settle(r)
}

// OnDrop is told when a player's connection closes during the match (D-16). The clock is paused by then.
func (m *match) OnDrop(r *game.Room, p *game.Player) {
	if seat := m.matchSeat(p); seat >= 0 {
		m.closed[seat] = true
	}
	m.depart(r, p)
	m.settle(r)
}

// leftMatch: a player left on purpose during or after the match. The framework has put a surrender into the next
// turn; there is no ending of its own for leaving.
func (m *match) leftMatch(r *game.Room, p *game.Player) {
	if seat := m.matchSeat(p); seat >= 0 {
		m.left[seat] = true
	}
	m.depart(r, p)
	m.settle(r)
}

// settle ends the match when what is known is enough to say how. It looks at everything, not only at what has just
// happened, and is asked again after every event that can change the answer, in whatever order they come.
func (m *match) settle(r *game.Room) {
	if m.over || !r.LockstepActive() {
		return
	}
	now := time.Now()
	// gone: left on purpose, connection closed, or silent too long. lost: gone without having left on purpose.
	var gone, lost [MaxPlayers]bool
	for i := range gone {
		gone[i] = m.left[i] || m.closed[i] || now.Sub(m.heard[i]) >= m.opts.Silence
		lost[i] = gone[i] && !m.left[i]
	}

	for i, refused := range m.refused {
		if refused {
			m.end(r, "refused", map[string]any{"slot": i})
			return
		}
	}
	if m.desync {
		m.end(r, "desync", map[string]any{"turn": m.desyncTurn})
		return
	}
	if a, b := m.reports[0], m.reports[1]; a != nil && b != nil {
		switch {
		case *a == *b:
			m.finish(r, a)
		case a.winner == b.winner && a.turn == b.turn && a.lost == b.lost:
			// The same story, but the two states differ: a desync after the last comparison.
			m.end(r, "desync", map[string]any{"turn": a.turn})
		default:
			m.end(r, "disputed", nil)
		}
		return
	}
	for i, rep := range m.reports {
		if rep == nil {
			continue
		}
		other := 1 - i
		if m.surrendered[other] && gone[other] {
			m.finish(r, rep) // the player who gave up will send no report
			return
		}
		if !gone[i] && !gone[other] && now.Sub(m.reportedAt) >= m.opts.ReportWait {
			m.end(r, "disputed", nil) // one game is over and the other plays on
			return
		}
	}
	// A break at the server's end silences both players at almost the same moment, and a check may fall between the
	// two. So while one is lost to silence and the other has been quiet for half as long, far longer than a living
	// game ever is, wait until the other one speaks or is lost as well.
	for i := range lost {
		other := 1 - i
		if lost[i] && !m.closed[i] && !gone[other] && now.Sub(m.heard[other]) >= m.opts.Silence/2 {
			return
		}
	}
	switch {
	case lost[0] && lost[1]:
		m.end(r, "dropped", map[string]any{"slot": -1})
	// A lost player who had given up is waited for no longer than it takes the other game to report.
	case lost[0] && !(m.surrendered[0] && !gone[1]):
		m.end(r, "dropped", map[string]any{"slot": 0})
	case lost[1] && !(m.surrendered[1] && !gone[0]):
		m.end(r, "dropped", map[string]any{"slot": 1})
	case len(r.Players()) == 0:
		m.end(r, "abandoned", nil) // nobody is there to be told
	}
}

func (m *match) finish(r *game.Room, rep *report) {
	m.end(r, "finished", map[string]any{"winner": rep.winner, "turns": rep.turn + 1, "lost": rep.lost})
}

// end stops the match, tells whoever is there and closes the room: at once when nobody is (a paused clock would
// hold it otherwise), and after CloseAfter when somebody is, so that nobody is put back into a lobby (D-13).
func (m *match) end(r *game.Room, reason string, more map[string]any) {
	m.over = true
	result := map[string]any{"reason": reason, "turns": r.LockstepTurn()}
	for key, value := range more {
		result[key] = value
	}
	r.Phase = "results" // the label the game reads as "after the match" (room.ts)
	r.StopLockstep(result)
	r.Server().Log().Info("match ended", "room", r.ID, "turn", result["turns"], "reason", reason)
	if len(r.Players()) == 0 {
		r.Close()
		return
	}
	m.publish(r)
	r.After(m.opts.CloseAfter, r.Close)
}

func within(v, low, high int64) bool { return v >= low && v <= high }
