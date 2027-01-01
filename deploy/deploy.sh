#!/usr/bin/env bash
# Build and copy to a VM over a single SSH connection, then restart the
# servers whose program changed (the others keep running, matches and all).
#   deploy/deploy.sh user@host [/srv/slop]
# Needs only ssh + tar on both ends, and Node 22.13+ on the VM if a game has a Node server (one password prompt if you use passwords).
# The remote user needs write access to the install root. nginx config is
# copied into ROOT/nginx; install it once as described in deploy/nginx.conf.
set -euo pipefail
HOST="${1:?usage: deploy.sh user@host [root]}"
ROOT="${2:-/srv/slop}"
cd "$(dirname "$0")/.."
deploy/build.sh "$ROOT"

# Unpack into a staging dir, then swap and update, so a failed upload never
# leaves a half-written install. Running servers keep their old (unlinked)
# binary (Node servers: their loaded code) until start.sh update replaces them. data/ and logs/ are never touched.
REMOTE=$(cat <<SH
set -e
mkdir -p '$ROOT' || { echo "cannot create $ROOT: run 'sudo mkdir -p $ROOT && sudo chown \$(whoami) $ROOT' on the VM"; exit 1; }
cd '$ROOT'
rm -rf .incoming && mkdir .incoming
tar -xzf - -C .incoming
rm -rf bin node www nginx games.list start.sh
mv .incoming/* . && rmdir .incoming
chmod +x bin/* start.sh   # Windows builds carry no executable bit
failed=0; ./start.sh update || failed=1
if sudo -n nginx -t 2>/dev/null; then sudo -n systemctl reload nginx && echo 'nginx reloaded'
else echo 'note: reload nginx manually if its config changed (sudo nginx -t && sudo systemctl reload nginx)'; fi
exit \$failed
SH
)
REMOTE="${REMOTE//$'\r'/}"  # in case this file has CRLF line endings
tar -C dist -czf - . | ssh "$HOST" "$REMOTE"
echo "deployed to $HOST:$ROOT"
