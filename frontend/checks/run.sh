#!/bin/bash
# Browser checks with fake models, on Linux and macOS. From the repository root:
#   frontend/checks/run.sh CHECK WxH... [build]
# CHECK is a file in this folder without .mjs (colsave, notes, textnotes, cards, retake). The pages are built
# first when "build" is given or there are none. Uses public stand-ins only (STANDINS, default
# ~/photo-studio/standins, or drawn by standins.py if there are none). Screenshots and downloads go to OUT
# (default $TMPDIR/checks); with SHOTS=1 the screenshots are printed at the end as a base64 tar between
# ===SHOTS=== lines, to bring them back. CHROME: the browser to use.
#
# One check at a time on the whole computer, to go easy on it: a run waits until no other heavy job holds LOCK,
# for LOCK_WAIT seconds (default 1800), then gives up with exit code 75. Other heavy jobs take the same lock:
# lockf -k "$LOCK" COMMAND on macOS, flock "$LOCK" COMMAND on Linux, or exec 9>"$LOCK"; flock 9 in a shell. A run
# started inside any of these uses the lock they hold. On the team's Linux server, waiting CI jobs go first.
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
# Only this user can write here: what is noted in it decides what gets stopped
own=$HOME/.cache/studio-checks
(umask 077; mkdir -p "$own") && [ -O "$own" ] && [ ! -L "$own" ] && chmod 700 "$own" || { echo "CAN'T USE $own"; exit 1; }
if [ -z "${LOCK:-}" ]; then
  LOCK=/private/tmp/claude-$(id -u)/studio-heavy.lock  # the one the team's Mac sessions use
  if [ ! -O "$(dirname "$LOCK")" ]; then
    LOCK=$HOME/photo-studio/.lock  # the one the team's Linux server uses
    [ -f "$LOCK" ] || LOCK=$own/heavy.lock
  fi
fi
note=$own/left-$(printf %s "$LOCK" | cksum | cut -d' ' -f1)

# Everything this run started is stopped on every way out. Only kill -9 of this script itself can't be caught:
# then the next run stops what it left, as noted in $note. Checks start Chrome in a process group of its own.
server=; node=; waiting=
close_chrome() {  # this user's Chromes with a profile in folder $1, matched as plain text
  [ -n "$1" ] && pkill -KILL -U "$(id -u)" -f "user-data-dir=$(printf %s "$1" | sed 's/[][\.*^$+?(){}|]/\\&/g')/" 2>/dev/null
}
cleanup() {
  trap '' INT TERM HUP
  [ -n "$waiting" ] && kill "$waiting" 2>/dev/null
  [ -n "$node" ] && kill "$node" 2>/dev/null && wait "$node" 2>/dev/null
  if [ -n "$server" ]; then
    close_chrome "$OUT"; kill "$server" 2>/dev/null; wait "$server" 2>/dev/null
    rm -f "$note"
  fi
}
trap cleanup EXIT
trap 'exit 130' INT; trap 'exit 143' TERM; trap 'exit 129' HUP

