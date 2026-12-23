#!/bin/bash
# Browser checks with fake models, on Linux and macOS. From the repository root:
#   frontend/checks/run.sh CHECK WxH... [build]
# CHECK is a file in this folder without .mjs (colsave, notes, textnotes, cards, retake). The pages are built
# first when "build" is given or there are none. Uses public stand-ins only (STANDINS, default
# ~/photo-studio/standins, or drawn by standins.py if there are none). Screenshots and downloads go to OUT (default $TMPDIR/checks); with SHOTS=1 the
# screenshots are printed at the end as a base64 tar between ===SHOTS=== lines, to bring them back.
# PARALLEL=1 gives this run its own ports and folders (printed first), so several can run at once, the same
# check included. Build once before, not in each: they share frontend/dist. CHROME: the browser to use.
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
if [ "${PARALLEL:-0}" = 1 ]; then
  # CDP and the port after it (devices uses two browsers), and one for the server
  read -r free cdp < <("$python" - <<'PY'
import random, socket
def bind(port):
    s = socket.socket(); s.bind(("127.0.0.1", port)); return s
server = bind(0)
while True:
    port = random.randrange(20000, 32000)
    try:
        bind(port), bind(port + 1)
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
trap 'kill $server 2>/dev/null; wait $server 2>/dev/null' EXIT
for i in $(seq 120); do curl -sf "http://127.0.0.1:$PORT/api/health" >/dev/null && break; sleep .5; done
node "frontend/checks/$check.mjs" "http://127.0.0.1:$PORT" ${sizes[@]+"${sizes[@]}"} | tee "$OUT/check.log"; code=${PIPESTATUS[0]}
# Some checks list problems and still exit 0
if [ "$code" = 0 ] && grep -q ": PROBLEMS" "$OUT/check.log"; then code=1; fi
echo "server errors:"; grep -E " 5[0-9][0-9] |Traceback" "$OUT/server.log" | head -5
if [ "${SHOTS:-0}" = 1 ]; then echo "===SHOTS==="; (cd "$OUT" && tar czf - ./*.png 2>/dev/null | base64 | tr -d '\n'); echo; echo "===SHOTS==="; fi
exit $code
