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
xcrun simctl uninstall "$id" $app # and what an earlier run or tester chose in it
xcrun simctl install "$id" "$build/Build/Products/Debug-iphonesimulator/App.app"
xcrun simctl launch "$id" $app > /dev/null
files=$(xcrun simctl get_app_container "$id" $app data)/tmp/studio-camera

js 'for (let i = 0; i < 40; i++) { const b = [...document.querySelectorAll("button")].find((b) => /Take photo/.test(b.innerText)); if (b) { b.click(); break } await new Promise((r) => setTimeout(r, 250)) }
  await new Promise((r) => setTimeout(r, 2000)); if (!document.querySelector("[role=dialog]")) throw new Error("no camera screen"); return "camera open"'

# The Simulator has no motion sensor: the angle isn't measured, that is said, and the shutter works by hand
js 'const d = document.querySelector("[role=dialog]"); if (!d.innerText.includes("The angle isn\u0027t measured") || d.querySelector("[data-check=Angle]").dataset.mark !== "none" || d.querySelector("[data-glass]") || d.querySelector("button[aria-label^=\"Take photo\"]").disabled) throw new Error("without an angle: " + d.innerText); return "no angle, and it says so"' | tee "$out/angle"
grep -q "it says so" "$out/angle" || { echo "  WRONG without an angle"; bad=1; }

