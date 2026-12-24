// node retakedevices.mjs <base url> <WxH...> : a photo retaken on one device while another still shows the old one. No
// file of the old photo leaves the old device, and it says why. The old photo is red, the new one blue, another green:
// the saved file's pixels tell which one it shows. Needs the server that numbers a photo's pictures (`picture`).
import fs from "node:fs";
import zlib from "node:zlib";
import { execFileSync, spawn } from "node:child_process";
import { eachSize } from "./sizes.mjs";
await eachSize(import.meta.url);
const [U, size] = process.argv.slice(2), sleep = (t) => new Promise((r) => setTimeout(r, t));
const OUT = process.env.OUT || (process.env.TMPDIR || "/tmp") + "/checks";
const PORT = +(process.env.CDP || 9352), prof = `${OUT}/prof-devs-${process.pid}`, [W, H] = size.split("x").map(Number);
if (await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false)) { console.log(`Port ${PORT} is in use`); process.exit(1); }
fs.mkdirSync(prof, { recursive: true });
const chrome = spawn(process.env.CHROME || "google-chrome", ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, "--no-first-run", "--disable-component-update", "about:blank"], { stdio: "ignore", detached: true });
process.on("exit", () => { try { process.kill(-chrome.pid, "SIGKILL"); } catch { /* gone */ } });
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => process.exit(1));
for (const s of ["uncaughtException", "unhandledRejection"]) process.on(s, (e) => { console.log("ERROR", e?.stack); process.exit(1); });
setTimeout(() => { console.log("TIMEOUT"); process.exit(1); }, +(process.env.LIMIT || 360000));

let failed = 0;
const ok = (name, good, more = "") => { if (!good) failed++; console.log(W, good ? "ok  " : "FAIL", name, more); };
const until = async (f, ms = 15000) => { for (let t = 0; t < ms; t += 150) { if (await f()) return true; await sleep(150); } return false; };

// --- plain pictures of one colour
const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4); return out; };
function png(name, w, h, rgb) {
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array(w).fill(Buffer.from(rgb)))]);
  const file = `${OUT}/${name}.png`;
  fs.writeFileSync(file, Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk("IEND", Buffer.alloc(0))]));
  return file;
}
const RED = png("red", 1000, 800, [200, 30, 30]), BLUE = png("blue", 800, 1000, [30, 60, 200]), GREEN = png("green", 1000, 800, [30, 150, 50]);

// --- the server, as any other device reaches it
const api = async (path, method = "GET", body) => {
  const form = body instanceof FormData;
  const res = await fetch(U + "/api" + path, { method, body: form ? body : body && JSON.stringify(body), headers: body && !form ? { "Content-Type": "application/json" } : {} });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? undefined : res.json();
};
const status = (id) => api(`/images/${id}/status`), saved = (id) => api(`/images/${id}/edit`);
const cutoutOf = async (id) => { const s = await status(id); return s.processing ? undefined : s.version_revisions?.nobg; };
const retake = async (id, file = BLUE) => {
  const form = new FormData();
  form.append("file", new Blob([fs.readFileSync(file)], { type: "image/png" }), "new.png");
  form.append("base_revision", String((await saved(id)).revision));
  return api(`/images/${id}/replace`, "POST", form);
};
/** A part taken off by a tap: a cutout of its own, with a number of its own. */
const erase = async (id, from, point) => {
  await api(`/images/${id}/select/prepare`, "POST");
  if (!(await until(async () => (await api(`/images/${id}/select`)).status === "ready", 30000))) throw new Error("taps not ready: " + JSON.stringify(await api(`/images/${id}/select`)));
  const found = await api(`/images/${id}/select`, "POST", { revision: from, points: [point], action: "remove" });
  return (await api(`/images/${id}/select/apply`, "POST", { selection_id: found.selection_id, area: 0 })).revision;
};

/**
 * An old look saved over a retake, as servers from before the picture's number let another device do. This one refuses
 * it, so it's written into the check's own data (CHECK_DATA, as serve.py uses it), never into any other.
 */
const damage = (id, state) => {
  const db = process.env.CHECK_DATA && `${process.env.CHECK_DATA}/library/library.db`;
  if (!db || !fs.existsSync(db)) throw new Error("CHECK_DATA isn't this check's server: nothing written");
  execFileSync(process.env.PYTHON || "python3", ["-c", `import sqlite3,sys
db=sqlite3.connect(sys.argv[1],timeout=10)
with db: n=db.execute("UPDATE edits SET revision=revision+1,state=? WHERE photo_id=?",(sys.argv[3],sys.argv[2])).rowcount
assert n==1`, db, id, JSON.stringify(state)]);
};

