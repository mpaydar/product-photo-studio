// node twoversions.mjs <base url> <WxH...> : a photo changed on two devices that can't be combined without showing something
// hidden or erased. The editor shows both versions, holds Save, and keeps the one the seller picks; Undo asks again.
// The other device is played through the API. Only stand-in photos; needs the app served with fake models.
import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import { eachSize } from "./sizes.mjs";
await eachSize(import.meta.url);
const [U, size] = process.argv.slice(2), sleep = (t) => new Promise((r) => setTimeout(r, t));
const OUT = process.env.OUT || (process.env.TMPDIR || "/tmp") + "/checks", P = (process.env.STANDINS || os.homedir() + "/photo-studio/standins") + "/";
const PORT = +(process.env.CDP || 9348), prof = `${OUT}/prof-twoversions-${process.pid}`, [W, H] = size.split("x").map(Number), touch = W < 1024;
if (await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false)) { console.log(`Port ${PORT} is in use`); process.exit(1); }
fs.mkdirSync(prof, { recursive: true });
const chrome = spawn(process.env.CHROME || "google-chrome", ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, "--no-first-run", "--disable-component-update", "about:blank"], { stdio: "ignore", detached: true });
const kill = () => { try { process.kill(-chrome.pid, "SIGKILL"); } catch { /* gone */ } };
process.on("exit", kill);
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => process.exit(1));
for (const s of ["uncaughtException", "unhandledRejection"]) process.on(s, (e) => { console.log("ERROR", e?.stack); process.exit(1); });
setTimeout(() => { console.log("TIMEOUT"); process.exit(1); }, +(process.env.LIMIT || 280000));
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
const shot = async (s) => fs.writeFileSync(`${OUT}/twoversions-${W}-${s}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
/** Seen without scrolling, and nothing on top of it. */
const visible = (s) => ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>[b.textContent.trim(),b.ariaLabel].includes(${JSON.stringify(s)})&&b.offsetParent&&!b.disabled);if(!b)return false;const r=b.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth&&r.height>=43.5&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`);
const click = async (s) => { ok(`button ${s}`, await until(() => visible(s), 5000)); await ev(`[...document.querySelectorAll('button')].find(b=>[b.textContent.trim(),b.ariaLabel].includes(${JSON.stringify(s)})&&b.offsetParent&&!b.disabled)?.click()`); };
const text = (sel) => ev(`document.querySelector(${JSON.stringify(sel)})?.innerText??''`);
const says = (t, ms = 8000) => until(() => ev(`document.body.innerText.includes(${JSON.stringify(t)})`), ms);
const card = (name) => text(`[aria-label="${name}"]`);
const asked = () => until(() => ev("document.querySelectorAll('[data-question] [data-drawn=yes]').length===2"), 15000);
const canSave = () => ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Save'&&b.offsetParent&&!b.disabled)");
/** How much of a version's picture is the ink of a hidden part. */
const ink = (name) => ev(`(()=>{const c=document.querySelector('[aria-label="${name}"] canvas');const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<d.length;i+=4)if(Math.abs(d[i]-20)<3&&Math.abs(d[i+1]-22)<3&&Math.abs(d[i+2]-26)<3)n++;return n/(d.length/4)})()`);

