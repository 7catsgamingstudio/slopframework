# prospect: a football career game, being playtested

Prospect is a solo game that runs entirely in the browser. This folder holds only the built page. It has no game server, port, accounts or database, and doesn't use the slopframework library. Each player's progress stays in their own browser.

**It has no `manifest.json` on purpose.** That keeps it off the games page during the playtest, and stops `start.sh` looking for a server binary. `build.sh` warns that `games/prospect has no cmd/prospect`, which is expected. `go run ./cmd/dev` doesn't serve it, because it only serves the games in its own list.

After a deploy it is at `/games/prospect/`.

- **Update:** replace everything in `client/`. File names in `client/assets/` change with each build. Players keep their progress as long as the address stays the same.
- **Remove:** delete `games/prospect/` and deploy again.

## Licence

The files in `games/prospect/` are not covered by this repository's MIT licence. They belong to 7catsgamingstudio and are here so the game can be hosted for a playtest.
