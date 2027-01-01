#!/usr/bin/env bash
# Build a deployable dist/ directory:
#   dist/bin/        identity + one binary per Go game (linux, static)
#   dist/node/       <name>/<hash>/ with the files of each Node game's server
#   dist/www/games/  directory page, lib/slop/ client library, <name>/ client files
#   dist/nginx/      slop.conf (include inside a server block) + per-game locations
#   dist/games.list  "name port" lines read by start.sh
#   dist/start.sh    process manager for the VM
#
# Usage: deploy/build.sh [ROOT_ON_SERVER]   (default /srv/slop)
#   GOARCH=arm64 deploy/build.sh            for ARM VMs
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="${1:-/srv/slop}"
OUT=dist
export CGO_ENABLED=0 GOOS="${GOOS:-linux}" GOARCH="${GOARCH:-amd64}"

command -v go >/dev/null || { echo "error: go not found in PATH (need Go 1.23+, https://go.dev/dl/)" >&2; exit 1; }
gover="$(go env GOVERSION 2>/dev/null || true)"   # e.g. go1.24.7; empty on very old Go
case "$gover" in
  go1.2[3-9]*|go1.[3-9][0-9]*|go[2-9]*) ;;
  *) echo "error: Go 1.23+ required, found: $(go version) at $(command -v go)" >&2
     echo "install a current Go from https://go.dev/dl/ and make sure it is first in PATH" >&2
     exit 1 ;;
esac

rm -rf "$OUT"
SITE="$OUT/www/games"   # served at /games/
mkdir -p "$OUT/bin" "$SITE/lib" "$OUT/nginx"

# No VCS stamp: a server whose code did not change must build to the same bytes,
# because start.sh update restarts only the ones that differ.
echo "building binaries ($GOOS/$GOARCH)"
go build -trimpath -buildvcs=false -ldflags="-s -w" -o "$OUT/bin/identity" ./cmd/identity
for dir in games/*/; do
  name="$(basename "$dir")"
  if [ -f "games/$name/server/main.js" ]; then
    [ ! -d "cmd/$name" ] || { echo "error: $name has both cmd/$name and games/$name/server/main.js" >&2; exit 1; }
    command -v node >/dev/null || { echo "error: node not found in PATH (needed for $name)" >&2; exit 1; }
    [ -d server-js/node_modules/ws ] || (cd server-js && npm ci --omit=dev --no-audit --no-fund)
    node --experimental-vm-modules --no-warnings deploy/bundle-node.mjs "$name" "$OUT/node"
  elif [ -d "cmd/$name" ]; then
    go build -trimpath -buildvcs=false -ldflags="-s -w" -o "$OUT/bin/$name" "./cmd/$name"
  else
    echo "warning: games/$name has no cmd/$name or games/$name/server/main.js; no server built" >&2
  fi
done

echo "assembling static files"
cp -r web/. "$SITE/"
cp -r client/src "$SITE/lib/slop"
for dir in games/*/; do
  name="$(basename "$dir")"
  if [ -d "$dir/client" ]; then
    mkdir -p "$SITE/$name"
    cp -r "$dir/client/." "$SITE/$name/"
  fi
done

GOOS= GOARCH= go run ./cmd/genconf -root . -out "$OUT"
# tr strips CRs in case of a Windows checkout without .gitattributes applied.
sed "s#__ROOT__#$ROOT#g" deploy/nginx.conf | tr -d '\r' > "$OUT/nginx/slop.conf"
tr -d '\r' < deploy/start.sh > "$OUT/start.sh"
chmod +x "$OUT/start.sh"
echo "done: $OUT/ (install root $ROOT)"
