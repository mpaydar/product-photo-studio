// node appcam.mjs <base url> <WxH...>: the camera screen as the iPhone app has it, with a stand-in for the native
// plugin that paints a drawn picture behind the page, where iOS paints the camera. Checks the layout round the Dynamic
// Island and the home bar, the one big tip, that the page stays see-through over the picture, and one photo.
import fs from "node:fs"; import { spawn } from "node:child_process";
const [U, ...sizes] = process.argv.slice(2), D = process.env.OUT || (process.env.TMPDIR || "/tmp") + "/checks", sleep = (t) => new Promise((r) => setTimeout(r, t));
const { throwaway, imagesNow } = await import("./guard.mjs");
await throwaway(U); // never anything but run.sh's throwaway server
fs.mkdirSync(D, { recursive: true });
const CDP = process.env.CDP || "9357";
const ch = spawn(process.env.CHROME || "google-chrome", ["--headless=new", "--remote-debugging-port=" + CDP, "--user-data-dir=" + D + "/prof-app", "--no-first-run", "--disable-component-update", "about:blank"], { stdio: "ignore", detached: true });
const end = (code) => { try { process.kill(-ch.pid, "SIGKILL"); } catch {} process.exit(code); };
process.on("exit", () => { try { process.kill(-ch.pid, "SIGKILL"); } catch {} });
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => end(1));
for (const s of ["uncaughtException", "unhandledRejection"]) process.on(s, (e) => { console.log("ERROR", e?.stack); end(1); });
setTimeout(() => { console.log("TIMEOUT"); end(1); }, +(process.env.LIMIT || 600000));
for (let i = 0, v; i < 60 && !v; i++) { await sleep(250); try { v = await (await fetch(`http://127.0.0.1:${CDP}/json/version`)).json(); } catch {} }

const APP = `(() => {
  const side = () => innerWidth > innerHeight, size = () => side() ? { width: 4032, height: 3024 } : { width: 3024, height: 4032 };
  const seen = window.appcam = { ev: 0, taken: [], busy: false, clash: 0, rect: null, on: false, released: 0, lidar: true, metres: 0.32, closest: 0.2, zoom: 1 };
  const picture = () => {
    const { width: w, height: h } = size(), c = document.createElement("canvas"); c.width = w / 4; c.height = h / 4;
    const x = c.getContext("2d"); x.scale(c.width / 300, c.width / 300); const H = 300 * h / w, m = H * .55;
    x.fillStyle = "#cfc8bb"; x.fillRect(0, 0, 300, H); x.fillStyle = "#9a7b5c"; x.fillRect(0, m, 300, H);
    const k = side() ? .62 : 1, cx = 150; x.translate(cx, m + 8 * k); x.scale(k, k);
    x.fillStyle = "#3d4047"; x.fillRect(-85, -105, 170, 107); x.fillStyle = "#5b7eb0"; x.fillRect(-81, -101, 162, 97);
    x.fillStyle = "#c3c6cc"; x.beginPath(); x.moveTo(-85, 2); x.lineTo(85, 2); x.lineTo(102, 58); x.lineTo(-102, 58); x.fill();
    x.fillStyle = "#6d717a"; x.beginPath(); x.moveTo(-76, 8); x.lineTo(76, 8); x.lineTo(82, 34); x.lineTo(-82, 34); x.fill();
    return c;
  };
  // The saved photo; "soft" smears it as a moved phone does, whatever the live checks said
  const photo = () => {
    const sharp = picture(); if (!seen.soft) return sharp;
    const c = document.createElement("canvas"); c.width = sharp.width; c.height = sharp.height;
    const x = c.getContext("2d"); x.filter = "blur(" + c.width / 40 + "px)"; x.drawImage(sharp, 0, 0); return c;
  };
  const show = (r) => {
    seen.rect = r; document.getElementById("appcam")?.remove(); if (!r) return;
    const c = picture(); c.id = "appcam"; c.style.cssText = "position:fixed;z-index:-1;left:" + r.x + "px;top:" + r.y + "px;width:" + r.width + "px;height:" + r.height + "px";
    document.documentElement.append(c);
  };
  // With &asks: the phone's motion comes only once the page has asked for both, as on an iPhone; asks=no: never
  seen.asks = []; seen.motion = !location.search.includes("asks");
  if (!seen.motion) {
    for (const E of ["DeviceMotionEvent", "DeviceOrientationEvent"]) window[E].requestPermission = () => {
      const yes = !location.search.includes("asks=no"); seen.asks.push(E); if (yes && E === "DeviceOrientationEvent") seen.motion = true; return Promise.resolve(yes ? "granted" : "denied"); };
    for (const type of ["deviceorientation", "devicemotion"]) window.addEventListener(type, (e) => { if (!seen.motion) e.stopImmediatePropagation(); }, true);
  }
  // The box's hint comes once per phone; it has been said
  try { localStorage.setItem("studio.boxTold", "1"); } catch { /* about:blank */ }
  const calls = {
    start: async ({ rect }) => { seen.on = seen.lidar = true; show(rect); return { ...size(), lens: "Drawn Camera" }; },
    stop: async () => { seen.on = false; show(null); },
    setPreviewRect: async (r) => show(r),
    capture: async ({ box }) => (seen.busy = true, await new Promise((r) => setTimeout(r, seen.takes ?? 0)), seen.busy = false, seen.box = box, seen.taken.push(seen.ev), { exposureBias: seen.ev, ...size(), webPath: photo().toDataURL("image/jpeg", .9), mimeType: "image/jpeg", exif: {}, distanceM: seen.metres, lidar: seen.lidar, minFocusM: seen.closest, zoom: seen.zoom, lens: "Drawn Camera" }),
    releasePhoto: async () => { seen.released++; },
    // The main lens says 20 cm whatever the running camera (closest) says: with LiDAR on, iOS runs another camera
    listLenses: async () => ({ lenses: [{ id: "drawn", label: "Drawn Camera", kind: "wide", zoom: 1, minFocusM: .2 }], main: "drawn", current: "drawn", zoom: seen.zoom, nativeZooms: [1, 2] }),
    distance: async ({ box } = {}) => (seen.asked = box, { available: true, on: seen.lidar, failed: false, metres: seen.lidar ? seen.metres : undefined, zoom: seen.zoom, minFocusM: seen.closest }),
    measureDistance: async ({ on }) => { seen.lidar = on; return size(); },
    // zoomTakes: how long the camera takes to change; zoomFails: it says it couldn't, and stays where it was
    setZoom: async ({ zoom }) => {
      if (seen.busy) { seen.clash++; throw Object.assign(new Error("Taking a photo"), { code: "unavailable" }); }
      await new Promise((r) => setTimeout(r, seen.zoomTakes ?? 0));
      if (seen.zoomFails) throw Object.assign(new Error("Zoom refused"), { code: "unavailable" });
      seen.zoom = zoom;
    },
    // With &light: a camera that focuses on a point and can be made brighter
    capabilities: async () => {
      if (!location.search.includes("light")) throw Object.assign(new Error("Not in this scene"), { code: "unavailable" });
      return { supported: { focusMode: true, exposureMode: true, pointsOfInterest: true, exposureCompensation: true }, caps: { focusMode: ["single-shot", "continuous"], exposureMode: ["continuous"], exposureCompensation: { min: -2, max: 2, step: .1 } }, photo: {} };
    },
    setFocusExposurePoint: async () => {},
    setExposureBias: async ({ ev }) => { seen.ev = ev; },
    previewFrame: async () => { throw Object.assign(new Error("No frame yet"), { code: "unavailable" }); },
  };
  // The trial's server keeps how each photo was taken; run.sh's doesn't, so it's answered here (never with &sold)
  const { fetch } = window;
  window.fetch = (u, init) => (String(u) === "/trial/shots" && init?.method === "POST" && (seen.kept ??= []).push(JSON.parse(init.body)), String(u)) !== "/trial/shots" ? fetch.call(window, u, init)
    : Promise.resolve(new Response(init?.method === "POST" ? "{}" : '{"shots":{}}', { status: location.search.includes("sold") ? 404 : 200 }));
  // What the server would say of the photos, to hold each step still: "removing", "edges" (a finding), "clean" (none: the stand-in cutout is an oval, which the real check flags) or "failed" (that photo stays failed until it is tried again)
  const real = window.fetch, stuck = new Set();
  window.fetch = async (u, init) => {
    const path = String(u).replace(location.origin, ""), r = await real(u, init);
    if (!seen.says || !(path === "/api/images" || (path.startsWith("/api/images/") && path.endsWith("/cutout"))) || !r.ok) return r;
    const body = await r.json(), list = body.images ?? [body];
    for (const i of list) {
      // The trial's server: whether depth helped make each cutout version. Unset, it's a server that knows no depth (run.sh's own does)
      delete i.cutout_depth;
      if (seen.depth && i.version_revisions?.nobg) i.cutout_depth = { [i.version_revisions.nobg]: seen.depth };
      if (seen.says === "removing") Object.assign(i, { processing: true, waiting_reason: null, version_revisions: {}, progress: { stage: "finding" } });
      if (seen.says === "edges" && i.version_revisions?.nobg) i.edge_check = { revision: i.version_revisions.nobg, share: .2, check: true, stretches: [] };
      if (seen.says === "clean" && i.edge_check) i.edge_check.check = false;
      if (seen.says === "cut" && i.version_revisions?.nobg) { i.edge_contact = .33; i.edge_check = { revision: i.version_revisions.nobg, share: .2, check: true, stretches: [] }; }
      if (seen.says === "failed") stuck.add(i.image_id); else if (path.endsWith("/cutout")) stuck.delete(i.image_id);
      if (stuck.has(i.image_id)) Object.assign(i, { processing: false, version_revisions: {}, progress: null, error: { code: "failed", message: "Stand-in failure", retryable: true } });
    }
    return new Response(JSON.stringify(body), { status: r.status, headers: { "Content-Type": "application/json" } });
  };
  // As the app's bridge does it: @capacitor/core sees iOS, finds the plugin's header, and calls through nativePromise
  const promise = Object.keys(calls);
  window.webkit = { messageHandlers: { bridge: { postMessage() {} } } };
  window.Capacitor = {
    PluginHeaders: [{ name: "StudioCamera", methods: [...promise.map((name) => ({ name, rtype: "promise" })), { name: "addListener", rtype: "callback" }, { name: "removeListener", rtype: "callback" }] }],
    nativePromise: (_plugin, method, options) => calls[method](options ?? {}),
    nativeCallback: async () => "listener",
  };
})()`;

