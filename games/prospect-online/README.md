# prospect-online: an idle football career in one shared world

Each person plays one footballer. Matches kick off at 7am and 7pm New Zealand time, whether or not anyone is on. The solo version in `games/prospect` is separate and stays as it is.

- `cmd/prospect-online`: the server, started by `start.sh` like the others (`-addr -db -identity`).
- `server/server.go`: checks the identity token, answers `POST /api` and `GET /status`, keeps the clock, and saves through `server/store`.
- `server/rules.js`: the game's rules, built from TypeScript and run with goja. **Don't edit it.** It and `client/` come from the Prospect repository (`npm run build:online`).
- `server/testdata/same.json`: what the rules answered in Node. A test checks they answer the same here.

## Before it goes live

1. **nginx:** it has no `/ws`. It needs `/games/prospect-online/api` passed to the game's port as `/api`, with `proxy_set_header X-Real-IP $remote_addr;`. New players are limited to 5 a day per connection, so without that header the whole site would share one limit.
2. **The games page:** `manifest.json` gives it a port, and also lists it at `/games/`. It's meant to be unlisted during the friends test.
3. **Port:** 8210. Change it in `manifest.json` if that's taken.

## Running it

- It keeps one world in `data/prospect-online.db`. Each day it copies that to `data/prospect-online-backup-DATE.db` and keeps the last 7. They are on the same machine, so copy one elsewhere now and then.
- After a restart it plays any matches it missed. `start.sh` doesn't start anything after a reboot, so something has to run it.
- Never use `-testing` on the real site. It lets anyone play matches early or start a new world.
- It isn't in `cmd/dev`.

## Licence

The files in `games/prospect-online/` and `cmd/prospect-online/` are not covered by this repository's MIT licence. They belong to 7catsgamingstudio and are here so the game can be hosted.
