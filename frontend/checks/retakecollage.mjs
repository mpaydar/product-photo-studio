// node retakecollage.mjs <base url> <WxH> : a collage made before a retake hides the new photo's serial once it is found
// (the tester's gap 3). Only stand-ins.
// Only stand-in photos; needs the app served with fake models.
import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import { eachSize } from "./sizes.mjs";
await eachSize(import.meta.url);
const [U, size] = process.argv.slice(2), sleep = (t) => new Promise((r) => setTimeout(r, t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
const OUT = process.env.OUT || (process.env.TMPDIR || "/tmp") + "/checks", P = (process.env.STANDINS || os.homedir() + "/photo-studio/standins") + "/";
const PORT = +(process.env.CDP || 9348), prof = `${OUT}/prof-cut-${process.pid}`, [W, H] = size.split("x").map(Number), touch = W < 1024;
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
const shot = async (s) => fs.writeFileSync(`${OUT}/retakecollage-${W}-${s}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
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



const says = (t, ms = 8000) => until(() => ev(`document.body.innerText.includes(${JSON.stringify(t)})`), ms);

// The server's reads, as docs/text-api.md has them: every photo's first find is c1
let answer = { status: "running" };
const serial = (w, h, x, y) => ({ status: "done", error: null, screen: [], unread: [], summary: { lines: 1, personal: false }, cover: [
  { id: "c1", kind: "serial", conf: "high", apply: true, why: "serial", box: [x * w, y * h, (x + 0.2) * w, (y + 0.1) * h].map(Math.round), line_height: Math.round(0.08 * h) }] });
onPaused = (p) => void c("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(answer)).toString("base64") });
await c("Fetch.enable", { patterns: [{ urlPattern: "*/api/images/*/text*", requestStage: "Request" }] });
await c("Page.setInterceptFileChooserDialog", { enabled: true });

const give = async (selector, file) => { const doc = await c("DOM.getDocument", { depth: -1 }), q = await c("DOM.querySelectorAll", { nodeId: doc.root.nodeId, selector }); await c("DOM.setFileInputFiles", { nodeId: q.nodeIds[0], files: [P + file] }); };
const photo = () => ev("JSON.parse(localStorage['studio.photos']||'[]')[0]");
const covers = async () => (await ev(`fetch('/api/images/${(await photo()).imageId}/edit').then(r=>r.json())`)).state?.covers ?? [];
const at = (list) => list.map((k) => `${k.x.toFixed(2)},${k.y.toFixed(2)}`).join(" ");
const hidden = (want, ms = 12000) => until(async () => at(await covers()) === want, ms);
const menu = async (item) => { if (await visible("Not now ×")) { await click("Not now ×"); await sleep(400); } await ev("[...document.querySelectorAll('header [aria-haspopup=menu]')].find(b=>b.offsetParent)?.click()"); await sleep(400); await ev(`[...document.querySelectorAll('[role=menuitem],button')].find(b=>b.textContent.trim()===${JSON.stringify(item)})?.click()`); await sleep(300); };
const go = async (hash) => { await ev(`location.hash=${JSON.stringify(hash)}`); await sleep(1500); };
const cut = () => until(async () => { const p = await photo(); return p?.cutoutRevision && p.status !== "removing"; }, 40000);
const retake = async (file) => { await cut(); await menu("Retake photo"); await give("input[type=file][title='Choose the new photo']", file); return says("New photo in.", 15000); };


const none = { status: "done", error: null, screen: [], unread: [], summary: { lines: 0, personal: false }, cover: [] };
answer = none;
await choose("laptop.jpg", "headphones.jpg");
const collageHash = await ev("location.hash");
const photos = await ev("JSON.parse(localStorage['studio.photos']).map(p=>({key:p.key,imageId:p.imageId,width:p.width,height:p.height}))");
const firstId = (await picture()).layers[0].photo.imageId;
const layerPhoto = async () => photos.find((p) => p.imageId === firstId);
const first = await layerPhoto();
// The tester's collage: whole photos, backgrounds kept ("Remove backgrounds" off)
await ev(`(()=>{const list=JSON.parse(localStorage['studio.collages']);const c=list.find(c=>location.hash.endsWith(c.key));for(const l of c.picture.layers)l.edit.source.removeBackground=false;c.unsent=true;localStorage['studio.collages']=JSON.stringify(list)})()`);
await c("Page.reload");
await until(() => ev("!!document.querySelector('[data-collage]')"), 15000);
await sleep(1500);
// A by-hand cover on that layer, as the tester did
const mid = await point(0);
await pointer("down", mid); await sleep(60); await pointer("up", mid); await sleep(400);
if (!(await visible("Cover")) && (await visible("More"))) await click("More");
await click("Cover");
await sleep(300);
const a = { x: mid.x - 30, y: mid.y - 20 }, b = { x: mid.x + 30, y: mid.y + 20 };
await pointer("down", a); for (let i = 1; i <= 5; i++) { await pointer("move", { x: a.x + (b.x - a.x) * i / 5, y: a.y + (b.y - a.y) * i / 5 }); await sleep(30); } await pointer("up", b);
await sleep(500);
ok("a by-hand cover on the layer", (await picture()).layers[0].edit.covers?.length === 1, JSON.stringify((await picture()).layers[0].edit.covers));
await sleep(2000);

// Retake that photo; the new one has a serial
await go(`/photo/${first.key}`);
await until(async () => (await photo()) && true, 3000);
const photoNow = () => ev(`JSON.parse(localStorage['studio.photos']).find(p=>p.key===${JSON.stringify(first.key)})`);
await until(async () => { const p = await photoNow(); return p?.cutoutRevision && p.status !== "removing"; }, 40000);
answer = { status: "running" };
await menu("Retake photo");
await give("input[type=file][title='Choose the new photo']", "watch.jpg");
ok("retaken", await says("New photo in.", 15000));
await until(async () => (await photoNow()).stamp !== undefined, 3000);
await sleep(2500);
const next = await photoNow();
// The collage before the serial is found: the same picture and layout, no cover yet
const pixels = () => ev("(()=>{const c=document.querySelector('[data-collage]');const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let h=[];for(let i=0;i<d.length;i+=4)h.push(d[i]);return h})()");
const editorHash = await ev("location.hash");
await ev(`location.hash=${JSON.stringify(collageHash)}`);
await until(() => ev("!!document.querySelector('[data-collage]')"), 15000);
await sleep(2500);
ok("before the read: the layer has no cover", ((await picture()).layers[0].edit.covers ?? []).length === 0, JSON.stringify((await picture()).layers[0].edit.covers));
const bare = await pixels();
await ev(`location.hash=${JSON.stringify(editorHash)}`);
await sleep(1500);
answer = { ...serial(next.width, next.height, 0.3, 0.4) };
const photoCovers = async () => (await ev(`JSON.stringify(JSON.parse(localStorage['studio.edit.${first.key}']||'null')?.state?.covers??[])`));
ok("its serial is hidden in the editor", await until(async () => JSON.parse(await photoCovers()).length === 1, 20000), await photoCovers());
await sleep(1500);

// The collage, opened after: its layer hides the new serial, where the photo hides it
await ev(`location.hash=${JSON.stringify(collageHash)}`);
await until(() => ev("!!document.querySelector('[data-collage]')"), 15000);
await sleep(2500);
const layer = (await picture()).layers[0];
const want = JSON.parse(await photoCovers())[0];
const has = (layer.edit.covers ?? []).some((k) => Math.abs(k.x - want.x) < 1e-6 && Math.abs(k.y - want.y) < 1e-6 && Math.abs(k.width - want.width) < 1e-6);
ok("the collage layer hides the new serial", has, `layer ${JSON.stringify(layer.edit.covers)} source ${JSON.stringify(layer.edit.source)} photo ${JSON.stringify(want)} photoSource ${await ev(`JSON.stringify(JSON.parse(localStorage['studio.edit.${first.key}']||'null')?.state?.source)`)}`);
await shot("collage");
const covered = await pixels();
let differ = 0;
for (let i = 0; i < Math.min(bare.length, covered.length); i++) if (Math.abs(bare[i] - covered[i]) > 8) differ++;
ok("the cover is drawn on the collage", bare.length === covered.length && differ > 50, `${differ} pixels differ of ${covered.length}`);
ok("no page errors", errors.length === 0, JSON.stringify(errors).slice(0, 300));
console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
