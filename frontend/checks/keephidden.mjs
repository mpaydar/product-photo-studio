// node keephidden.mjs <base url> <WxH...> : what was hidden on a photo in the editor stays hidden in a new collage and its file.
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
const shot = async (s) => fs.writeFileSync(`${OUT}/keephidden-${W}-${s}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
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
const near = (a) => { const v = String(a).split(",").map(Number); return v.length === 3 && [20, 22, 26].every((x, i) => Math.abs(x - v[i]) < 14); };
const onScreen = (p) => ev(`(()=>{const c=document.querySelector('[data-collage]'),r=c.getBoundingClientRect(),k=c.width/r.width;return [...c.getContext('2d').getImageData((${p.x}-r.x)*k,(${p.y}-r.y)*k,1,1).data].slice(0,3).join()})()`);
const inFile = (p) => ev(`(async()=>{const c=document.querySelector('[data-collage]'),r=c.getBoundingClientRect(),b=window.__files.at(-1);if(!b)return 'no file';const i=await createImageBitmap(b),d=document.createElement('canvas');d.width=i.width;d.height=i.height;const x=d.getContext('2d');x.drawImage(i,0,0);return [...x.getImageData((${p.x}-r.x)/r.width*i.width,(${p.y}-r.y)/r.height*i.height,1,1).data].slice(0,3).join()})()`);
/** A new collage from photos already in the app, as Home starts one. */
const collageOf = async (keys) => {
  const key = `c-check-${Math.random().toString(36).slice(2)}`;
  await ev(`(()=>{const list=JSON.parse(localStorage['studio.collages']||'[]');list.unshift({key:${JSON.stringify(key)},pending:${JSON.stringify(keys)},updatedAt:Date.now()});localStorage['studio.collages']=JSON.stringify(list);location.hash='/collage/${key}'})()`);
  await c("Page.reload");
  await sleep(700);
};
await c("Page.addScriptToEvaluateOnNewDocument", { source: "window.__files=[];const make=URL.createObjectURL.bind(URL);URL.createObjectURL=(b)=>{if(b instanceof File)window.__files.push(b);return make(b)}" });
await c("Fetch.enable", { patterns: [{ urlPattern: "*/api/images/*/edit", requestStage: "Request" }] });
let down = false;
onPaused = (p) => void (down && p.request.method === "GET" ? c("Fetch.failRequest", { requestId: p.requestId, errorReason: "ConnectionFailed" }) : c("Fetch.continueRequest", { requestId: p.requestId }));

// The photos come into the app with a first collage, where nothing is hidden
await choose("laptop.jpg", "headphones.jpg");
await sleep(2500);
const photos = await ev("JSON.parse(localStorage['studio.photos']).slice(0,2).map(p=>({key:p.key,imageId:p.imageId}))");
ok("two photos in the app", photos?.length === 2 && photos.every((p) => p.imageId));
const none = [await onScreen(await point(0)), await onScreen(await point(1))];
ok("nothing hidden at first", !none.some(near), none.join(" "));

// One part hidden on the server only, as from another device; one in this browser only, not sent yet
const cover = [{ x: 0.35, y: 0.35, width: 0.3, height: 0.3, color: "#14161a", style: "solid" }];
const saved = await ev(`fetch('/api/images/${photos[0].imageId}/edit').then(r=>r.json())`);
const put = await ev(`(async()=>{const base=${JSON.stringify(saved)};const state={...(base.state||{}),version:3,covers:${JSON.stringify(cover)}};const r=await fetch('/api/images/${photos[0].imageId}/edit',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({state,base_revision:base.revision})});return r.status+' '+(r.ok?'':await r.text())})()`);
ok("hidden on another device", String(put).startsWith("200"), put);
await ev(`localStorage['studio.edit.${photos[1].key}']=JSON.stringify({state:{version:3,covers:${JSON.stringify(cover)}},base:0,unsent:true})`);

// The server can't be asked: no collage, and it says why
down = true;
await collageOf(photos.map((p) => p.key));
ok("no collage while that can't be checked", await says("We couldn't check what you hid on") && !(await ev("!!document.querySelector('[data-collage]')")) && !(await picture()));
await shot("unread");
down = false;
await click("Try again");
ok("made once it can", await until(() => ev("!!document.querySelector('[data-collage]')"), 15000));
await sleep(2500);
const shown = [await onScreen(await point(0)), await onScreen(await point(1))];
ok("both are hidden on the screen", shown.every(near), shown.join(" "));
await shot("hidden");
await click("Save");
await sleep(500);
if (await visible("Save now")) await click("Save now");
await until(() => ev("window.__files.length>0"), 8000);
const filed = [await inFile(await point(0)), await inFile(await point(1))];
ok("and in the file", filed.every(near), filed.join(" "));

ok("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