look() { # NAME ORIENTATION: what's on the screen, and the photo's file
  echo "== $1"
  js 'const P = Capacitor.Plugins.StudioCamera, r = window.photo = await P.capture({}), b = await createImageBitmap(await (await fetch(r.webPath)).blob());
    if (b.width !== r.width || b.height !== r.height) throw new Error("the page sees another size"); return {photo: [r.width, r.height]}'
  cp "$files"/*.jpg "$out/$1.jpg"
  "$python" ../studio-camera/checks/privacy.py --one "$out/$1.jpg" "$2" || bad=1
  js 'await Capacitor.Plugins.StudioCamera.releasePhoto({webPath: photo.webPath}); return "released"'
  [ -z "$(ls "$files")" ] || { echo "  WRONG the photo is still on the phone"; bad=1; }
  xcrun simctl io "$id" screenshot "$out/$1.png" > /dev/null 2>&1
  js 'const q = document.querySelector("[data-camera-picture]").getBoundingClientRect(); return [q.x, q.y, q.width, q.height, innerWidth]' > "$out/box.json"
  "$python" checks.py screen "$out/$1.png" "$out/box.json" || bad=1
}
look upright 6
xcrun simctl spawn "$id" notifyutil -p studio-camera.turn; sleep 2.5
look sideways 1
xcrun simctl spawn "$id" notifyutil -p studio-camera.turn; sleep 2.5

echo "== a tap on the picture, lenses, zoom, exposure, light"
js 'const P = Capacitor.Plugins.StudioCamera, must = (ok, what) => { if (!ok) throw new Error(what) }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const refused = async (f) => { try { await f() } catch (e) { return e.code } return "accepted" };
  const green = async () => { const f = await P.previewFrame({maxSide: 640}), i = new Image(); i.src = "data:image/jpeg;base64," + f.jpeg; await i.decode();
    const c = Object.assign(document.createElement("canvas"), {width: f.width, height: f.height}).getContext("2d"); c.drawImage(i, 0, 0);
    const [r, g, b] = c.getImageData(f.width * .25, f.height * .75, 1, 1).data; return g > r + 60 && g > b + 60 };
  must(!(await green()), "a point before the tap");
  const at = document.querySelector("[data-camera-picture]"), q = at.getBoundingClientRect();
  const finger = (type) => at.dispatchEvent(new PointerEvent(type, {bubbles: true, pointerId: 7, pointerType: "touch", clientX: q.x + q.width * .25, clientY: q.y + q.height * .75}));
  finger("pointerdown"); await wait(60); finger("pointerup"); await wait(400);
  must(await green(), "the tap is not where the finger was");
  const {lenses, current, main} = await P.listLenses(); must(lenses.length === 3 && current === main, "lenses");
  const can = await P.capabilities(); must(can.caps.torch && can.caps.zoom.max > 2 && can.caps.exposureCompensation.max === 2, "capabilities");
  await P.setExposureBias({ev: 1}); await P.selectLens({id: lenses.find((l) => l.kind === "telephoto").id}); await P.setZoom({zoom: 2});
  let r = await P.capture({}); await P.releasePhoto({webPath: r.webPath});
  must(/Telephoto/.test(r.lens) && r.zoom === 2 && r.exposureBias === 1, "photo: " + [r.lens, r.zoom, r.exposureBias]);
  for (const f of ["lockFocus", "lockExposure", "unlockFocus", "unlockExposure"]) await P[f]();
  await P.setTorch({on: true}); await P.setTorch({on: false});
  const no = [await refused(() => P.selectLens({id: "none"})), await refused(() => P.setZoom({zoom: "2"})), await refused(() => P.setFocusExposurePoint({x: .5}))];
  must(no.join() === "lens,unsupported,unsupported", "wrong values: " + no);
  await P.selectLens({id: main}); r = await P.capture({}); await P.releasePhoto({webPath: r.webPath});
  must(r.zoom === 1 && r.exposureBias === 1, "a new lens starts at zoom 1 and keeps the exposure"); await P.setExposureBias({ev: 0}); return "controls work"' | tee "$out/controls"
grep -q "controls work" "$out/controls" || { echo "  WRONG controls"; bad=1; }

echo "== the distance: none, measured (LiDAR runs by itself), lost, too close, by hand; its row covers nothing"
lidar() { xcrun simctl spawn "$id" notifyutil -s studio-camera.distance "$1" -p studio-camera.distance; sleep 1.5; }
strip() { # WHAT IT SAYS
  js 'const s = document.querySelector("[data-distance]"), q = s.getBoundingClientRect(), apart = (e) => { const r = e.getBoundingClientRect(); return r.right <= q.left + 1 || r.left >= q.right - 1 || r.bottom <= q.top + 1 || r.top >= q.bottom - 1 };
    if (!apart(document.querySelector("[data-camera-picture]")) || !apart(document.querySelector("[role=dialog] button[aria-label^=\"Take photo\"]"))) throw new Error("the distance covers the picture or the shutter");
    if (q.left < 0 || q.right > innerWidth || q.bottom > innerHeight || s.scrollWidth > s.clientWidth) throw new Error("the distance is off the screen");
    return s.innerText.replace(/\s+/g, " ").replace("\u00b7", "at").replace("\u25be", "v")' | tee "$out/strip"
  grep -q "$1" "$out/strip" || { echo "  WRONG not: $1"; bad=1; }
}
press() { js "[...document.querySelectorAll('[data-distance] button')].find((b) => b.getAttribute('aria-label').includes('$1')).click(); await new Promise((r) => setTimeout(r, 700)); return 'pressed $1'"; }
lidar 1; strip "distance not measured at 1x v 1x 2x"
js 'const P = Capacitor.Plugins.StudioCamera, d = await P.distance(); if (d.minFocusM !== 0.2 || "metres" in d) throw new Error(JSON.stringify(d)); return "closest focus known"' | tee "$out/closest"
grep -q "closest focus known" "$out/closest" || { echo "  WRONG no closest focus with the distance"; bad=1; }
lidar 320; strip "32 cm measured at 1x v 1x 2x"
xcrun simctl io "$id" screenshot "$out/distance.png" > /dev/null 2>&1
lidar 150; js 'if (!document.querySelector("[role=dialog]").innerText.includes("too close to be sharp")) throw new Error("no tip"); return "says too close"' | tee "$out/near"
grep -q "says too close" "$out/near" || { echo "  WRONG 15 cm measured, and no tip"; bad=1; }
xcrun simctl io "$id" screenshot "$out/near.png" > /dev/null 2>&1
lidar 0; strip "distance not measured at 1x v 1x 2x"
lidar 334
only1x() { xcrun simctl spawn "$id" notifyutil -s studio-camera.lidar-1x "$1" -p studio-camera.lidar-1x; sleep .5; }
only1x 1; press "Zoom 2x"; strip "distance not measured at 2x"
photo() { js 'const r = await Capacitor.Plugins.StudioCamera.capture({}); await Capacitor.Plugins.StudioCamera.releasePhoto({webPath: r.webPath}).catch(() => 0); return "photo at " + r.zoom + "x, depth " + (r.depth ? "yes" : "no, " + r.noDepth)' | tee "$out/photo"; grep -q "$1" "$out/photo" || { echo "  WRONG not: $1"; bad=1; }; }
photo "photo at 2x, depth no, lens"
press "Zoom 1x"; strip "33 cm measured at 1x"; photo "photo at 1x, depth yes"; only1x 0 # it comes back by itself
press "Zoom 2x"; strip "33 cm measured at 2x"
press "by hand"; strip "15 20 30 40 60 100 None"
xcrun simctl io "$id" screenshot "$out/distances.png" > /dev/null 2>&1
press "30 cm"; strip "33 cm measured at 2x" # LiDAR's own reading counts; the one by hand only without it
lidar 0; strip "30 cm by hand at 2x"
xcrun simctl spawn "$id" notifyutil -p studio-camera.turn; sleep 2.5; strip "30 cm by hand at 2x"
js 'const P = Capacitor.Plugins.StudioCamera, r = await P.capture({}); await P.releasePhoto({webPath: r.webPath}); const s = screen.orientation?.angle ?? window.orientation; if (r.width < r.height || (r.turned + s + 360) % 360 !== 90) throw new Error("camera " + r.turned + ", screen " + s); return "turned alike"' | tee "$out/turned"
grep -q "turned alike" "$out/turned" || { echo "  WRONG camera and screen are not turned alike"; bad=1; }
xcrun simctl io "$id" screenshot "$out/distance-sideways.png" > /dev/null 2>&1
xcrun simctl spawn "$id" notifyutil -p studio-camera.turn; sleep 2.5
lidar 334; strip "33 cm measured at 2x"

echo "== the shutter, up to the server"
js 'document.querySelector("[role=dialog] button[aria-label^=\"Take photo\"]").click(); setTimeout(() => Capacitor.Plugins.StudioCamera.setZoom({zoom: 1}), 150); await new Promise((r) => setTimeout(r, 6000)); return "taken"'
if grep -q '"POST /api/upload HTTP/1.1" 200' "$out/server.log"; then echo "  ok    uploaded"; else echo "  WRONG no upload"; bad=1; fi
"$python" - "$out/data" <<'PY' || bad=1
import json, pathlib, sqlite3, struct, sys, time
data = pathlib.Path(sys.argv[1])
for _ in range(20): # the server's figure for the edge comes with a later look at the photo
    kept = [json.loads(f.read_text()) for f in (data / "trial-shots").glob("*.json")]
    if kept and kept[0]["edge_contact"] is not None:
        break
    time.sleep(.5)
photos = [r[0] for r in sqlite3.connect(f"file:{next(data.rglob('library.db'))}?mode=ro", uri=True).execute("SELECT id FROM photos")]
want = {"source": "measured", "distance_cm": 33.4, "manual_cm": 30, "measured_cm": 33.4, "lidar_on": True, "zoom": 2, "zoom_native": True, "lens": "wide",
        "iso": 64, "exposure_ms": 8, "light_on": False, "white_red": 2, "white_blue": 1.5, "exposure_offset": -0.25,
        "depth": "stream", "depth_width": 240, "depth_height": 320, "depth_age_ms": 20, "depth_measured": 1, "no_depth": None, "camera_turn": 90, "screen_turn": 0, "turn_fits": True, "released": None}
ok = len(kept) == 1 and [kept[0]["id"]] == photos and all(kept[0][k] == v for k, v in want.items()) and type(kept[0]["soft"]) is bool and kept[0]["sharp_norm"] is not None and kept[0]["profile"] and kept[0]["edge_contact"] == 0
print("  ok   " if ok else "  WRONG", "the photo's record:", kept, "" if ok else photos)
# The map at the server, 240 x 320 upright: the drawn box at 33 cm in the middle, the rest 1 m
maps = [f for f in data.rglob("*") if f.is_file() and f.stat().st_size == 240 * 320 * 2]
at = lambda b, x, y: struct.unpack_from("<e", b, (y * 240 + x) * 2)[0]
near = [abs(at(f.read_bytes(), 120, 160) - .334) < .001 and abs(at(f.read_bytes(), 5, 5) - 1.002) < .002 for f in maps]
print("  ok   " if near == [True] else "  WRONG", "the depth map at the server:", len(maps))
ok = ok and near == [True]
sys.exit(not ok)
PY
lidar 0; strip "distance not measured" # the one by hand was for that photo only

echo "== an item that runs out of the picture: the server's own figure, the warning, the record"
lidar 334; press "Zoom 2x"; touch "$out/data/cut-off"
js 'const d = document.querySelector("[role=dialog]"); if (d.innerText.includes("Cut off?")) throw new Error("said for the photo that fits");
  d.querySelector("button[aria-label^=\"Take photo\"]").click(); for (let i = 0; i < 48; i++) { await new Promise((r) => setTimeout(r, 250)); if (d.innerText.includes("Cut off?")) return "says cut off" } throw new Error("no warning: " + d.innerText)' | tee "$out/cut-off"
grep -q "says cut off" "$out/cut-off" || { echo "  WRONG no cut-off warning"; bad=1; }
xcrun simctl io "$id" screenshot "$out/cut-off.png" > /dev/null 2>&1; sleep 1
"$python" - "$out/data" <<'PY' || bad=1
import json, pathlib, sys
got = sorted(json.loads(f.read_text())["edge_contact"] for f in (pathlib.Path(sys.argv[1]) / "trial-shots").glob("*.json"))
ok = len(got) == 2 and got[0] == 0 and got[1] >= .15
print("  ok   " if ok else "  WRONG", "how much of a side the items touch:", got)
sys.exit(not ok)
PY
[ -z "$(ls "$files")" ] || { echo "  WRONG the page didn't give the photo back"; bad=1; }
echo "== a photo over the server's 25 MB"
js 'const real = window.fetch; window.fetch = async (...a) => { const r = await real(...a); return String(a[0]).includes("_capacitor_file_") ? new Response(new Blob([await r.blob(), new Uint8Array(26 * 1024 * 1024)], {type: "image/jpeg"})) : r };
  document.querySelector("[role=dialog] button[aria-label^=\"Take photo\"]").click(); await new Promise((r) => setTimeout(r, 4000)); window.fetch = real; return "taken"'
echo "== closed"
js 'document.querySelector("[aria-label=\"Close camera\"]").click(); await new Promise((r) => setTimeout(r, 1000));
  try { await Capacitor.Plugins.StudioCamera.previewFrame({maxSide: 64}) } catch { return "camera off" } throw new Error("the camera is still on")'
js 'const said = document.body.innerText.match(/[^\n]*25 MB[^\n]*/); if (!said) throw new Error("nothing says why"); return "the page says: " + said[0]' | tee "$out/said"
grep -q "the page says" "$out/said" || { echo "  WRONG a too large photo fails silently"; bad=1; }

js 'const l = document.querySelector("[data-shot-label]")?.innerText; if (l !== "33 cm measured · 2x") throw new Error("the label says: " + l); const d = document.querySelector("[data-depth-label]")?.innerText; if (d !== "depth saved, usual edge") throw new Error("the depth label says: " + d); return "beside the photo: " + l + ", " + d' | tee "$out/label"
grep -q "beside the photo" "$out/label" || { echo "  WRONG no label beside the photo"; bad=1; }
xcrun simctl io "$id" screenshot "$out/label.png" > /dev/null 2>&1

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