// --- two devices in one Chrome, each with storage of its own
let version;
await until(async () => (version = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json(), () => undefined)));
const connect = async (url, heard = () => {}) => {
  const ws = new WebSocket(url), waiting = {};
  let n = 0;
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) waiting[m.id]?.(m.result ?? m); else heard(m); };
  return (method, params = {}) => new Promise((r) => { waiting[++n] = r; ws.send(JSON.stringify({ id: n, method, params })); });
};
const root = await connect(version.webSocketDebuggerUrl);
async function device(name, w, h) {
  const { browserContextId } = await root("Target.createBrowserContext");
  const { targetId } = await root("Target.createTarget", { url: "about:blank", browserContextId });
  const errors = [], touch = w < 1024, files = `${OUT}/saved-${name}-${W}`;
  const c = await connect(`ws://127.0.0.1:${PORT}/devtools/page/${targetId}`, (m) => { if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description); });
  const ev = async (x) => { const r = await c("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true, userGesture: true }); return r.exceptionDetails ? "ERR " + r.exceptionDetails.exception?.description : r.result?.value; };
  for (const d of ["Page", "DOM", "Runtime"]) await c(d + ".enable");
  await c("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: touch ? 2 : 1, mobile: touch });
  if (touch) await c("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await c("Page.setInterceptFileChooserDialog", { enabled: true });
  // Files are downloaded, never shared: the check reads them
  await c("Page.addScriptToEvaluateOnNewDocument", { source: "navigator.canShare = () => false" });
  const none = () => { fs.rmSync(files, { recursive: true, force: true }); fs.mkdirSync(files, { recursive: true }); };
  none();
  await root("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: files, browserContextId });
  const find = (s) => `[...document.querySelectorAll('button,a')].filter(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled).at(-1)`;
  const text = () => ev("document.body.innerText");
  const d = {
    c, ev, errors, none, text,
    says: (s, ms = 10000) => until(async () => (await text()).includes(s), ms),
    visible: (s) => ev(`!!${find(s)}`),
    click: async (s) => { ok(`${name}: button ${s}`, await until(() => d.visible(s), 10000)); await ev(`${find(s)}?.click()`); await sleep(300); },
    shot: async (s) => fs.writeFileSync(`${OUT}/retakedevices-${W}-${s}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64")),
    give: async (selector, list) => { const doc = await c("DOM.getDocument", { depth: -1 }), q = await c("DOM.querySelectorAll", { nodeId: doc.root.nodeId, selector }); await c("DOM.setFileInputFiles", { nodeId: q.nodeIds[0], files: list }); },
    /** A page opened anew, as after an evening: it asks the server for everything. */
    open: async (hash = "/") => { await c("Page.navigate", { url: "about:blank" }); await c("Page.navigate", { url: `${U}/#${hash}` }); await sleep(1500); },
    photos: () => ev("JSON.parse(localStorage['studio.photos']||'[]')"),
    photo: async (id) => (await d.photos()).find((p) => p.imageId === id),
    /** Saved files: how much of each is red, blue and green, and what is at a place in it. */
    saved: async (ms = 15000) => {
      const done = () => fs.readdirSync(files).filter((f) => !f.endsWith(".crdownload") && !f.startsWith("."));
      await until(() => done().length > 0, ms);
      await sleep(300);
      const out = [];
      for (const f of done()) for (const [inside, data] of f.endsWith(".zip") ? unzip(fs.readFileSync(`${files}/${f}`)) : [[f, fs.readFileSync(`${files}/${f}`)]]) {
        if (/\.(jpg|png|webp)$/.test(inside)) out.push({ name: inside, ...(await colours(data)) });
      }
      return out;
    },
  };
  const colours = async (data) => JSON.parse(await ev(`(async()=>{const b=await createImageBitmap(new Blob([Uint8Array.from(atob(${JSON.stringify(data.toString("base64"))}),x=>x.charCodeAt(0))]));
    const k=new OffscreenCanvas(b.width,b.height),g=k.getContext('2d');g.drawImage(b,0,0);const p=g.getImageData(0,0,b.width,b.height).data,n={red:0,blue:0,green:0};
    const is=i=>{const[r,q,u]=[p[i],p[i+1],p[i+2]];return r>q+80&&r>u+80?'red':u>r+80&&u>q+80?'blue':q>r+60&&q>u+60?'green':''};
    for(let i=0;i<p.length;i+=4){const w=is(i);if(w)n[w]++}
    const at=(x,y)=>is(4*(Math.round(y*b.height)*b.width+Math.round(x*b.width)));
    for(const w in n)n[w]=+(n[w]/(b.width*b.height)).toFixed(3);
    return JSON.stringify({...n,erased:at(.3,.3),other:at(.7,.65),width:b.width,height:b.height})})()`));
  return d;
}
/** Files kept as they are in a ZIP (lib/zip.ts stores, never packs). */
function unzip(b) {
  const out = [];
  for (let i = 0; b.readUInt32LE(i) === 0x04034b50;) {
    const n = b.readUInt16LE(i + 26), from = i + 30 + n + b.readUInt16LE(i + 28), length = b.readUInt32LE(i + 18);
    out.push([b.toString("utf8", i + 30, i + 30 + n), b.subarray(from, from + length)]);
    i = from + length;
  }
  return out;
}
const RETAKEN = "This photo was retaken on another device";
const only = (files, colour) => files.length === 1 && files[0][colour] > 0.1 && ["red", "blue", "green"].every((c) => c === colour || files[0][c] < 0.005);

for (const i of (await api("/images")).images) await api(`/images/${i.image_id}?collages=keep`, "DELETE");
const old = await device("old", W, H), other = await device("other", 1440, 900);

/** A red photo on the old device, its cutout done, and its number there. */
async function start(...files) {
  await old.open("/");
  await old.ev("localStorage.clear()");
  for (const i of (await api("/images")).images) await api(`/images/${i.image_id}?collages=keep`, "DELETE");
  await old.open("/");
  old.none();
  await old.give("input[type=file][multiple]", files.length ? files : [RED]);
  const want = files.length || 1;
  ok("uploaded, cutout done", await until(async () => { const p = await old.photos(); return p.length === want && p.every((x) => x.imageId && x.cutoutRevision); }, 60000));
  return old.photos();
}
const cutAgain = (id, before) => until(async () => { const n = await cutoutOf(id); return n && n !== before; }, 40000);
/** Without this the check would prove nothing: the old device must not know yet. */
const unaware = async (id, number) => ok("the old device doesn't know yet", (await old.photo(id))?.picture === number && (await status(id)).picture !== number, `${(await old.photo(id))?.picture} here, ${(await status(id)).picture} there`);
/** Its Save now gives the new photo. */
async function savesNow(colour, what) {
  await until(async () => { const p = (await old.photos())[0]; return p?.cutoutRevision && p.status === "ready"; }, 40000);
  await sleep(2000);
  old.none();
  await old.click("Save");
  await old.click("Download");
  const files = await old.saved();
  ok(what, only(files, colour), JSON.stringify(files));
  if (await old.visible("Close")) await old.click("Close");
}

console.log("--- 1. No edit was ever saved; the editor is open on the old photo");
let [photo] = await start(), id = photo.imageId;
if ((await status(id)).picture === undefined) { console.log("FAIL this server doesn't number a photo's pictures"); process.exit(1); }
await old.open(`/photo/${photo.key}`);
ok("the editor opens", await until(() => old.visible("Save")));
await sleep(2500);
let here = (await old.photo(id)).picture;
console.log(W, "edit revision before the retake:", (await saved(id)).revision);
await retake(id);
await cutAgain(id, photo.cutoutRevision);
await unaware(id, here);
await old.click("Save");
await old.click("Download");
ok("it says the photo was retaken", await old.says(RETAKEN));
ok("the Save sheet closed", !(await old.text()).includes("Save photo"));
await old.shot("1-retaken");
let files = await old.saved(2500);
ok("no file of the old photo", files.length === 0, JSON.stringify(files));
await savesNow("blue", "then Save gives the new photo");

console.log("--- 2. The Save sheet is open with its file ready; retaken in the app on the other device; then undone there");
[photo] = await start(); id = photo.imageId;
await old.open(`/photo/${photo.key}`);
await sleep(2500);
await old.click("Save");
ok("the file is ready", await until(() => old.visible("Download"), 20000));
here = (await old.photo(id)).picture;
await other.open("/");
const there = await other.photo(id);
ok("the other device has the photo", !!there);
await other.open(`/photo/${there?.key}`);
await until(() => other.visible("Save"));
await sleep(1500);
await other.ev("[...document.querySelectorAll('header [aria-haspopup=menu]')].find(b=>b.offsetParent)?.click()");
await sleep(400);
await other.ev("[...document.querySelectorAll('[role=menuitem],button')].find(b=>b.textContent.trim()==='Retake photo')?.click()");
await sleep(400);
await other.give("input[type=file][title='Choose the new photo']", [BLUE]);
ok("retaken on the other device", await other.says("New photo in.", 20000));
await cutAgain(id, photo.cutoutRevision);
await unaware(id, here);
await old.click("Download");
ok("it says the photo was retaken", await old.says(RETAKEN));
files = await old.saved(2500);
ok("no file of the old photo", files.length === 0, JSON.stringify(files));
await savesNow("blue", "then Save gives the new photo");
here = (await old.photo(id)).picture;
await api(`/images/${id}/replace/undo`, "POST", { base_revision: (await saved(id)).revision });
await unaware(id, here);
old.none();
await old.click("Save");
await old.click("Download");
ok("undone there: it says so here too", await old.says(RETAKEN));
files = await old.saved(2500);
ok("no file of the undone photo", files.length === 0, JSON.stringify(files));
await savesNow("red", "then Save gives the earlier photo");

console.log("--- 3. Save all, from a list that doesn't know; then the photo is opened");
const two = await start(RED, GREEN);
photo = two.find((p) => p.name.startsWith("red")); id = photo.imageId;
here = (await old.photo(id)).picture;
await old.click("Select…");
await old.click("Select all");
await retake(id);
await cutAgain(id, photo.cutoutRevision);
await unaware(id, here);
await old.click((await old.visible("Save all for eBay")) ? "Save all for eBay" : (await old.visible("Save as ZIP")) ? "Save as ZIP" : "Download a ZIP instead");
files = await old.saved(40000);
ok("only the other photo is in the ZIP", only(files, "green"), JSON.stringify(files));
ok("it says one wasn't saved", await old.says("Not saved: red"));
await old.shot("3-saveall");
await old.ev(`location.hash='/photo/${photo.key}'`);
ok("opening it says it was retaken", await old.says(RETAKEN));

console.log("--- 4. Changed on the old device and closed; retaken; opened again");
[photo] = await start(); id = photo.imageId;
const look = { version: 2, source: { removeBackground: true, cutoutRevision: photo.cutoutRevision }, background: { kind: "color", color: "#ffffff" }, covers: [{ x: 0.3, y: 0.3, width: 0.2, height: 0.1, color: "#14161a" }] };
await api(`/images/${id}/edit`, "PUT", { state: look, base_revision: (await saved(id)).revision });
await old.open(`/photo/${photo.key}`);
await sleep(2500);
await old.c("Page.navigate", { url: "about:blank" });
const answer = await retake(id);
await cutAgain(id, photo.cutoutRevision);
await old.open(`/photo/${photo.key}`);
ok("opening it says it was retaken", await old.says(RETAKEN));
await sleep(3000);
ok("no part hidden on the old photo is put on the new one", JSON.stringify((await saved(id)).state?.covers ?? []) === JSON.stringify(answer.edit.state?.covers ?? []), JSON.stringify((await saved(id)).state?.covers));
await old.shot("4-opened");
await savesNow("blue", "Save gives the new photo");

console.log("--- 5. A part erased here by a tap; a newer cutout from another device");
[photo] = await start(); id = photo.imageId;
const mine = await erase(id, photo.cutoutRevision, [0.3, 0.3]);
await api(`/images/${id}/edit`, "PUT", { state: { ...look, covers: [], source: { removeBackground: true, cutoutRevision: mine } }, base_revision: (await saved(id)).revision });
const newer = await erase(id, photo.cutoutRevision, [0.7, 0.65]);
ok("the other cutout is newer", newer > mine && mine > photo.cutoutRevision, `${photo.cutoutRevision} ${mine} ${newer}`);
await old.open(`/photo/${photo.key}`);
await until(() => old.visible("Save"));
await sleep(4000);
ok("the edit keeps its own cutout", (await saved(id)).state?.source?.cutoutRevision === mine, JSON.stringify((await saved(id)).state?.source));
old.none();
await old.click("Save");
await old.click("Download");
files = await old.saved();
ok("what was erased here stays erased in the file", files.length === 1 && files[0].red > 0.1 && files[0].erased === "" && files[0].other === "red", JSON.stringify(files));
await old.shot("5-erased");

/** The old device as it was before the update: no number on anything, and this copy of the edit, or none. */
const before = async (key, copy) => {
  await old.open("/");
  await old.ev(`(()=>{const list=JSON.parse(localStorage['studio.photos']);for(const p of list)delete p.picture;localStorage['studio.photos']=JSON.stringify(list);
    localStorage.removeItem('studio.edit.${key}');${copy ? `localStorage['studio.edit.${key}']=${JSON.stringify(JSON.stringify(copy))}` : ""}})()`);
  await old.open("/");
  await old.ev(`location.hash='/photo/'+${JSON.stringify(key)}`);
};
const PARTS = "Are these hidden parts in the right place?";
for (const [hides, copy, answer] of [[false, false], [true, false, "Keep them"], [true, true, "Remove them and check again"]]) {
  console.log(`--- 6. Damaged before the update: an old look saved over the retake; ${hides ? `with a hidden part, answered "${answer}"` : "nothing hidden"}; ${copy ? "the same copy on this device" : "no copy on this device"}`);
  [photo] = await start(); id = photo.imageId;
  await api(`/images/${id}/edit`, "PUT", { state: { ...look, covers: hides ? look.covers : [], source: { ...look.source, cutoutRevision: photo.cutoutRevision } }, base_revision: (await saved(id)).revision });
  const oldLook = (await saved(id)).state;
  await old.c("Page.navigate", { url: "about:blank" });
  await retake(id);
  await cutAgain(id, photo.cutoutRevision);
  const was = await saved(id);
  damage(id, oldLook);
  const bad = await saved(id), N = (await status(id)).picture;
  ok("the server holds the old look", bad.revision === was.revision + 1 && bad.state.source.cutoutRevision === photo.cutoutRevision && photo.cutoutRevision <= N);
  ok("and refuses to save it again", await api(`/images/${id}/edit`, "PUT", { state: bad.state, base_revision: bad.revision }).then(() => false, (e) => /picture_changed/.test(e.message)));
  await before(photo.key, copy && { state: bad.state, base: bad.revision, unsent: false });
  if (hides) {
    ok("it asks about the hidden parts", await old.says(PARTS));
    ok("shown on the new photo", await until(() => old.visible(copy ? "Remove them and check again" : "Keep them"), 15000));
    await old.shot(`6-question-${copy ? "copy" : "none"}`);
    ok("nothing is saved before the answer", (await saved(id)).revision === bad.revision);
    await old.click(answer);
    await sleep(2500);
    ok("asked once", !(await old.text()).includes(PARTS));
  } else ok("opening it says it was retaken", await old.says(RETAKEN));
  await savesNow("blue", "Save gives the new photo");
  const healed = await saved(id), covers = (healed.state?.covers ?? []).length;
  ok("the look on the server is on the new photo's cutout, with the hidden part only if it was kept", healed.revision > bad.revision && healed.state?.source.cutoutRevision > N && covers === (answer === "Keep them" ? 1 : 0), JSON.stringify({ revision: healed.revision, source: healed.state?.source, covers }));
}

const CHOICES = "[...document.querySelectorAll('button')].filter(b=>/^Keep (this|another) version$/.test(b.ariaLabel??'')&&b.offsetParent)";
for (const which of ["this", "other"]) {
  console.log(`--- 7. A change from before the update, never sent, made on a retake that was undone; answered: ${which} version`);
  [photo] = await start(); id = photo.imageId;
  await api(`/images/${id}/edit`, "PUT", { state: { ...look, covers: [], source: { ...look.source, cutoutRevision: photo.cutoutRevision } }, base_revision: (await saved(id)).revision });
  await old.c("Page.navigate", { url: "about:blank" });
  await retake(id);
  await cutAgain(id, photo.cutoutRevision);
  const undone = await cutoutOf(id);
  await api(`/images/${id}/replace/undo`, "POST", { base_revision: (await saved(id)).revision });
  const at = await saved(id);
  ok("the earlier photo is back, with its own cutout", (await cutoutOf(id)) === photo.cutoutRevision && undone > photo.cutoutRevision && at.state?.source.cutoutRevision === photo.cutoutRevision, JSON.stringify(at.state?.source));
  await before(photo.key, { state: { ...look, source: { ...look.source, cutoutRevision: undone } }, base: at.revision - 1, unsent: true });
  ok("it asks which version to keep", await until(() => old.ev(`${CHOICES}.length===2&&${CHOICES}.every(b=>!b.disabled)`), 20000));
  await old.shot(`7-question-${which}`);
  ok("nothing is saved before the answer", (await saved(id)).revision === at.revision);
  await old.ev(`${CHOICES}[${which === "this" ? 0 : 1}].click()`);
  await sleep(3000);
  ok("asked once", await old.ev(`${CHOICES}.length===0`) && !(await old.visible("Choose version")));
  await savesNow("red", "Save gives the earlier photo");
  const kept = await saved(id), covers = (kept.state?.covers ?? []).length;
  ok("saved on the earlier photo's cutout, never the undone one's", kept.state?.source.cutoutRevision === photo.cutoutRevision && covers === (which === "this" ? 1 : 0), JSON.stringify({ source: kept.state?.source, covers }));
}

ok("no page errors", old.errors.length + other.errors.length === 0, [...old.errors, ...other.errors].join(" | ").slice(0, 300));
console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
