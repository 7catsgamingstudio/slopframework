#!/usr/bin/env bash
# Process manager for the VM. Lives in the install root (e.g. /srv/slop).
#   ./start.sh start|stop|restart|status
#   ./start.sh update   after a deploy: restart only the servers whose program or
#                       arguments differ from what is running, start missing
#                       ones, stop those no longer in games.list
#   ./start.sh run NAME one server in the foreground (what systemd calls)
#
# Every server is an instance of one systemd user service, slop@NAME, which comes
# back after a crash and at boot. That needs this once, as the user who deploys:
#   sudo loginctl enable-linger "$USER"
# Without it (or without systemd) servers are plain background processes that
# nothing restarts; the first start or update after enabling it moves them over.
#
# Games run bin/<name>, or with Node (22.13+) node/<name>/<hash>/...: the hash is of
# the server's files, so its arguments differ exactly when its code does. Node is
# found in PATH or ~/.nvm; set NODE=/path/to/node to choose (remembered in run/node).
# Data (sqlite databases, identity key) goes in ./data, logs in ./logs.
set -uo pipefail
cd "$(dirname "$0")"
ROOT="$(pwd)"
mkdir -p data logs run
# Builds made on Windows carry no executable bit.
chmod +x bin/* 2>/dev/null || true

games() { [ -f games.list ] && cat games.list; }

# --- what to run --------------------------------------------------------------------

node_ok() { [ -n "$1" ] && "$1" -e 'const [a,b]=process.versions.node.split(".");process.exit(a>22||(a==22&&b>=13)?0:1)' 2>/dev/null; }
find_node() {
  local n="${NODE:-$(command -v node || ls -1 "$HOME"/.nvm/versions/node/*/bin/node 2>/dev/null | sort -V | tail -n 1)}"
  node_ok "$n" && readlink -f "$n"
}

