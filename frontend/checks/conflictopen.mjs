// node conflictopen.mjs <base url> <WxH...> : a collage stays OPEN here while another device changes it on the server. The
// first save here gets 409 and takes in the other's change; one more change must not take it out again.
// Part 1: a serial hidden there. Part 2: a photo retaken there. The other device is played through the API.
// Only stand-in photos; needs the app served with fake models.
import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import { eachSize } from "./sizes.mjs";
await eachSize(import.meta.url);
const [U, size] = process.argv.slice(2), sleep = (t) => new Promise((r) => setTimeout(r, t));
const OUT = process.env.OUT || (process.env.TMPDIR || "/tmp") + "/checks", P = (process.env.STANDINS || os.homedir() + "/photo-studio/standins") + "/";
const PORT = +(process.env.CDP || 9348), prof = `${OUT}/prof-shown-${process.pid}`, [W, H] = size.split("x").map(Number), touch = W < 1024;
if (await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false)) { console.log(`Port ${PORT} is in use`); process.exit(1); }
fs.mkdirSync(prof, { recursive: true });
const chrome = spawn(process.env.CHROME || "google-chrome", ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, "--no-first-run", "--disable-component-update", "about:blank"], { stdio: "ignore", detached: true });
const kill = () => { try { process.kill(-chrome.pid, "SIGKILL"); } catch { /* gone */ } };
process.on("exit", kill);
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => process.exit(1));
for (const s of ["uncaughtException", "unhandledRejection"]) process.on(s, (e) => { console.log("ERROR", e?.stack); process.exit(1); });
setTimeout(() => { console.log("TIMEOUT"); process.exit(1); }, +(process.env.LIMIT || 150000));
let up; for (let i = 0; i < 60 && !up; i++) { await sleep(250); up = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false); }
const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let n = 0, failed = 0, onPaused;
const waiting = {}, errors = [];
const c = (method, params = {}) => new Promise((r) => { waiting[++n] = r; ws.send(JSON.stringify({ id: n, method, params })); });
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) waiting[m.id]?.(m.result ?? m);
  else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description);
  else if (m.method === "Fetch.requestPaused") onPaused?.(m.params);
};
const ev = async (x) => { const r = await c("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true, userGesture: true }); return r.exceptionDetails ? "ERR " + r.exceptionDetails.exception?.description : r.result?.value; };
const ok = (name, good, more = "") => { if (!good) failed++; console.log(W, good ? "ok  " : "FAIL", name, more); };
const until = async (f, ms = 15000) => { for (let t = 0; t < ms; t += 150) { if (await f()) return true; await sleep(150); } return false; };
const shot = async (s) => fs.writeFileSync(`${OUT}/conflictopen-${W}-${s}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
/** Seen without scrolling, and nothing on top of it. */
const visible = (s) => ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);if(!b)return false;const r=b.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth&&r.height>=43.5&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`);
const click = async (s) => { ok(`button ${s}`, await until(() => visible(s), 5000)); await ev(`[...document.querySelectorAll('button')].find(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent)?.click()`); };
const picture = async () => JSON.parse(await ev("JSON.stringify(JSON.parse(localStorage['studio.collages']||'[]').find(c=>location.hash.endsWith(c.key))?.picture??null)"));
const choose = async (...names) => {
  await ev("location.hash='/'");
  await until(() => ev("!!document.querySelector('input[type=file][multiple]')"));
  const doc = await c("DOM.getDocument"), q = await c("DOM.querySelectorAll", { nodeId: doc.root.nodeId, selector: "input[type=file][multiple]" });
  await c("DOM.setFileInputFiles", { nodeId: q.nodeIds.at(-1), files: names.map((f) => P + f) });
  ok("the collage opens", await until(() => ev("!!document.querySelector('[data-collage]')"), 20000));
};
const point = async (i) => { const f = (await picture()).layers[i].frame, r = await ev("(()=>{const r=document.querySelector('[data-collage]').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()"); return { x: r.x + r.w * (f.x + f.width / 2), y: r.y + r.h * (f.y + f.height / 2) }; };
const pointer = (type, p) => (touch
  ? c("Input.dispatchTouchEvent", { type: { down: "touchStart", move: "touchMove", up: "touchEnd" }[type], touchPoints: type === "up" ? [] : [p] })
  : c("Input.dispatchMouseEvent", { type: { down: "mousePressed", move: "mouseMoved", up: "mouseReleased" }[type], button: "left", buttons: type === "up" ? 0 : 1, clickCount: 1, ...p }));

for (const d of ["Page", "DOM", "Runtime"]) await c(d + ".enable");
await c("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: touch ? 2 : 1, mobile: touch });
if (touch) await c("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
await c("Page.navigate", { url: U + "/" });
await sleep(1200);

const told = [], answers = {};
const nothing = { status: "done", error: null, screen: [], unread: [], summary: { lines: 0, personal: false }, cover: [] };
onPaused = (p) => {
  const id = p.request.url.match(/images\/([^/]+)\/text/)?.[1];
  let body = answers[id] ?? nothing;
  if (p.request.url.endsWith("/text/shown")) { const b = JSON.parse(p.request.postData || "{}"); told.push({ id, ...b }); body = { shown: b.shown === false ? [] : b.ids }; }
  void c("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
};
await c("Fetch.enable", { patterns: [{ urlPattern: "*/api/images/*/text*", requestStage: "Request" }] });

const json = async (path, method = "GET", body) => { const r = await fetch(U + path, { method, ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const mine = async () => JSON.parse(await ev("JSON.stringify(JSON.parse(localStorage['studio.collages']||'[]').find(c=>location.hash.endsWith(c.key))??null)"));
const there = async () => (await json(`/api/collages/${(await mine()).serverId}`)).body;
const settled = async () => { await sleep(300); return until(async () => { const m = await mine(); return m?.serverId && !m.unsent && (await there()).revision === m.revision; }, 25000); };
const at = (l) => (l.edit.covers ?? []).map((k) => `${k.x.toFixed(2)},${k.y.toFixed(2)}`).join(" ");
/** One change by the seller, with the collage open all the time: another shape. Then its save is done. */
const reshape = async (what) => {
  const was = JSON.stringify((await mine()).picture.output);
  await ev("[...document.querySelectorAll('[role=group][aria-label=Shape] button')].find(b=>b.getAttribute('aria-pressed')!=='true')?.click()");
  ok(`${what}: changed here`, await until(async () => JSON.stringify((await mine()).picture.output) !== was, 5000));
  ok(`${what}: saved`, await settled());
};

await choose("laptop.jpg", "headphones.jpg");
ok("on the server", await settled());
await sleep(1500);
ok("and still so", await settled());
const first = (await mine()).picture.layers[0], id = first.photo.imageId;
const pic = await ev(`JSON.parse(localStorage['studio.photos']).map(p=>({id:p.imageId,width:p.width,height:p.height})).find(p=>p.id===${JSON.stringify(id)})`);
const layer = async () => (await there()).state.layers.find((l) => l.photo.imageId === id);
ok("nothing hidden at the start", at(first) === "", at(first));

// PART 1. The other device hides a serial, one of the server's own finds, and saves
const box = [0.3 * pic.width, 0.4 * pic.height, 0.7 * pic.width, 0.6 * pic.height].map(Math.round), line = Math.round(0.15 * pic.height);
answers[id] = { ...nothing, summary: { lines: 1, personal: true }, cover: [{ id: "c1", kind: "serial", conf: "high", apply: true, why: "serial", box, line_height: line }] };
const cover = { x: box[0] / pic.width, y: box[1] / pic.height, width: (box[2] - box[0]) / pic.width, height: (box[3] - box[1]) / pic.height, color: "#14161a", style: "mosaic", line: line / pic.height };
let now = await there();
now.state.layers = now.state.layers.map((l) => (l.photo.imageId === id ? { ...l, edit: { ...l.edit, version: 3, covers: [cover] } } : l));
const put = await json(`/api/collages/${now.id}`, "PUT", { state: now.state, base_revision: now.revision, title: now.title });
ok("1: hidden on the other device", put.status === 200 && at(await layer()) === "0.30,0.40", `${put.status} ${at(await layer())}`);
await reshape("1: first change after it");
ok("1: still hidden on the server", at(await layer()) === "0.30,0.40", at(await layer()));
await reshape("1: ONE MORE change, collage open all the time");
ok("1: STILL hidden on the server", at(await layer()) === "0.30,0.40", at(await layer()));
ok("1: and in this device's copy", at((await mine()).picture.layers.find((l) => l.photo.imageId === id)) === "0.30,0.40");
if (await visible("Undo")) { await click("Undo"); await settled(); }
ok("1: and after Undo", at(await layer()) === "0.30,0.40", at(await layer()));
ok("1: the server is never told the seller showed it", !told.some((t) => t.id === id && t.shown !== false), JSON.stringify(told));

// PART 2. The other device retakes that photo: what was hidden on the old one doesn't fit the new one
// First the part is hidden in both copies, whatever part 1 came to, or nothing of the old photo could come back
await ev(`(()=>{const list=JSON.parse(localStorage['studio.collages']);const it=list.find(c=>location.hash.endsWith(c.key));for(const l of it.picture.layers)if(l.photo.imageId===${JSON.stringify(id)})Object.assign(l.edit,{version:3,covers:[${JSON.stringify(cover)}]});it.unsent=true;localStorage['studio.collages']=JSON.stringify(list)})()`);
await c("Page.reload");
await until(() => ev("!!document.querySelector('[data-collage]')"), 20000);
await sleep(1500);
await reshape("2: opened with the part hidden");
ok("2: hidden here and on the server", at(await layer()) === "0.30,0.40" && at((await mine()).picture.layers.find((l) => l.photo.imageId === id)) === "0.30,0.40", at(await layer()));
answers[id] = { status: "running", estimate_seconds: 60 };
const form = new FormData();
form.append("file", new Blob([fs.readFileSync(P + "watch.jpg")], { type: "image/jpeg" }), "watch.jpg");
form.append("base_revision", String((await json(`/api/images/${id}/edit`)).body.revision));
const replaced = await fetch(`${U}/api/images/${id}/replace`, { method: "POST", body: form });
ok("2: retaken on the other device", replaced.ok && at(await layer()) === "", `${replaced.status} ${at(await layer())}`);
await reshape("2: first change after it");
ok("2: nothing of the old photo on the new one", at(await layer()) === "", at(await layer()));
await reshape("2: ONE MORE change, collage open all the time");
ok("2: STILL nothing of the old photo on the new one", at(await layer()) === "", at(await layer()));
ok("2: and the new photo waits for its serial check", (await there()).state.design?.serials?.[(await layer()).id] === "wait", JSON.stringify((await there()).state.design?.serials));
await shot("end");
ok("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
