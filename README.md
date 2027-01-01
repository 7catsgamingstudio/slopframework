# slopframework

A small foundation for browser games that need graphics and multiplayer without a framework's weight:

- **Client library** (`client/src`, plain ES modules + JSDoc, no build step): raw WebGL 2D batcher and instanced 3D renderer (with a `MeshBuilder` for low-poly geometry, perspective or orthographic cameras, ray picking and screen projection, and shadow mapping for the sun, camera-facing pixel-art sprite billboards that cast shadows, a low-poly rig (`Model`, `Humanoid`, `PartBatch`: primitive parts on animated bones, drawn instanced), and a Delaunay triangulation with a triangle `NavMesh` for A* paths smoothed by a funnel), runtime font atlas, a pixel-art toolkit (`PixelView` low-res canvas, built-in bitmap font, chunky `pixelTheme`), immediate-mode WebGL UI (menus, text fields, keyboard/gamepad navigation), input bindings (with `input.capture` to keep browser shortcuts such as Ctrl+1–9 away from the game, and fullscreen with a keyboard lock and an optional pointer lock that draws the cursor in-game, so the browser's exit-fullscreen button never pops up), a generic multiplayer **card table** (`client/src/cards` + `server/cards`: procedural playing cards, piles with per-player visibility, drag and drop with prediction, everyone's cursor and carried card synced in real time, bots), WebAudio (with `ChipMusic`, a small chiptune sequencer for songs written as text patterns, cross-fading between them), and networking: **RPC**, **relay**, **state sync** (snapshot interpolation, plus client-side prediction with `InputPredictor`), **rollback** (server-clocked, deterministic, with input delay and spectators) and **lockstep** (`LockstepSession`: the server only relays timestamped commands; observers who join mid-match fast-forward through the command log; a dropped player's slot is held while the match pauses, and they rejoin by fast-forwarding).
- **Go game-server library** (`server/game`): actor-model match rooms over WebSockets with the same modes, a reusable `Lobby` (host, ready-up, countdowns, results; a lone player starts by readying up) with live public room lists (`RoomList`, shown on every game's menu), per-player input queues for predicted games, a lockstep command relay with desync detection, Glicko-2 ratings and leaderboards (`server/rating`), and per-game SQLite storage (`server/store`, pure Go).
- **Node game-server library** (`server-js`): the same features for servers written in JavaScript: rooms, all networking modes, `Lobby`, card tables, ratings and storage, speaking the same protocol to the same client library. One test suite runs against both libraries. A Node server can import its game's client-side sim directly instead of keeping a second copy in Go.
- **Identity server** (`identity`, `cmd/identity`): a long-lived guest cookie gives every visitor an id and a name; players can optionally claim the account with a username and password. Game servers trust short-lived Ed25519 JWTs.
- **Eight games** that exercise the library. The first three keep their simulation in both Go (authoritative) and JS (client), kept identical by cross-language test vectors; the lockstep games (Ironvale, Thornwood, Wildbound, Muster) have a JS-only sim, because their servers never run it:
  - **Blockfall** (`games/blockfall`): 1–8 player falling-block versus with garbage, solo mode, spectating and ratings. Touch controls (buttons and swipes) on phones. Rollback.
  - **Brawlbit** (`games/brawlbit`): a 1v1 pixel-art fighting game at 60 fps with rollback netcode, three original fighters, specials, combos, a CPU opponent, local versus, training mode and chunky pixel menus.
  - **Kartwheel** (`games/kartwheel`): low-poly 3D kart racing for up to six, with bots, drifting, items and boost pads. Server-authoritative state sync with client-side prediction.
  - **Ironvale** (`games/ironvale`): a real-time strategy game for 1v1, 2v2 or free-for-all (3–4 players on a four-corner map). Two races (Forge and Bloom), five units each, ore and flux, building and gathering, fog of war shared with allies, CPU opponents and allies, and mid-match observers. Isometric view with pixel-art creature sprites painted in code. Deterministic lockstep; the server only relays commands.
  - **Thornwood** (`games/thornwood`): a 3v3 lane battler in a low-poly 3D forest with rolling hills, a sunken river and real-time shadows, seen from an isometric camera. Six heroes with four abilities each (every hero has one skill shot with its own effect: pull, pierce, blast, sleep, knock-back or jump), melee and ranged creep waves, three lanes with five towers each, a 16-item shop (10 basic items, 6 combined recipes, 4 slots per hero), and neutral camps of spiders, gnomes, mushroom folk and a moss dragon. Bots fill any empty place, online or offline. A guided tutorial teaches the basics with tooltips, and spectators can watch online matches or bot games with follow, auto and free cameras. Lockstep, like Ironvale.
  - **Wildbound** (`games/wildbound`): a co-op creature-catching lane battler for 1–4 players on a two-lane map; one of the Finest Four, a dark CPU rival who starts as weak as you but grows stronger as the match goes on, rises for each player. Each Tamer carries up to three critters (30 species, 9 elements with type advantages, 4 moves each, levelling from fights) that they throw out and recall at will, order to attack, and queue moves for. Lane waves are young academy trainers with Plain critters: when their critter is knocked out they walk back to their academy (or the nearest one still standing) and rest before marching again. Wild critters roam the long grass of the groves, rarer ones deeper in; weaken one and throw an Orb to catch it — Orbs are expensive (the cheapest costs about four minutes of earnings) and lost if the catch fails. Academies heal friendly critters nearby, and each has a resident leader whose strong critter guards it. Lodges sell Orbs and potions; the healing centre at base heals every critter in its orb when you walk up to its machine; and four neutral gyms (one a tall pagoda) award badges with passive bonuses. Your base is a village of cottages; the enemy's is a city of tall blocks. Simple 3D world with every character a pixel-art billboard sprite (`SpriteBatch3D`) seen from the front or back, with a throw pose; players pick one of four outfits in four colours. Chiptune music changes between roaming, long grass and battle. A small pixel-style HUD: three party cards whose orbs show who is out, with a command menu for critters near you. A match takes about 30 minutes. Lockstep.
  - **Jacky-D** (`games/jackyd`): a frantic card race for 1–8 players at one table. Everyone has their own shuffled deck; drag cards off the top onto your pile as fast as you can, and the first to lay down the jack of diamonds wins. You see everyone's cursor and the cards they carry, smoothly, in real time, but not the faces until they land. Bots fill the table up to four. Built on the generic card table.
  - **Muster** (`games/muster`): an economy-and-army game played with a deck of orders, 1v1 or against the CPU on the magma-ringed badlands of a dying mining world, drawn in dark sci-fi low-poly 3D (a Delaunay-triangulated world whose figures walk a navmesh), at a card-game table: a big fanned hand, drag cards into the play zone (with undo), look through your deck, draw and discard piles, a one-minute turn timer, and rounds that play out in at most 15 seconds (quiet ones flash by). The simulation is numbers per region (harvesters, fabricators, foundries, silos, assault/gunners/striders and turrets); a separate display layer draws a consistent picture of them. The economy runs itself: harvesters cut flux, fabricators make harvesters and foundries make army units in round-robin order. Cards cost nothing: they set your army's stance until replaced (Advance, Retreat, Harass, Regroup) or grow the economy (Expand and Amass raise targets the economy builds toward and pays for itself; Fortify; Tech), scout, or add tactics. Armies move a region a round and fight by hard counters (assault > strider > gunner > assault), then trade. Fog of war with intel. Three races with two race cards each; a 15-card deck built before the match. Take the enemy main hub or destroy every hub to win. Lockstep; the CPU commander runs in the sim.

Design decisions and the wire protocol are in [docs/DESIGN.md](docs/DESIGN.md).

## Run locally

Needs Go 1.23+, and Node 22.13+ for games with a Node server (none of the included ones; run `npm ci` in `server-js/` once).

```bash
go run ./cmd/dev
```

Open http://localhost:8080/games/. The dev server runs identity, every game server, the static files and the directory in one process; data goes in `data/dev/`. Open a second browser profile to play against yourself.

## Tests

```bash
go test ./...
```

```bash
cd client && npm install && npm test && npm run typecheck
```

```bash
cd server-js && npm install && npm test && npm run typecheck
```

The last one also builds and tests the Go library through `server/conformance`, and checks that both libraries send the same messages.

`go test ./games/<name>/sim -update` regenerates the vectors that the JS sim tests replay (Blockfall, Brawlbit and Kartwheel).

## Deploy (one VM)

```bash
deploy/deploy.sh user@your-vm
```

`deploy.sh` runs `deploy/build.sh`. That builds static Linux binaries into `dist/`, assembles the static site, and generates `games.json` and the nginx locations from each `games/*/manifest.json`. It then streams the result to `/srv/slop` over a single SSH connection (one password prompt; only `tar` is needed on the VM) and runs `start.sh update` on the VM. `data/` and `logs/` survive redeploys.

Only servers whose binary or port changed are restarted; the rest keep running with their matches. A change to one game's client files restarts nothing, one to its server code restarts that game, and one to shared code (`server/`, `go.mod`, a newer Go) restarts every server that uses it. To restart everything, run `/srv/slop/start.sh restart` on the VM.

A game with a Node server needs Node 22.13 or newer on the VM (in `PATH` or `~/.nvm`, or set `NODE=/path/to/node`). The build copies only the files that server imports, so the same rule holds: it restarts when one of those changed, which includes a sim it shares with the client.

### Crashes and reboots

Run this once on the VM, as the user who deploys:

```bash
sudo loginctl enable-linger "$USER"
```

From the next deploy (or `/srv/slop/start.sh update`) on, every server is a systemd user service made from one template, `slop@<name>`. Servers start at boot and restart about two seconds after a crash. New games get a service on their first deploy and removed games lose theirs; neither needs root. Moving over restarts each server once. Without this command servers still run, but as background processes that stay down after a crash or a reboot, and each deploy says so.

Databases survive a restart; matches in progress don't. nginx has its own service: `systemctl is-enabled nginx` tells whether it starts at boot.

`/srv/slop/start.sh status` shows what is running and how often it was restarted, and `/srv/slop/logs/<name>.log` has each server's output. `start.sh stop` lasts until the next start, deploy or reboot.

### Deploy from GitHub Actions

`.github/workflows/deploy.yml` runs the tests and then `deploy/deploy.sh` on a GitHub-hosted runner, on every push to `main` or from the Actions tab (**deploy → Run workflow**). One-time setup, from your own machine (`gh` is the GitHub CLI, signed in with `gh auth login`):

```bash
# 1. A key used only for deploys (no passphrase: the runner can't type one).
ssh-keygen -t ed25519 -N "" -C "slop-deploy" -f ~/.ssh/slop_deploy
# 2. Let it log in as the deploy user on the VM.
ssh-copy-id -i ~/.ssh/slop_deploy.pub user@your-vm
# 3. Store the secrets in the repository.
gh secret set DEPLOY_SSH_KEY --repo PlainSight/slopframework < ~/.ssh/slop_deploy
#    The scan must print key lines; if it prints nothing, the secret would be empty.
ssh-keyscan your-vm | tee /dev/stderr | gh secret set DEPLOY_KNOWN_HOSTS --repo PlainSight/slopframework
gh secret set DEPLOY_TARGET --repo PlainSight/slopframework --body "user@your-vm"
# Optional, only if not the defaults (/srv/slop, port 22, amd64):
gh variable set DEPLOY_ROOT --repo PlainSight/slopframework --body "/srv/slop"
gh variable set DEPLOY_SSH_PORT --repo PlainSight/slopframework --body "22"
gh variable set DEPLOY_GOARCH --repo PlainSight/slopframework --body "arm64"
```

With a non-standard SSH port, scan it with `ssh-keyscan -p PORT your-vm`. Check that the scanned key is really your VM's: compare `ssh-keygen -lf <(ssh-keyscan your-vm 2>/dev/null)` with `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` run on the VM. In PowerShell, pipe files instead of redirecting them: `Get-Content ~/.ssh/slop_deploy -Raw | gh secret set DEPLOY_SSH_KEY --repo PlainSight/slopframework`. Without `gh`, add the same names under the repository's **Settings → Secrets and variables → Actions** (secrets on the *Secrets* tab, the optional settings on the *Variables* tab), pasting the whole private key file including its `-----BEGIN`/`-----END` lines.

Everything is served under `/games/`, so it can sit alongside an existing site. To set up nginx the first time, add one line inside your existing `server { }` block, then run `sudo nginx -t && sudo systemctl reload nginx`:

```nginx
include /srv/slop/nginx/slop.conf;
```

HTTPS is optional for guests: the guest cookie works over plain HTTP and keeps a player's identity on that browser. Claiming an account (username and password, which is what lets a player sign in on another computer) needs HTTPS, for example via certbot, because the client hashes the password with WebCrypto, which browsers only allow in a secure context. Over HTTP the account panel says so instead of claiming.

URL layout:

| Path | Served by |
|---|---|
| `/games/` | game directory (`web/`) |
| `/games/lib/slop/` | client library |
| `/games/id/` | identity server (127.0.0.1:8100) |
| `/games/<name>/` | game client files |
| `/games/<name>/ws`, `/status` | game server (port from its manifest) |

Pages use relative paths (`../lib/slop/index.js`), and the library finds the identity server and game sockets relative to where it is served from (`siteURL()`), so only the build and nginx config know about the `/games/` prefix. Game names `lib` and `id` are reserved.

## Adding a game

1. Create `games/<name>/manifest.json` (name, title, description, players, a unique port; optionally `"api": true` to pass `/games/<name>/api` to the server too, and `"hidden": true` to leave it out of the directory) and `games/<name>/client/index.html`.
2. If it needs a server, create `cmd/<name>/main.go` using `server/game`, and register it in `cmd/dev/main.go`. Define a room kind, embed `game.Lobby` for the usual lobby → match → results flow, and pick a networking mode:
   - **rollback** for fast, deterministic games with few players (fighting, versus puzzles);
   - **state sync + input queue** for server-authoritative games where clients predict their own entity (racing, action);
   - **lockstep** for games with many units and a deterministic client sim (RTS): the server relays commands only;
   - **a card table** (`server/cards`): write a `cards.Rules` (setup, what may be taken and dropped where, what wins) and use `cards.NewRoom`; the client draws and drives it with `CardTable`;
   - **relay** or plain room messages for everything else.

   Or write the server in JavaScript: create `games/<name>/server/main.js` using `server-js` (no `cmd/` entry and nothing to register). [`server-js/examples/jackyd.js`](server-js/examples/jackyd.js) is Jacky-D's server written that way, and "Node servers" in [docs/DESIGN.md](docs/DESIGN.md) has a template and the differences from Go.
3. On the client, use `createApp` for the canvas, loop, input and UI, `identity()` to get a token, and `GameClient` to connect to `/games/<name>/ws`.

The eight games show these combinations: Blockfall and Brawlbit use rollback, Kartwheel uses prediction, Ironvale, Thornwood, Wildbound and Muster use lockstep, and Jacky-D uses the card table (plain room messages). All eight use `Lobby`; Blockfall, Brawlbit, Kartwheel, Ironvale and Thornwood use `server/rating`.

## Layout

```
client/src/       JS library (core, gfx, ui, input, audio, net, cards)
server/           Go library: game (rooms, sessions, modes), cards (card table), store, auth, wire
server-js/        the same library for Node
identity/         identity service
games/<name>/     manifest, client files, server logic
cmd/              binaries: identity, one per game, dev (all-in-one), genconf
web/              directory page
deploy/           nginx config and build/deploy/start scripts
```

## License

MIT
