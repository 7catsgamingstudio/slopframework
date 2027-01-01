# slopframework — Design

A small, dependency-light foundation for browser games that are largely written
with AI assistance ("vibe coded"). It provides:

* **`client/`** — a JavaScript library (raw WebGL2, no framework) for rendering,
  immediate-mode in-canvas UI, input, audio, identity and multiplayer networking.
* **`server/`** — a Go library for writing a game server that mirrors the client
  library's networking patterns, with SQLite persistence.
* **`server-js/`** — the same library for Node, for games whose server is
  written in JavaScript.
* **`identity/`** — one identity server shared by every game.
* **`games/`** — games built on the framework. The default game is **Blockfall**,
  a multiplayer falling-block versus game.
* **`deploy/`** — nginx config and shell scripts for a single VM.

## Decisions

| Topic | Decision |
|---|---|
| Server game logic | Two supported styles: **(a) authoritative** – the server owns the decisions and simulation (written in Go or, with `server-js`, in JavaScript), and the client is "dumb" and only presents; **(d) relay** – the server only forwards and persists data. A game with a Go server may write a mechanic in both languages only where it needs prediction or rollback, and must then be covered by cross-language test vectors; a Node server imports the client's sim instead. No WASM. |
| Network modes | **RPC**, **state sync** (snapshots + interpolation), **rollback** (server-clocked input sync with client prediction), **relay**. A room can mix them. |
| Transport | WebSocket now, behind a transport interface. WebRTC DataChannels (client ↔ server, via pion) in phase 2. No P2P. |
| Wire format | JSON text frames for control/RPC/low-rate messages; binary frames for high-rate data (inputs, frames, snapshots). Shared `BinaryWriter/Reader` in JS and Go. |
| Identity | Long-lived HttpOnly device cookie = guest account. Optional claim with username + password. Password hashed on the client (PBKDF2-SHA256, WebCrypto) and again on the server (argon2id). The identity server issues short-lived Ed25519 JWTs (`aud` = game). Game servers verify offline. |
| Identity data | The identity server owns player id + display name only. All game data lives in each game's own SQLite database. |
| Trust | All games are trusted and share one origin. |
| Rooms | Match-based, in memory, one goroutine per room (actor model); in Node, all on the event loop. |
| Directory | Static `games.json`, built from each game's `manifest.json` by the deploy script. Each game server exposes `/status` for live counts. |
| URL layout | One domain, everything under `/games/` so it can share a site: `/games/` directory, `/games/lib/slop/` client library, `/games/id/` identity, `/games/<name>/` static game, `/games/<name>/ws` + `/status` game server. Deployed as an nginx snippet included in an existing server block. Client code uses relative paths (`siteURL()`). |
| Deployment | One VM. `deploy/build.sh` produces `dist/`; scp/rsync it over; `deploy/start.sh` runs each server as an instance of one systemd user service (`slop@<name>`: restarted after a crash, started at boot; plain background processes if lingering is not enabled), and on a deploy restarts only the servers whose program changed. nginx serves static files and proxies the rest. |
| SQLite | `modernc.org/sqlite` (pure Go), WAL, `user_version`-based migrations. |
| Rendering | Raw WebGL2. 2D sprite/shape batch (first class) + simple 3D renderer (meshes, instancing, fog, lambert) + fullscreen shader passes. |
| UI | Immediate mode, drawn in WebGL, themeable. The single DOM exception is a hidden `<input>` used for text entry (mobile keyboards, IME, paste, password managers). |
| Text | Runtime glyph atlas rasterised from any web font via an offscreen canvas. SDF fonts may come later. |
| Language | Plain ES modules with JSDoc types, checked by `tsc --checkJs` (`npm run typecheck`). No build step; the source files are the shipped files. |
| Inputs | Keyboard, mouse/pointer, gamepad and on-screen touch controls (`TouchControls`). |
| Audio | Small WebAudio wrapper: buffers, procedural tones, volume groups; `ChipMusic` plays chiptune songs written as text patterns (pulse, triangle and noise voices through a soft low-pass), scheduled ahead of the audio clock, with cross-fades. |
| Node servers | 22.13+ (for `node:sqlite`). One dependency: `ws`. Identity stays in Go. See "Node servers". |
| Go | 1.23+. Dependencies: `coder/websocket`, `modernc.org/sqlite`, `golang.org/x/crypto`. |
| Licence | MIT. JS library and Go module are versioned together. |

## Repository layout

```
client/            JS library (served at /games/lib/slop/)
  src/core         app scaffold, fixed-step loop, events
  src/gfx          WebGL helpers, 2D batch, 3D renderer, fonts, math
  src/ui           immediate-mode UI, theme, hidden text input, account widget
  src/input        keyboard / pointer / gamepad / touch controls + action bindings
  src/audio        WebAudio wrapper, chiptune sequencer
  src/net          identity, connection, codec, state sync, prediction, rollback
  src/cards        card drawing and the interactive card table
  test/            node --test unit tests
server/            Go game-server library
  auth/            Ed25519 JWT sign/verify
  store/           SQLite open/migrate/KV helpers
  wire/            binary codec + protocol constants
  game/            server, sessions, rooms, RPC, rollback, state sync, input queues, lobby, relay
  rating/          Glicko-2 ratings and leaderboards
  cards/           generic card table: piles, visibility, rules, bots, table rooms
  conformance/     test server that server-js's tests compare with their Node one
server-js/         Node game-server library (same features, see "Node servers")
  src/             server, session, room, rollback, lockstep, predict, lobby, cards, rating, store, auth
  examples/        Jacky-D's server in JavaScript
  test/            conformance tests (Go and Node) and unit tests
identity/          identity service (package) — cmd/identity is the binary
games/<name>/      blockfall, brawlbit, kartwheel, ironvale, thornwood, wildbound, jackyd, muster
  manifest.json
  client/          static game files
  sim/             Go simulation (authoritative) + test vectors
  server/          Go game server (package + main in cmd), or main.js for a Node one
cmd/
  identity/        identity server binary
  <game>/          one server binary per game
  dev/             all-in-one local dev server (identity + games + static)
web/               directory page
deploy/            nginx config, build/deploy/start/stop scripts
docs/              this document, protocol reference
```

The Go code is a single module (`github.com/plainsight/slopframework`) so one
`go build ./...` / `go test ./...` covers everything.

## Identity

```
Browser ──cookie slop_sid──▶ /games/id/api/me        → {id, name, claimed} (creates guest if needed)
        ──POST────────────▶ /games/id/api/token     {aud:"blockfall"} → {token, exp}
        ──POST────────────▶ /games/id/api/claim     {username, hash}
        ──POST────────────▶ /games/id/api/login     {username, hash}
        ──POST────────────▶ /games/id/api/logout
        ──POST────────────▶ /games/id/api/rename    {name}
Game server ──GET─────────▶ /games/id/api/pubkey    → {alg:"EdDSA", key:<base64url>}
```

