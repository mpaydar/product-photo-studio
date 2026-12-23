#!/bin/bash
# Browser checks with fake models, on Linux and macOS. From the repository root:
#   frontend/checks/run.sh CHECK WxH... [build]
# CHECK is a file in this folder without .mjs (colsave, notes, textnotes, cards, retake). The pages are built
# first when "build" is given or there are none. Uses public stand-ins only (STANDINS, default
# ~/photo-studio/standins, or drawn by standins.py if there are none). Screenshots and downloads go to OUT
# (default $TMPDIR/checks); with SHOTS=1 the screenshots are printed at the end as a base64 tar between
# ===SHOTS=== lines, to bring them back. CHROME: the browser to use.
#
# One check at a time on the whole computer, to go easy on it: a run waits until no other heavy job holds LOCK.
# Other heavy jobs take the same lock: lockf -k "$LOCK" COMMAND on macOS, flock "$LOCK" COMMAND on Linux. A run
# started inside such a command uses the lock it holds.
set -u
cd "$(dirname "$0")/../.." || exit 1
check=$1; shift
sizes=(); build=0
for a in "$@"; do [ "$a" = build ] && build=1 || sizes+=("$a"); done
python=${PYTHON:-$(command -v python || command -v python3)}
if [ -z "${CHROME:-}" ]; then
  mac="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  if command -v google-chrome >/dev/null; then CHROME=google-chrome
  elif [ -x "$mac" ]; then CHROME=$mac
  else echo "NO CHROME: install Google Chrome or set CHROME"; exit 1; fi
fi
export CHROME
if [ -z "${LOCK:-}" ]; then
  LOCK=/private/tmp/claude-$(id -u)/studio-heavy.lock  # the one the team's Mac sessions use
  [ -d "$(dirname "$LOCK")" ] || LOCK=${TMPDIR:-/tmp}/studio-heavy.lock
fi

# Everything this run started is stopped on every way out. Only kill -9 of this script itself can't be caught:
# then the next run stops what it left, as noted in LOCK.run. Checks start Chrome in a process group of its own.
server=; node=; waiting=
close_chrome() { [ -n "$1" ] && pkill -KILL -f "user-data-dir=$1/" 2>/dev/null; }
cleanup() {
  trap '' INT TERM HUP
  [ -n "$waiting" ] && kill "$waiting" 2>/dev/null
  [ -n "$node" ] && kill "$node" 2>/dev/null && wait "$node" 2>/dev/null
  if [ -n "$server" ]; then
    close_chrome "$OUT"; kill "$server" 2>/dev/null; wait "$server" 2>/dev/null
    rm -f "$LOCK.run"
  fi
}
trap cleanup EXIT
trap 'exit 130' INT; trap 'exit 143' TERM; trap 'exit 129' HUP

lock_is_ours() {  # a command we run inside holds it
  local pid=$PPID
  while [ "${pid:-0}" -gt 1 ]; do
    case "$(ps -o comm= -p "$pid")" in lockf|*/lockf|flock|*/flock)
      case "$(ps -ww -o command= -p "$pid")" in *"${LOCK#/private}"*) return 0;; esac;;  # /tmp is /private/tmp on macOS
    esac
    pid=$(ps -o ppid= -p "$pid" | tr -d ' ')
  done
  return 1
}
if ! lock_is_ours; then
  # Held by this script's file 9 until it ends, however it ends; what it starts gets 9>&-, so can't keep it.
  # flock from Python: lockf uses the same kind of lock, and neither command is on both systems.
  exec 9>>"$LOCK" || exit 1
  "$python" -c '
import fcntl
try: fcntl.flock(9, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    print("waiting for another heavy job to finish", flush=True)
    fcntl.flock(9, fcntl.LOCK_EX)' & waiting=$!
  wait "$waiting" || exit 1; waiting=
fi
if [ -f "$LOCK.run" ]; then
  { read -r left; read -r left_out; } < "$LOCK.run"
  close_chrome "$left_out"
  if [ -n "$left" ] && ps -ww -o command= -p "$left" | grep -q "frontend/checks/serve.py"; then kill "$left"; fi
  rm -f "$LOCK.run"
fi

export OUT=${OUT:-${TMPDIR:-/tmp}/checks} CHECK_DATA=${CHECK_DATA:-${TMPDIR:-/tmp}/check-data} PORT=${PORT:-8029}
if [ $build = 1 ] || [ ! -f frontend/dist/index.html ]; then (cd frontend && npx vite build 2>&1 | grep -E "built|rror") || exit 1; fi
if [ -z "${STANDINS:-}" ] && [ ! -d "$HOME/photo-studio/standins" ]; then
  STANDINS=${TMPDIR:-/tmp}/check-standins-$(cksum < frontend/checks/standins.py | cut -d' ' -f1)
  if [ ! -d "$STANDINS" ]; then  # drawn aside and moved, as another run may be doing the same
    "$python" frontend/checks/standins.py "$STANDINS.$$" || exit 1
    mv "$STANDINS.$$" "$STANDINS" 2>/dev/null
    rm -rf "$STANDINS.$$" "$STANDINS/$(basename "$STANDINS").$$"
  fi
  export STANDINS
  echo "drawn stand-ins: $STANDINS"
fi
listening() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
# The previous check's server may still be closing
for i in $(seq 40); do listening "$PORT" || break; sleep .5; done
if listening "$PORT"; then echo "PORT $PORT BUSY"; exit 1; fi
rm -rf "$CHECK_DATA" "$OUT"; mkdir -p "$CHECK_DATA" "$OUT"
if [ "$(uname)" = Darwin ]; then
  # Headless Chrome shares files on macOS but not on Linux, and the checks expect the download
  printf '#!/bin/bash\nexec %q --disable-blink-features=WebShare "$@"\n' "$CHROME" > "$OUT/chrome"
  chmod +x "$OUT/chrome"; CHROME=$OUT/chrome
fi
case $check in cards) export FAKE_GUESS=${FAKE_GUESS:-laptop};; items) export STUDIO_ITEMS=1;; esac
"$python" frontend/checks/serve.py > "$OUT/server.log" 2>&1 9>&- & server=$!
printf '%s\n' "$server" "$OUT" > "$LOCK.run"
for i in $(seq 120); do curl -sf "http://127.0.0.1:$PORT/api/health" >/dev/null && break; sleep .5; done
node "frontend/checks/$check.mjs" "http://127.0.0.1:$PORT" ${sizes[@]+"${sizes[@]}"} > >(exec 9>&-; exec tee "$OUT/check.log") 2>&1 9>&- & node=$!  # in the background, so a signal is answered at once
wait "$node"; code=$?; node=
sleep .2  # tee's last lines
# Some checks list problems and still exit 0
if [ "$code" = 0 ] && grep -q ": PROBLEMS" "$OUT/check.log"; then code=1; fi
echo "server errors:"; grep -E " 5[0-9][0-9] |Traceback" "$OUT/server.log" | head -5
if [ "${SHOTS:-0}" = 1 ]; then echo "===SHOTS==="; (cd "$OUT" && tar czf - ./*.png 2>/dev/null | base64 | tr -d '\n'); echo; echo "===SHOTS==="; fi
exit $code