# Sets CMD to a server's command line, or prints why it can't.
command_for() { # name
  local name="$1" port main node
  if [ "$name" = identity ]; then
    CMD=("$ROOT/bin/identity" -addr 127.0.0.1:8100 -db data/identity.db -key data/identity.key)
  else
    port="$(games | awk -v n="$name" '$1 == n { print $2; exit }')"
    [ -n "$port" ] || { echo "FAILED: $name is not in games.list"; return 1; }
    CMD=("$ROOT/bin/$name")
    main="$(ls -1 "$ROOT/node/$name"/*/"games/$name/server/main.js" 2>/dev/null | head -n 1)"
    if [ -n "$main" ]; then
      # systemd has another PATH than your shell, so `run` uses the node found at start/update.
      node="$(cat run/node 2>/dev/null)"
      if [ -z "$RUN" ] || ! node_ok "$node"; then
        node="$(find_node)" || { echo "FAILED: $name needs Node 22.13 or newer (https://nodejs.org), or set NODE=/path/to/node"; return 1; }
        echo "$node" >run/node
      fi
      CMD=("$node" --disable-warning=ExperimentalWarning "$main")
    fi
    CMD+=(-addr "127.0.0.1:$port" -db "data/$name.db" -identity http://127.0.0.1:8100)
  fi
  [ -x "${CMD[0]}" ] || { echo "FAILED: $name: ${CMD[0]} is missing or not executable"; return 1; }
}

# Becomes the server. Its log is moved to NAME.log.1 when it has grown large.
run_server() { # name
  local log="logs/$1.log"
  [ "$(stat -c %s "$log" 2>/dev/null || echo 0)" -lt 20000000 ] || mv -f "$log" "$log.1"
  exec >>"$log" 2>&1 </dev/null
  echo "=== $(date -Is) starting $1"
  command_for "$1" || exit 1
  exec "${CMD[@]}"
}

# --- systemd ------------------------------------------------------------------------

UNITS="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
SYSTEMD=""
find_systemd() {
  [ -d /run/systemd/system ] || return 0
  # Not set in every kind of login, and systemctl --user needs it.
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  if [ ! -e "/var/lib/systemd/linger/$(id -un)" ]; then
    LINGER_HINT=1
  elif systemctl --user show-environment >/dev/null 2>&1; then
    SYSTEMD=1
  else
    echo "warning: cannot reach the systemd user manager of $(id -un); using plain background processes"
  fi
}

install_unit() {
  local unit="$UNITS/slop@.service" path="${ROOT//%/%%}"
  mkdir -p "$UNITS"
  cat >"$unit.new" <<UNIT
# Written by $ROOT/start.sh; changes are overwritten.
[Unit]
Description=slopframework server %i
# Never give up, however often it fails.
StartLimitIntervalSec=0

[Service]
ExecStart="$path/start.sh" run %i
Restart=always
RestartSec=2
TimeoutStopSec=10

[Install]
WantedBy=default.target
UNIT
  if cmp -s "$unit.new" "$unit"; then rm "$unit.new"; return; fi
  mv "$unit.new" "$unit" && systemctl --user daemon-reload
}

# --- processes ----------------------------------------------------------------------

# Is pid one of our servers? After a reboot, a number left in run/ may be anything.
is_ours() { [ -n "$2" ] && [ "$2" != 0 ] && grep -qzxF "data/$1.db" "/proc/$2/cmdline" 2>/dev/null; } # name, pid

# Is this process running exactly the installed program with these arguments?
# /proc/PID/exe still reads the old program after its file was replaced.
is_current() { # pid, command...
  local pid="$1"; shift
  cmp -s "/proc/$pid/exe" "$1" && cmp -s "/proc/$pid/cmdline" <(printf '%s\0' "$@")
}

# Prints the pid of a server that was started in the background / by systemd.
background_pid() { local p; p="$(cat "run/$1.pid" 2>/dev/null)"; is_ours "$1" "$p" && echo "$p"; }
systemd_pid() { local p; [ -n "$SYSTEMD" ] && p="$(systemctl --user show -p MainPID --value "slop@$1")" && is_ours "$1" "$p" && echo "$p"; }

stop_background() { # name
  local pid
  if pid="$(background_pid "$1")"; then
    kill "$pid" 2>/dev/null
    for _ in $(seq 1 50); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
    echo "stopped $1"
  fi
  rm -f "run/$1.pid"
}

start_one() { # name
  local name="$1" pid
  command_for "$name" || return 1
  if [ -n "$SYSTEMD" ]; then
    stop_background "$name" # from before systemd was set up
    systemctl --user enable -q "slop@$name"
    pid="$(systemd_pid "$name")"
  else
    pid="$(background_pid "$name")"
  fi
  if [ -n "$pid" ]; then
    if [ -z "$UPDATE" ]; then echo "$name already running (pid $pid)"; return; fi
    if is_current "$pid" "${CMD[@]}"; then echo "$name unchanged, left running (pid $pid)"; return; fi
  fi
  if [ -n "$SYSTEMD" ]; then
    systemctl --user restart "slop@$name"
    sleep 1
    pid="$(systemd_pid "$name")"
  else
    stop_background "$name"
    nohup "$ROOT/start.sh" run "$name" </dev/null >/dev/null 2>&1 &
    echo $! >"run/$name.pid"
    sleep 1
    pid="$(background_pid "$name")"
  fi
  if [ -n "$pid" ]; then echo "started $name (pid $pid)"; return; fi
  echo "FAILED: $name exited during startup. Last lines of logs/$name.log:"
  tail -n 15 "logs/$name.log" | sed 's/^/    /'
  [ -z "$SYSTEMD" ] || echo "    (systemd keeps trying; stop it with: systemctl --user disable --now slop@$name)"
  rm -f "run/$name.pid"
  return 1
}

start_all() { # fails if any server failed to start
  local rc=0 name
  [ -z "$SYSTEMD" ] || install_unit
  for name in $(all); do start_one "$name" || rc=1; done
  [ -z "$LINGER_HINT" ] || echo "note: these servers will not come back after a crash or reboot. To have systemd look after them, run once: sudo loginctl enable-linger $(id -un)   and then: $ROOT/start.sh update"
  return $rc
}

all() { echo identity; games | awk 'NF { print $1 }'; }
# Servers set up here at some time, by pid file or enabled service.
known() {
  { ls run | sed -n 's/\.pid$//p'; ls "$UNITS/default.target.wants" 2>/dev/null | sed -n 's/^slop@\(.*\)\.service$/\1/p'; } | sort -u
}

UPDATE="" LINGER_HINT="" RUN=""
if [ "${1:-}" = run ]; then RUN=1; run_server "${2:?usage: $0 run NAME}"; fi
find_systemd

case "${1:-}" in
  start) start_all ;;
  update)
    keep="$(all | tr '\n' ' ')"
    for name in $(known); do
      [[ " $keep " == *" $name "* ]] && continue
      stop_background "$name"
      [ -z "$SYSTEMD" ] || { systemctl --user disable -q --now "slop@$name" && echo "removed $name"; }
    done
    UPDATE=1
    start_all
    ;;
  stop) # until the next start, update or reboot
    for name in $(all | tac); do
      stop_background "$name"
      if [ -n "$SYSTEMD" ] && ! systemctl --user is-active -q "slop@$name"; then
        systemctl --user stop "slop@$name" 2>/dev/null # may be waiting to restart
      elif [ -n "$SYSTEMD" ]; then
        systemctl --user stop "slop@$name" && echo "stopped $name"
      fi
    done
    ;;
  restart) "$0" stop; "$0" start ;;
  status)
    for name in $(all); do
      if pid="$(systemd_pid "$name")"; then
        echo "$name: running (pid $pid, systemd, restarted $(systemctl --user show -p NRestarts --value "slop@$name") times since its last start)"
      elif pid="$(background_pid "$name")"; then echo "$name: running (pid $pid, in the background)"
      else echo "$name: not running. Last lines of logs/$name.log:"; tail -n 10 "logs/$name.log" 2>/dev/null | sed 's/^/    /'; fi
    done
    ;;
  *) echo "usage: $0 start|stop|restart|update|status|run NAME"; exit 1 ;;
esac