lock_is_ours() {  # a command we run inside holds it
  # The team's CI runner takes it for the whole job, in a process of its own that we can't see from here
  [ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = self-hosted ] && return 0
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
  # A caller may have the file open and locked (exec 9>"$LOCK"; flock 9). Locking that same open file again
  # succeeds at once if it holds the lock; opening the file anew would wait for the caller, who waits for us.
  fd=$("$python" -c '
import os, sys
try: lock = os.stat(sys.argv[1])
except FileNotFoundError: sys.exit()
for fd in range(3, 256):
    try:
        if os.path.samestat(os.fstat(fd), lock): print(fd); break
    except OSError: pass' "$LOCK")
  # Otherwise held by this script's file 9 until it ends, however it ends; what it starts gets 9>&-, so can't keep it
  marker=
  if [ -z "$fd" ]; then
    exec 9>>"$LOCK" || exit 1; fd=9
    # There, the CI runner keeps touching this file while a job of its waits for the lock
    [ "$LOCK" -ef "$HOME/photo-studio/.lock" ] && marker=$HOME/photo-studio/tmp/ci-waiting
  fi
  # flock from Python: lockf uses the same kind of lock, and neither command is on both systems
  "$python" -c '
import fcntl, os, signal, sys, time
fd, limit, lock, marker = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3], sys.argv[4]
end = time.monotonic() + limit
said = set()
def say(text):
    if text not in said: print(text, flush=True)
    said.add(text)
def give_up(*_):
    say(f"GAVE UP: another heavy job still held {lock} after {limit} s")
    sys.exit(75)
def ci_waits():  # a marker 2 minutes old was left behind; one that is gone, even just now, means no
    try: return time.time() - os.stat(marker).st_mtime < 120
    except OSError: return False
signal.signal(signal.SIGALRM, give_up)
while True:  # the same order as the server script for heavy jobs, photo-studio-tools/remote
    while ci_waits() and time.monotonic() < end:
        say("a CI job is waiting for this computer; it goes first")
        time.sleep(min(5, max(0, end - time.monotonic())))
    try: fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        left = end - time.monotonic()
        if left <= 0: give_up()
        say("waiting for another heavy job to finish")
        signal.setitimer(signal.ITIMER_REAL, left)
        fcntl.flock(fd, fcntl.LOCK_EX)
        signal.setitimer(signal.ITIMER_REAL, 0)
    if not ci_waits() or time.monotonic() >= end: break
    fcntl.flock(fd, fcntl.LOCK_UN)
    time.sleep(2)' "$fd" "${LOCK_WAIT:-1800}" "$LOCK" "$marker" & waiting=$!
  wait "$waiting" || exit $?
  waiting=
  # Once more, from a new process: nothing starts unless this file really holds the lock
  if ! "$python" -c 'import fcntl, sys; fcntl.flock(int(sys.argv[1]), fcntl.LOCK_EX | fcntl.LOCK_NB)' "$fd" 2>/dev/null; then
    echo "LOST the lock $LOCK before starting"; exit 75
  fi
fi
if [ -f "$note" ] && [ -O "$note" ] && [ ! -L "$note" ]; then
  { read -r left; read -r left_out; } < "$note"
  close_chrome "$left_out"
  if [ -n "$left" ] && ps -ww -o command= -p "$left" | grep -q "frontend/checks/serve.py"; then kill "$left"; fi
  rm -f "$note"
fi

# This run's token: the checks delete images only on a server that answers with it (guard.mjs)
export CHECK_TOKEN=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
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
case $check in cards) export FAKE_GUESS=${FAKE_GUESS:-laptop};; items|groupshots|burst|appcam) export STUDIO_ITEMS=1;; esac
"$python" frontend/checks/serve.py > "$OUT/server.log" 2>&1 9>&- & server=$!
printf '%s\n' "$server" "$OUT" > "$note"
for i in $(seq 120); do curl -sf "http://127.0.0.1:$PORT/api/health" >/dev/null && break; sleep .5; done
node "frontend/checks/$check.mjs" "http://127.0.0.1:$PORT" ${sizes[@]+"${sizes[@]}"} > >(exec 9>&-; exec tee "$OUT/check.log") 2>&1 9>&- & node=$!  # in the background, so a signal is answered at once
wait "$node"; code=$?; node=
sleep .2  # tee's last lines
# Some checks list problems and still exit 0
if [ "$code" = 0 ] && grep -q ": PROBLEMS" "$OUT/check.log"; then code=1; fi
echo "server errors:"; grep -E " 5[0-9][0-9] |Traceback" "$OUT/server.log" | head -5
if [ "${SHOTS:-0}" = 1 ]; then echo "===SHOTS==="; (cd "$OUT" && tar czf - ./*.png 2>/dev/null | base64 | tr -d '\n'); echo; echo "===SHOTS==="; fi
exit $code
