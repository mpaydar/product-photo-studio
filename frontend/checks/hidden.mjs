// node hidden.mjs <base url> <WxH...> : a hidden part of a collage is in every picture and file, or there is no file.
// Pictures are held back to stand for a slow network. Only stand-in photos; needs the app served with fake models.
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
const shot = async (s) => fs.writeFileSync(`${OUT}/hidden-${W}-${s}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
/** Seen without scrolling, and nothing on top of it. */
const visible = (s) => ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);if(!b)return false;const r=b.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth&&r.height>=43.5&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`);
const click = async (s) => { ok(`button ${s}`, await until(() => visible(s), 5000)); await ev(`[...document.querySelectorAll('button')].find(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent)?.click()`); };
const picture = async () => JSON.parse(await ev("JSON.stringify(JSON.parse(localStorage['studio.collages']||'[]').find(c=>location.hash.endsWith(c.key))?.picture??null)"));
const cuts = async () => (await picture())?.layers.map((l) => l.edit.source.removeBackground && l.edit.source.cutoutRevision !== null).join() ?? "";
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


// "Hide part" was "Cover" before the new names
const HIDE = "[...document.querySelectorAll('button')].find(b=>/^(Hide part|Cover)( \\(\\d+\\))?$/.test(b.textContent.trim())&&b.offsetParent)";
const covers = async () => (await picture()).layers.map((l) => l.edit.covers?.length ?? 0).join();
const says = (t, ms = 5000) => until(() => ev(`document.body.innerText.includes(${JSON.stringify(t)})`), ms);
let holding = false;
const heldBack = [];
onPaused = (p) => { if (holding) heldBack.push(p.requestId); else void c("Fetch.continueRequest", { requestId: p.requestId }); };
const letIn = async () => { holding = false; for (const id of heldBack.splice(0)) await c("Fetch.continueRequest", { requestId: id }); };
const reloadHeld = async () => {
  holding = true;
  await c("Page.reload");
  await sleep(600);
  await until(() => ev("!!document.querySelector('[data-collage]')"));
  await sleep(900);
};
const tap = async (p) => { await pointer("down", p); await pointer("up", p); await sleep(200); };
const drag = async (p) => { await pointer("down", p); for (const k of [1, 2, 3]) await pointer("move", { x: p.x + 20 * k, y: p.y + 12 * k }); await pointer("up", { x: p.x + 60, y: p.y + 36 }); await sleep(300); };
/** The colour a little inside the hidden part, on the screen's own canvas or in the newest file made. */
const INK = "20,22,26";
const onScreen = async (p) => ev(`(()=>{const c=document.querySelector('[data-collage]'),r=c.getBoundingClientRect(),k=c.width/r.width;return [...c.getContext('2d').getImageData((${p.x}-r.x)*k,(${p.y}-r.y)*k,1,1).data].slice(0,3).join()})()`);
const inFile = async (p) => ev(`(async()=>{const c=document.querySelector('[data-collage]'),r=c.getBoundingClientRect(),b=window.__files.at(-1);if(!b)return 'no file';const i=await createImageBitmap(b),d=document.createElement('canvas');d.width=i.width;d.height=i.height;const x=d.getContext('2d');x.drawImage(i,0,0);return [...x.getImageData((${p.x}-r.x)/r.width*i.width,(${p.y}-r.y)/r.height*i.height,1,1).data].slice(0,3).join()})()`);
const near = (a) => { const v = a.split(",").map(Number); return v.length === 3 && INK.split(",").every((x, i) => Math.abs(x - v[i]) < 14); };
const download = "[...document.querySelectorAll('[role=dialog] button')].find(b=>/^(Download|Save as it is)$/.test(b.textContent.trim()))";
const closeSheet = async () => { await ev("document.querySelector('[role=dialog] [aria-label=Close]')?.click()"); await until(() => ev("!document.querySelector('[role=dialog]')"), 3000); await sleep(300); };

