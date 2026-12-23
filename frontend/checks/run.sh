#!/bin/bash
# Browser checks with fake models, on Linux and macOS. From the repository root:
#   frontend/checks/run.sh CHECK WxH... [build]
# CHECK is a file in this folder without .mjs (colsave, notes, textnotes, cards, retake). The pages are built
# first when "build" is given or there are none. Uses public stand-ins only (STANDINS, default
# ~/photo-studio/standins, or drawn by standins.py if there are none). Screenshots and downloads go to OUT
# (default $TMPDIR/checks); with SHOTS=1 the screenshots are printed at the end as a base64 tar between
# ===SHOTS=== lines, to bring them back. CHROME: the browser to use.
#
# One Chrome at a time: the team runs checks one after another, to go easy on the computer. A second run from the
# same checkout waits for the first. PARALLEL (default 1) is how many may run at once; above 1, each run gets its
# own ports and folders. Don't raise it on a computer someone is using.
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
PARALLEL=${PARALLEL:-1}
[[ $PARALLEL =~ ^[1-9][0-9]*$ ]] || { echo "PARALLEL must be 1 or more"; exit 1; }

# Everything this run started is stopped on every way out; only kill -9 of this script itself can't be caught,
# and then the next run from this checkout stops what it left. Checks start Chrome in a process group of its own.
slot=; server=; node=
close_chrome() { [ -n "$1" ] && pkill -KILL -f "user-data-dir=$1/" 2>/dev/null; }
cleanup() {
  trap '' INT TERM HUP
  [ -n "$node" ] && kill "$node" 2>/dev/null && wait "$node" 2>/dev/null
  if [ -n "$server" ]; then close_chrome "$OUT"; kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; fi
  [ -n "$slot" ] && rm -rf "$slot"
}
trap cleanup EXIT
trap 'exit 130' INT; trap 'exit 143' TERM; trap 'exit 129' HUP

# Take one of the PARALLEL places of this checkout. A place whose run is gone is free again.
place=${TMPDIR:-/tmp}/checks-place-$(pwd | cksum | cut -d' ' -f1)
said=0
while [ -z "$slot" ]; do
  for n in $(seq "$PARALLEL"); do
    if mkdir "$place-$n" 2>/dev/null; then slot=$place-$n; echo $$ > "$slot/pid"; break; fi
    holder=$(cat "$place-$n/pid" 2>/dev/null)
    if [ -n "$holder" ] && ! kill -0 "$holder" 2>/dev/null; then
      close_chrome "$(cat "$place-$n/out" 2>/dev/null)"
      left=$(cat "$place-$n/server" 2>/dev/null)
      if [ -n "$left" ] && ps -ww -o command= -p "$left" | grep -q "frontend/checks/serve.py"; then kill "$left"; fi
      rm -rf "$place-$n"
    fi
  done
  [ -n "$slot" ] && break
  [ $said = 0 ] && echo "waiting for the check that is running (one at a time)"; said=1
  sleep 1
done

if [ "$PARALLEL" -gt 1 ]; then
  # One for Chrome (CDP) and one for the server
  read -r free cdp < <("$python" - <<'PY'
import random, socket
def bind(port):
    s = socket.socket(); s.bind(("127.0.0.1", port)); return s
server = bind(0)
while True:
    port = random.randrange(20000, 32000)
    try:
        bind(port)
        break
    except OSError:
        pass
print(server.getsockname()[1], port)
PY
  )
  own=$(mktemp -d "${TMPDIR:-/tmp}/checks-$check.XXXXXX") || exit 1
  export PORT=${PORT:-$free} CDP=${CDP:-$cdp} OUT=${OUT:-$own/out} CHECK_DATA=${CHECK_DATA:-$own/data}
  echo "port $PORT, Chrome port $CDP, output $OUT"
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
"$python" frontend/checks/serve.py > "$OUT/server.log" 2>&1 & server=$!
echo "$server" > "$slot/server"; echo "$OUT" > "$slot/out"
for i in $(seq 120); do curl -sf "http://127.0.0.1:$PORT/api/health" >/dev/null && break; sleep .5; done
node "frontend/checks/$check.mjs" "http://127.0.0.1:$PORT" ${sizes[@]+"${sizes[@]}"} > >(tee "$OUT/check.log") 2>&1 & node=$!  # in the background, so a signal is answered at once
wait "$node"; code=$?; node=
sleep .2  # tee's last lines
# Some checks list problems and still exit 0
if [ "$code" = 0 ] && grep -q ": PROBLEMS" "$OUT/check.log"; then code=1; fi
echo "server errors:"; grep -E " 5[0-9][0-9] |Traceback" "$OUT/server.log" | head -5
if [ "${SHOTS:-0}" = 1 ]; then echo "===SHOTS==="; (cd "$OUT" && tar czf - ./*.png 2>/dev/null | base64 | tr -d '\n'); echo; echo "===SHOTS==="; fi
exit $code