* The cookie holds a random 256-bit session secret. The database stores only its SHA-256.
  `HttpOnly; Secure (when served over https); SameSite=Lax; Max-Age=400 days`.
* POST endpoints require `Content-Type: application/json` and a same-origin `Origin`
  (CSRF protection).
* Client hash: `PBKDF2-SHA256(password, salt="slop:"+host+":"+lower(username), 200k iters, 32 bytes)`.
  Server: `argon2id(clientHash, random salt, t=2, m=64MiB, p=1)`.
* JWT claims: `sub` (player id), `name`, `aud` (game), `iat`, `exp` (15 min).
  The client sends it in the `hello` message after the socket opens (not in the URL).

## Wire protocol (v1)

Text frames are JSON objects with a `t` field.

| dir | message |
|---|---|
| c→s | `{t:"hello", token, v:1}` |
| s→c | `{t:"welcome", player:{id,name}, server:{name}, time}` |
| c→s | `{t:"rpc", id, m, a}` → s→c `{t:"res", id, ok, r}` / `{t:"res", id, ok:false, err}` |
| c→s | `{t:"msg", e, d}` — a room message |
| s→c | `{t:"evt", e, d}` — a server push event |
| c→s | `{t:"ping", c}` → s→c `{t:"pong", c, s}` (s = server unix ms) |

Binary frames start with an opcode byte. All integers are little-endian.

| op | dir | layout |
|---|---|---|
| `0x01` RELAY | c→s | `op, payload…` |
| `0x01` RELAY | s→c | `op, u8 fromSlot, payload…` |
| `0x10` RB_INPUT | c→s | `op, u32 firstFrame, u8 count, count × u32 input` (redundant window) |
| `0x11` RB_FRAME | s→c | `op, u32 frame, i16 slack, u8 n, n × u32 input` |
| `0x12` RB_HASH | s→c | `op, u32 frame, u32 hash` |
| `0x20` SNAPSHOT | s→c | `op, u32 tick, payload…` |
| `0x21` INPUT | c→s | `op, u32 firstSeq, u8 count, count × varu input` (redundant window) |
| `0x22` INPUT_ACK | s→c | `op, u32 lastAppliedSeq` (sent just before each SNAPSHOT) |
| `0x30` USER | both | `op, u16 type, payload…` |

Built-in RPCs: `room.create {kind, private}`, `room.join {code}`, `room.quick {kind}`,
`room.spectate {id}`, `room.leave`, `room.list {kind}`.
Built-in events: `room.update`, `room.left`, `rb.start`, `rb.end`, `ls.start`, `ls.end`, `ls.desync`.

Lockstep binary ops: `0x40 LS_CMD` (c→s, the rest of the frame is one command), `0x41 LS_TURN` (s→c: u32 turn, u8 n, n × (u8 slot, varuint len, bytes)), `0x42 LS_HASH` (c→s: u32 turn, u32 state hash).

## Networking modes

### RPC
`await client.rpc("leaderboard", {limit:20})`. Server: `srv.HandleRPC(name, fn)`
(runs on the session goroutine) or `room.HandleRPC(name, fn)` (runs on the room
goroutine, so game code never needs locks).

### State sync
The room calls `room.EnableStateSync(everyNTicks, encodeFn)`. Snapshots go to every
member (or only spectators). The client `SnapshotBuffer` keeps a time-ordered buffer
and samples it at `serverNow - interpDelay`, with an adaptive delay based on observed
jitter. Games provide `interpolate(a, b, t)` or use the nearest snapshot.

### Rollback (server-clocked)
The server never waits for a slow client:

1. The room starts a rollback session at frame 0 at a known server time (`rb.start`).
2. Each tick, the server finalises frame `f`. Each slot's input is the input it received
   for `f`; if none arrived, it repeats that slot's previous input. The server broadcasts
   `RB_FRAME` (the canonical inputs) and steps its own authoritative Go simulation.
3. Each `RB_FRAME` also tells the recipient its **slack**: how many frames ahead of `f`
   its newest input was. Clients steer their lead so slack sits around 2.
4. A client runs ahead of the server by ~RTT/2 + slack. It predicts remote inputs by
   repeating the last confirmed one. It keeps a confirmed state (advanced only by
   canonical frames) and re-simulates from it whenever new canonical frames arrive.
5. Every N frames the server sends `RB_HASH` of its state. The client compares it with its
   confirmed state to detect desyncs.
6. A disconnected slot gets the `FORFEIT` bit (1<<31) so every simulation removes
   that player deterministically.

Spectators (`RollbackConfig.Spectators`) receive the same `RB_FRAME`/`RB_HASH`
stream; one who joins mid-match gets the input history so far in `rb.start`
(`history`, run-length encoded) and fast-forwards through it a chunk per frame.
`RollbackSession` takes `inputDelay` (frames): each local input is scheduled
that many frames ahead, which trades a little latency for far fewer rollbacks.

The simulation contract for JS is `{init(params), step(state, inputs, frame), clone(state), hash(state)}`.
Inputs are `u32` bitmasks. Games with analog input pack them into the 32 bits.

### Prediction (state sync + input queue)
For server-authoritative games where each player controls one entity:

1. The room calls `EnableInputQueue(cfg)` and `EnableStateSync(...)`. The client
   numbers one input per 60 Hz tick and streams them (`INPUT`, with a few earlier
   ones repeated for loss) using `InputPredictor.push`, stepping its own entity
   with each input immediately.
2. Each server tick, `NextInput(p)` takes exactly one input per player. When
   none has arrived, the previous one is repeated. When a client gets too far
   ahead, old inputs are skipped. So the server applies the inputs in the
   client's order.
3. Before every snapshot each player gets `INPUT_ACK`: the last input applied.
   On a new snapshot the client resets its entity to the server's copy and
   `replay`s the inputs after the ack. `CorrectionSmoother` turns any
   remaining jump into a decaying visual offset.
4. Everything else in the snapshot is interpolated with `SnapshotBuffer`.

This needs the entity's step function in both Go and JS. It does not need
whole-game determinism: items, other players and collisions stay server-only
and simply arrive in snapshots.

### Lobby
`game.Lobby` (embed it in a room handler) implements lobby → playing →
results → lobby: a host, ready flags (`ready` message), a host `start`, a
countdown once everyone is ready, an optional auto-countdown in public rooms,
and a timed results phase. Its fields are published in the room meta
(`host`, `countdown`). The auto-countdown needs at least two people (and is
cancelled if one leaves), so a player alone in a quick-match room only starts
by readying up.

