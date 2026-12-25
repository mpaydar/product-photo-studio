#!/bin/bash
# The whole way in the Simulator: our page over the camera's picture, a full-size photo upright and sideways, the
# phone's own file read back (no place in it), its deletion, and the camera off once closed.
#   lockf -k /private/tmp/claude-501/studio-heavy.lock native/iphone-trial/check-sim.sh SIMULATOR_ID
# Needs: npm ci --ignore-scripts here and in frontend, and PYTHON with the server's
# packages (Pillow 13: older ones can't read photos macOS writes). Boots the simulator and leaves it on. Pictures, logs
# and the server's data go to a new folder each time, named at the end; BUILD keeps the compiled app between runs.
set -eu
cd "$(dirname "$0")"
id=$1 python=${PYTHON:-python3} out=$(mktemp -d)
build=${BUILD:-$out/build}
export PORT=${PORT:-8041} PYTHONDONTWRITEBYTECODE=1 CI=1
export STUDIO_SERVER_URL=http://127.0.0.1:$PORT STUDIO_APP_KEY=$(openssl rand -hex 16)
app=studio.productphoto.trial bad=0
echo "output: $out"
js() { "$python" checks.py js "$1" | tr -d '\n'; echo; }

if curl -s -o /dev/null "$STUDIO_SERVER_URL"; then echo "PORT $PORT BUSY"; exit 1; fi
node pack.js --driver
npx --no-install cap sync ios > "$out/sync.log" 2>&1
xcodebuild build -project ios/App/App.xcodeproj -scheme App -configuration Debug -destination "generic/platform=iOS Simulator" \
  -derivedDataPath "$build" ARCHS=arm64 CODE_SIGNING_ALLOWED=NO -quiet > "$out/build.log" 2>&1 || { grep "error:" "$out/build.log"; exit 1; }
# Closed before the server starts: an app left open would take the first command and be gone
xcrun simctl bootstatus "$id" -b > /dev/null
xcrun simctl terminate "$id" $app 2>/dev/null || true
mkdir "$out/data"
"$python" checks.py serve "$out/data" > "$out/server.log" 2>&1 & server=$!
trap 'kill $server 2>/dev/null; xcrun simctl terminate "$id" $app 2>/dev/null || true' EXIT
for _ in $(seq 60); do curl -sf -A "StudioTrial/$STUDIO_APP_KEY" "$STUDIO_SERVER_URL/api/health" > /dev/null && break; sleep .5; done
xcrun simctl install "$id" "$build/Build/Products/Debug-iphonesimulator/App.app"
xcrun simctl launch "$id" $app > /dev/null
files=$(xcrun simctl get_app_container "$id" $app data)/tmp/studio-camera

js 'for (let i = 0; i < 40; i++) { const b = [...document.querySelectorAll("button")].find((b) => /Take photo/.test(b.innerText)); if (b) { b.click(); break } await new Promise((r) => setTimeout(r, 250)) }
  await new Promise((r) => setTimeout(r, 2000)); if (!document.querySelector("[role=dialog]")) throw new Error("no camera screen"); return "camera open"'

look() { # NAME ORIENTATION: what's on the screen, and the photo's file
  echo "== $1"
  js 'const P = Capacitor.Plugins.StudioCamera, r = window.photo = await P.capture({}), b = await createImageBitmap(await (await fetch(r.webPath)).blob());
    if (b.width !== r.width || b.height !== r.height) throw new Error("the page sees another size"); return {photo: [r.width, r.height]}'
  cp "$files"/*.jpg "$out/$1.jpg"
  "$python" ../studio-camera/checks/privacy.py --one "$out/$1.jpg" "$2" || bad=1
  js 'await Capacitor.Plugins.StudioCamera.releasePhoto({webPath: photo.webPath}); return "released"'
  [ -z "$(ls "$files")" ] || { echo "  WRONG the photo is still on the phone"; bad=1; }
  xcrun simctl io "$id" screenshot "$out/$1.png" > /dev/null 2>&1
  js 'const q = [...document.querySelectorAll("[role=dialog] div")].map((e) => e.getBoundingClientRect()).filter((q) => q.width > 200 && q.height > 200).at(-1); return [q.x, q.y, q.width, q.height, innerWidth]' > "$out/box.json"
  "$python" checks.py screen "$out/$1.png" "$out/box.json" || bad=1
}
look upright 6
xcrun simctl spawn "$id" notifyutil -p studio-camera.turn; sleep 2.5
look sideways 1
xcrun simctl spawn "$id" notifyutil -p studio-camera.turn; sleep 2.5

echo "== the shutter, up to the server"
js 'document.querySelector("[role=dialog] button[aria-label^=\"Take photo\"]").click(); await new Promise((r) => setTimeout(r, 6000)); return "taken"'
if grep -q '"POST /api/upload HTTP/1.1" 200' "$out/server.log"; then echo "  ok    uploaded"; else echo "  WRONG no upload"; bad=1; fi
[ -z "$(ls "$files")" ] || { echo "  WRONG the page didn't give the photo back"; bad=1; }
echo "== a photo over the server's 25 MB"
js 'const real = window.fetch; window.fetch = async (...a) => { const r = await real(...a); return String(a[0]).includes("_capacitor_file_") ? new Response(new Blob([await r.blob(), new Uint8Array(26 * 1024 * 1024)], {type: "image/jpeg"})) : r };
  document.querySelector("[role=dialog] button[aria-label^=\"Take photo\"]").click(); await new Promise((r) => setTimeout(r, 4000)); window.fetch = real; return "taken"'
echo "== closed"
js 'document.querySelector("[aria-label=\"Close camera\"]").click(); await new Promise((r) => setTimeout(r, 1000));
  try { await Capacitor.Plugins.StudioCamera.previewFrame({maxSide: 64}) } catch { return "camera off" } throw new Error("the camera is still on")'
js 'const said = document.body.innerText.match(/[^\n]*25 MB[^\n]*/); if (!said) throw new Error("nothing says why"); return "the page says: " + said[0]' | tee "$out/said"
grep -q "the page says" "$out/said" || { echo "  WRONG a too large photo fails silently"; bad=1; }

echo "== the page loads anew with the camera on and a photo not given back"
js 'const b = [...document.querySelectorAll("button")].find((b) => /Take photo/.test(b.innerText)); b.click(); await new Promise((r) => setTimeout(r, 1500));
  const P = Capacitor.Plugins.StudioCamera; await P.capture({}); history.replaceState(null, "", "#x"); location.hash = "y"; await new Promise((r) => setTimeout(r, 700));
  await P.previewFrame({maxSide: 64}); return "a changed # leaves the camera on"' | tee "$out/hash"
grep -q "leaves the camera on" "$out/hash" || { echo "  WRONG a changed # stopped the camera"; bad=1; }
[ -n "$(ls "$files")" ] || { echo "  WRONG there should be a photo now"; bad=1; }
js 'setTimeout(() => location.reload(), 200); return "loading"'
sleep 4
js 'try { await Capacitor.Plugins.StudioCamera.previewFrame({maxSide: 64}) } catch { return "camera off after a load" } throw new Error("the camera is still on")' | tee "$out/load"
grep -q "camera off" "$out/load" || { echo "  WRONG the camera stayed on"; bad=1; }
[ -z "$(ls "$files" 2>/dev/null)" ] || { echo "  WRONG the photo stayed on the phone"; bad=1; }
if grep -E " 5[0-9][0-9] |Traceback" "$out/server.log"; then bad=1; fi
if [ $bad = 0 ]; then echo "ALL OK, pictures in $out"; else echo "PROBLEMS, see $out"; exit 1; fi
