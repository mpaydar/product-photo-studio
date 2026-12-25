// node camera.mjs <base url> <WxH...>: the camera in the page (camera-1): Chrome's own fake camera (a moving test
// pattern, no photos of anyone), the guides, the level from a set tilt, one tip at a time, Ready, capture and upload
import fs from "node:fs"; import { spawn } from "node:child_process";
const [U, ...sizes] = process.argv.slice(2), D = process.env.OUT || (process.env.TMPDIR || "/tmp") + "/checks", sleep = (t) => new Promise((r) => setTimeout(r, t));
fs.mkdirSync(D, { recursive: true }); fs.rmSync(D + "/prof-cam", { recursive: true, force: true });
const CDP = process.env.CDP || "9351";
const ch = spawn(process.env.CHROME || "google-chrome", ["--headless=new", "--remote-debugging-port=" + CDP, "--user-data-dir=" + D + "/prof-cam", "--no-first-run", "--disable-component-update",
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "about:blank"], { stdio: "ignore", detached: true });
const end = (code) => { try { process.kill(-ch.pid, "SIGKILL"); } catch {} process.exit(code); };
process.on("exit", () => { try { process.kill(-ch.pid, "SIGKILL"); } catch {} });
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => end(1));
process.on("uncaughtException", (e) => { console.log("ERROR", e?.stack); end(1); }); process.on("unhandledRejection", (e) => { console.log("ERROR", e?.stack); end(1); });
setTimeout(() => { console.log("TIMEOUT"); end(1); }, +(process.env.LIMIT || 240000));
for (let i = 0, v; i < 60 && !v; i++) { await sleep(250); try { v = await (await fetch(`http://127.0.0.1:${CDP}/json/version`)).json(); } catch {} }
const open = async () => {
  const t = await (await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`, { method: "PUT" })).json(); const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let k = 0; const Q = {}, bad = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) Q[m.id]?.(m.result ?? m); else if (m.method == "Runtime.exceptionThrown") bad.push("JS " + m.params.exceptionDetails.exception?.description); else if (m.method == "Runtime.consoleAPICalled" && m.params.type == "error") bad.push("console " + m.params.args.map((a) => a.value ?? a.description).join(" ")); };
  const c = (method, params = {}) => new Promise((r) => { Q[++k] = r; ws.send(JSON.stringify({ id: k, method, params })); });
  const ev = async (x) => { const r = await c("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true, userGesture: true }); return r.exceptionDetails ? "ERR " + r.exceptionDetails.exception?.description : r.result?.value; };
  return { c, ev, bad };
};
const until = async (f, ms = 8000) => { for (let t = 0; t < ms; t += 200) { if (await f()) return true; await sleep(200); } return false; };
let failed = [];
for (const size of sizes) {
  const [W, H] = size.split("x").map(Number), touch = W < 1024, problems = [];
  const ok = (name, x, more = "") => { if (!x) problems.push(name); console.log(W, x ? "ok  " : "FAIL", name, more); };
  const { c, ev, bad } = await open();
  for (const d of ["Page", "Runtime"]) await c(d + ".enable");
  await c("Page.setInterceptFileChooserDialog", { enabled: true }); // a picker opened by a fallback stays shut
  await c("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: touch ? 2 : 1, mobile: touch });
  if (touch) await c("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const tilt = (beta, gamma) => c("DeviceOrientation.setDeviceOrientationOverride", { alpha: 0, beta, gamma });
  await tilt(90, 0);
  const shot = async (s) => fs.writeFileSync(`${D}/camera-${W}x${H}-${s}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
  const text = () => ev("document.querySelector('[role=dialog]')?.innerText ?? ''");
  const click = async (s) => { const n = await ev(`(()=>{const b=[...document.querySelectorAll('button')].filter(b=>(b.ariaLabel||b.textContent.trim())===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);b.at(-1)?.click();return b.length})()`); ok("button " + s, n > 0); await sleep(300); };
  // The start screen says "Take photos" before any photo, "Take photo" after
  const openCam = async () => { const n = await ev(`(()=>{const b=[...document.querySelectorAll('button')].filter(b=>/^Take photos?$/.test(b.textContent.trim())&&b.offsetParent);b[0]?.click();return b.length})()`); ok("a Take photo button", n > 0); await sleep(300); };
  const images = async () => ((await (await fetch(U + "/api/images")).json()).images ?? []).length;
  // A clean start; stand-in uploads are only the fake camera's pattern
  for (const x of (await (await fetch(U + "/api/images")).json()).images ?? []) await fetch(U + "/api/images/" + x.image_id, { method: "DELETE" });
  await c("Page.navigate", { url: U + "/" }); await sleep(400); await ev("localStorage.clear()");
  // The live checks look at the picture; the fake camera's test pattern isn't a product shot, so they're forced ok
  // here and the level is what moves Ready (camtilt not set: the tilt comes from the orientation override)
  await c("Page.navigate", { url: U + "/?camtest=ok#/" }); await sleep(1500);
  ok("Take photos is offered (a camera is there)", await until(() => ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Take photos'&&b.offsetParent)")));
  await openCam();
  ok("the camera starts", await until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&v.videoWidth>0&&!v.paused})()")));
  const box = await ev("JSON.stringify((()=>{const d=document.querySelector('[role=dialog]').getBoundingClientRect(),v=document.querySelector('[role=dialog] video').getBoundingClientRect();return{d:[d.width,d.height],v:[Math.round(v.width),Math.round(v.height)]}})())").then(JSON.parse);
  ok(touch ? "full screen on a phone" : "a window on a computer", touch ? box.d[0] === W && box.d[1] === H : box.d[0] < W && box.d[0] >= 900, JSON.stringify(box));
  ok("the guides show", await ev("!!document.querySelector('[role=dialog] svg path')"));
  ok("the level and angle show", await until(() => text().then((t) => /Level 0° · Angle 0°/.test(t))), await text());
  ok("level: Ready", await until(() => ev("!!document.querySelector('button[aria-label=\"Take photo, ready\"]')"), 3000));
  await shot("1-level");
  await tilt(80, 89.9); // turned 10° clockwise (Chrome takes gamma below 90 only)
  ok("turned: one tip, to level it", await until(() => text().then((t) => t.includes("Turn the phone left to level it"))), await text());
  ok("and not Ready", await until(() => ev("!document.querySelector('button[aria-label=\"Take photo, ready\"]')"), 3000));
  await shot("2-turned");
  // Looking down: the bubble goes to the raised side, on both axes. Any angle of the phone in the table's plane is fine
  const bubble = () => ev("(()=>{const m=[...document.querySelectorAll('[role=dialog] [data-bubble]')][0];if(!m)return null;const t=new DOMMatrix(getComputedStyle(m).transform);return JSON.stringify([Math.round(t.e),Math.round(t.f)])})()");
  for (const [name, b, g, want] of [["flat", 0, 0, "[0,0]"], ["top raised", 10, 0, "[0,-40]"], ["top lowered", -10, 0, "[0,40]"], ["left raised", 0, 10, "[-40,0]"], ["right raised", 0, -10, "[40,0]"]]) {
    await tilt(b, g);
    ok("bubble: " + name, await until(async () => (await bubble()) === want, 3000), String(await bubble()));
    if (name === "top raised") await shot("2b-bubble");
  }
  // On its side with the screen turned along: level, not 180
  if (touch) {
    const turned = (angle) => c("Emulation.setDeviceMetricsOverride", { width: angle ? H : W, height: angle ? W : H, deviceScaleFactor: 2, mobile: true, screenOrientation: angle ? { type: "landscapePrimary", angle } : { type: "portraitPrimary", angle: 0 } });
    await turned(90); await tilt(0, -89.9);
    ok("on its side: level", await until(() => text().then((t) => /Level 0° · Angle 0°/.test(t)), 3000), await text());
    await shot("2c-side");
    await turned(0);
  }
  await tilt(80, 89.9); await sleep(300);
  // Capture never waits for Ready
  await click("Take photo");
  ok("1 photo taken", await until(() => text().then((t) => t.includes("1 photo"))), await text());
  await tilt(90, 0); await sleep(600);
  await click("Take photo, ready");
  ok("2 photos taken", await until(() => text().then((t) => t.includes("2 photos"))));
  ok("both uploaded", await until(async () => (await images()) === 2, 30000), String(await images()));
  const names = await ev("JSON.stringify(JSON.parse(localStorage['studio.photos']||'[]').map(p=>p.name??p.fileName))").catch(() => "");
  await click("Close camera");
  ok("closed, back on the start screen", await until(() => ev("!document.querySelector('[role=dialog]') && location.hash.replace('#','').replace('/','')===''")), await ev("location.hash"));
  // The test flag: one forced tip, and the tilt it gives
  await c("Page.navigate", { url: U + "/?camtest=glare&camtilt=0,0#/" }); await sleep(1500);
  await openCam();
  await until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&v.videoWidth>0})()"));
  ok("camtest=glare: its tip", await until(() => text().then((t) => t.includes("Glare on the item"))), await text());
  await shot("3-glare");
  await click("Close camera");
  // The live checks on the real frames: they run, say at most one tip, and never stop a photo
  await c("Page.navigate", { url: U + "/#/" }); await sleep(1500);
  await openCam();
  await until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&v.videoWidth>0})()"));
  await sleep(1500);
  const tips = await ev("[...document.querySelectorAll('[role=dialog] .cam-tip')].length");
  ok("live checks: at most one tip", tips <= 1, String(tips));
  await click("Close camera");
  // Own photos can always come in: the camera refused, and a computer with no camera at all
  const uploads = () => ev("[...document.querySelectorAll('main button')].filter(b=>b.offsetParent).map(b=>b.textContent.trim()).join('|')");
  const fresh = async (script) => { const id = (await c("Page.addScriptToEvaluateOnNewDocument", { source: script })).identifier; await c("Page.navigate", { url: U + "/#/" }); await c("Page.reload"); await sleep(1500); return id; }; // a new page, so the script runs
  let id = await fresh("navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('denied','NotAllowedError'))");
  ok("denied: Choose photos still there", /Choose photos|Add your photos/.test(await uploads()), await uploads());
  await openCam();
  ok("denied: the camera says so, with a way on", await until(() => text().then((t) => t.includes("isn't available here") && t.includes("Use your phone's camera or a photo"))), await text());
  await shot("4-denied");
  await click("Use your phone's camera or a photo");
  ok("denied: closed, the picker was opened", !(await ev("!!document.querySelector('[role=dialog]')")));
  await c("Page.removeScriptToEvaluateOnNewDocument", { identifier: id });
  id = await fresh("navigator.mediaDevices.enumerateDevices=()=>Promise.resolve([])");
  const list = await uploads();
  ok(touch ? "no camera found: a phone still offers Take photo" : "no camera on a computer: no Take photos, Choose photos still there",
    touch ? /Take photos?/.test(list) : !/Take photos?/.test(list) && /Choose photos|Add your photos/.test(list), list);
  await c("Page.removeScriptToEvaluateOnNewDocument", { identifier: id });
  ok("no errors", bad.length === 0, bad.join(" | ").slice(0, 400));
  console.log(W, "names", names);
  if (problems.length) { console.log(W, problems.length, "FAILED"); failed.push(size); } else console.log(W, "all ok");
}
for (const x of (await (await fetch(U + "/api/images")).json()).images ?? []) await fetch(U + "/api/images/" + x.image_id, { method: "DELETE" });
if (failed.length) console.log("FAILED at", failed.join(", "));
end(failed.length ? 1 : 0);