### Room lists
`room.list` returns every public room (private rooms are never listed) with
its kind, phase, player count, whether it can be joined, and `host`, the
first player's name. On the client, `RoomList` polls it every few seconds
while it is on screen; `drawOpenRooms` draws the joinable lobbies inside a
menu panel ("Sam's game · 2/4 · Join") and `drawRoomList` draws a full list
with Join for open lobbies and Watch for matches in progress. Every game's
main menu shows its open lobbies, so nobody has to type a code to play
together.

### Ratings
`server/rating` is Glicko-2 (checked against Glickman's worked example) with
SQLite storage: `Record(db, entries)` takes placings for any number of players
(pairwise outcomes), and `Leaderboard`/`Profile` read them back.

### Lockstep (command relay)
For simulations too large to snapshot or roll back (hundreds of units). The room
calls `room.StartLockstep(LockstepConfig{TurnEvery, Delay, HashEvery, Params})`.
The server never runs the game: every `TurnEvery` ticks it closes a turn, stamps
the commands received since the last one with that turn number and broadcasts
`LS_TURN` (empty turns too, as the clock). Clients run the shared deterministic
sim (`LockstepSession(client, sim, start)`), stepping turn `t` only once it has
arrived, and aim a little behind the server clock (`rtt/2 + bufferMs`) so they
rarely stall. A command therefore takes effect about one turn plus half an RTT
after it is sent, for both players at once.

* **Determinism**: integers only, no `Math.random`, iteration in id order. Every
  `HashEvery` turns players send `LS_HASH`; the server compares them and
  broadcasts `ls.desync` (games treat the match as unrated).
* **Observers**: the server keeps a compact log of the turns that carried
  commands (varuint turn delta, count, commands). A spectator who joins
  mid-match gets it in `ls.start` and fast-forwards through it with a time
  budget per frame (`catchingUp` is true meanwhile), then follows live turns.
  `logTurns` counts every turn so far; the log itself is empty until someone
  sends a command.
* **Leaving / surrender**: an empty command means "surrender"; the server
  injects one for a player who disconnects, so every client's sim ends the
  match the same way. Clients report the result and the room accepts it once
  the remaining players agree.
* **Dropped players** (`RejoinWindow`): a connection that closes (as opposed
  to an explicit `room.leave`) keeps the player's slot. The server stops
  finalising turns, so every client runs out of turns and freezes on the same
  tick, and broadcasts `ls.pause` {waiting: [{slot, name, state, until}]}.
  While a slot is held, the server's `welcome` carries `rejoin: roomId` for
  that player, and `GameClient` rejoins automatically (after a reconnect or a
  page reload). The rejoined player gets `ls.start` with the log and its old
  slot, fast-forwards, and sends the room message `ls.ready`; then, after a
  short countdown, `ls.resume` {startAt, resumeAt} moves the turn clock so
  turn N+1 follows turn N. If they don't return in time the server injects
  their surrender. A rejoiner that hasn't caught up within `SyncTimeout`
  doesn't hold the others up any longer. Handlers get `OnDrop` / `OnRejoin`
  (optional) instead of `OnLeave` for these.
* `LocalLockstep` runs the same sim offline (CPU games, the menu demo) with
  speed and pause.

### Relay
`room.EnableRelay()` forwards client binary `RELAY` payloads to the other members,
tagged with the sender's slot. For games that need no server logic.

## Node servers (`server-js`)

`server-js` is the Go library ported to Node: same wire protocol, modes,
`Lobby`, card tables, ratings, and database schema (either can open the other's
file). `client/src/net` cannot tell them apart. Everything above applies, with
JS names (`room.startRollback`, `onFrame`) and these differences:

| | Go | Node |
|---|---|---|
| Concurrency | a goroutine per room | every room shares the event loop: no locks, but a slow callback delays all rooms. Keep `onTick`/`onFrame` under about a millisecond, and heavy work out of the process |
| Handler interface | `OnJoin` required, the rest optional interfaces | plain object or class, every method optional |
| Refusing | return an error | `throw new Error('room is for friends')`; the message goes to the client |
| Bugs | recovered, logged, "internal error" | the same for `TypeError`, `ReferenceError`, `RangeError`, `SyntaxError` and thrown non-errors |
| RPCs | answered in order per connection | may be async; later messages don't wait for them. After an `await`, check that the player is still there |
| `onJoin` | | must answer at once (not async) |
| Durations | `time.Duration` | milliseconds |
| Storage | `database/sql` | synchronous `node:sqlite` through `db.prepare(sql)`; `db.tx(fn)` takes a synchronous `fn` |

A whole server, `games/<name>/server/main.js`:

```js
import { GameServer, Lobby, runServer, setupRatings } from '../../../server-js/src/index.js';
import * as sim from '../client/sim.js'; // the client's own simulation

class Match extends Lobby {
  constructor() { super({ minPlayers: 2, autoCountdown: 8000 }); }
  init(room) { super.init(room); room.setTickRate(60); }
  onStart(room) {
    const seed = Math.floor(Math.random() * 2 ** 32);
    this.state = sim.init({ seed });
    room.startRollback({ params: { seed }, hashEvery: 60, hash: () => sim.hash(this.state) });
  }
  onFrame(room, frame, inputs) {
    sim.step(this.state, inputs, frame);
    if (this.state.over) { room.stopRollback({ winner: this.state.winner }); this.finish(room); }
  }
}

runServer({
  name: 'mygame', port: 8210,
  create(config) {
    setupRatings(config.db);
    const srv = new GameServer(config);
    srv.defineRoom('match', 2, () => new Match());
    srv.handleRPC('motd', ({ session }) => `hello ${session.name}`);
    return srv;
  },
});
```

* **Running**: `cmd/dev` finds every `games/*/server/main.js`, starts it on a free
  port and proxies to it; changes need a restart of the dev server, as with Go.
* **Deploying**: `deploy/bundle-node.mjs` copies the server's import graph (and the
  npm packages in it) to `dist/node/<name>/<content hash>/`. The hash is in the
  process's arguments, which is how `start.sh update` knows whether it changed.
  Files read with `fs` at run time are not seen; import them instead.
* **Keeping parity**: `server-js/test/conformance.test.js` drives
  `server/conformance` (Go) and `test/conformance-server.js` (Node) with the
  browser's `GameClient` through the same checks, then compares the shape of what
  each sent. A change to one library belongs in the other, with a check there.

## Blockfall

* 10×24 board (20 visible), 7 piece types, 7-bag randomiser (seeded `mulberry32`),
  wall kicks, hold, 5-piece preview, frame-based DAS/ARR/lock delay. All integer math.
* Versus with 2–8 players. Lines cleared send garbage (1→0, 2→1, 3→2, 4→4, +1 back-to-back,
  combo bonus). Garbage targets rotate through living opponents. Incoming garbage
  cancels outgoing attack first.
