# prospect-online: an idle football career in one shared world

Each person plays one footballer. Matches kick off at 7am and 7pm New Zealand time, whether or not anyone is on. The solo version in `games/prospect` is separate and stays as it is.

- `cmd/prospect-online`: the server, started by `start.sh` like the others (`-addr -db -identity`).
- `server/server.go`: checks the identity token, answers `POST /api` and `GET /status`, keeps the clock, and saves through `server/store`.
- `server/rules.js`: the game's rules, built from TypeScript and run with goja. **Don't edit it.** It and `client/` come from the Prospect repository (`npm run build:online`).
- `server/testdata/same.json`: what the rules answered in Node. A test checks they answer the same here.

## How it's set up

- `"api": true` in `manifest.json` makes genconf pass `/games/prospect-online/api` to the server, with `X-Real-IP`. New players are limited to 5 a day per connection, so without that header the whole site would share one limit. It has no `/ws`.
- `"hidden": true` keeps it off the `/games/` page. Remove that line to list it.
- It uses port 8210.

## Running it

- It keeps one world in `data/prospect-online.db`. Each day it copies that to `data/prospect-online-backup-DATE.db` and keeps the last 7. They are on the same machine, so copy one elsewhere now and then.
- After a restart it plays any matches it missed, so turn on the systemd services (see "Crashes and reboots" in the main README) and a crash or reboot costs nothing.
- Never use `-testing` on the real site. It lets anyone play matches early or start a new world.
- It isn't in `cmd/dev`.

## Licence

The files in `games/prospect-online/` and `cmd/prospect-online/` are not covered by this repository's MIT licence. They belong to 7catsgamingstudio and are here so the game can be hosted.