for (const d of ["Page", "DOM", "Runtime"]) await c(d + ".enable");
await c("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: touch ? 2 : 1, mobile: touch });
if (touch) await c("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
// No serial finds: only what this check hides is hidden
onPaused = (p) => void c("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify({ status: "done", error: null, screen: [], unread: [], summary: { lines: 0, personal: false }, cover: [] })).toString("base64") });
await c("Fetch.enable", { patterns: [{ urlPattern: "*/api/images/*/text*", requestStage: "Request" }] });
await c("Page.navigate", { url: U + "/" });
await until(() => ev("!!document.querySelector('input[type=file][multiple]')"));
const doc = await c("DOM.getDocument"), q = await c("DOM.querySelectorAll", { nodeId: doc.root.nodeId, selector: "input[type=file][multiple]" });
await c("DOM.setFileInputFiles", { nodeId: q.nodeIds.at(-1), files: [P + "handheld.jpg"] });
const photo = async () => JSON.parse(await ev("JSON.stringify(JSON.parse(localStorage['studio.photos']||'[]')[0]??null)"));
ok("the photo is up", await until(async () => (await photo())?.imageId, 40000));
const { key, imageId } = await photo();
await ev(`fetch('/api/images/${imageId}/cutout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).then(r=>r.status)`);
let cutoutRevision;
ok("its background is removed", await until(async () => { cutoutRevision = await ev("fetch('/api/images').then(r=>r.json()).then(l=>(l.images??l).find(i=>i.image_id===" + JSON.stringify(imageId) + ")?.version_revisions?.nobg)"); return cutoutRevision >= 1; }, 40000), String(cutoutRevision));
const api = (method, body) => ev(`fetch('/api/images/${imageId}/edit',{method:'${method}',headers:{'Content-Type':'application/json'},${body ? `body:${JSON.stringify(JSON.stringify(body))}` : ""}}).then(async r=>({status:r.status,...await r.json()}))`);
const base = { version: 3, source: { removeBackground: true, originalRevision: null, cutoutRevision }, crop: { x: 0, y: 0, width: 1, height: 1 }, orient: { rotate: 0, flip: false }, brush: [], covers: [], background: { kind: "color", color: "#ffffff" } };
const cover = { x: 0.35, y: 0.35, width: 0.3, height: 0.3, color: "#14161a" };
const line = (mode) => ({ mode, size: 0.08, points: [0.4, 0.2, 0.6, 0.2] });
/** The other device saves `there`; this browser has `here`, not sent yet; the photo is opened. */
const open = async (here, there) => {
  await ev("location.hash='/'"); await sleep(1200);
  const { revision } = await api("GET");
  const put = await api("PUT", { base_revision: revision, state: { ...base, ...there } });
  ok("saved on the other device", put.status === 200, JSON.stringify(put).slice(0, 120));
  await ev(`localStorage['studio.edit.${key}']=${JSON.stringify(JSON.stringify({ state: { ...base, ...here }, base: 0, unsent: true }))}`);
  await ev(`location.hash='/photo/${key}'`);
  await c("Page.reload");
  return (await api("GET")).revision;
};
const covers = async () => (await api("GET")).state.covers.length;

// 1. A part brought back here; erased and hidden there
let rev = await open({ brush: [line("restore")] }, { brush: [line("erase")], covers: [cover] });
ok("both versions are shown", await asked(), await text("[data-question]"));
ok("each picture is its own version", (await ink("Another version")) > (await ink("This version")) + 0.01, JSON.stringify([await ink("This version"), await ink("Another version")]));
ok("this one: what it did, and that it shows more", /Parts brought back[\s\S]*Shows a part that's hidden on the other one/.test(await card("This version")), await card("This version"));
ok("the other one: what it did, with no warning", /1 part hidden · erased by brush/.test(await card("Another version")) && !/[Ss]how(s)? a part/.test(await card("Another version")), await card("Another version"));
ok("both can be kept without scrolling", (await visible("Keep this version")) && (await visible("Keep another version")));
ok("nothing wider than the screen", await ev("[...document.querySelectorAll('[data-question],[data-question] *')].every(e=>e.getBoundingClientRect().right<=innerWidth+0.5&&e.scrollWidth<=e.clientWidth+1||getComputedStyle(e).display==='inline')"));
ok("Save waits", !(await canSave()));
await shot("asked");
await click("This version: show larger");
ok("larger, one above the other", await until(() => ev("(()=>{const [a,b]=[...document.querySelectorAll('[data-question] section')].map(e=>e.getBoundingClientRect());return b.top>=a.bottom})()")));
await shot("larger");
await click("This version: show smaller");

// 2. Closed without choosing: nothing is saved, and it can be opened again
await click("Close");
ok("the line stays", await says("This photo was edited in two places."));
await sleep(1500);
ok("nothing saved over either, and Save still waits", (await api("GET")).revision === rev && !(await canSave()) && (await ev(`JSON.parse(localStorage['studio.edit.${key}']).unsent`)) === true);
await shot("closed");
await click("Choose version");
ok("asked again", await asked());

// Left without choosing. Home makes no file of it, also while the server can't say what the other device has
await click("Close");
await ev("location.hash='/'");
const noFinds = onPaused;
let refused = 0;
onPaused = (p) => (/\/edit(\?|$)/.test(p.request.url) ? (refused++, void c("Fetch.failRequest", { requestId: p.requestId, errorReason: "ConnectionFailed" })) : noFinds(p));
await c("Fetch.enable", { patterns: [{ urlPattern: "*/api/images/*/text*", requestStage: "Request" }, { urlPattern: "*/api/images/*/edit*", requestStage: "Request" }] });
await ev("window.__files=0;(()=>{const click=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download)window.__files++;return click.call(this)}})()");
await click("Select…");
await click("Select handheld.jpg");
await click(touch ? "Save all for eBay" : "Download a ZIP instead");
ok("left out, named, and why", await says("Not saved: handheld. This photo was edited in two places."), await text('[aria-label="Selected photos"]'));
ok("and no file was made", (await ev("window.__files")) === 0);
ok("the server really couldn't be asked", (await ev(`fetch('/api/images/${imageId}/edit').then(()=>'answered',()=>'failed')`)) === "failed" && refused > 0);
await shot("home");
onPaused = noFinds;
await c("Fetch.enable", { patterns: [{ urlPattern: "*/api/images/*/text*", requestStage: "Request" }] });
await ev(`location.hash='/photo/${key}'`);
await c("Page.reload");
ok("opened again: asked again, with both versions", (await asked()) && /Parts brought back/.test(await card("This version")) && /1 part hidden/.test(await card("Another version")));

// 3. This version kept: saved exactly as it is, and the Save sheet says what shows
await click("Keep this version");
ok("kept", await says("Kept this version."));
ok("saved as it is, without the other's", await until(async () => { const { state } = await api("GET"); return state.covers.length === 0 && state.brush.length === 1 && state.brush[0].mode === "restore"; }), JSON.stringify((await api("GET")).state.brush));
await shot("kept");
ok("Save is back", await until(canSave));
await click("Save");
ok("the Save sheet warns of what's hidden and erased there", (await until(() => ev("!!document.querySelector('[data-other-hides]')"))) && /shows a part that's hidden[\s\S]*may show a part that's erased/.test(await text("[data-other-hides]")), await text("[data-other-hides]"));
await shot("save");
await click("Close");

// 4. Undo asks again, and the other one can be kept
await click("Undo");
ok("Undo asks again", await asked());
await click("Keep another version");
ok("kept the other", await says("Kept the other version."));
ok("saved with what it hides and erased", await until(async () => { const { state } = await api("GET"); return state.covers.length === 1 && state.brush[0]?.mode === "erase"; }));
await click("Save");
ok("no warning now", (await until(() => ev("!!document.querySelector('[role=dialog]')"))) && !(await ev("!!document.querySelector('[data-other-hides]')")));
await click("Close");

// 5. Changed there once more while it's being asked: never saved over
rev = await open({ brush: [line("restore")] }, { brush: [line("erase")], covers: [cover] });
ok("asked", await asked());
await api("PUT", { base_revision: rev, state: { ...base, brush: [line("erase")], covers: [cover, { ...cover, y: 0.7, height: 0.1 }] } });
await click("Keep this version");
ok("says it was changed again", await says("This photo was changed again. Check it once more."));
ok("shows the newest", (await asked()) && /2 parts hidden/.test(await card("Another version")) && (await covers()) === 2);
await click("Keep another version");
ok("then it can be kept", await says("Kept the other version."));

// Closed, a step made here, then the other one kept: it's really the other one, not this one under its name
await open({ brush: [line("restore")] }, { brush: [line("erase")], covers: [cover] });
ok("asked", await asked());
await click("Close");
await click("Crop");
await click("Mirror");
if (touch && (await until(() => visible("Done"), 1500))) await click("Done");
ok("the step is kept here", await until(() => ev(`JSON.parse(localStorage['studio.edit.${key}']).open?.here?.orient?.flip===true`)));
await sleep(1000);
await click("Choose version");
ok("asked again after a step, about the same two", (await asked()) && /mirrored|flipped/i.test(await card("This version")) && /1 part hidden/.test(await card("Another version")), await text("[data-question]"));
await click("Keep another version");
ok("kept the other", await says("Kept the other version."));
await sleep(1500);
{ const { state } = await api("GET"); ok("the server has the other one: hidden, erased, not mirrored", state.covers.length === 1 && state.brush[0]?.mode === "erase" && !state.orient.flip, JSON.stringify([state.covers.length, state.brush[0]?.mode, state.orient])); }

// Kept, then Undo, left without choosing; saved there once more meanwhile: still asked, and then about the newest
await open({ brush: [line("restore")] }, { brush: [line("erase")], covers: [cover] });
ok("asked", await asked());
await click("Keep this version");
ok("kept", await says("Kept this version."));
ok("and sent", await until(async () => (await covers()) === 0));
await click("Undo");
ok("Undo asks again", await asked());
await click("Close");
await ev("location.hash='/'");
await sleep(1200);
const sent = await api("GET");
const newest = await api("PUT", { base_revision: sent.revision, state: { ...sent.state, covers: [cover, { ...cover, y: 0.7, height: 0.1 }] } });
await ev(`location.hash='/photo/${key}'`);
await c("Page.reload");
ok("opened after another save there: asked, with the version kept here", (await asked()) && /Parts brought back/.test(await card("This version")) && /1 part hidden/.test(await card("Another version")), await text("[data-question]"));
await click("Keep this version");
ok("asked about the newest too", (await says("This photo was changed again. Check it once more.")) && (await asked()) && /2 parts hidden/.test(await card("Another version")));
ok("the newest wasn't saved over", (await api("GET")).revision === newest.revision && (await covers()) === 2);
await click("Keep another version");
ok("the newest kept", (await says("Kept the other version.")) && (await covers()) === 2);

// 6. Turned and cropped there while the editor is open here: the refused save asks too
await sleep(1000);
const now = await api("GET");
await api("PUT", { base_revision: now.revision, state: { ...now.state, orient: { rotate: 90, flip: false }, crop: { x: 0, y: 0, width: 0.5, height: 0.5 } } });
await click("Crop");
await click("Mirror");
if (touch && (await until(() => visible("Done"), 1500))) await click("Done");
ok("a save refused while it's open: asked", await asked());
ok("no line about reloading", !(await ev("document.body.innerText.includes('Reload the page')")));
ok("the other one is turned and cropped", /cropped · turned/.test(await card("Another version")), await card("Another version"));
await click("Keep this version");
ok("saved as it is here", await until(async () => { const { state } = await api("GET"); return state.orient.rotate === 0 && state.orient.flip && state.crop.width === 1; }), JSON.stringify((await api("GET")).state.orient));

// 7. Tapped away on each, at a different place: each cutout version has only its own
const tap = async (x, y) => {
  await ev(`fetch('/api/images/${imageId}/select/prepare',{method:'POST'})`);
  await until(async () => (await ev(`fetch('/api/images/${imageId}/select').then(r=>r.json()).then(j=>j.status)`)) === "ready", 20000);
  const post = (path, body) => ev(`fetch('/api/images/${imageId}/${path}',{method:'POST',headers:{'Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}}).then(r=>r.json())`);
  const pick = await post("select", { revision: cutoutRevision, points: [[x, y]], action: "remove" });
  const done = await post("select/apply", { selection_id: pick.selection_id ?? "", area: 0, brush: [{ mode: "erase", size: 0.25, points: [x, y, x + 0.02, y] }] });
  return done.revision ?? done.version_revisions?.nobg;
};
const [mine, theirs] = [await tap(0.35, 0.5), await tap(0.65, 0.5)];
ok("two cutout versions", mine > cutoutRevision && theirs > mine, JSON.stringify([cutoutRevision, mine, theirs]));
const cut = (n) => ({ source: { removeBackground: true, originalRevision: null, cutoutRevision: n } });
await open(cut(mine), cut(theirs));
ok("tapped away on both: asked, also with nothing else changed", await asked());
/** Whether a version's picture is white at a place on the photo, above the letters fake cutouts carry: tapped away there. */
const whiteAt = (name, u) => ev(`(()=>{const c=document.querySelector('[aria-label="${name}"] canvas');const d=c.getContext('2d').getImageData(Math.round(c.width*${u}),Math.round(c.height*.41),1,1).data;return d[0]>=252&&d[1]>=252&&d[2]>=252})()`);
await shot("tapped");
ok("each picture lacks its own part", JSON.stringify([await whiteAt("This version", 0.36), await whiteAt("This version", 0.66), await whiteAt("Another version", 0.36), await whiteAt("Another version", 0.66)]) === "[true,false,false,true]", JSON.stringify([await whiteAt("This version", 0.36), await whiteAt("This version", 0.66), await whiteAt("Another version", 0.36), await whiteAt("Another version", 0.66)]));
ok("and both say so", /Different cutout/.test(await card("This version")) && /May show a part that's erased/.test(await card("This version")) && /May show a part that's erased/.test(await card("Another version")));
await click("Keep this version");
ok("kept with its own cutout", await until(async () => (await api("GET")).state.source.cutoutRevision === mine));

// 8. What can be combined is never asked
await open({ covers: [cover], adjust: { brightness: 0.2, contrast: 0 } }, { covers: [{ ...cover, x: 0.05, width: 0.2 }], brush: [line("erase")] });
ok("combined by itself", await until(async () => { const { state } = await api("GET"); return state.covers.length === 2 && state.brush.length === 1; }));
ok("and not asked", !(await ev("!!document.querySelector('[data-question]')")) && (await until(canSave)));

ok("no page errors", errors.length === 0, errors.join("\n"));
await ev(`fetch('/api/images/${imageId}',{method:'DELETE'}).then(r=>r.status)`);
console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
