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
setTimeout(() => { console.log("TIMEOUT"); end(1); }, +(process.env.LIMIT || 240000));
for (let i = 0, v; i < 60 && !v; i++) { await sleep(250); try { v = await (await fetch(`http://127.0.0.1:${CDP}/json/version`)).json(); } catch {} }

const APP = `(() => {
  const side = () => innerWidth > innerHeight, size = () => side() ? { width: 4032, height: 3024 } : { width: 3024, height: 4032 };
  const seen = window.appcam = { rect: null, on: false, released: 0, lidar: false, metres: 0.32, zoom: 1 };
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
  const show = (r) => {
    seen.rect = r; document.getElementById("appcam")?.remove(); if (!r) return;
    const c = picture(); c.id = "appcam"; c.style.cssText = "position:fixed;z-index:-1;left:" + r.x + "px;top:" + r.y + "px;width:" + r.width + "px;height:" + r.height + "px";
    document.documentElement.append(c);
  };
  const calls = {
    start: async ({ rect }) => { seen.on = true; show(rect); return { ...size(), lens: "Drawn Camera" }; },
    stop: async () => { seen.on = false; show(null); },
    setPreviewRect: async (r) => show(r),
    capture: async () => ({ ...size(), webPath: picture().toDataURL("image/jpeg", .9), mimeType: "image/jpeg", exif: {}, lens: "Drawn Camera" }),
    releasePhoto: async () => { seen.released++; },
    distance: async () => ({ available: true, on: seen.lidar, failed: false, metres: seen.lidar ? seen.metres : undefined, zoom: seen.zoom }),
    measureDistance: async ({ on }) => { seen.lidar = on; return size(); },
    setZoom: async ({ zoom }) => { seen.zoom = zoom; },
    previewFrame: async () => { throw Object.assign(new Error("No frame yet"), { code: "unavailable" }); },
  };
  // The trial's server keeps how each photo was taken; run.sh's doesn't, so it's answered here (never with &sold)
  const { fetch } = window;
  window.fetch = (u, init) => String(u) !== "/trial/shots" ? fetch.call(window, u, init)
    : Promise.resolve(new Response(init?.method === "POST" ? "{}" : '{"shots":{}}', { status: location.search.includes("sold") ? 404 : 200 }));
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
  const area = await c("Emulation.setSafeAreaInsetsOverride", { insets: inset });
  ok("the phone's safe area is set", !area?.error, JSON.stringify(area));

  const scenes = [ // marks: Level, Distance, Light, Sharp
    { name: "ready", q: "camtest=ok&camtilt=0,0", tip: "Ready", ready: true, marks: "right right right right" },
    { name: "tilted", q: "camtest=ok&camtilt=0,8", tip: "Turn the phone left to level it", ready: false, marks: "fix right right right" },
    { name: "fault", q: "camtest=cut-off&camtilt=0,0", tip: "Step back: part of the item is cut off", ready: false, marks: "right fix right right" },
    { name: "hint", q: "camtest=dark&camtilt=0,0", tip: "Ready. More light will look better", ready: true, marks: "right right hint right" },
    { name: "no-motion", q: "camtest=ok", tip: "Ready", ready: true, marks: "none right right right" },
    { name: "no-frames", q: "camtilt=0,0", tip: undefined, ready: false, marks: "right none none none" },
    { name: "flat", q: "camtest=ok&camtilt=90,0", tip: undefined },
    // Any other server than the trial's: no distance row, and LiDAR stays off
    { name: "no-trial", q: "camtest=ok&camtilt=0,0&sold", tip: "Ready", ready: true },
    // Held by the level for 3 s: the shutter works again, with a button that says so
    { name: "anyway", q: "camtest=ok&camtilt=0,8", tip: "Turn the phone left to level it", ready: false, has: "Take it anyway" },
    // A shot of an item, with a long name
    { name: "shot", q: "camtest=ok&camtilt=0,8", walk: "laptop.underside-label", tip: "Hold the phone flat, camera straight down", ready: false, title: "Underside and label" },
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
    await sleep(900); // Ready takes 0.3 s
    if (s.has) ok(`${s.name}: "${s.has}" is offered`, await until(`[...document.querySelectorAll('[role=dialog] button')].some(b=>b.textContent.trim()===${JSON.stringify(s.has)}&&b.offsetParent)`));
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
    if (s.name === "ready") await row("measured", "32 cm measured · 1x");
    if (s.name === "no-trial") ok("no-trial: no distance row, LiDAR never on", await ev("!document.querySelector('[data-distance]') && !window.appcam.lidar"));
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
      let now = []; for (let i = 0; i < 40 && now.length !== 1; i++) { await sleep(200); now = [...(await imagesNow(U))].filter((id) => !had.has(id)); }
      ok("one photo reaches the server", now.length === 1, String(now.length));
      await ev("document.querySelector('[aria-label=\"Close camera\"]').click()");
      ok("closed: the camera is off and the page is solid again", await until("!window.appcam.on && !document.documentElement.classList.contains('camera-behind')"));
    }
  }
  ok("no console errors", bad.length === 0, bad.join("\n"));
  await c("Page.close");
}
console.log(failed ? `${failed} failed` : "all ok");
end(failed ? 1 : 0);
