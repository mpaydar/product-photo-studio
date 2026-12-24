#!/bin/bash
# Browser checks with fake models. From the repository root:
#   frontend/checks/run.sh CHECK WxH... [build]
# CHECK is a file in this folder without .mjs (colsave, notes, textnotes, cards, retake). The pages are built
# first when "build" is given or there are none. Uses public stand-ins only (STANDINS, default
# ~/photo-studio/standins). Screenshots and downloads go to OUT (default $TMPDIR/checks); with SHOTS=1 the
# screenshots are printed at the end as a base64 tar between ===SHOTS=== lines, to bring them back.
set -u
cd "$(dirname "$0")/../.." || exit 1
check=$1; shift
sizes=(); build=0
for a in "$@"; do [ "$a" = build ] && build=1 || sizes+=("$a"); done
export OUT=${OUT:-${TMPDIR:-/tmp}/checks} CHECK_DATA=${CHECK_DATA:-${TMPDIR:-/tmp}/check-data} PORT=${PORT:-8029}
if [ $build = 1 ] || [ ! -f frontend/dist/index.html ]; then (cd frontend && npx vite build 2>&1 | grep -E "built|rror") || exit 1; fi
# The previous check's server may still be closing
for i in $(seq 40); do ss -ltn | grep -q "127.0.0.1:$PORT " || break; sleep .5; done
if ss -ltn | grep -q "127.0.0.1:$PORT "; then echo "PORT $PORT BUSY"; exit 1; fi
rm -rf "$CHECK_DATA" "$OUT"; mkdir -p "$CHECK_DATA" "$OUT"
case $check in cards) export FAKE_GUESS=${FAKE_GUESS:-laptop};; items|angles) export STUDIO_ITEMS=1;; esac
python frontend/checks/serve.py > "$OUT/server.log" 2>&1 & server=$!
trap 'kill $server 2>/dev/null; wait $server 2>/dev/null' EXIT
for i in $(seq 120); do curl -sf "http://127.0.0.1:$PORT/api/health" >/dev/null && break; sleep .5; done
node "frontend/checks/$check.mjs" "http://127.0.0.1:$PORT" ${sizes[@]+"${sizes[@]}"}; code=$?
echo "server errors:"; grep -E " 5[0-9][0-9] |Traceback" "$OUT/server.log" | head -5
if [ "${SHOTS:-0}" = 1 ]; then echo "===SHOTS==="; (cd "$OUT" && tar czf - ./*.png 2>/dev/null | base64 -w0); echo; echo "===SHOTS==="; fi
exit $code
