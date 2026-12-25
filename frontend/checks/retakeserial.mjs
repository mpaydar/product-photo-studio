// node retakeserial.mjs <base url> <WxH...> : a serial number on a retaken photo is hidden, in the editor and by Save all; Undo brings back what was.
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
const shot = async (s) => fs.writeFileSync(`${OUT}/retakeserial-${W}-${s}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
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

await give("input[type=file][multiple]", "laptop.jpg");
await until(async () => (await photo())?.imageId, 15000);
await cut();
const start = await photo();
await go(`/photo/${start.key}`);
answer = serial(start.width, start.height, 0.3, 0.4);
ok("the first photo's serial is hidden", await hidden("0.30,0.40"), at(await covers()));

// Retaken: a serial somewhere else, with the same id
answer = { status: "running" };
ok("retaken", await retake("headphones.jpg"));
await until(async () => (await photo()).stamp !== start.stamp, 5000);
const next = await photo();
await sleep(3000);
ok("the old photo's part is not on the new one", (await covers()).length === 0, at(await covers()));
answer = serial(next.width, next.height, 0.1, 0.1);
ok("its serial is hidden in the editor", await hidden("0.10,0.10", 20000), at(await covers()));
await shot("retaken");
answer = { status: "running" };
await cut();
// The tester's case: the editor's own Undo (not the line's), once. It undoes the retake, never the new photo's hidden serial
const editorUndo = "[...document.querySelectorAll('button[aria-label=Undo]')].find(b=>b.offsetParent&&!b.disabled)";
ok("the editor's Undo is offered just after the retake", await until(() => ev(`!!${editorUndo}`), 5000));
await ev(`${editorUndo}?.click()`);
ok("the editor's Undo brought back the earlier photo", await says("Earlier photo back", 15000));
await sleep(3000);
ok("hidden as before", at(await covers()) === "0.30,0.40", at(await covers()));

// One the seller chose to show stays shown, also after a retake and its Undo
answer = serial(start.width, start.height, 0.3, 0.4);
ok("the note is there", await says("Serial number covered", 20000) || await until(() => visible("Show"), 5000));
await click("Show");
await sleep(500);
if (await visible("Show it")) await click("Show it");
ok("shown by the seller", await hidden(""), at(await covers()));
answer = { status: "running" };
ok("retaken again", await retake("watch.jpg"));
await go("/"); // before it was read: the editor hides nothing
await cut();
await sleep(1500);
const last = await photo();
answer = serial(last.width, last.height, 0.6, 0.2);
ok("nothing hidden by the editor", (await covers()).length === 0);
await click("Select…");
await click("Select all");
await sleep(400);
await click((await visible("Save all for eBay")) ? "Save all for eBay" : "Download a ZIP instead");
// A phone that can share does so on a second tap (headless has no share sheet, so it is answered here); else a ZIP is saved
await ev("navigator.share = async () => {}");
if (await until(async () => (await visible("Save 1 to Photos")) || (await ev("document.body.innerText.includes('Serial numbers covered on 1')")), 40000) && (await visible("Save 1 to Photos"))) await click("Save 1 to Photos");
ok("Save all hides the new one", await says("Serial numbers covered on 1", 40000));
await shot("saveall");
answer = { status: "running" };
await go(`/photo/${start.key}`);
await cut();
await menu("Bring back the earlier photo");
ok("undone again", await says("Earlier photo back", 15000));
answer = serial(start.width, start.height, 0.3, 0.4);
await sleep(6000);
ok("and what the seller showed is still shown", (await covers()).length === 0, at(await covers()));

ok("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
