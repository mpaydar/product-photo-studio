// node retakeb.mjs <base url> <WxH> : a collage on device A, its photo retaken on device B: when A opens it again, the new
// photo shows without the old cover, Save waits for its serial read, and the file has the new serial hidden. Only stand-ins.
// Only stand-in photos; needs the app served with fake models.
import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import { eachSize } from "./sizes.mjs";
await eachSize(import.meta.url);
const [U, size] = process.argv.slice(2), sleep = (t) => new Promise((r) => setTimeout(r, t));
const OUT = process.env.OUT || (process.env.TMPDIR || "/tmp") + "/checks", P = (process.env.STANDINS || os.homedir() + "/photo-studio/standins") + "/";
const PORT = +(process.env.CDP || 9348), prof = `${OUT}/prof-rb-${process.pid}`, [W, H] = size.split("x").map(Number), touch = W < 1024;
if (await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false)) { console.log(`Port ${PORT} is in use`); process.exit(1); }
fs.mkdirSync(prof, { recursive: true });
const chrome = spawn(process.env.CHROME || "google-chrome", ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, "--no-first-run", "--disable-component-update", "about:blank"], { stdio: "ignore", detached: true });
const kill = () => { try { process.kill(-chrome.pid, "SIGKILL"); } catch { /* gone */ } };
process.on("exit", kill);
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => process.exit(1));
for (const s of ["uncaughtException", "unhandledRejection"]) process.on(s, (e) => { console.log("ERROR", e?.stack); process.exit(1); });
setTimeout(() => { console.log("TIMEOUT"); process.exit(1); }, +(process.env.LIMIT || 400000));
let up; for (let i = 0; i < 60 && !up; i++) { await sleep(250); up = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false); }
const browserWs = new WebSocket((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);
await new Promise((r) => (browserWs.onopen = r));
let bn = 0; const bwait = {};
browserWs.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) bwait[m.id]?.(m.result ?? m); };
const bc = (method, params = {}) => new Promise((r) => { bwait[++bn] = r; browserWs.send(JSON.stringify({ id: bn, method, params })); });
const failedAt = [];
const ok = (name, good, more = "") => { if (!good) failedAt.push(name); console.log(W, good ? "ok  " : "FAIL", name, more); };
const until = async (f, ms = 15000) => { for (let t = 0; t < ms; t += 150) { if (await f()) return true; await sleep(150); } return false; };