await c("Page.addScriptToEvaluateOnNewDocument", { source: "window.__files=[];const make=URL.createObjectURL.bind(URL);URL.createObjectURL=(b)=>{if(b instanceof File)window.__files.push(b);return make(b)}" });
await c("Network.enable");
await c("Network.setCacheDisabled", { cacheDisabled: true });
await c("Fetch.enable", { patterns: [{ urlPattern: "*/api/images/*size=preview*", requestStage: "Request" }] });

// 1. While the photo loads, hiding waits
await choose("laptop.jpg", "headphones.jpg");
// Cut out or whole: this is about what is hidden
await until(async () => (await cuts()) === "true,true", 8000);
await sleep(1500);
await reloadHeld();
await tap(await point(0));
ok("hiding waits for the photo", heldBack.length > 0 && await ev(`${HIDE}?.disabled===true`), `(${heldBack.length} held)`);
await letIn();
ok("and can be used once it's there", await until(() => ev(`${HIDE}?.disabled===false`), 8000));
await ev(`${HIDE}.click()`);
await sleep(200);
const at = await point(0);
await drag(at);
ok("a part is hidden", (await covers()) === "1,0", await covers());
await sleep(500);

// 2. The photo and its hidden part come together, and no file is made before
await reloadHeld();
const spot = async () => { const q = await point(0); return { x: q.x + 30, y: q.y + 18 }; };
ok("nothing of the photo shows without its hidden part", !near(await onScreen(await spot())) && await ev("(()=>{const c=document.querySelector('[data-collage]');return new Set(new Uint32Array(c.getContext('2d').getImageData(0,0,c.width,c.height).data.buffer)).size<9})()"), await onScreen(await spot()));
await click("Save");
await click("Save now");
ok("saving refuses and says why", await says("Not saved: a hidden part couldn't be applied."));
ok("and offers no file", !(await ev(`!!${download}&&!${download}.disabled`)) && (await ev("window.__files.length")) === 0 && !(await ev("[...document.querySelectorAll('[role=dialog] button')].some(b=>/^Share/.test(b.textContent.trim())&&!b.disabled)")));
await shot("refused");
await letIn();
ok("once the photo is there, the file is made", await until(() => ev(`!!${download}&&!${download}.disabled`), 10000));
ok("and the message is gone", !(await ev("document.body.innerText.includes('Not saved')")));
await until(() => ev("window.__files.length>0"), 5000);
const q2 = await spot();
ok("the part is hidden in the file", near(await inFile(q2)), await inFile(q2));
await closeSheet();
ok("and on the screen", near(await onScreen(await spot())), await onScreen(await spot()));

// 3. A file the server made before another part was hidden isn't offered any more
await ev("(()=>{const list=JSON.parse(localStorage['studio.collages']);const l=list.find(c=>location.hash.endsWith(c.key)).picture.layers[1];l.edit.subject={mode:'manual',x:0.5,y:0.5,scale:4};const t=JSON.stringify(list);window.addEventListener('pagehide',()=>localStorage['studio.collages']=t)})()");
await c("Page.reload");
await sleep(600);
await until(() => ev("!!document.querySelector('[data-collage]')"));
await sleep(2500);
await click("Save");
ok("a large one is made on the server", await says("Made on our server"));
await until(() => ev(`!!${download}&&!${download}.disabled`));
await ev(`${download}.click()`);
ok("and is ready", await says("Your collage is ready.", 40000));
await shot("ready");
await closeSheet();
await click("Save");
ok("still ready when nothing changed", await says("Your collage is ready."));
await closeSheet();
await tap(await point(0));
await ev(`${HIDE}.click()`);
await sleep(200);
const p0 = await point(0);
await drag({ x: p0.x - 70, y: p0.y - 50 });
ok("another part is hidden", (await covers()) === "2,0", await covers());
await click("Save");
await sleep(1200);
ok("the file from before isn't offered", !(await ev("document.body.innerText.includes('Your collage is ready.')")) && await ev(`!!${download}`));
await shot("again");

ok("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