* The simulation is implemented in **Go** (`games/blockfall/sim`, authoritative) and **JS**
  (`games/blockfall/client/sim.js`, for prediction). `go test ./games/blockfall/sim -update`
  writes `testdata/vectors.json` (input sequences + per-frame hashes), which the JS
  tests replay.
* Modes used: RPC (lobby, leaderboard, account), rollback (match), state sync
  (spectators), sqlite (ratings via Glicko-2, match history).
* Presentation: 2D boards in front of a procedurally animated 3D environment that
  reacts to play.
* On touch screens `touchlayout.js` lays the match out for a phone: portrait has
  the buttons under the board and opponents in a strip on top; landscape has
  buttons and opponents at both sides. Swipes work everywhere else: drag
  sideways to move a column at a time, tap to rotate, pull down for soft drop,
  flick down for hard drop, flick up to hold.

## Touch controls

`TouchControls` (`client/src/input/touch.js`) turns fingers into input codes
(`Touch:left`), which a game binds next to its keys. The game sets `buttons`
(rectangles with an icon or label) and optionally `swipe` each frame, calls
`update()` before reading the input and `draw(batch)` after its own drawing.
All fingers count, and a finger can slide from one button to the next. Quick
presses queue up. With `tick` set to the simulation's step count, each press and
each gap lasts until the simulation has stepped once, so none is lost when
frames and steps do not line up; without it they last 36 ms. `visible` starts true on devices whose main pointer is a
finger, and follows whatever is used: a touch shows the controls, a key, mouse
click or gamepad hides them.

Panels taller than the screen (a phone on its side) scroll by dragging, with the
wheel, or by moving the keyboard focus; a drag never clicks the button it began on.

## Errors on the page

Every game page loads `lib/slop/boot.js` with a plain `<script>` before its
module. It is written in old-style JS, so it runs even where the game's code
cannot be parsed. It shows startup failures, uncaught errors and the first
error of each kind thrown while drawing a frame in a box on the page, with
the browser's user agent. It also checks up front for WebGL 2, WebSockets
and JS modules, and notes when no frame has been drawn after 15 s. This is
for phones and in-app web views, where there is no console to look at.

## Fullscreen and pointer lock

`app.setFullscreen()` goes fullscreen and, in Chrome/Edge, takes a keyboard
lock so browser shortcuts reach the game. With `createApp({ pointerLock: true })`
(or `setFullscreen(true, { lockPointer: true })`) it also locks the mouse
pointer to the canvas: the system cursor is hidden and held still, so it never
reaches the top edge and Chrome's "exit fullscreen" button never appears.
`input.pointer` then moves by the mouse's movement (`movementX/Y`), kept inside
the canvas, with `pointer.locked` set, and the app draws a cursor there after
the UI (`app.cursor`, by default `drawArrowCursor`, a 2× pixel arrow; set it to
your own `(batch, x, y) => …` or null). If the browser drops the lock (Escape
without a keyboard lock, another window), the next click while fullscreen locks
it again; leaving fullscreen releases it. Edge-of-screen camera panning keeps
working because the virtual pointer stops at the canvas edges. Wildbound turns
it on.

## Pixel toolkit

`PixelView` is an off-screen canvas at a fixed low resolution (e.g. 384×216),
scaled to the screen by a whole number with nearest-neighbour filtering. Its
`Batch2D` draws hard-edged shapes and defaults to the built-in 5×7 bitmap
font (`font: 'pixel'`, sizes in multiples of 8; capitals, digits, punctuation,
arrows and · × — … ’). `pixelTheme` gives the UI
bevelled, hard-shadow widgets; Brawlbit scales that theme to the view's pixel
size so menus and the game share one pixel grid.

## Brawlbit

* 1v1 at 60 fps. Integer fixed-point simulation (1/256 px) mirrored in
  `games/brawlbit/sim` and `client/sim.js`, checked by vectors.
* Three original fighters (Rook, Vex, Mallet) with light and heavy normals in
  standing, crouching and air versions, one special each (Rook: quarter
  circle, Vex: back-forward charge, Mallet: half circle), and a rising
  uppercut on a down-up charge that is invulnerable at startup. No
  dragon-punch motions: they are unreliable on a keyboard. Also buffering, hitstop,
  high/low/overhead blocking, combo damage scaling, best of three rounds.
* Rollback with input delay 2, spectators with catch-up, ratings. Offline:
  versus CPU (three levels), local versus and training (dummy modes, hitboxes,
  frame data).
* Fighters are drawn procedurally from pose tables at the view resolution.

## Kartwheel

* Up to six karts. Bots fill empty slots and take over the kart of anyone who
  leaves. Three laps of a Catmull-Rom track with kerbs, barriers, boost pads
  and item boxes.
* Kart physics (`games/kartwheel/sim`, mirrored in `client/sim.js`) uses only
  + − × ÷ and √: steering rotates the heading with a polynomial instead of
  sin/cos, so Go and JS agree bit for bit and prediction replays exactly.
* Server-only: items (turbo, oil slick, bouncer, with odds weighted by place),
  kart contact, placings, bots, ratings (with two or more people).
* Client: `MeshBuilder` geometry, chase camera, predicted own kart, interpolated
  others, offline time trial.

## Ironvale

* Modes: 1v1 (room kind `match`), 2v2 (`team`) and free-for-all for 3–4
  players (`ffa`). Two players get a point-symmetric 64×64 map; three or four
  get an 80×80 map that mirrors one quadrant across both axes, a base in each
  corner. Maps are generated from the seed (rock blobs, ore fields, flux vents,
  expansion sites). 20 sim ticks/s, one lockstep turn per 2 ticks.
* Teams are sim params (`teams[slot]`; FFA puts everyone on their own team).
  2v2 teammates start on the same side. Allies can't hit each other and share
  vision. A player with no buildings left, or who surrenders, is eliminated and
  their remaining units and buildings are destroyed; the match ends when one
  team is left. Placings: the winning team first, then by when each team was
  knocked out.
* The sim (`games/ironvale/client/sim.js`) is integer-only: positions in 1/256
  tiles, `Math.trunc` division, integer square roots, no trigonometry. Movement
  uses cached Dijkstra flow fields per goal plus a spatial hash for separation.
* Races: **Forge** (armoured; the Rigger stays until a building is done, and
  another can resume it) and **Bloom** (regenerates; the Grub morphs into the
  building). Each has a worker, a basic unit, a raider, a siege unit and a
  flyer. Base infantry kill each other in about 12 s in a mirror fight
  (checked by a test).
* Two resources: ore (from nodes) and flux (from an extractor built on a vent),
  carried back to a main building. Supply comes from main buildings and
  depots/pods.
* Fog of war is client-side only (the full state is on every client, as in any
  lockstep game), with explored terrain and remembered buildings.
