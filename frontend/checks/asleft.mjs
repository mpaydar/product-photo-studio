// node asleft.mjs <base url> <WxH...> : a new collage and its file start from each photo as the seller left it: cropped, turned, and without what was erased.
// Only stand-in photos; needs the app served with fake models.
import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import { eachSize } from "./sizes.mjs";
await eachSize(import.meta.url);
const [U, size] = process.argv.slice(2), sleep = (t) => new Promise((r) => setTimeout(r, t));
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
const shot = async (s) => fs.writeFileSync(`${OUT}/asleft-${W}-${s}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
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
const point = async (i, u = 0.5, v = 0.5) => { const f = (await picture()).layers[i].frame, r = await ev("(()=>{const r=document.querySelector('[data-collage]').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()"); return { x: r.x + r.w * (f.x + f.width * u), y: r.y + r.h * (f.y + f.height * v) }; };
const pointer = (type, p) => (touch
  ? c("Input.dispatchTouchEvent", { type: { down: "touchStart", move: "touchMove", up: "touchEnd" }[type], touchPoints: type === "up" ? [] : [p] })
  : c("Input.dispatchMouseEvent", { type: { down: "mousePressed", move: "mouseMoved", up: "mouseReleased" }[type], button: "left", buttons: type === "up" ? 0 : 1, clickCount: 1, ...p }));

for (const d of ["Page", "DOM", "Runtime"]) await c(d + ".enable");
await c("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: touch ? 2 : 1, mobile: touch });
if (touch) await c("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
await c("Page.navigate", { url: U + "/" });
await sleep(1200);



const says = (t, ms = 8000) => until(() => ev(`document.body.innerText.includes(${JSON.stringify(t)})`), ms);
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

const files = () => ev("window.__files.length");
/** The collage's own white, within 3: what an erased part shows. Any other colour is the item. Neither stand-in set has a
 * special mark, so each point is first proved to be on the item, before anything is erased (or "erased" could never fail). */
const rgb = (a) => String(a).split(",").map(Number);
const white = (a) => { const c = rgb(a); return c.length === 3 && c.every((x) => x >= 252); };
const shown = (a) => { const c = rgb(a); return c.length === 3 && c.every((x) => Number.isFinite(x)) && !white(a); };
const send = (url, method, body) => ev(`fetch(${JSON.stringify(url)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json'}${body ? `,body:${JSON.stringify(JSON.stringify(body))}` : ""}}).then(async r=>({status:r.status,body:await r.json().catch(()=>null)}))`);
const made = () => until(() => ev("!!document.querySelector('[data-collage]')"), 20000);
const layers = async () => (await picture()).layers;
/** Saved, and the newest file's colour in the middle of photo i. */
let byServer = false;
const savedMiddle = async (...is) => {
  await ev("window.__files.length=0");
  await click("Save");
  await until(async () => (await files()) > 0 || (await visible("Save now")), 20000);
  if (await visible("Save now")) await click("Save now");
  // A tight crop would be stretched here, so the server makes that file, with its own drawing
  if (!(await until(async () => (await files()) > 0, 4000)) && (await visible("Download"))) { await click("Download"); byServer = true; }
  await until(async () => (await files()) > 0, 40000);
  await sleep(600);
  const out = [];
  for (const i of is) out.push(await inFile(await at(i)));
  return out;
};

await choose("laptop.jpg", "headphones.jpg", "watch.jpg");
await made();
await sleep(800);
await click("Group"); // asks for the cutouts
await until(() => ev("JSON.parse(localStorage['studio.photos']||'[]').filter(p=>p.cutoutRevision).length===3"), 40000);
const photos = await ev("JSON.parse(localStorage['studio.photos']).map(p=>({key:p.key,imageId:p.imageId,name:p.name,revision:p.cutoutRevision}))");
const by = (n) => photos.find((p) => p.name.startsWith(n));
const [brushed, tapped, plain] = [by("laptop"), by("headphones"), by("watch")];
ok("three photos with cutouts", photos.length === 3 && brushed && tapped && plain, JSON.stringify(photos.map((p) => p.revision)));

// Before anything is erased: a point on each item, so "erased" below can fail. The middle of the laptop is its screen;
// the headphones' middle is empty, so the first point on the item, nearest the middle, inside where the strokes erase.
await collageOf([brushed.key, tapped.key, plain.key]);
await made();
const CANDIDATES = [[0.5, 0.5], [0.4, 0.5], [0.6, 0.5], [0.5, 0.55], [0.4, 0.55], [0.6, 0.55], [0.35, 0.55], [0.65, 0.55], [0.35, 0.6], [0.65, 0.6]];
const sample = async () => [await onScreen(await point(0)), ...(await Promise.all(CANDIDATES.map(async ([u, v]) => onScreen(await point(1, u, v)))))].join(" ");
// Both drawn as cutouts, and the picture settled: the whole photo can be drawn first, and its background isn't the item
let grid = "";
await until(async () => {
  const cut = (await layers()).slice(0, 2).every((x) => x.edit.source.removeBackground);
  const now = await sample(), same = cut && now === grid;
  grid = now;
  if (!same) await sleep(600);
  return same;
}, 20000);
const read = grid.split(" ");
console.log(W, "before erasing, laptop", read[0], "headphones", CANDIDATES.map(([u, v], k) => `${u},${v}=${read[k + 1]}`).join(" "));
const AT = [[0.5, 0.5]];
CANDIDATES.forEach((c, k) => { if (!AT[1] && shown(read[k + 1])) AT[1] = c; });
const at = (i) => point(i, ...(AT[i] ?? [0.5, 0.5]));
const before = [await onScreen(await at(0)), await onScreen(await at(1))];
ok("before erasing, each point is on the item", before.every(shown) && !!AT[1], `${before.join(" ")} at ${JSON.stringify(AT)}`);

// Erased by brush: strokes in the edit. By tap: a new version of the cutout, here made by the server's own tap route
const erase = [{ mode: "erase", size: 0.45, points: [0.3, 0.5, 0.7, 0.5] }];
const editOf = async (p) => (await send(`/api/images/${p.imageId}/edit`, "GET")).body;
const put = async (p, changes) => { const e = await editOf(p); return (await send(`/api/images/${p.imageId}/edit`, "PUT", { base_revision: e.revision, state: { version: 1, ...(e.state ?? {}), ...changes } })).status; };
const source = (n) => ({ removeBackground: true, originalRevision: null, cutoutRevision: n });
ok("erased with the brush", (await put(brushed, { source: source(brushed.revision), brush: erase })) === 200);
await send(`/api/images/${tapped.imageId}/select/prepare`, "POST");
await until(async () => (await send(`/api/images/${tapped.imageId}/select`, "GET")).body?.status === "ready", 20000);
const pick = await send(`/api/images/${tapped.imageId}/select`, "POST", { revision: tapped.revision, points: [[0.5, 0.5]], action: "remove" });
const applied = await send(`/api/images/${tapped.imageId}/select/apply`, "POST", { selection_id: pick.body?.selection_id ?? "", area: 0, brush: erase });
const next = applied.body?.revision ?? applied.body?.version_revisions?.nobg;
ok("erased with a tap: a new version", next > tapped.revision, JSON.stringify([pick.status, applied.status, next]));
ok("which its edit uses", (await put(tapped, { source: source(next) })) === 200);
ok("the third is cropped and turned", (await put(plain, { source: source(plain.revision), crop: { x: 0, y: 0, width: 0.4, height: 1 }, orient: { rotate: 90, flip: false } })) === 200);

// Straight from Home, with no reload: the photo list still has the versions from before the tap and the edge brush
const listed = () => ev("JSON.parse(localStorage['studio.photos']).map(p=>p.imageId+':'+p.cutoutRevision).join()");
const px = await ev(`fetch('/api/images/${brushed.imageId}?revision=${brushed.revision}').then(r=>r.blob()).then(createImageBitmap).then(b=>({w:b.width,h:b.height}))`);
const job = (await send(`/api/images/${brushed.imageId}/edge`, "POST", { revision: brushed.revision, strokes: [{ points: [[px.w * 0.27, px.h * 0.3], [px.w * 0.27, px.h * 0.5]], width: 48 }] })).body;
let edged;
await until(async () => { edged = (await send(`/api/images/${brushed.imageId}/edge/${job?.job_id}`, "GET")).body; return ["done", "undecided", "failed"].includes(edged?.state); }, 40000);
ok("the edge brush made a new version", edged?.state === "done" && edged.revision > brushed.revision, JSON.stringify(edged));
if (edged?.state === "done") await put(brushed, { source: source(edged.revision), brush: erase });
const direct = async () => {
  await ev("location.hash='/'");
  await click("Select…");
  await click(`Select ${brushed.name}`);
  await click(`Select ${tapped.name}`);
  await click("Make a collage of 2");
  await made();
  await sleep(1500);
};
const old = await listed();
ok("the list still has the older versions", old.includes(`${brushed.imageId}:${brushed.revision}`) && old.includes(`${tapped.imageId}:${tapped.revision}`), old);
await direct();
const kept = (await layers()).map((x) => x.edit.source.cutoutRevision);
ok("without a reload: the versions of the edge brush and the tap", kept[0] === (edged?.revision ?? brushed.revision) && kept[1] === next, JSON.stringify(kept));
ok("what was erased isn't on the screen", await until(async () => white(await onScreen(await at(0))) && white(await onScreen(await at(1))), 6000), `${await onScreen(await at(0))} ${await onScreen(await at(1))}`);
await shot("direct");
const straight = await savedMiddle(0, 1);
ok("nor in the file", straight.every(white), straight.join(" "));
await click("Close");
await sleep(400);
await click("Group");
await sleep(1200);
ok("nor in a group", white(await onScreen(await at(0))) && white(await onScreen(await at(1))), JSON.stringify((await layers()).map((x) => x.edit.source.cutoutRevision)));
await put(brushed, { source: source(brushed.revision), brush: erase });

// Another photo without a cutout: on its own that makes a new collage start with whole photos
await ev(`(()=>{const a=JSON.parse(localStorage['studio.photos']);for(const p of a){localStorage.removeItem('studio.edit.'+p.key);if(p.key===${JSON.stringify(plain.key)}){p.heldCutout=p.cutoutRevision;delete p.cutoutRevision;p.stopped=true}}localStorage['studio.photos']=JSON.stringify(a)})()`);
await put(plain, { source: { removeBackground: false, originalRevision: null, cutoutRevision: null } });
await collageOf([brushed.key, tapped.key, plain.key]);
await made();
await sleep(1500);
const l = await layers();
ok("both start cut out, the third whole", l.map((x) => x.edit.source.removeBackground).join() === "true,true,false", l.map((x) => x.edit.source.removeBackground).join());
ok("with the tap's own version", l[1].edit.source.cutoutRevision === next);
ok("the third as it was cropped and turned", l[2].edit.crop.width === 0.4 && l[2].edit.orient.rotate === 90);
const seen = [await onScreen(await at(0)), await onScreen(await at(1))];
ok("what was erased isn't on the screen", seen.every(white), seen.join(" "));
await shot("start");
const filed = await savedMiddle(0, 1);
ok("nor in the file, made on the server", filed.every(white) && !filed.includes("no file") && byServer, filed.join(" "));
ok("and nothing is said about it", !(await ev("document.body.innerText.includes('shown whole now')")));
await click("Close");
await sleep(400);

// Group, and back: still not there
await click("Group");
await sleep(1200);
await click("Layout");
await sleep(1200);
const after = [await onScreen(await at(0)), await onScreen(await at(1))];
ok("nor after Group and Layout", after.every(white), after.join(" "));

// The background switched on: it shows, and that's said here and before the file goes out
const tapPhoto = async (i) => { const p = await point(i); await pointer("down", p); await pointer("up", p); await sleep(500); };
await tapPhoto(0);
const name = "laptop";
const cutLabel = await ev(`[...document.querySelectorAll('button')].map(b=>(b.textContent.trim()||b.ariaLabel)).filter(t=>/background|cut out/i.test(t)).join('|')`);
await ev(`[...document.querySelectorAll('button')].find(b=>/background|cut out/i.test(b.textContent.trim()||b.ariaLabel)&&b.offsetParent)?.click()`);
const line = `${name} is shown whole now, so what you erased on it shows again.`;
ok("switched on, it's said", await says(line, 5000), cutLabel);
await sleep(1200);
ok("and it does show", shown(await onScreen(await at(0))), await onScreen(await at(0)));
await shot("whole");
await click("Save");
ok("also in the Save sheet", await until(() => ev(`document.querySelector('[role=dialog]')?.innerText.includes(${JSON.stringify(line)})`), 5000));
await sleep(500);
await shot("sheet");
await click("Remove background");
await sleep(1500);
ok("one tap takes it away, line and all", !(await ev(`document.body.innerText.includes(${JSON.stringify(line)})`)) && white(await onScreen(await at(0))), await onScreen(await at(0)));
ok("in the file too", white(await inFile(await at(0))), await inFile(await at(0)));

// Erased, then brought back by hand: painted from the photo itself
ok("brought back in the editor", (await put(brushed, { source: source(brushed.revision), brush: [...erase, { mode: "restore", size: 0.12, points: [0.45, 0.5, 0.55, 0.5] }] })) === 200);
await collageOf([brushed.key, tapped.key]);
await made();
ok("shows in the collage", await until(async () => shown(await onScreen(await at(0))), 8000), await onScreen(await at(0)));
const [back] = await savedMiddle(0);
ok("and in the file", shown(back), back);

// Changed on two devices: brought together, showing no more than either. Cropped here; erased there
const local = (more) => ev(`localStorage['studio.edit.${brushed.key}']=JSON.stringify({state:{version:1,source:${JSON.stringify(source(brushed.revision))},brush:[],...${JSON.stringify(more)}},base:1,unsent:true})`);
await put(brushed, { source: source(brushed.revision), brush: erase });
await local({ crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } });
await collageOf([brushed.key, tapped.key]);
ok("changed on two devices: made from both", await until(picture, 20000));
const both1 = (await layers())[0].edit;
ok("erased there, cropped here", both1.brush.length === 1 && Math.abs(both1.crop.width - 0.8) < 1e-6, JSON.stringify([both1.brush.length, both1.crop]));
ok("what was erased doesn't show", await until(async () => white(await onScreen(await at(0))), 8000), await onScreen(await at(0)));

// Turned differently: no one can say which part to show, and opening the photo wouldn't settle it
await put(brushed, { source: source(brushed.revision), brush: erase });
await local({ orient: { rotate: 90, flip: false }, crop: { x: 0, y: 0, width: 0.5, height: 0.5 } });
await collageOf([brushed.key, tapped.key]);
ok("turned differently on two devices: not made, and says to leave it out", await says("laptop was edited differently on two devices, so it can't be used in a collage. Choose your photos again without it.", 15000) && !(await picture()));
ok("with the way back, and no button that can't help there", (await ev("[...document.querySelectorAll('a')].some(a=>a.textContent==='All photos'&&a.offsetParent)")) && !(await visible("Try again")));
await shot("two");
await ev("localStorage.removeItem('studio.edit.'+" + JSON.stringify(brushed.key) + ")");

// More hidden on the two together than one photo can have: only leaving it out helps
const many = (y) => Array.from({ length: 12 }, (_, i) => ({ x: i / 14, y, width: 0.04, height: 0.04, color: "#14161a", style: "solid" }));
const both = (y) => ({ version: 3, source: source(tapped.revision), brush: [], covers: many(y) });
await put(tapped, both(0.1));
await ev(`localStorage['studio.edit.${tapped.key}']=JSON.stringify({state:${JSON.stringify(both(0.8))},base:1,unsent:true})`);
await ev("Object.keys(localStorage).filter(k=>k.startsWith('studio.edit.')).length");
await collageOf([brushed.key, tapped.key]);
ok("too many on two devices: says to leave it out", await says("headphones has too many hidden parts from two devices to use in a collage. Choose your photos again without it.", 12000));
ok("with the way back, and no button that can't help", (await ev("[...document.querySelectorAll('a')].some(a=>a.textContent==='All photos'&&a.offsetParent)")) && !(await visible("Try again")));
await shot("full");
// Left by its own link: Home has no empty tile that would say "Adding photos…" for good
const kept2 = await ev("JSON.parse(localStorage['studio.collages']).length");
await ev("[...document.querySelectorAll('a')].find(a=>a.textContent==='All photos'&&a.offsetParent)?.click()");
ok("the refused collage is gone once left, and only that one", await until(async () => (await ev("JSON.parse(localStorage['studio.collages']).length")) === kept2 - 1, 4000), String(kept2));

ok("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
