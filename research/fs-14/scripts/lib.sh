# Server start/stop helpers. Source after env.sh and configs.sh. A server runs in a process group of its own, whose id
# is the pid recorded here: stopping it takes its workers along and touches no process this script did not start.
SERVER_PID=
start_server() { # "<config line>" -> sets PORT, SERVER_PID
  local line="$1" name rt file extra exe
  IFS='|' read -r name rt file PORT extra <<<"$line"
  if [ "$rt" = node ]; then exe="$NODE24/node"; else exe="$(command -v bun)"; fi
  ( cd "$HARNESS" && exec setsid env WORKERS=$WORKERS POOL_MAX=$POOL_MAX $extra "$exe" "$file" ) > "$RESULTS/server-$name.log" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 100); do
    curl -sf "http://localhost:$PORT/stats" >/dev/null 2>&1 && return 0
    sleep 0.2
  done
  echo "server $name did not come up; see $RESULTS/server-$name.log" >&2
  stop_server
  return 1
}
stop_server() {
  [ -n "$SERVER_PID" ] || return 0
  kill -TERM -- "-$SERVER_PID" 2>/dev/null || true
  for _ in $(seq 1 50); do kill -0 -- "-$SERVER_PID" 2>/dev/null || break; sleep 0.2; done
  kill -KILL -- "-$SERVER_PID" 2>/dev/null || true
  wait "$SERVER_PID" 2>/dev/null || true
  SERVER_PID=
}
trap stop_server EXIT   # the group does not get the terminal's Ctrl-C, so an interrupted script stops it here