* Presentation is 2:1 isometric over the top-down sim grid (`render.js`). The
  ground plane (terrain, footprints, fog, shadows, selection rings, order marks)
  is drawn in flat tile space through `Batch2D.setTransform`; walls use the same
  trick with a vertical axis. Upright things (cliffs, crystals, buildings, units)
  are sorted back to front by ground depth. Units are pixel-art creature sprites
  painted in code at load time (`sprites.js`: one sheet per team colour, two
  facings mirrored to four, idle/walk/attack frames);
  `node games/ironvale/tools/sprites.mjs <dir>` exports the sheets as PNG.
  Picking projects back to the ground, with units and buildings hit-tested by
  their upright screen shapes.
* Commands are small binary messages (`cmd.js`); the server validates only
  their size. The CPU (`ai.js`) issues the same commands as a player.
* A player whose connection drops has 60 s to come back (reconnect or reload
  the page); the match pauses for everyone meanwhile, and the client blocks
  orders while paused.
* Server: lobby with race (and, in 2v2, team) picks, `StartLockstep` with a
  random seed. The server never decides who won: every client reports
  `{winner, places}` from its own sim, and the room accepts it once all
  remaining players agree (disagreement means "disputed", unrated). Ratings
  are Glicko-2 by placing; in 2v2 teammates are not rated against each other
  (`rating.Entry.Team`). All modes share one leaderboard.

## Thornwood

* A 3v3 lane battler (room kinds `duel` 1v1, `team2` 2v2, `team3` 3v3). Every
  match has six heroes: bots take any place without a person. Bots run inside
  the deterministic sim (`botThink` every 4 ticks), so they behave the same
  on every client and need no extra network traffic. A player who leaves hands
  their hero to a bot, and a team with no people left loses.
* The map is fixed and point-symmetric (96×96 tiles, `map.js`): three lanes,
  a river on the diagonal, five towers per lane, a core and a fountain (the
  shop) per side, and neutral camps (spiders, gnomes, mushroom folk, and a
  moss dragon on each side of the river). Towers are protected while the
  previous tier stands; the core opens once any of the team's tier-5 towers falls.
* The sim (`sim.js`) is integer-only like Ironvale's, in 1/128 tiles at 20
  ticks/s. Heroes path with A* (8 directions, string-pulled); creeps follow
  their lane's waypoints. Data (heroes, abilities, items, creeps, neutrals) is
  in `defs.js`. Abilities are built from a few kinds (nuke, line shot, area,
  nova, blink, dash, charge, buff, heal, shield, lingering zone), so a new
  hero is mostly data.
* Every hero has one skill shot (`A.LINE`): it flies straight towards the
  aimed point and, by its `hit` field, pierces every enemy in its path or acts
  on the first one it meets: `pull` (drags it to the caster), `blast` (bursts
  over an area), `sleep` (a stun), `knock` (hurls it further along) or `jump`
  (the caster steps to it). Pulls and knock-backs are forced movement
  (`e.knock`) that slides along trees and stuns until the unit lands. With the
  cursor on an enemy, the client aims at its feet.
* Items: 10 basic items and 6 recipes made from them. Buying a recipe uses
  the parts the hero carries and buys the missing ones; selling returns half.
* Models (`models.js`): built on the library rig (`client/src/gfx/rig.js`,
  shared with Muster): one `Model` base class holds a list of parts
  (low-poly primitives on bones) and draws them as instances through
  a `PartBatch` and `Renderer3D`. `Humanoid` adds the shared rig and walk, attack, cast and
  death poses; each hero, creep and neutral is a subclass that only dresses
  the rig (`dress()`), with optional pose tweaks (`extraPose`). Spiders and
  the dragon are their own `Model` subclasses.
* Rendering (`render.js`): an orthographic camera at a 48° pitch, rotated so
  each team's base is at the bottom of the screen. Terrain (`terrain.js`) is a
  faceted height field for the renderer only: the river bed sinks under a
  translucent water sheet (units wade in it), the forest rolls into low hills
  that rise with distance from open ground, and lanes and bases stay level. The
  sim stays flat 2D, so pathing is unchanged. Ground picking ray-marches the
  height field. The sun casts shadows (`Renderer3D.enableShadows`: one depth
  map fitted around the visible ground each frame, texel-snapped, 3×3 PCF;
  `strength` and `blur` options lighten and widen it);
  it stays over the camera's left shoulder for both teams.
  Trees and decor are instanced and culled per frame, and trees between
  the camera and the player's hero are cut down to stumps. Fog of war is a mesh
  whose vertex alphas are rewritten each frame (`Mesh.updateColors`). Picking
  uses `Camera.ray`, and HUD bars use `Camera.project`.
* Server: the same lockstep relay and report-agreement as Ironvale, with hero
  and team picks in the lobby. Ratings by team, only when both teams have a person.
* Tutorial (`tutorial.js`): an offline match as Ashfeather with 14 steps
  (shop, learning an ability, moving, camera, last hits, the skill shot,
  towers, levels, enemy heroes, jungle, items, map). Each step is a tooltip
  panel pointing at a HUD element (rectangles the HUD records by name in
  `g.anchors`) or at a spot in the world (a light beam in the scene, or an arrow
  at the screen edge when it is off-screen), and finishes when its condition
  holds; reading steps pause the game. The sim's `params.tutorial` puts the
  enemy team in `s.passive` (their bots stay home) until the "Enemy heroes"
  step releases them. One-off tips (low health, death, tower aggro, unspent
  gold, ultimate ready) keep coming afterwards.
* Spectating: online by room code ("Watch") or from the match list, or offline
  (Watch Bots: six bots, with pause and 1–8× speed). Spectators follow a hero
  (1–6 or click the top bar), use the auto camera (D: the nearest hero fight),
  or roam freely (F); V switches vision between both teams and either one. The
  followed hero's panel is shown read-only, and Tab shows the scoreboard.

## Wildbound

