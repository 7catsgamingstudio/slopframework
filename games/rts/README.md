# rts: the game server module of Untitled RTS

The module in `games/rts/` and `cmd/rts/` is under the MIT licence (the `LICENSE` file beside this page).

## What it is

A small slopframework game for one against one. It runs **no game rules**: the game runs on each player's computer,
and this server only holds the room (map, team colours, ready, countdown), then passes both players' commands on in
lockstep and says how the match ended. The players use a desktop program, not a web page; the `client/index.html`
here only says so to somebody who clicks the game on your games page.

It uses what the framework already has:

- `game.New` and `DefineRoom` with one room kind, `match` (two seats, spectators are removed); `ListenAndServe`
- your identity service for logins, as every game does
- the room callbacks, `After` for its timers, and the lockstep relay (`StartLockstep`, `StopLockstep`)
- `store.Open`, only because the framework is handed a database

It adds no dependency and changes no file of yours. It listens on `127.0.0.1:8209` behind your web server, reads no
files of its own and starts no programs. It refuses a WebSocket that comes from another website (the desktop program
sends no `Origin` header, so there is no origin setting to make). One player's lobby messages are limited to 40 a
second, and a command over 8192 bytes ends the match.

**It stores nothing.** The framework creates `data/rts.db` for it; the module writes nothing into it. Guest accounts
are your identity service's, as for every game.

## Install

1. Add the two folders `games/rts/` and `cmd/rts/` to the repository (the zip has exactly these: unpack it in the
   repository's root). Nothing that is there already is overwritten.
2. Make sure port **8209** is free on the machine (`ss -ltn | grep 8209` prints nothing). For another port, change it
   in `games/rts/manifest.json` and in the default in `cmd/rts/main.go`.
3. Build and deploy as usual: `deploy/deploy.sh user@your-vm`.

   **Merging may already do this.** The repository's `deploy` workflow runs on every push to `main`, so if it is set
   up, merging a pull request with these folders installs the module without a further step. From framework commit
   `25c8d02` on, a deploy restarts only the servers whose program changed, so the other games and their matches keep
   running. **On an older version a deploy restarts all games**, so pick a quiet moment.
4. The new game needs nginx reloaded. `deploy.sh` does it if it may; otherwise
   `sudo nginx -t && sudo systemctl reload nginx`.
5. Check it: `/games/rts/status` answers `{"name":"rts","players":0,"rooms":0}`, and `./start.sh status` in the
   install folder lists `rts` as running.

`go run ./cmd/dev` does not include this game: its list is in `cmd/dev/main.go`, which is not changed.

## When a match goes wrong

The log is `logs/rts.log` in the install folder (`/srv/slop/logs/rts.log` by default). The module writes three kinds
of line:

```
INFO match started game=rts room=<id>
INFO match ended game=rts room=<id> turn=<number> reason=<reason>
WARN match not started game=rts room=<id> reason="the room changed during the countdown"
```

A line names the room, the turn and the reason, and nothing about a person: no name, no address, no message. The
other lines in the file are the framework's own (start, identity key, a slow or crashed room).

| reason | what happened |
|---|---|
| `finished` | the match was played to its end |
| `dropped` | a player's connection closed or went silent, or their program sent an oversized command |
| `desync` | the two computers' games no longer agreed |
| `disputed` | the two computers reported different results, or only one reported one |
| `refused` | a player's game found at the start that it could not play this match |
| `abandoned` | nobody was left in the room |

For a problem, the lines around the time it happened are what helps.

## Settings

The timings are in `Defaults()` in `games/rts/server/server.go`: 20 ticks a second, 3 s countdown, 1 s before the
first turn, 10 s of silence before a player counts as lost, 15 s wait for the second result, 5 s until an ended room
closes. `cmd/rts` takes only the usual `-addr`, `-db` and `-identity`, which your `start.sh` passes.

## Remove

Delete `games/rts/` and `cmd/rts/` and deploy again: the server is stopped and its web and nginx files are gone.
`data/rts.db*` and `logs/rts.log` stay behind, because a deploy never touches `data/` and `logs/`; delete them by
hand.

## Tested against

slopframework `a21e074`: built for Linux, its manifest read by your `genconf`, and played through against a local
copy. `25c8d02` (your `main` on 2026-12-23): the same, with the same source. Nothing was tested on your server or
behind your web server.

Comments in the code that mention `tools/` or `packages/`, or numbers such as D-09, point into the game's own
repository. You need none of it to build or run the module.