/** One device: its own page in its own browser context (its own storage), as another phone or computer would be. */
async function device(context) {
  const { targetId } = await bc("Target.createTarget", { url: "about:blank", ...(context && { browserContextId: context }) });
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/devtools/page/${targetId}`);
  await new Promise((r) => (ws.onopen = r));
  let n = 0; const waiting = {}; const d = { errors: [], onPaused: undefined, targetId, ws };
  const c = (method, params = {}) => new Promise((r) => { waiting[++n] = r; ws.send(JSON.stringify({ id: n, method, params })); });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) waiting[m.id]?.(m.result ?? m);
    else if (m.method === "Runtime.exceptionThrown") d.errors.push(m.params.exceptionDetails.exception?.description);
    else if (m.method === "Fetch.requestPaused") d.onPaused?.(m.params);
  };
  const ev = async (x) => { const r = await c("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true, userGesture: true }); return r.exceptionDetails ? "ERR " + r.exceptionDetails.exception?.description : r.result?.value; };
  for (const x of ["Page", "DOM", "Runtime"]) await c(x + ".enable");
  await c("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: touch ? 2 : 1, mobile: touch });
  if (touch) await c("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  // Files saved are kept in the page (never written to disk), to look at
  await c("Page.addScriptToEvaluateOnNewDocument", { source: "window.__blobs=[];const u=URL.createObjectURL;URL.createObjectURL=(b)=>{if(b&&/^image\\//.test(b.type))window.__blobs.push(b);return u.call(URL,b)};document.addEventListener('click',(e)=>{if(e.target.closest?.('a[download]'))e.preventDefault()},true);" });
  await c("Fetch.enable", { patterns: [{ urlPattern: "*/api/images/*/text*", requestStage: "Request" }] });
  await c("Page.setInterceptFileChooserDialog", { enabled: true });
  const visible = (s) => ev(`(()=>{const b=[...document.querySelectorAll('button,a')].find(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);if(!b)return false;const r=b.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.height>=20&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`);
  const click = async (s) => { ok(`button ${s}`, await until(() => visible(s), 8000)); await ev(`[...document.querySelectorAll('button,a')].find(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent)?.click()`); };
  const says = (t, ms = 8000) => until(() => ev(`document.body.innerText.includes(${JSON.stringify(t)})`), ms);
  const give = async (selector, files) => { const doc = await c("DOM.getDocument", { depth: -1 }), q = await c("DOM.querySelectorAll", { nodeId: doc.root.nodeId, selector }); await c("DOM.setFileInputFiles", { nodeId: q.nodeIds.at(-1), files: files.map((f) => P + f) }); };
  const photos = async () => JSON.parse(await ev("localStorage['studio.photos']||'[]'"));
  return Object.assign(d, { c, ev, visible, click, says, give, photos });
}

// The server's reads, by photo: the laptop's serial until it is retaken; then the new photo's, once let go
const none = { status: "done", error: null, screen: [], unread: [], summary: { lines: 0, personal: false }, cover: [] };
const serial = (w, h, x, y, id) => ({ status: "done", error: null, screen: [], unread: [], summary: { lines: 1, personal: false }, cover: [
  { id, kind: "serial", conf: "high", apply: true, why: "serial", box: [x * w, y * h, (x + 0.25) * w, (y + 0.08) * h].map(Math.round), line_height: Math.round(0.06 * h) }] });
const reads = { laptop: undefined, retaken: false, released: false, next: undefined };
const answer = (url) => {
  // Still reading until the check knows which photo is the laptop: then each photo gets its own answer
  if (!reads.laptop) return { status: "running", estimate_seconds: 20 };
  if (!url.includes(`/api/images/${reads.laptop.imageId}/`)) return none;
  if (!reads.retaken) return serial(reads.laptop.width, reads.laptop.height, 0.3, 0.4, "c1");
  return reads.released ? serial(reads.next.width, reads.next.height, 0.55, 0.15, "c1-p2") : { status: "running", estimate_seconds: 20 };
};
const serve = (d) => (d.onPaused = (p) => void d.c("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(answer(p.request.url))).toString("base64") }));
const near = (k, box, photo) => Math.abs(k.x + k.width / 2 - (box[0] + box[2]) / 2 / photo.width) < 0.05 && Math.abs(k.y + k.height / 2 - (box[1] + box[3]) / 2 / photo.height) < 0.05;
const pixels = (d) => d.ev("(()=>{const c=document.querySelector('[data-collage]');if(!c)return null;const g=c.getContext('2d').getImageData(0,0,c.width,c.height).data;const h=[];for(let i=0;i<g.length;i+=4)h.push(g[i]);return{w:c.width,h:c.height,px:h}})()");
const differ = (a, b) => { let n = 0; for (let i = 0; i < Math.min(a.px.length, b.px.length); i++) if (Math.abs(a.px[i] - b.px[i]) > 8) n++; return n; };

const CUT = process.env.CUT === "1", OPEN = process.env.OPEN === "1";
const modeName = (CUT ? "backgrounds removed" : "backgrounds kept") + (OPEN ? ", open during the retake" : "");
let A, B, contextB;
try {
  A = await device();
  serve(A);
  await A.c("Page.navigate", { url: U + "/" });
  await until(() => A.ev("!!document.querySelector('input[type=file][multiple]')"));
  await A.give("input[type=file][multiple]", ["laptop.jpg", "headphones.jpg"]);
  ok("A: the collage opens", await until(() => A.ev("!!document.querySelector('[data-collage]')"), 30000));
  const collageHash = await A.ev("location.hash");
  const picture = async () => JSON.parse(await A.ev("JSON.stringify(JSON.parse(localStorage['studio.collages']||'[]').find(c=>location.hash.endsWith(c.key))??null)"));
  await until(async () => (await A.photos()).filter((p) => p.imageId && p.width).length === 2, 30000);
  const laptop = (await A.photos()).find((p) => /laptop/.test(p.name));
  reads.laptop = laptop;
  const at = async () => (await picture())?.picture?.layers.findIndex((l) => l.photo.imageId === laptop.imageId);
  const lap = async () => (await picture()).picture.layers[await at()];
  // A collage reads its photos for serials: the laptop's is covered on its layer
  const oldBox = serial(laptop.width, laptop.height, 0.3, 0.4, "c1").cover[0].box;
  ok("A: the laptop's serial is covered on its layer", await until(async () => ((await lap()).edit.covers ?? []).some((k) => near(k, oldBox, laptop)), 30000), JSON.stringify((await lap()).edit.covers));
  if (CUT) {
    await A.ev("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Look'&&b.offsetParent)?.click()");
    await sleep(300);
    await A.ev("[...document.querySelectorAll('[role=switch]')].find(b=>b.textContent.includes('Remove backgrounds')&&b.offsetParent)?.click()");
    ok("A: backgrounds removed", await until(async () => (await picture()).picture.layers.every((l) => l.edit.source.removeBackground && l.edit.source.cutoutRevision), 90000));
  }
  ok("A: the collage is on the server", await until(async () => { const c = await picture(); return c.serverId && !c.unsent; }, 20000));
  const oldCut = (await lap()).edit.source.cutoutRevision;
  await sleep(1500);
  const beforeRetake = await pixels(A);

  // Device B: the same shop on another phone; it retakes the laptop
  ({ browserContextId: contextB } = await bc("Target.createBrowserContext"));
  B = await device(contextB);
  serve(B);
  await B.c("Page.navigate", { url: U + "/" });
  ok("B: the laptop is there", await until(async () => (await B.photos()).some((p) => p.imageId === laptop.imageId), 20000));
  const onB = (await B.photos()).find((p) => p.imageId === laptop.imageId);
  reads.retaken = true;
  await B.ev(`location.hash=${JSON.stringify("/photo/" + onB.key)}`);
  await sleep(2500);
  if (await B.visible("Not now ×")) { await B.click("Not now ×"); await sleep(400); }
  await B.ev("[...document.querySelectorAll('header [aria-haspopup=menu]')].find(b=>b.offsetParent)?.click()"); await sleep(400);
  await B.ev("[...document.querySelectorAll('[role=menuitem],button')].find(b=>b.textContent.trim()==='Retake photo')?.click()"); await sleep(400);
  await B.give("input[type=file][title='Choose the new photo']", ["watch.jpg"]);
  ok("B: retaken", await B.says("New photo in.", 20000));
  await until(async () => (await B.photos()).find((p) => p.key === onB.key)?.stamp !== undefined, 5000);
  reads.next = (await B.photos()).find((p) => p.key === onB.key);
  await bc("Target.closeTarget", { targetId: B.targetId });
  await bc("Target.disposeBrowserContext", { browserContextId: contextB });
  contextB = undefined;

  if (OPEN) {
    // A had the collage open all along: Save looks at the server first, and shows the newest copy instead of saving
    await A.click("Save");
    ok("A: Save shows the newest copy first", await A.says("changed on another device", 10000), String(await A.ev("document.body.innerText.slice(0,300)")));
    ok("A: and no Save sheet yet", !(await A.ev("!!document.querySelector('[role=dialog]')")));
  } else {
    // A opens the collage again, as the seller would later: a new visit
    await A.c("Page.navigate", { url: "about:blank" }); await sleep(500);
    await A.c("Page.navigate", { url: U + "/" + collageHash });
    ok("A: the collage opens again", await until(() => A.ev("!!document.querySelector('[data-collage]')"), 30000));
  }
  await sleep(1500);
  ok("A: the old cover is gone from the layer", !((await lap()).edit.covers ?? []).some((k) => near(k, oldBox, laptop)), JSON.stringify((await lap()).edit.covers));
  if (CUT) {
    ok("A: never the old photo's cutout", (await lap()).edit.source.cutoutRevision !== oldCut || oldCut === null, `${oldCut} -> ${(await lap()).edit.source.cutoutRevision}`);
    await until(async () => { const l = await lap(); return l.edit.source.removeBackground && l.edit.source.cutoutRevision && l.edit.source.cutoutRevision !== oldCut; }, 90000);
    await sleep(1500);
  }
  // Save while the new photo is still being read: held, no file
  const filesBefore = await A.ev("window.__blobs.length");
  await A.click("Save");
  ok("A: Save waits for the serial check", await A.says("Checking for serial numbers", 8000), String(await A.ev("document.querySelector('[role=dialog]')?.innerText.slice(0,200)")));
  ok("A: no Download while it waits", !(await A.visible("Download")) && !(await A.visible("Save as it is")) && !(await A.visible("Share")));
  const bare = await pixels(A);
  ok("A: the new photo shows, not the old one", differ(beforeRetake, bare) > 500, `${differ(beforeRetake, bare)} px differ`);
  // The read comes back: the new serial is covered on the layer, drawn, and in the file
  reads.released = true;
  const newBox = serial(reads.next.width, reads.next.height, 0.55, 0.15, "c1-p2").cover[0].box;
  ok("A: the new serial is covered on the layer", await until(async () => ((await lap()).edit.covers ?? []).some((k) => near(k, newBox, reads.next)), 40000), JSON.stringify((await lap()).edit.covers));
  ok("A: still no old cover", !((await lap()).edit.covers ?? []).some((k) => near(k, oldBox, laptop)));
  await sleep(1500);
  const after = await pixels(A);
  ok("A: the cover is drawn", differ(bare, after) > 50, `${differ(bare, after)} px differ`);
  const offer = async () => { for (const s of ["Download", "Save as it is"]) if (await A.visible(s)) return s; return undefined; };
  ok("A: Save offers the file once read", await until(async () => !!(await offer()), 30000), String(await A.ev("document.querySelector('[role=dialog]')?.innerText.slice(0,300)")));
  await A.click((await offer()) ?? "Download");
  await until(async () => (await A.ev("window.__blobs.length")) > filesBefore, 20000);
  // The file, drawn at the preview's size: where the cover changed the picture, it looks like the covered one
  const file = await A.ev(`(async()=>{const b=window.__blobs.at(-1);const i=await createImageBitmap(b);const c=document.createElement('canvas');c.width=${after.w};c.height=${after.h};const g=c.getContext('2d');g.drawImage(i,0,0,c.width,c.height);const d=g.getImageData(0,0,c.width,c.height).data;const h=[];for(let k=0;k<d.length;k+=4)h.push(d[k]);return{w:c.width,h:c.height,px:h}})()`);
  let toAfter = 0, toBare = 0, n = 0;
  for (let i = 0; i < after.px.length; i++) if (Math.abs(after.px[i] - bare.px[i]) > 8) { n++; toAfter += Math.abs(file.px[i] - after.px[i]); toBare += Math.abs(file.px[i] - bare.px[i]); }
  ok("A: the saved file has the new serial hidden", n > 50 && toAfter < toBare * 0.6, `region ${n} px, off covered ${(toAfter / Math.max(1, n)).toFixed(1)}, off bare ${(toBare / Math.max(1, n)).toFixed(1)}`);
  ok("no page errors", A.errors.length === 0, A.errors.join(" | ").slice(0, 300));
} finally {
  console.log(W, modeName, failedAt.length ? `${failedAt.length} FAILED` : "all ok");
  if (contextB) await bc("Target.disposeBrowserContext", { browserContextId: contextB }).catch(() => undefined);
  try { A?.ws.close(); browserWs.close(); } catch { /* closed */ }
  kill();
  fs.rmSync(prof, { recursive: true, force: true });
  process.exit(failedAt.length ? 1 : 0);
}