* Co-op only: room kind `coop`, 1–4 people against the Finest Four, who field
  one CPU tamer per player (Vesper, Morwen, Corvin, Ignatius, in that order).
  They play by the same rules and AI as everyone else and start as weak as the
  players: a first-stage critter at level 2 (`RIVALS` in `defs.js`; only Hard
  gives them a second-stage one). Their edge grows over the match: their gold
  and xp rates (`cpuGold`, `cpuXp`, % of a player's) rise linearly from a start
  value to an end value over `CPU_RAMP` (25) minutes — Relaxed 60→85, Normal
  85→120, Hard 100→145 (`cpuRate` in the sim). The lobby picks a starter
  (`starter`) and an outfit (`look`, 0–15 = template × 4 + palette); the host
  picks the difficulty (the CPU curve and how often CPU tamers think).
  `StartLockstep` params are `{seed, starterPicks, looks, difficulty}`; a
  `size` param (tamers per side) fills team 0 with bots for bot-only matches.
  Results use the same report agreement as the other lockstep games; there are
  no ratings.
* Map (`map.js`): two lanes between the bases, each with two academies and a
  Beacon (the core) behind them, a Lodge per base, neutral waystations (smaller
  Lodges), four gyms, a shrine, and groves of long grass where wild critters
  spawn. Rarity rises with distance from the lanes.
* Lane trainers (`K_TRAINER`): each side has a fixed roster, six per lane, half
  living in each of the lane's academies. At every wave call (30 s) the rested
  ones step out and throw out a Plain critter (Pipkit or Burrowl) at the lane
  level (`LANE_LEVEL`: 2 + ¾ per minute) with boosted stats (`LANE_STATS`:
  135% health, 125% attack, 120% defence), then follow a little behind it. They cannot be attacked. When their
  critter is knocked out they walk home: to their own academy if it stands,
  else the nearest academy of their side still standing, else the Beacon, and
  rest there (6 s) before the next call. Losing front academies therefore
  lengthens the walk and thins the lane, without ever creating or removing
  trainers. Only critters ever deal damage: academies, Beacons and base
  Lodges do not attack (`TOWERS_ATTACK` in `defs.js`), so they are pure
  health pools (academies 3600/5000, Beacon 10000). Fights are slow: all
  critter damage is scaled by `DMG_PCT` (31%), so a 1v1 between two weak
  critters lasts about 20 s; basic attacks come at most every 1.2 s, move
  ranges are 70% of their listed values (`MOVE_RANGE_PCT`), basic attack
  range is 1 tile melee and 3.2 tiles ranged, and wild critters chase only
  5 tiles from home (7 for legends).
  Lane critters gain a level for each enemy academy their side has taken, and
  from minute 40 (overtime) Beacons
  take 50% more damage, so a match where both sides have lost every academy
  still ends.
* Sim (`sim.js`): integer-only, 1/128 tiles, 20 ticks/s, like Thornwood. Each
  Tamer owns up to three party critters plus storage at a Lodge. A party
  critter is either in its Orb (carried) or out; out, it follows its Tamer and
  fights on its own (`auto`), or obeys an attack target and a queue of moves.
  Critters gain xp from fights (`xpToNext(L) = 80 + 70·L`) and learn up to four
  moves from their species list. Damage uses the move's element against the
  target's: ×2, ×½ or ×1 (`defs.js` has the chart). A wild critter below 40%
  health (`CATCH_HP`) can be caught, or at any health up to level 2
  (`CATCH_ANY_LEVEL`); the chance depends on its health, rarity, the Orb
  (Lure, Silver, Gold, Star) and status, plus a low-level bonus
  (`CATCH_LOW_LEVEL`: +60% at level 1, +40% at 2, +20% at 3, +10% at 4), so a
  full-health level-1 critter is a 60% catch with a Lure Orb. A critter that
  faints stays down in its orb until its tamer reaches the base (the base Lodge
  or its healing machine wakes it) or uses a Revive; waystations only heal the
  conscious. Bots head home when half their party is down. Orbs are expensive
  (Lure 800, Silver 1400, Gold 2400, Star 4200 gold): tamers start with none,
  and a Lure Orb costs what an average player has about four minutes in
  (300 starting gold plus ~500 earned). There is no other limit. A throw uses
  the orb up whether the catch holds, the critter breaks free or the orb
  misses. Common (rarity 0) wild critters in the outer groves start at level 1
  with reduced stats (`WILD_STATS`: 58% health, 52% attack, 80% defence), so a
  starter beats about three of them before it needs healing. A critter
  resting in its orb heals from empty to full in `ORB_REGEN` (60) seconds. Gyms hold a leader and their
  team; beating them grants a badge (passive bonuses for the whole team).
* Art (`art.js`, painted in code at load): 30 critters, each also painted from
  behind (the same painter with faces, bellies and muzzles left out: `eye` and
  `px` do nothing, parts marked `face` are skipped, and belly colours are
  swapped for the body colour). People share one painter (`person`) driven by
  a description (hat, hair, top, legs, cape, collar...): frames 0–3 are
  standing, two walking steps and a throw (an orb raised overhead), 4–7 the
  same from behind. Looks: 4 player templates × 4 palettes, the Finest Four
  (dark, caped, drawn 20% larger), 4 gym leaders, cadets (cap and shorts) and
  Finest heirs (blazer and bow tie).
* Rendering (`render.js`): the Thornwood terrain and parts code, an
  orthographic camera from the players' base, and all characters as billboards
  through `SpriteBatch3D` (`client/src/gfx/sprites3d.js`), drawn with
  `Renderer3D.drawSprites` (alpha-tested, so they also cast shadows). Facing
  comes from movement on screen (or the target): left/right mirrors the
  sprite, up the screen shows its back. The throw frame plays when a tamer or
  trainer sends a critter out, recalls one or throws an Orb. Squash, hop and
  lunge give the sprites motion. Academies are schoolhouses with a gable roof
  and a belfry in the team colour. Long grass is instanced tufts that sway and
  part around units. The ground is textured from a strip of 16×16 pixel tiles
  (`groundTexture` in `terrain.js`: specked grass, tufts, long-grass blades,
  pebbly dirt, flagstones, mossy forest floor, sand, blossoms), one tile per
  cell, multiplied over the vertex colours. Shadows are soft and light
  (`enableShadows` with `strength` 0.7 and a wider `blur`).
* Music (`music.js`, played by the library's `ChipMusic`): three short
  original loops — roaming (C major), long grass (A minor, sparse) and battle
  (E minor, quicker) — chosen each frame from the player's tamer: a fight
  involving it or its party in the last two seconds holds the battle tune for
  six more, standing in long grass picks the grass tune. Songs cross-fade;
  M toggles music, and the main and pause menus have Music and Sound volume
  sliders (the library's `music` and `sfx` volume groups), saved locally.
* Healing centre: the base Lodge is a brick-and-mint building with a flat,
  diamond-tiled roof and a healing machine outside. A tamer who walks within
  `HEAL_RANGE` of it has every critter in its orbs healed to full, fainted
  ones too (`healingMachine` in the sim; bots use it the same way). The
  `healed` event plays the machine's animation (one orb drops into the tray
  per critter, then they flash) and, for your own tamer, a bell chime.
* Academies (no longer attacking) heal friendly critters within
  `ACADEMY.healRange` (5 tiles) by `ACADEMY.heal` (3%) of their health each
  second, and each has a resident leader whose guard critter (`GUARD` in
  `defs.js`, role `R_GUARD`: a second-stage species per academy, lane level
  + 4) stands on the lane side of the academy, engages enemies within 5
  tiles, chases up to 6 and returns 60 s after being knocked out, until the
  academy falls. It stops a lone wave or tamer from overrunning an academy.
* Towns and gyms: four buildings stand around each base (`TOWN` in
  `map.js`, 3×3 tiles each, blocked in the map like other buildings, so the
  sim and every client agree). Each viewer sees their own base as a village
  of cottages with striped gable roofs and the enemy base as a city of
  three-storey brick blocks with crosshatch roofs; spectators see team 0's
  base as the village. The Grove Gym is a six-storey pagoda (gold stepped
  eaves, cream storeys with dotted panels, a spire of diamonds); the other
  gyms keep the hall.
* Command range: a tamer gives moves and attack/move orders only to party
  critters within `COMMAND_RANGE` (10 tiles); the sim ignores the rest (heel
  still works from anywhere), and the HUD greys them out as "too far".
* Interface: the library's `pixelTheme` and pixel font throughout (menus,
  lobby, HUD). In a match the HUD is small: a top bar (time, KOs, academies,
  badges), the minimap, and three party cards at the bottom centre, each with
  an orb icon that is shut while the critter is inside and open while it is
  out. Clicking a card opens its command menu (four moves with cooldowns,
  Recall, Auto, Heel) when the critter is near; a shut orb lets you click the
  ground to send it out; an empty card starts orb-throw mode, which only
  accepts wild critters. The bag sits beside the cards; the shop appears
  only beside a Lodge (with storage at the healing centre); a small card by
  the cursor describes whatever it is over.
* Controls: right-click walks or orders the selected critters to attack;
  click a card or press 1–3 for its menu, Q/W/E/R queue moves, F sends out at
  the cursor or recalls, 4–9 use bag items, B hides the shop, Tab scoreboard,
  M music. Spectating bot matches works like Thornwood's.

## Card table (`server/cards`, `client/src/cards`)

A generic shared table for card games. The server owns everything; each
player is sent only what they may see.

* **Model.** A `Table` has seats and piles. A pile has an owner seat (or -1,
  shared), a position and rotation in table units (a 1000-unit square, seat 0
  at the bottom, the other seats spread evenly around it), a layout (`stack`,
  `fan`, `row`) and a visibility: `FaceDown` (a deck), `FaceUp` (a discard
  pile) or `OwnerOnly` (a hand). Rules place piles in seat-local coordinates
  with `AddSeatPile`, so one layout works for any number of seats. Card IDs
  are numbered in a random order after the deal, so an ID says nothing about
  a face.
* **Rules.** `cards.Rules` is `Setup`, `CanTake(seat, pile)`,
  `CanDrop(seat, card, from, to)` and `Dropped` (call `t.Win` to end the game);
  `BotRules.BotPlan` lets bots play. A refused drop puts the card back where it
  came from.
* **Views.** `Table.ViewFor(seat)` filters faces: hidden cards are sent with
  rank 0 and no ID, a carried card is shown only to its carrier, and stack
  piles send a count plus the top few cards (`Pile.Show`). Each pile carries
  `t` (you may take from it now) and `d` (your carried card may be dropped
  here), so clients can highlight targets without knowing the rules. A view
  also lists the drops since the last one (for animation) and `ack`, the
  number of your actions the server has processed.
* **Room.** `cards.NewRoom(Config)` is a `game.RoomHandler` with `Lobby`,
  bots that fill the table (they move their cursor to the pile, pick up,
  carry and drop at human-like speed) and a seat handed to a bot when its
  player leaves. Messages: `cur {x, y}`, `take {p}`, `drop {p}`. The room
  sends `table` (your view) whenever the table changes, immediately after a
  take or drop, and `cur` (the cursors that moved) at its 30 Hz tick.
* **Client.** `CardTable` rotates the table so your seat is at the bottom,
  streams your cursor at 30 Hz, and predicts: pressing on a pile with `t`
  picks the card up at once (its face appears when the server answers), and
  letting go drops it on the nearest pile with `d` within a magnet radius,
  or sends it home (also when the pile it came from is the nearer one). The card flies there straight away; the server's answer
  (matched by `ack` and the reported drop) confirms it or sends it back.
  Other players' cursors glide towards their latest position (exponential
  smoothing), and their carried card hangs under the cursor, tilting with
  its speed. A quick click picks a card up and keeps it on the cursor until
  the next click. `drawCard` draws procedural faces and backs at any
  rotation, with text rasterised at the on-screen size.

