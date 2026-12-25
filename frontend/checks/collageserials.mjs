// node collageserials.mjs <base url> <WxH...> : a new collage is checked for serial numbers before it is saved.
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
const shot = async (s) => fs.writeFileSync(`${OUT}/collageserials-${W}-${s}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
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
/** A new collage from photos already in the app, as Home starts one. */
const collageOf = async (keys) => {
  const key = `c-check-${Math.random().toString(36).slice(2)}`;
  await ev(`(()=>{const list=JSON.parse(localStorage['studio.collages']||'[]');list.unshift({key:${JSON.stringify(key)},pending:${JSON.stringify(keys)},updatedAt:Date.now()});localStorage['studio.collages']=JSON.stringify(list);location.hash='/collage/${key}'})()`);
  await c("Page.reload");
  await sleep(700);
};
await c("Page.addScriptToEvaluateOnNewDocument", { source: "const later=window.setTimeout;window.setTimeout=(f,ms,...a)=>later(f,ms===60000?5000:ms,...a);window.__files=[];const make=URL.createObjectURL.bind(URL);URL.createObjectURL=(b)=>{if(b instanceof File)window.__files.push(b);return make(b)}" });

// The server's reads, as docs/text-api.md has them, answered when this check says so. The minute's wait is 5 s here.
const answers = {};
/** How far down photo 1 its serial is: where the photo has detail, chosen below. A blur on a flat place changes nothing. */
let V = 0.5;
const serial = (p) => ({ status: "done", error: null, screen: [], unread: [], summary: { lines: 1, personal: true }, cover: [
  { id: "c1", kind: "serial", conf: "high", apply: true, why: "serial", box: [0.3 * p.width, (V - 0.1) * p.height, 0.7 * p.width, (V + 0.1) * p.height].map(Math.round), line_height: Math.round(0.15 * p.height) }] });
onPaused = (p) => {
  const id = p.request.url.match(/images\/([^/]+)\/text/)?.[1];
  void c("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(answers[id] ?? { status: "running" })).toString("base64") });
};
await c("Fetch.enable", { patterns: [{ urlPattern: "*/api/images/*/text*", requestStage: "Request" }] });
/** The place of the serial on photo i in the newest file: a mosaic there changes it. */
const middle = async (i, v = V) => { const f = (await picture()).layers[i].frame; return ev(`(async()=>{const b=window.__files.at(-1);if(!b)return 'no file';const m=await createImageBitmap(b),d=document.createElement('canvas');d.width=m.width;d.height=m.height;const x=d.getContext('2d');x.drawImage(m,0,0);const w=Math.round(${f.width}*m.width*.2),h=Math.round(${f.height}*m.height*.08);const a=x.getImageData(Math.round(${f.x + f.width / 2}*m.width-w/2),Math.round(${f.y + f.height * v}*m.height-h/2),w,h).data;return btoa(String.fromCharCode(...a.filter((_,n)=>n%16===0).slice(0,4000)))})()`); };
/** How different two of those are, 0 to 255 on average. */
const apart = (a, b) => { const [x, y] = [a, b].map((t) => Buffer.from(t, "base64")); return x.length && x.length === y.length ? x.reduce((n, v, i) => n + Math.abs(v - y[i]), 0) / x.length : -1; };
const covers = async () => (await picture()).layers.map((l) => l.edit.covers?.length ?? 0).join();
const files = () => ev("window.__files.length");

await c("Page.reload"); // with the shorter minute
await sleep(1200);
await choose("laptop.jpg", "headphones.jpg");
await until(() => ev("!!document.querySelector('[data-collage]')"), 20000);
const photos = await ev("JSON.parse(localStorage['studio.photos']).map(p=>({key:p.key,imageId:p.imageId,name:p.name,width:p.width,height:p.height}))");
const by = async (i) => { const id = (await picture()).layers[i].photo.imageId; return photos.find((p) => p.imageId === id); };
const [one, two] = [await by(0), await by(1)], name = (p) => p.name.replace(/\.[^.]+$/, "");
ok("the collage is there while they're checked", photos.length === 2 && one && two);

await ev("window.__files.length=0"); // the uploads themselves
await click("Save");
ok("saving waits, without a choice", await says("Checking for serial numbers…", 3000) && !(await visible("Download")) && !(await visible("Save without the check")));
ok("no file yet", (await files()) === 0);
ok("after a while it names them", await says(`Still checking ${name(one)}, ${name(two)} for serial numbers.`));
ok("and says what may show", await says(`A serial number on ${name(one)}, ${name(two)} may show.`, 500));
ok("still no file", (await files()) === 0);
await shot("slow");
await click("Save without the check");
if (await until(() => visible("Save now"), 1500)) await click("Save now");
ok("then there is a file, and the line stays", await until(async () => (await files()) > 0, 8000) && await says("may show.", 500));
// The place with the most detail: how far its values are from their own average is about what a mosaic there changes
const detail = (t) => { const x = Buffer.from(t, "base64"), mean = x.reduce((n, v) => n + v, 0) / x.length; return x.reduce((n, v) => n + Math.abs(v - mean), 0) / x.length; };
const places = [];
for (const v of [0.5, 0.4, 0.6, 0.35, 0.65]) places.push([v, detail(await middle(0, v))]);
const best = places.reduce((a, b) => (b[1] > a[1] ? b : a));
V = best[0];
ok("the photo has detail where the serial goes, or this check couldn't fail", best[1] > 3, places.map(([v, d]) => `${v}: ${d.toFixed(1)}`).join(", "));
const bare = await middle(0), other = await middle(1), before = await files();
answers[one.imageId] = serial(one);
ok("a late answer still goes in", await until(async () => (await covers()) === "1,0"), await covers());
ok("and it's said", await says("Serial numbers covered on 1", 3000));
await until(async () => (await files()) > before, 8000);
await sleep(500);
const diff = apart(bare, await middle(0)), same = apart(other, await middle(1));
ok("the new file has it covered", diff > 1.5 && same >= 0 && same < 0.5, `${diff.toFixed(1)} and ${same.toFixed(1)}`);
await shot("covered");

await click("Close");
await sleep(400);
await click("Save");
ok("skipping it was for that save only", await until(() => visible("Keep waiting"), 8000) && !(await visible("Download")));
await click("Keep waiting");
await sleep(400);
answers[two.imageId] = { status: "failed", error: "x" };
ok("Save opens again by itself, and says what couldn't be checked", await says("1 photo couldn't be checked for serial numbers. Look for any before you post.", 12000));
if (await visible("Save now")) await click("Save now");
ok("with a button to tap", await until(() => visible("Download"), 8000));
await shot("unchecked");

// Closed and opened again before the answer: it's still checked
delete answers[one.imageId]; delete answers[two.imageId];
const thumb = () => ev("!!JSON.parse(localStorage['studio.collages'])[0].thumb");
await collageOf([one.key, two.key]);
await until(() => ev("!!document.querySelector('[data-collage]')"), 15000);
await sleep(800);
await c("Page.reload");
await until(() => ev("!!document.querySelector('[data-collage]')"), 15000);
ok("nothing covered yet", (await covers()) === "0,0", await covers());
await sleep(1500);
ok("no small picture for Home yet", !(await thumb()));
answers[one.imageId] = serial(one); answers[two.imageId] = serial(two);
ok("checked after a reload too", await until(async () => (await covers()) === "1,1"), await covers());
ok("and Home gets its picture", await until(thumb, 5000));

// Shown again in the editor: that holds
await ev(`localStorage['studio.text.${one.key}']=JSON.stringify({applied:["c1"]})`);
await collageOf([one.key, two.key]);
await until(() => ev("!!document.querySelector('[data-collage]')"), 15000);
ok("one the seller showed again stays shown", await until(async () => (await covers()) === "0,1") && !(await sleep(1500)) && (await covers()) === "0,1", await covers());

// A real retake, in the editor: the collage is read again, for the new picture
const go = async (hash) => { await ev(`location.hash=${JSON.stringify(hash)}`); await sleep(1500); };
await ev(`localStorage.removeItem('studio.text.${one.key}')`);
await collageOf([one.key, two.key]);
await until(() => ev("!!document.querySelector('[data-collage]')"), 15000);
ok("the old picture's serial is hidden", await until(async () => (await covers()) === "1,1"), await covers());
const mine = await ev("location.hash"), old = JSON.stringify((await picture()).layers[0].edit.covers);
await sleep(2500); // saved on the server too
await go(`/photo/${one.key}`);
answers[one.imageId] = { status: "running" };
const menu = () => ev("(()=>{const b=[...document.querySelectorAll('header [aria-haspopup=menu]')].find(b=>b.offsetParent);b?.click();return !!b})()");
await c("Page.setInterceptFileChooserDialog", { enabled: true });
await menu();
await sleep(400);
await ev(`[...document.querySelectorAll('[role=menuitem],button')].find(b=>b.textContent.trim()==="Retake photo")?.click()`);
await sleep(300);
const doc = await c("DOM.getDocument", { depth: -1 }), q = await c("DOM.querySelectorAll", { nodeId: doc.root.nodeId, selector: "input[type=file][title='Choose the new photo']" });
await c("DOM.setFileInputFiles", { nodeId: q.nodeIds[0], files: [P + "watch.jpg"] });
ok("retaken", await says("New photo in.", 12000));
const saved = () => ev(`JSON.parse(localStorage['studio.collages']).find(c=>${JSON.stringify(mine)}.endsWith(c.key)).picture.layers[0].edit.covers?.length??0`);
ok("the collage lost what was hidden on the old picture", (await saved()) === 0);
// The serial is somewhere else on the new one, and the editor, open on it, hides it first and notes that
const now = await ev(`(()=>{const p=JSON.parse(localStorage['studio.photos']).find(p=>p.key===${JSON.stringify(one.key)});return {width:p.width,height:p.height}})()`);
const fresh = serial(now);
fresh.cover[0].box = [0.1 * now.width, 0.1 * now.height, 0.3 * now.width, 0.2 * now.height].map(Math.round);
answers[one.imageId] = fresh;
ok("the editor hides it", await until(() => ev(`(localStorage['studio.text.${one.key}']||'').includes('c1')`), 20000));
await sleep(1500);
await go(mine.slice(1));
const first = async () => (await picture()).layers[0].edit.covers ?? [];
ok("the collage hides the new one too", await until(async () => (await first()).some((k) => Math.abs(k.x - 0.1) < 0.01), 15000), JSON.stringify(await first()));
ok("and only that one", (await first()).length === 1);
await shot("retaken");
// Undo of the retake: the old picture, with what was hidden on it
await sleep(2500);
await go(`/photo/${one.key}`);
if (!(await visible("Undo")) || !(await says("New photo in.", 500))) { await menu(); await sleep(400); await ev(`[...document.querySelectorAll('[role=menuitem],button')].find(b=>b.textContent.trim()==="Bring back the earlier photo")?.click()`); } else await click("Undo");
ok("undone", await says("Earlier photo back", 12000));
answers[one.imageId] = { status: "running" }; // nothing may depend on a new read
await go(mine.slice(1));
ok("hidden as before the retake", JSON.stringify(await first()) === old, JSON.stringify(await first()));
ok("with nothing left to check", !(await ev("document.body.innerText.includes('Checking for serial numbers')")));

ok("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