let failed = 0;
for (const size of sizes) {
  const [W, H] = size.split("x").map(Number), upright = H > W;
  // An iPhone with a Dynamic Island; one with a home button has none of it
  const inset = Math.max(W, H) < 700 ? { top: 0, bottom: 0, left: 0, right: 0 } : upright ? { top: 59, bottom: 34, left: 0, right: 0 } : { top: 0, bottom: 21, left: 59, right: 59 };
  const t = await (await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`, { method: "PUT" })).json(), ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let k = 0; const Q = {}, bad = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) Q[m.id]?.(m.error ? { error: m.error } : m.result); else if (m.method === "Runtime.exceptionThrown") bad.push(m.params.exceptionDetails.exception?.description); else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") bad.push(m.params.args.map((a) => a.value ?? a.description).join(" ")); };
  const c = (method, params = {}) => new Promise((r) => { Q[++k] = r; ws.send(JSON.stringify({ id: k, method, params })); });
  const ev = async (x) => { const r = await c("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true, userGesture: true }); return r.exceptionDetails ? "ERR " + r.exceptionDetails.exception?.description : r.result?.value; };
  const until = async (x, ms = 8000) => { for (let i = 0; i < ms; i += 150) { if ((await ev(x)) === true) return true; await sleep(150); } return false; };
  const ok = (name, x, more = "") => { if (!x) failed++; console.log(size, x ? "ok  " : "FAIL", name, x ? "" : more); };
  for (const d of ["Page", "Runtime"]) await c(d + ".enable");
  await c("Page.addScriptToEvaluateOnNewDocument", { source: APP });
  await c("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: true });
  await c("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  // Whatever this computer is set to
  const motion = (value) => c("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value }] });
  await motion("no-preference");
  const area = await c("Emulation.setSafeAreaInsetsOverride", { insets: inset });
  ok("the phone's safe area is set", !area?.error, JSON.stringify(area));

  const scenes = [ // Take photo has the glass: 40°. marks: Angle, Distance, Light, Sharp
    { name: "ready", q: "camtest=ok&camtilt=40,0", tip: "Ready", ready: true, marks: "right right right right" },
    { name: "tilted", q: "camtest=ok&camtilt=40,8", glass: "Turn left", tip: undefined, ready: false, marks: "fix right right right" },
    { name: "glass-flat", q: "camtest=ok&camtilt=25,0", glass: "Tilt down", tip: undefined, ready: false, marks: "fix right right right" },
    { name: "glass-steep", q: "camtest=ok&camtilt=55,0", glass: "Tilt up", tip: undefined, ready: false, marks: "fix right right right" },
    { name: "glass-upright", q: "camtest=ok&camtilt=0,0", glass: "Tilt down", tip: undefined, ready: false },
    { name: "glass-and-fault", q: "camtest=cut-off&camtilt=25,0", glass: "Tilt down", tip: undefined, ready: false, marks: "fix fix right right" },
    { name: "fault", q: "camtest=cut-off&camtilt=40,0", tip: "Step back: part of the item is cut off", ready: false, marks: "right fix right right" },
    { name: "hint", q: "camtest=dark&camtilt=40,0", tip: "Ready. More light will look better", ready: true, marks: "right right hint right" },
    { name: "no-motion", q: "camtest=ok", late: 1500, tip: "The angle isn't measured. Aim a bit less than halfway down", ready: false, byHand: true, marks: "none right right right" },
    { name: "no-frames", q: "camtilt=40,0", tip: undefined, ready: false, marks: "right none none none" },
    { name: "flat", q: "camtest=ok&camtilt=90,0", glass: "Tilt up", tip: undefined, ready: false },
    // Any other server than the trial's: no distance row. LiDAR runs all the same in this trial version; that must change before other sellers get it
    { name: "no-trial", q: "camtest=ok&camtilt=40,0&sold", tip: "Ready", ready: true },
    // Off for 10 s: a button takes one photo all the same, the round shutter stays shut
    { name: "anyway", q: "camtest=ok&camtilt=40,8", glass: "Turn left", tip: undefined, ready: false, has: "Take it anyway" },
    // A shot of an item, with a long name
    { name: "shot", q: "camtest=ok&camtilt=40,8", walk: "laptop.underside-label", tip: "Hold the phone flat, camera straight down", ready: false, title: "Underside and label" },
  ];
  // An item of one drawn picture, a laptop; made on this throwaway server only
  const item = () => ev(`(async()=>{const json=async(u,o)=>(await fetch(u,o)).json(),patch=(u,b)=>json(u,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
    const cv=document.createElement('canvas');cv.width=320;cv.height=240;const g=cv.getContext('2d');g.fillStyle='#ddd';g.fillRect(0,0,320,240);g.fillStyle='#345';g.fillRect(80,60,160,120);
    const f=new FormData();f.append('files',new File([await new Promise(r=>cv.toBlob(r,'image/jpeg',.9))],'stand-in.jpg',{type:'image/jpeg'}));f.append('one_item','true');
    const id=(await json('/api/upload',{method:'POST',body:f})).images[0].image_id,st=await json('/api/images/'+id+'/status'),it=await json('/api/items/'+st.item_id);
    await patch('/api/items/'+it.id,{base_revision:it.revision,category:'laptop'});return it.id})()`);
  for (const s of scenes) {
    const id = s.walk && await item(); // asked for by the page still open from the scene before
    await c("Page.navigate", { url: "about:blank" });
    if (s.walk) await c("Page.navigate", { url: `${U}/?${s.q}#/item/${id}/walk?shot=${s.walk}` });
    else await c("Page.navigate", { url: `${U}/?${s.q}#/` });
    const opener = s.walk ? `[...document.querySelectorAll('button')].find(b=>b.ariaLabel==='Take photo: ${s.title}')` : "[...document.querySelectorAll('button')].find(b=>/^Take photos?$/.test(b.textContent.trim())&&b.offsetParent)";
    await until(`!!${opener}`);
    await ev(`${opener}.click()`);
    ok(`${s.name}: the camera is on`, await until("window.appcam.on && !!document.querySelector('[role=dialog] svg path')"));
    await sleep(900 + (s.late ?? 0)); // Ready takes 0.3 s
    if (s.has) ok(`${s.name}: "${s.has}" is offered`, await until(`[...document.querySelectorAll('[role=dialog] button')].some(b=>b.textContent.trim()===${JSON.stringify(s.has)}&&b.offsetParent)`, 12000));
    if (s.title) ok(`${s.name}: its whole name shows`, await ev(`(()=>{const p=[...document.querySelectorAll('[role=dialog] p')].find(p=>p.textContent.trim()===${JSON.stringify(s.title)});return !!p&&p.scrollWidth<=p.clientWidth+1&&p.scrollHeight<=p.clientHeight+1})()`));
    const look = JSON.parse(await ev(`JSON.stringify((() => {
      const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
      const dialog = document.querySelector("[role=dialog]"), pic = document.querySelector("[data-camera-picture]");
      const p = box(pic), tips = [...dialog.querySelectorAll("[data-camera-tip]")].filter((e) => e.textContent.trim() && e.offsetParent);
      const solid = []; for (const [fx, fy] of [[.5, .4], [.15, .3], [.85, .6], [.3, .85]]) for (const e of document.elementsFromPoint(p.x + p.w * fx, p.y + p.h * fy)) {
        const bg = getComputedStyle(e).backgroundColor; if (e.id !== "appcam" && !/, 0\\)$|transparent/.test(bg)) solid.push(e.tagName + " " + bg); }
      const free = [...dialog.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => ({ name: b.ariaLabel || b.textContent.trim(), ...box(b) }));
      const words = [...dialog.querySelectorAll("p,li")].filter((e) => e.offsetParent && e.textContent.trim() && getComputedStyle(e).visibility !== "hidden").map((b) => ({ name: b.textContent.trim(), ...box(b) }));
      return { p, solid, marks: [...dialog.querySelectorAll('[data-check]')].map((e) => e.dataset.mark).join(" "), free, words, tips: tips.map((e) => ({ text: e.textContent.trim(), cut: e.scrollHeight > e.clientHeight + 1, ...box(e) })), rect: window.appcam.rect, ready: !!dialog.querySelector('[aria-label="Take photo, ready"]') };
    })())`));
    const near = (a, b) => Math.abs(a - b) < 1.5, { p } = look;
    ok(`${s.name}: the picture has the camera's shape`, Math.abs(p.w / p.h - (upright ? 3 / 4 : 4 / 3)) < 0.01, JSON.stringify(p));
    ok(`${s.name}: iOS paints exactly in the picture's box`, look.rect && near(look.rect.x, p.x) && near(look.rect.y, p.y) && near(look.rect.width, p.w) && near(look.rect.height, p.h), JSON.stringify([look.rect, p]));
    ok(`${s.name}: see-through over the picture`, look.solid.length === 0, look.solid.join());
    const out = [...look.free, ...look.words].filter((b) => b.x < inset.left - .5 || b.y < inset.top - .5 || b.r > W - inset.right + .5 || b.b > H - inset.bottom + .5);
    ok(`${s.name}: everything is clear of the island, the home bar and the edges`, out.length === 0, JSON.stringify(out));
    ok(`${s.name}: every button is 44 px or more`, look.free.every((b) => b.w >= 43.5 && b.h >= 43.5), JSON.stringify(look.free));
    if (s.tip) ok(`${s.name}: one big tip, "${s.tip}", not cut`, look.tips.length === 1 && look.tips[0].text === s.tip && !look.tips[0].cut, JSON.stringify(look.tips));
    if ("tip" in s && !s.tip && s.ready === false) ok(`${s.name}: no reading, no word`, look.tips.length === 0, JSON.stringify(look.tips));
    if (s.tip && upright) ok(`${s.name}: the tip is under the picture, not on it`, look.tips[0]?.y >= p.b - .5, JSON.stringify([look.tips, p]));
    if (!s.walk) { // the glass, in place of the level's line and numbers
      const g = JSON.parse(await ev(`JSON.stringify((() => { const d = document.querySelector("[role=dialog]"), e = d.querySelector("[data-glass]"), w = e?.querySelector("[data-word]"), r = w?.getBoundingClientRect(), b = d.querySelector('button[aria-label^="Take photo"]');
        return { is: e?.dataset.glass, word: w?.textContent, seen: w && getComputedStyle(w).opacity, r: r && { x: r.x, y: r.y, r: r.right, b: r.bottom }, green: !!e?.querySelector(".stroke-accent"), numbers: /Level \\d|Angle \\d/.test(d.innerText), first: d.querySelector("[data-check]")?.dataset.check, shut: b.disabled, ring: getComputedStyle(b).backgroundColor }; })())`));
      ok(`${s.name}: no numbers at the top, and the first label is Angle`, !g.numbers && g.first === "Angle", JSON.stringify(g));
      if (s.glass) {
        ok(`${s.name}: the glass leans and says "${s.glass}", whole and on the picture`, g.is === "off" && g.word === s.glass && g.seen === "1" && g.r.x >= p.x && g.r.r <= p.r && g.r.y >= p.y && g.r.b <= p.b, JSON.stringify([g, p]));
        ok(`${s.name}: the shutter is an empty ring, and shut`, g.shut && /, 0\)$|transparent/.test(g.ring), JSON.stringify(g));
      } else if (s.byHand) ok(`${s.name}: no glass, and the shutter works by hand`, !g.is && !g.shut, JSON.stringify(g));
      else ok(`${s.name}: the glass is flush, green only with Ready`, g.is === "flush" && !g.shut && g.green === !!s.ready, JSON.stringify(g));
    }
    if (s.marks) ok(`${s.name}: the labels say ${s.marks}`, look.marks === s.marks, look.marks);
    const on = look.words.filter((w) => look.free.some((b) => w.x < b.r - 1 && w.r > b.x + 1 && w.y < b.b - 1 && w.b > b.y + 1));
    ok(`${s.name}: no words run into a button`, on.length === 0, JSON.stringify(on));
    if (s.ready !== undefined) ok(`${s.name}: ${s.ready ? "" : "not "}Ready`, look.ready === s.ready);
    fs.writeFileSync(`${D}/app-${size}-${s.name}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
    // The distance has a row of its own: said as measured, by hand or not measured, never over the picture
    const row = async (what, text) => {
      const said = await until(`document.querySelector('[data-distance]')?.innerText.includes(${JSON.stringify(text)})`, 3000);
      const at = JSON.parse(await ev(`JSON.stringify((() => { const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, b: r.bottom }; };
        const d = document.querySelector("[data-distance]"), p = box(document.querySelector("[data-camera-picture]")), all = [...document.querySelectorAll("[role=dialog] button")].filter((b) => b.offsetParent);
        const mine = all.filter((b) => d.contains(b)).map(box), others = all.filter((b) => !d.contains(b)).map(box), hit = (a, b) => a.x < b.r - 1 && a.r > b.x + 1 && a.y < b.b - 1 && a.b > b.y + 1;
        return { onPicture: hit(box(d), p), onOthers: mine.some((a) => others.some((b) => hit(a, b))), onEachOther: mine.some((a, i) => mine.some((b, j) => i < j && hit(a, b))), mine, wide: d.scrollWidth > d.clientWidth + 1 }; })())`));
      const outside = at.mine.some((b) => b.x < inset.left - .5 || b.r > W - inset.right + .5 || b.b > H - inset.bottom + .5);
      ok(`${s.name}: ${what}: "${text}", clear of the picture, the edges and the other buttons`, said && !at.onPicture && !at.onOthers && !at.onEachOther && !at.wide && !outside, JSON.stringify([said, at]));
    };
    if (s.name === "ready") {
      await row("measured", "32 cm measured · 1x");
      ok("ready: only the distance, 1x and 2x to press: no LiDAR button", (await ev("[...document.querySelectorAll('[data-distance] button')].slice(1).map((b) => b.textContent).join()")) === "1x,2x");
    }
    if (s.name === "no-trial") ok("no-trial: no distance row", await ev("!document.querySelector('[data-distance]')"));
    if (s.name === "hint") {
      await ev("window.appcam.metres = undefined, window.appcam.zoom = 2");
      await row("no reading", "distance not measured · 2x");
      await ev("document.querySelector('[data-distance] button').click()");
      await row("picking by hand", "None");
      fs.writeFileSync(`${D}/app-${size}-by-hand.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
      await ev("[...document.querySelectorAll('[data-distance] button')].find((b) => b.textContent === '30').click()");
      await row("by hand", "30 cm by hand · 2x");
    }
    if (s.has) { // both sides of the shutter in use: how much room is left
      const b = look.free.filter((x) => x.name === s.has || x.name === "Pick a photo");
      console.log(size, "    ", b.map((x) => `${x.name}: ${x.x.toFixed(1)} to ${x.r.toFixed(1)} of ${W}`).join(", "));
    }
    if (s.name === "ready") {
      const had = await imagesNow(U);
      await ev("document.querySelector('[role=dialog] button[aria-label^=\"Take photo\"]').click()");
      ok("a photo: counted at the top, its file given back", await until("window.appcam.released === 1 && /1 photo/.test(document.querySelector('[role=dialog]').innerText)"));
      ok("the photo's distance is for the same box as the line's", await ev("'box' in window.appcam && 'asked' in window.appcam && JSON.stringify(window.appcam.box) === JSON.stringify(window.appcam.asked)"), await ev("JSON.stringify([window.appcam.box, window.appcam.asked])"));
      let now = []; for (let i = 0; i < 40 && now.length !== 1; i++) { await sleep(200); now = [...(await imagesNow(U))].filter((id) => !had.has(id)); }
      ok("one photo reaches the server", now.length === 1, String(now.length));
      await ev("document.querySelector('[aria-label=\"Close camera\"]').click()");
      ok("closed: the camera is off and the page is solid again", await until("!window.appcam.on && !document.documentElement.classList.contains('camera-behind')"));
    }
  }
  // After a photo: that it was taken, that its background is being removed, and what came out of it
  const shoot = () => ev("document.querySelector('[role=dialog] button[aria-label^=\"Take photo\"]').click()");
  const sign = (want, ms) => until(`document.querySelector('[data-shot-preview]')?.dataset.shotPreview === ${JSON.stringify(want)}`, ms);
  const line = (want) => until(`document.querySelector('[data-camera-tip]')?.firstChild?.textContent.trim() === ${JSON.stringify(want)}`, 4000);
  const shotPng = async (name) => fs.writeFileSync(`${D}/app-${size}-${name}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
  const open = async (q) => {
    await c("Page.navigate", { url: "about:blank" }); await c("Page.navigate", { url: `${U}/?${q}#/` });
    const b = "[...document.querySelectorAll('button')].find(b=>/^Take photos?$/.test(b.textContent.trim())&&b.offsetParent)";
    await until(`!!${b}`); await ev(`${b}.click()`); await until("window.appcam.on && !!document.querySelector('[role=dialog] svg path')"); await sleep(900);
  };
  const clear = async (name) => {
    const at = JSON.parse(await ev(`JSON.stringify((() => { const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, b: r.bottom }; };
      const root = document.querySelector("[data-shot-preview]"), mine = [root, root.querySelector("[data-shot-caption]")].filter(Boolean).map(box), hit = (a, b) => a.x < b.r - .5 && a.r > b.x + .5 && a.y < b.b - .5 && a.b > b.y + .5;
      const others = [...document.querySelectorAll("[role=dialog] button, [data-check], [data-camera-picture], [data-camera-tip], [data-distance]")].filter((e) => e.offsetParent && !root.contains(e) && !e.contains(root) && (e.textContent.trim() || e.ariaLabel || e.dataset.cameraPicture !== undefined));
      return { mine, hits: others.filter((e) => mine.some((m) => hit(m, box(e)))).map((e) => e.ariaLabel || e.textContent.trim() || "the picture") }; })())`));
    ok(`${name}: the preview and its caption cover nothing`, at.hits.length === 0, JSON.stringify(at));
    ok(`${name}: they are clear of the edges`, at.mine.every((b) => b.x >= inset.left - .5 && b.r <= W - inset.right + .5 && b.b <= H - inset.bottom + .5), JSON.stringify(at.mine));
  };
  const picAt = () => ev("JSON.stringify(document.querySelector('[data-camera-picture]').getBoundingClientRect())");

  await open("camtest=ok&camtilt=40,0");
  const before = await picAt();
  await ev("window.appcam.says = 'removing'"); await shoot();
  ok("taken: the photo lands in the picture's frame", await until("!!document.querySelector('[data-shot-landing] img')", 3000)); await shotPng("taken");
  ok("taken: seen once, in the picture; the line only reads it out", await ev("(()=>{const t=document.querySelector('[data-camera-tip]');return t.textContent.trim()==='Photo taken'&&getComputedStyle(t).opacity==='0'})()"));
  ok("taken: then it's gone from the picture", await until("!document.querySelector('[data-shot-landing]')", 3000));
  ok("removing: the preview works, and the line says so", (await sign("working")) && (await line("Removing background…"))); await clear("removing"); await shotPng("removing");
  ok("removing: nothing moved", (await picAt()) === before, [before, await picAt()].join());
  await shoot();
  ok("a second photo doesn't wait for the first", await until("window.appcam.released === 2 && /2 photos/.test(document.querySelector('[role=dialog]').innerText)"));
  await sleep(1500); await shotPng("two");
  await ev("window.appcam.says = 'edges'");
  ok("a finding: a dot, never a tick", (await sign("look", 15000)) && (await line("Edges may be wrong: take a look"))); await clear("a finding"); await shotPng("finding");
  await ev("window.appcam.says = 'clean'"); await shoot();
  ok("done: a tick and the real cutout", (await sign("good", 15000)) && (await until("!!document.querySelector('[data-shot-preview] [data-shot-cutout]')")) && (await line("Background removed")));
  ok("done: asked to look at the edges, small, and it fits", await ev("(()=>{const t=document.querySelector('[data-camera-tip]'),m=t.querySelector('span');return m?.textContent==='Take a quick look at the edges before you post'&&t.getBoundingClientRect().height<=(innerWidth>innerHeight?64:48)&&m.getBoundingClientRect().height<=21})()")); await clear("done"); await sleep(500); await shotPng("done");
  ok("then the tips come back", await line("Ready"));
  await ev("document.querySelector('[data-shot-preview] button').click()");
  ok("large: the cutout, with every photo of this opening", await until("!!document.querySelector('[data-shot-view] [data-shot-cutout]') && document.querySelectorAll('[data-shot-view] li').length === 3")); await sleep(600); await shotPng("large");
  ok("large: the distance it was taken from", await ev("document.querySelector('[data-shot-view] [data-shot-label]')?.textContent.startsWith('32 cm measured')"), await ev("document.querySelector('[data-shot-view] [data-shot-label]')?.textContent"));
  const small = JSON.parse(await ev("JSON.stringify([...document.querySelectorAll('[data-shot-view] button')].map((b) => b.getBoundingClientRect()).filter((r) => r.width < 43.5 || r.height < 43.5 || r.right > innerWidth || r.bottom > innerHeight))"));
  ok("large: every button is 44 px or more and on the screen", small.length === 0, JSON.stringify(small));
  await ev("document.activeElement.blur(), document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))"); await sleep(600);
  ok("large: the shutter is off", (await ev("window.appcam.released")) === 3);
  ok("large: a server that knows no depth: not a word about it", await ev("!document.querySelector('[data-depth-label]')"));
  await ev("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
  ok("large: closing it gives the camera back", await until("!document.querySelector('[data-shot-view]') && window.appcam.on && !!document.querySelector('[role=dialog]')"));

  await open("camtest=ok&camtilt=40,0"); await ev("window.appcam.says = 'failed'"); await shoot();
  ok("failed: a cross, in words too", (await sign("failed", 15000)) && (await line("Couldn't remove the background"))); await clear("failed"); await shotPng("failed");
  await ev("document.querySelector('[data-shot-preview] button').click()"); await sleep(400); await shotPng("failed-large");
  ok("large: nothing behind it can be reached", await ev("!!document.querySelector('[data-camera-picture]').closest('[inert]') && !document.querySelector('[data-shot-view]').closest('[inert]')"));
  await ev("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await until("!document.querySelector('[data-shot-view]')");
  await ev("window.appcam.says = 'clean'"); await shoot();
  ok("failed, then a good one: the line is the new photo's", (await until("/2 photos/.test(document.querySelector('[role=dialog]').innerText)")) && (await until("document.querySelector('[data-camera-tip]')?.firstChild?.textContent.trim() === 'Background removed'", 15000)));
  ok("failed, then a good one: the cross stays, as an earlier photo's", await ev("(()=>{const p=document.querySelector('[data-shot-preview=failed]');return p?.querySelector('[data-shot-caption]').textContent==='1 failed'&&p.querySelector('button').ariaLabel.startsWith('An earlier photo: ')})()"), await ev("document.querySelector('[data-shot-preview]').outerHTML.slice(0,300)")); await clear("failed, then a good one"); await shotPng("failed-then-good");
  await ev("document.querySelector('[data-shot-preview] button').click()"); await until("!!document.querySelector('[data-shot-view]')");
  await ev("[...document.querySelectorAll('[data-shot-view] button')].find((b) => b.textContent.trim() === 'Try again').click()");
  ok("failed: trying again brings the cutout", await until("!!document.querySelector('[data-shot-view] [data-shot-sign=good]')", 15000));

  await open("camtest=blur&camtilt=40,0"); await ev("window.appcam.says = 'removing'"); await shoot();
  ok("soft at the shutter: said at once, as a maybe", await until("/^Photo may be soft/.test(document.querySelector('[data-camera-tip]').textContent)", 3000)); await shotPng("soft");

  await line("Hold still: the photo is blurry"); await ev("window.appcam.says = 'clean'");
  ok("soft in the live view only: the saved photo's own sharpness takes it back", await sign("good", 15000)); await sleep(300);
  ok("a late result doesn't hide the tip for the next photo", await ev("document.querySelector('[data-camera-tip]').textContent.trim() === 'Hold still: the photo is blurry'"), await ev("document.querySelector('[data-camera-tip]').textContent"));
  await open("camtest=ok&camtilt=40,0"); await ev("window.appcam.says = 'clean', window.appcam.soft = true"); await shoot();
  ok("soft in the saved photo: said at once", await line("Photo may be soft: retake?"));
  ok("soft in the saved photo: a dot, not a tick, though the live view was fine", (await sign("look", 15000)) && (await line("Photo may be soft: retake?"))); await shotPng("soft-done");

  // Closer than the lens focuses, as measured: said before the photo too, with no Ready and no "Move closer"
  const near = "Move back a little: too close to be sharp", closer = "Ready. Move closer, but leave room inside the box";
  const distance = async (mark, green) => (await until(`document.querySelector('[data-check=Distance]')?.dataset.mark === '${mark}' && !!document.querySelector('[aria-label="Take photo, ready"]') === ${green}`, 4000)) && (await ev("!document.querySelector('[aria-label^=\"Take photo\"]').disabled"));
  await open("camtest=small&camtilt=40,0"); ok("a small item, far enough: Move closer", (await line(closer)) && (await distance("hint", true)));
  await ev("window.appcam.metres = .12");
  ok("too close and small: only too close, not Ready, and the shutter still works", (await line(near)) && (await distance("fix", false))); await shotPng("near");
  ok("too close: it fits", await ev("(()=>{const t=document.querySelector('[data-camera-tip]');return t.scrollHeight<=t.clientHeight+1&&t.getBoundingClientRect().height<=(innerWidth>innerHeight?64:48)})()"));
  await ev("window.appcam.metres = undefined"); await sleep(700); ok("too close, then no reading: still said for a moment", (await ev("document.querySelector('[data-camera-tip]').textContent.trim()")) === near);
  ok("too close, then no reading for longer: as before", (await line(closer)) && (await distance("hint", true)));
  await ev("window.appcam.metres = .12"); await line(near);
  await ev("window.appcam.metres = .205"); await sleep(800); ok("too close: still said just past the limit", await line(near));
  await ev("window.appcam.closest = undefined, window.appcam.metres = .12"); ok("no closest focus from the phone: as before", (await line(closer)) && (await distance("hint", true)));
  await ev("window.appcam.closest = .25, window.appcam.metres = .22"); ok("too close goes by the running camera, not the main lens's 20 cm", (await line(near)) && (await distance("fix", false)));
  await ev("window.appcam.lidar = false");
  await ev("document.querySelector('[data-distance] button').click()"); await sleep(200); await ev("document.querySelector('[data-distance] button').click()"); await sleep(600);
  ok("a distance picked by hand: as before", (await line(closer)) && (await distance("hint", true)) && /by hand/.test(await ev("document.querySelector('[data-distance]').innerText")), await ev("document.querySelector('[data-distance]').innerText"));
  const says = (what) => until(`document.querySelector('[data-distance]')?.innerText.includes(${JSON.stringify(what)})`, 3000);
  await ev("window.appcam.metres = .5, window.appcam.lidar = true"); ok("LiDAR has a reading: that is shown, not the one picked", await says("50 cm measured"));
  await ev("window.appcam.lidar = false, window.appcam.metres = undefined, window.appcam.says = 'clean'"); await says("15 cm by hand"); await shoot();
  ok("the photo is taken: the one picked is cleared", await says("distance not measured"));
  await sign("good", 15000); await ev("document.querySelector('[data-shot-preview] button').click()");
  ok("the photo keeps its own, as by hand", await until("/^15 cm by hand/.test(document.querySelector('[data-shot-view] [data-shot-label]')?.textContent)", 4000), await ev("document.querySelector('[data-shot-view] [data-shot-label]')?.textContent"));
  await open("camtest=ok&camtilt=40,0"); await ev("window.appcam.says = 'clean', window.appcam.metres = .12"); await line(near); await shoot();
  ok("too close: said about the photo, and fits", (await line("Photo was too close to be sharp: move back and retake?")) && (await ev("(()=>{const t=document.querySelector('[data-camera-tip]');return t.scrollHeight<=t.clientHeight+1&&t.getBoundingClientRect().height<=(innerWidth>innerHeight?64:48)})()")), await ev("JSON.stringify(document.querySelector('[data-camera-tip]').getBoundingClientRect())")); await shotPng("too-close");
  await open("camtest=ok&camtilt=40,0"); await ev("window.appcam.says = 'cut'"); await shoot(); await sign("look", 15000);
  ok("cut off: the longest line is said, and fits", (await line("Part of the item may be cut off: step back and take it again")) && (await ev("(()=>{const t=document.querySelector('[data-camera-tip]');return t.scrollHeight<=t.clientHeight+1&&t.getBoundingClientRect().height<=(innerWidth>innerHeight?64:48)})()")), await ev("JSON.stringify(document.querySelector('[data-camera-tip]').getBoundingClientRect())")); await shotPng("cut-off");
  await ev("document.querySelector('[data-shot-preview] button').click()");
  ok("cut off: the large view still names the edges", await until("/Edges may be wrong/.test(document.querySelector('[data-shot-view]')?.innerText)", 4000), await ev("document.querySelector('[data-shot-view]')?.innerText"));

  // Brightness: only the sun beside the tapped point changes it, the box always moves with a drag in it, and what isn't 0 stays to be seen
  await open("camtest=ok&camtilt=40,0&light");
  const finger = async (from, to) => {
    const at = (p) => [{ x: p.x, y: p.y }];
    await c("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(from) });
    if (to) for (let i = 1; i <= 8; i++) { await c("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at({ x: from.x + (to.x - from.x) * i / 8, y: from.y + (to.y - from.y) * i / 8 }) }); await sleep(16); }
    await c("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await sleep(150);
  };
  const where = async (sel) => JSON.parse(await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return "null";const r=e.getBoundingClientRect();return JSON.stringify({x:r.x,y:r.y,r:r.right,b:r.bottom,w:r.width,h:r.height})})()`));
  const mid = (b) => ({ x: (b.x + b.r) / 2, y: (b.y + b.b) / 2 }), frame = () => where("[data-camera-box]"), same = (a, b) => a && b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.w - b.w) < 1 && Math.abs(a.h - b.h) < 1;
  const evNow = () => ev("window.appcam.ev"), pic = await where("[data-camera-picture]");
  const offBox = (p, b) => [[b.x, b.y], [b.r, b.y], [b.x, b.b], [b.r, b.b]].every(([x, y]) => p.r <= x - 21.5 || p.x >= x + 21.5 || p.b <= y - 21.5 || p.y >= y + 21.5);
  const fits = (p, b) => p && p.w >= 43.5 && p.h >= 43.5 && p.x >= pic.x - .5 && p.y >= pic.y - .5 && p.r <= pic.r + .5 && p.b <= pic.b + .5 && offBox(p, b);
  const box0 = await frame(); ok("light: there is a box, and at 0 no brightness shows", !!box0 && !(await where("[data-camera-ev]")));
  await finger(mid(box0)); const sun = await where("[data-camera-sun]"); ok("light: a tap shows the sun, 44 px, on the picture, off the box's corners", fits(sun, box0), JSON.stringify([sun, box0, pic])); await shotPng("sun");
  const low = { x: box0.x + box0.w * .3, y: box0.y + box0.h * .75 };
  await finger(low, { x: low.x, y: low.y - 24 }); const box1 = await frame();
  ok("light: a drag in the box right after the tap moves the box, not the brightness", box1 && box0.y - box1.y > 8 && (await evNow()) === 0 && !(await where("[data-camera-ev]")), JSON.stringify([box0, box1, await evNow()]));
  const out = { x: pic.x + 6, y: pic.y + pic.h * .4 }; await finger(out); const s0 = await where("[data-camera-sun]"); await finger(mid(s0), { x: mid(s0).x, y: mid(s0).y - pic.h * .2 });
  ok("light: after a tap beside the box the sun works too", fits(s0, box1) && (await evNow()) > .4 && same(await frame(), box1), JSON.stringify([s0, await evNow()]));
  const first = await evNow(); await finger(mid(box1)); ok("light: a new tap keeps the brightness", first > .4 && (await evNow()) === first, JSON.stringify([first, await evNow()]));
  const s1 = await where("[data-camera-sun]"); await finger(mid(s1), { x: mid(s1).x + 2, y: mid(s1).y - pic.h * .1 }); const lit = await evNow();
  ok("light: a drag on the sun goes on from there, and leaves the box", lit > first + .2 && same(await frame(), box1), JSON.stringify([lit, box1, await frame()]));
  const edge = { x: pic.x + 6, y: pic.y + pic.h * .4 }; await finger(edge, { x: edge.x, y: edge.y - 50 });
  ok("light: a drag beside the box changes neither", (await evNow()) === lit && same(await frame(), box1), JSON.stringify([await evNow(), lit]));
  await until("!document.querySelector('[data-camera-point]')", 5000); const chip = await where("[data-camera-ev]");
  ok("light: the point goes, the brightness stays to be seen, 44 px, off the box's corners", fits(chip, box1) && (await ev("document.querySelector('[data-camera-ev]').textContent.trim()")) === `☀ +${lit.toFixed(1)}`, JSON.stringify([chip, box1, pic])); await shotPng("bright");
  const tipAt = await where("[data-camera-tip]"), over = (a, b) => a && b && a.x < b.r && a.r > b.x && a.y < b.b && a.b > b.y;
  const marks = [[box1.x, box1.y], [box1.r - 28, box1.y], [box1.x, box1.b - 28], [box1.r - 28, box1.b - 28]].map(([x, y]) => ({ x: x - 2, y: y - 2, r: x + 30, b: y + 30 }));
  ok("light: it covers neither the big tip nor a corner mark", !over(chip, tipAt) && marks.every((m) => !over(chip, m)), JSON.stringify([chip, tipAt, marks]));
  const shutter = await where("[aria-label^='Take photo']"); ok("light: it's clear of the shutter", chip && shutter && (chip.r <= shutter.x || chip.x >= shutter.r || chip.b <= shutter.y || chip.y >= shutter.b), JSON.stringify([chip, shutter]));
  await ev("window.appcam.says = 'clean'"); await shoot(); await until("window.appcam.released === 1"); await sleep(1200); await shoot(); await until("window.appcam.released === 2"); await sleep(600);
  ok("light: two photos with it, and it still shows", (await ev("JSON.stringify(window.appcam.taken)")) === JSON.stringify([lit, lit]) && !!(await where("[data-camera-ev]")), await ev("JSON.stringify(window.appcam.taken)"));
  await finger(mid(s1), { x: mid(s1).x, y: mid(s1).y + 20 }); const box2 = await frame();
  ok("light: once the sun is gone, its place is the box's again", box2 && box2.y - box1.y > 4 && (await evNow()) === lit, JSON.stringify([box1, box2]));
  await finger(mid(await where("[data-camera-ev]"))); ok("light: pressed, it's 0 and gone, and no new point is set", (await evNow()) === 0 && !(await where("[data-camera-ev]")) && !(await where("[data-camera-point]")));

  // 1x and 2x never do nothing in silence: a slow change says so, one that fails too, and the picture stays put
  await open("camtest=ok&camtilt=40,0"); const still = await picAt();
  const zoomTo = (x) => ev(`document.querySelector('[aria-label="Zoom ${x}x"]').click()`), pressed = (x) => ev(`document.querySelector('[aria-label="Zoom ${x}x"]').ariaPressed`);
  const says2 = (text, ms) => until(`document.querySelector('[data-distance] [role=status]')?.textContent === ${JSON.stringify(text)}`, ms), quietAgain = (ms) => until("!document.querySelector('[data-distance] [role=status]')", ms);
  const lineFits = () => ev("(()=>{const p=document.querySelector('[data-distance] [role=status]'),row=document.querySelector('[data-distance]').getBoundingClientRect(),r=p.getBoundingClientRect();return p.scrollWidth<=p.clientWidth+1&&r.top>=row.top-1&&r.bottom<=row.bottom+1&&[...document.querySelectorAll('[data-distance] button')].every((b)=>b.getBoundingClientRect().left>=r.right-1&&b.getBoundingClientRect().right<=innerWidth)})()");
  await ev("window.appcam.zoomTakes = 1200"); await zoomTo(2); await sleep(50);
  ok("zoom: the pressed one shows at once that it's on its way", (await ev("document.querySelector('[aria-label=\"Zoom 2x\"]').ariaBusy")) === "true");
  const taken = () => ev("window.appcam.taken.length"), waiting = "document.querySelector('[role=dialog] button[aria-label^=\"Take photo\"]').disabled";
  await shoot(); ok("zoom: the shutter waits for it", (await ev(waiting)) && (await taken()) === 0);
  ok("zoom, slow: said, and it fits", (await says2("Switching to 2x…", 1000)) && (await lineFits())); await shotPng("zoom-slow");
  ok("zoom, slow: then it's at 2x and the line is back", (await quietAgain(3000)) && (await pressed(2)) === "true" && (await pressed(1)) === "false");
  ok("zoom: a moment later the shutter works again", await until(`!${waiting}`, 2000));
  await zoomTo(1); await sleep(100); await zoomTo(2); await sleep(100); await zoomTo(1);
  ok("zoom, pressed again meanwhile: the last one counts", (await until("window.appcam.zoom === 1 && document.querySelector('[aria-label=\"Zoom 1x\"]').ariaPressed === 'true' && !document.querySelector('[data-distance] [aria-busy=true]')", 5000)));
  await ev("window.appcam.zoomTakes = 1000, window.appcam.zoomFails = true"); await zoomTo(2);
  ok("zoom refused: said, it fits, and 1x stays marked", (await says2("Couldn't switch to 2x. Try again", 3000)) && (await lineFits()) && (await pressed(1)) === "true" && (await pressed(2)) === "false"); await shotPng("zoom-refused");
  ok("zoom refused: the shutter works all the same", await until(`!${waiting}`, 2000));
  ok("zoom refused: the words go after a while", await quietAgain(6000));
  await ev("window.appcam.zoomTakes = 0, window.appcam.zoomFails = false"); await zoomTo(2);
  ok("zoom: tried again, it works", await until("document.querySelector('[aria-label=\"Zoom 2x\"]').ariaPressed === 'true'", 2000));
  // Pressed right after the shutter: the phone changes no camera while it takes a photo, so it's asked after that
  await until(`!${waiting}`, 2000); await ev("window.appcam.takes = 1100"); await shoot(); await sleep(100); await zoomTo(1);
  ok("zoom right after the shutter: it waits for the photo, then it works", (await says2("Switching to 1x…", 1000)) && (await until("document.querySelector('[aria-label=\"Zoom 1x\"]').ariaPressed === 'true'", 4000)) && (await ev("window.appcam.clash")) === 0 && (await taken()) === 1, JSON.stringify([await ev("window.appcam.clash"), await taken()]));
  ok("zoom: nothing moved", (await picAt()) === still, [still, await picAt()].join());

  // The trial's label: which way the cutout was made, after the shot and on the start screen
  for (const [word, says] of [["not_used", "depth saved, usual edge"], ["none", "no depth"], ["used", "depth edge"]]) {
    await open("camtest=ok&camtilt=40,0"); await ev(`window.appcam.says = 'clean', window.appcam.depth = '${word}'`); await shoot(); await sign("good", 15000);
    // A second one: after a single photo, closing the camera opens that photo
    await sleep(1200); await shoot(); await until("window.appcam.released === 2"); await sleep(1500); await sign("good", 15000);
    await ev("document.querySelector('[data-shot-preview] button').click()");
    const label = (where) => `(()=>{const e=document.querySelector('${where}[data-depth-label]');if(!e)return false;const r=e.getBoundingClientRect();return e.textContent==='${says}'&&r.height<(${where.startsWith("li")} ? 36 : 20)&&e.scrollWidth<=e.clientWidth+1&&r.left>=0&&r.right<=innerWidth})()`;
    ok(`depth ${word}: "${says}" after the shot, on one line`, await until(label("[data-shot-view] "), 4000)); if (word === "not_used") await shotPng("depth-large");
    await ev("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await until("!document.querySelector('[data-shot-view]')");
    await ev("document.querySelector('[aria-label=\"Close camera\"]').click()"); await until("!window.appcam.on");
    ok(`depth ${word}: the same on the start screen, on two lines at most`, await until(label("li "), 4000)); if (word === "not_used") { await ev("document.querySelector('[data-depth-label]')?.scrollIntoView({ block: 'center' })"); await sleep(300); await shotPng("depth-start"); }
  }

  // Lowered after the photo: "Take it anyway" comes up beside the preview, with the phone's real sensor events
  const hold = (beta, gamma) => c("DeviceOrientation.setDeviceOrientationOverride", { alpha: 0, beta, gamma });
  // The emulated screen says 0 degrees at every size, so a pose is the same for all; beta 50 looks 40° down
  await hold(50, 0); await open("camtest=ok"); await hold(50, 0.1); await sleep(800); await ev("window.appcam.says = 'clean'"); await shoot(); await sign("good", 15000);
  const level = await picAt();
  await hold(60, 25);
  ok("lowered: Take it anyway beside the preview", await until("[...document.querySelectorAll('[role=dialog] button')].some((b) => b.textContent.trim() === 'Take it anyway') && !!document.querySelector('[data-shot-preview=good]')", 13000)); await clear("lowered");
  ok("lowered: the picture stays put", (await picAt()) === level, [level, await picAt()].join()); await shotPng("lowered");

  // The level is on as soon as the camera opens: motion is asked for in that tap, and only then comes
  const has = (text) => `[...document.querySelectorAll('[role=dialog] button')].some((b) => b.textContent.trim() === '${text}' && b.offsetParent)`;
  const waits = "(document.querySelector('[role=dialog] button[aria-label^=\"Take photo, waiting\"]')?.disabled ?? false)";
  const asks = () => ev("window.appcam.asks.join()"), shots = () => ev("window.appcam.taken.length"), both = "DeviceMotionEvent,DeviceOrientationEvent";
  await hold(60, 25); await open("camtest=ok&asks");
  ok("level: motion asked for in the tap that opens the camera", (await asks()) === both, await asks());
  ok("level: tilted, the shutter waits, with nothing to take it anyway yet", (await ev(waits)) && !(await ev(has("Take it anyway"))), await ev("document.querySelector('[role=dialog] button[aria-label^=\"Take photo\"]').ariaLabel"));
  await shoot(); await sleep(300); ok("level: pressed while it waits: no photo", (await shots()) === 0); await shotPng("level-waits");
  await sleep(700); ok("level: no button to switch it on", !(await ev(has("Show the angle"))));
  await sleep(4000); ok("level: after 5 s still nothing to take it anyway", !(await ev(has("Take it anyway"))));
  ok("level: after 10 s, Take it anyway", await until(has("Take it anyway"), 7000)); await shotPng("level-anyway");
  await shoot(); await sleep(300); ok("level: the round shutter stays shut even then", (await shots()) === 0);
  await ev("[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Take it anyway').click()");
  ok("level: and it takes the photo", await until("window.appcam.taken.length === 1", 3000));
  await sleep(700); ok("level: for that one photo only; then it waits again", !(await ev(has("Take it anyway"))) && (await ev(waits)));
  const sent = () => ev("(window.appcam.kept ?? []).map((k) => `${k.released} ${Math.round(k.angle_deg)}`).join()");
  ok("level: the record says it was taken anyway", await until("window.appcam.kept?.[0]?.released === 'anyway'", 3000), await sent());
  await open("camtest=ok&asks"); await ev(waits); await hold(50, 0); ok("level: held at 40, it's Ready by itself", await until("!!document.querySelector('[aria-label=\"Take photo, ready\"]')", 4000));
  // A hand at the edge of right: green holds up to 45, 46 is off, and it comes back only a little further in
  const flush = "document.querySelector('[data-glass]')?.dataset.glass === 'flush'", stays = async (want) => { await sleep(700); return (await ev(flush)) === want; };
  await hold(45.4, 0); ok("glass: at 44.6 it's still right", await stays(true)); await hold(44, 0); ok("glass: at 46 it isn't", await stays(false)); await hold(45.4, 0); ok("glass: back at 44.6 not yet", await stays(false)); await hold(47, 0); ok("glass: at 43 it is", await stays(true));
  await ev("window.appcam.kept = []"); await until("!!document.querySelector('[aria-label=\"Take photo, ready\"]')", 3000); await shoot();
  ok("glass: the record says it was right, and at what angle", await until("window.appcam.kept?.[0]?.released === 'right' && Math.round(window.appcam.kept[0].angle_deg) === 43", 4000), await sent());
  // A phone that gives no motion: as before the level
  await hold(60, 25); await open("camtest=ok&asks=no");
  ok("no motion: asked, and the shutter works at once", (await asks()) === both && !(await ev(waits))); await shoot();
  ok("no motion: the photo is taken", await until("window.appcam.taken.length === 1", 3000));
  ok("no motion: the button is offered", await until(has("Show the angle"), 4000));
  ok("no motion: the button moves nothing, and is one line", (await picAt()) === level && (await ev("(()=>{const b=[...document.querySelectorAll('[role=dialog] button')].find((b)=>b.textContent.trim()==='Show the angle'),r=document.createRange();r.selectNodeContents(b);return r.getBoundingClientRect().height<30})()")), JSON.stringify([level, await picAt()])); await shotPng("level-none");
  await hold(60, 26); await ev("window.appcam.motion = true"); await sleep(400); await hold(60, 25); // too quick, and the browser sees no change
  ok("motion after all: the button goes, and the shutter waits", (await until(`!${has("Show the angle")}`, 4000)) && (await until(waits, 4000)));
  // A close-up is taken from any angle
  const wear = await item(); await c("Page.navigate", { url: "about:blank" }); await c("Page.navigate", { url: `${U}/?camtest=ok&asks#/item/${wear}/walk?shot=wear` });
  const close = "[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Take a close-up')";
  await until(`!!${close}`); await ev(`${close}.click()`); await until("window.appcam.on && !!document.querySelector('[role=dialog] svg path')"); await sleep(900);
  ok("close-up: motion asked for, and it doesn't wait", (await asks()) === both && !(await ev(waits)), await asks()); await shotPng("level-closeup"); await shoot();
  ok("close-up: the photo is taken", await until("window.appcam.taken.length === 1", 3000));

  await motion("reduce");
  await open("camtest=ok&camtilt=40,0"); await ev("window.appcam.says = 'clean'"); await shoot();
  ok("reduced motion: the line says it instead", await until("(()=>{const t=document.querySelector('[data-camera-tip]');return t?.textContent.trim()==='Photo taken'&&getComputedStyle(t).opacity==='1'})()", 1500));
  ok("reduced motion: the preview comes, with nothing over the picture", (await sign("good", 15000)) && (await ev("!document.querySelector('[data-shot-landing]')")));
  ok("reduced motion: nothing of it moves", await ev("[...document.querySelectorAll('[data-shot-preview] *')].every((e) => getComputedStyle(e).animationName === 'none')"));
  await motion("no-preference");
  ok("no console errors", bad.length === 0, bad.join("\n"));
  await c("Page.close");
}
console.log(failed ? `${failed} failed` : "all ok");
end(failed ? 1 : 0);