## Jacky-D

Up to eight people; bots fill the table only up to four (`BotSeats`), so a
small game stays small. `Layout` places each seat's deck and pile inside its
wedge of the table: from seven seats on they stand further out, and at eight
closer together. Each seat has a shuffled 52-card deck
(face down) and a pile (face up). You may only take from your own deck and
drop on your own pile; the first jack of diamonds dropped on a pile wins.
Each deck holds one, so the game always ends — on average after ten or so
cards from the luckiest seat. Bots pause 0.35–0.75 s between cards.

## Muster

An economy-and-army game played with a deck of orders, on lockstep
(`games/muster`; JS sim in `client/sim.js`, data in `defs.js` and `cards.js`,
CPU in `ai.js`, the polygonal world in `world.js`, the display layer in
`display.js`, models in `models.js`, drawing in `render.js`, the table and
menus in `main.js`).

**The fiction.** Three races fight over flux on a mining world cracked open to
its magma: the Meridian Combine (a cartel in hard-suits), the Mycel Bloom (an
engineered fungus that walks) and the Lattice (machine minds in ceramic
shells). The sim keeps plain names for its counts; on screen they are assault,
gunners and striders (melee, ranged, cavalry), turrets (garrison), harvesters
(workers), hubs (bases), fabricators (production buildings), foundries
(barracks), silos (stores) and flux (resources). Card ids are plain too, and
the names on the cards can differ (`volley` is Barrage, `levy` Drop Pods). The
rest of this section uses the sim's names.

**Two layers.** The logic layer is numbers only: per region and per side, the
workers, production buildings, barracks, stores, army by type (melee, ranged,
cavalry) and garrison; per side the bank, tech level, stance and deck. It is
deterministic integer math with a seeded RNG, stepped by the lockstep
framework, and its map is a graph (axial hex coordinates give each region its
neighbours). The display layer (client only) deduces a consistent picture from
those numbers and plays each round out over time: where the hall, buildings
and stores of a region stand, one figure per unit (capped; badges give the
real counts), each type in its place (melee in front, ranged behind, cavalry
on the flank, facing the enemy on a contested region), workers commuting
between hall and crystals, figures walking navmesh paths when a stack moves,
striking, shooting and falling when the logic says they fought. Nothing in the
display feeds back into the sim.

**The world** (`world.js`, display only, seeded by the map). Region centres
are the lattice points jittered (mirrored for symmetry); the regions are their
Voronoi cells, with two rings of off-map cells that drop over cliffs to the magma.
The ground is a Delaunay triangulation (`delaunay` in the library) of points
sampled over the map, along every region border and around obstacles (hall
and building pads, crystals, trees, boulders); each triangle knows its region
and kind (ground, road, pad, obstacle, off-map). The walkable triangles form a
`NavMesh` (library: A* over triangles, funnel, line-of-sight smoothing) that
every figure walks. Heights come from a little noise per region kind, with the
pads flattened. The drawn ground splits each triangle in four at its edge
middles, nudged up or down off the roads (`edgeY`; `heightAt` follows the split
surface, the navmesh stays coarse). `render.js` draws it with `Renderer3D` and shadows: the ground
mesh flat-shaded and coloured by kind (region borders darker), its vertex
colours redrawn for the viewer's fog (dim out of sight, dark where never seen,
lit in a side's colour round its base). The atmosphere is cheap: a dim cold key
light, a warm bounce from below, distance fog that starts where the camera's
framing ends, and light pools baked into the ground's colours from beacons
along the roads, flux and the magma; units, mounts, buildings, crystals and
scenery are low-poly rig models (`models.js`, on the library `Model` /
`Humanoid` / `PartBatch`, with its `detail` option: chamfered boxes, rounder
balls, bevelled cylinders, about 3× the triangles), one look per race. Card art is the same models,
rendered once into a texture (`Portraits`). The camera is a perspective view
framed on the regions where you have something (and the fights you see), eased
there at the start of each phase; drag, WASD and the wheel move it, C frames it
again. A drag holds the ground point under the pointer. The view is turned so
your side is at the bottom, so panning and its limits (`View.pan`, `drag`,
`clamp`) work along the screen's axes, never the world's.

**The round on screen.** The logic resolves a round in one tick, and records a
timeline (`s.show`): the cards (1 s), the march (2.5 s, 3.5 s with a forced
march), the fights (4 s, +1.5 s per extra fight, at most 8; +1.5 s of razing)
and the economy (1.5 s), clamped to 2.5–15 s. A quiet round of mining and
building flashes by in 2.5 s; a round of battles takes longer. The resolve
phase lasts exactly that long, so the display can schedule each part: what a
part changes (buildings, crystals, workers, new units) is still shown as it
was until it plays.

**The table** (`main.js`). Your hand of 5 is fanned along the bottom, large;
the card under the pointer rises to be read. Drag a card up into the play zone
in the middle (or click it, or press 1–9) to play it; drag it back down or
click it to take it back; Undo (Backspace) takes back the last; End turn
(Enter) commits. The deck, draw and discard piles stand on the right: click
one to look through it (the whole deck says where each card is; the draw pile
is shown sorted, its order hidden). The turn timer runs a minute and ends as
soon as both sides are ready; the bar shows whether the enemy is. While the
round plays, the zone shows what you played face up and how many cards the
enemy played face down, and a bar shows the timeline's parts.

**Map.** A dozen or so regions per map, mirror-symmetric through the centre
(`MAPS` in `defs.js`; `buildMap` gives neighbours, distances and next hops).
Kinds: main (140 resources, 6 worker slots), resource (70, 4), rich (90, 5),
plain and forest (none). Each side starts with a base on its main: a
production building, a barracks, 3 workers and 6 resources.

**Round.** A planning phase (60 s, or until both are ready) then a resolve
phase of 2.5–15 s that the display animates (above). The whole logic
tick runs at the start of the resolve phase: cards (alternately, one per
side; the side that goes first swaps each round) → movement → combat →
win check → economy → building and production → vision. A card is checked
when it resolves (`planCheck` runs the same checks for the client preview and
the CPU). Each commander sends one
`COMMIT`: the ordered hand indexes.

**Economy.** The economy is the only thing that spends. Each worker on a
base hex mines 1 a round (up to the hex's slots, until it runs dry). Each
round it first builds toward its targets — production buildings (3 each) and
barracks (5), in turn, while it can pay; a production building goes on a
base with room (6 building slots a hex), else it founds a new base on the
nearest free resource hex; a building that is razed is rebuilt the same way.
Then production runs round robin over a side's buildings (the start of the
list rotates each round): a production building makes a worker (1) if its
hex has a free slot; a barracks makes an army unit (2), taking turns over
the types its tech allows (ranged at tech 1, cavalry at 2). The bank holds
10, plus 5 per store; past that, a store (1) is built automatically.

**Cards cost nothing.** Each one gives you something now or changes a
behaviour, and a base card can always be played. Stances set what the whole
army does every round until replaced: Advance (the nearest hex where you know
enemy army stands, else enemy buildings), Retreat (home), Harass (the nearest
known enemy workers, then buildings), Regroup (the hex nearest the army's
average position); the stance you already have is a forced march (two hexes
this round). Expand and Amass raise the economy's production-building and
barracks targets (built as above). Fortify adds garrison units to the main
(they never move). Tech raises the level (at the top: 2 cavalry instead).
Scout (a runner reveals every hex on the way to the enemy main until it meets
army), Watchers (a hidden lookout on the unseen hex nearest the enemy, lost
when enemy army walks in; with nothing unseen, a scout). Tactics for this
round's fights (Volley, Charge, Shield Wall) need the right units on the
field, and are the only cards that can fizzle. Multitask gives actions. Two
race cards each (Levy and Bastion; Swarm and Burrow; Foresight and Conjure).
2 actions a round; cards marked no-action take none. Hand of 5 drawn each
round from a 15-card deck built before the match (at most 3 copies;
ready-made decks per race).

**Movement and combat.** Every stack moves one hex a round toward its
stance's goal; two stacks swapping hexes on the same road meet and the bigger
goes on. Where both sides have forces on a hex they fight once a round:
hard counters first, simultaneously (melee beats cavalry, cavalry beats
ranged, ranged beats melee; each unit kills 2 of the type it beats, 3 with
Charge), then the rest trade — each side loses half the other's remaining
count, rounded up, from its biggest type first and its garrison last. A side
with no forces left on a hex where the other has army is razed: workers,
then buildings, then the base itself. A side whose main holds enemy army
and nothing of its own, or that has no bases left, loses. After 40 rounds
the side with more value on the field wins.

**Fog of war.** A side sees hexes where it has anything, and their
neighbours; elsewhere it keeps intel — what it last saw there, and when. The
CPU plans from the same view a human has. Burrow hides an army from the
enemy's eyes for a round; Foresight reveals the whole map.

**Server.** A duel room with the lobby helper: a race message, a deck message
(up to 15 card indexes; the sim falls back to the race's ready-made deck when
it is not legal), ready-up (alone means vs the CPU), and both clients' result
reports, compared.

## Phase 2+ (not in the first slice)
WebRTC DataChannel transport · SDF fonts · reconnect into a running
rollback or state-sync match (lockstep matches support it) · persistent (non-match)
rooms · per-game cookie isolation if untrusted games are ever hosted.
