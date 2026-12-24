// node notesopen.mjs <base url> <WxH> : on an upright phone, one tap opens the folded notes and they stay open, and the
// photo keeps its place. Only stand-in photos; needs the app served with fake models. Sizes: 390x844 and 390x664.
import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
const [U, size = "390x844"] = process.argv.slice(2), sleep = (t) => new Promise((r) => setTimeout(r, t));
const OUT = process.env.OUT || (process.env.TMPDIR || "/tmp") + "/checks", P = (process.env.STANDINS || os.homedir() + "/photo-studio/standins") + "/";
const PORT = +(process.env.CDP || 9371), prof = `${OUT}/prof-notes-${process.pid}`, [W, H] = size.split("x").map(Number), touch = W < 1024;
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
let n = 0; const waiting = {}, errors = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) waiting[m.id]?.(m.result ?? m); else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description); };
const c = (method, params = {}) => new Promise((r) => { waiting[++n] = r; ws.send(JSON.stringify({ id: n, method, params })); });
const ev = async (x) => { const r = await c("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true }); return r.exceptionDetails ? "ERR " + r.exceptionDetails.exception?.description : r.result?.value; };
const problems = [], ok = (name, good, more = "") => { if (!good) problems.push(name); console.log(size, good ? "ok  " : "FAIL", name, more); };
const until = async (x, ms = 8000) => { for (let t = 0; t < ms; t += 150) { if (await ev(x) === true) return true; await sleep(150); } return false; };
const shot = async (s) => fs.writeFileSync(`${OUT}/notesopen-${size}-${s}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
const phone = (w, h) => c("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 2, mobile: true, screenOrientation: w > h ? { type: "landscapePrimary", angle: 90 } : { type: "portraitPrimary", angle: 0 } });
/** ONE finger tap in the middle of it, and only if nothing lies on top: tapping again until it works would hide the fault. */
const tap = async (x) => {
  const p = await ev(`(()=>{const e=${x};if(!e)return null;const r=e.getBoundingClientRect(),q={x:r.x+r.width/2,y:r.y+r.height/2};return e.contains(document.elementFromPoint(q.x,q.y))?q:null})()`);
  if (!p) return false;
  await c("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [p] });
  await c("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  return true;
};
const button = (s) => `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled)`;
const pill = "[...document.querySelectorAll('main button[aria-expanded]')].find(b=>/notes?$/.test(b.textContent.trim())&&b.offsetParent)";
const line = "[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith('Finish the listing'))";
const notes = `${line}?.parentElement.parentElement`;
const place = () => ev("(()=>{const r=document.querySelector('main').getBoundingClientRect();return [r.y,r.height].map(Math.round).join()})()");
const state = async () => JSON.stringify(await ev(`({window:innerHeight,limit:innerHeight*.6,photo:document.querySelector('main').offsetHeight,notes:${notes}?.offsetHeight,pill:${pill}?.textContent.trim()})`));

for (const d of ["Page", "DOM", "Runtime"]) await c(d + ".enable");
await phone(W, H);
await c("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
await c("Page.navigate", { url: U + "/" }); await sleep(900);
await ev("localStorage.clear()"); await c("Page.reload"); await sleep(1200);
const doc = await c("DOM.getDocument"), q = await c("DOM.querySelectorAll", { nodeId: doc.root.nodeId, selector: "input[type=file][multiple]" });
await c("DOM.setFileInputFiles", { nodeId: q.nodeIds[0], files: [P + "laptop.jpg"] });
ok("the questions open", await until("!!document.querySelector('section[aria-label=\"Your listing\"]')"));
await until("(()=>{const k=location.hash.split('/').pop();return !!JSON.parse(localStorage['studio.photos']||'[]').find(p=>p.key===k)?.cutoutRevision})()", 20000);
// To the photo: the questions wait behind "Finish the listing", one of the notes
ok("to the photo", await tap("document.querySelector('section[aria-label=\"Your listing\"]').previousElementSibling"));
ok("Finish the listing is there", await until(`!!${line}`));
await sleep(1500);

/** Opens by one tap, stays, the photo doesn't move, the line can be reached; then closes by one tap. */
const round = async (name) => {
  await sleep(700);
  if (!(await until(`!!${pill}`, 3000))) return console.log(size, "NOT FOLDED", name, await state());
  const before = await place(), was = await state();
  ok(name + ": a finger reaches the pill", await tap(pill), was);
  await sleep(1500);
  ok(name + ": still open after one tap", await ev(`${pill}?.ariaExpanded==='true'`), await state());
  ok(name + ": the photo keeps its place", (await place()) === before, `${before} → ${await place()}`);
  ok(name + ": Finish the listing can be tapped", await ev(`(()=>{const e=${line};if(!e)return false;const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`));
  await shot(name.replaceAll(" ", "-"));
  await tap(pill); await sleep(900);
  ok(name + ": one tap closes them", await ev(`${pill}?.ariaExpanded==='false'`));
  ok(name + ": and the photo is where it was", (await place()) === before);
};
/** A note of our own beside the app's: any mix, whatever the photo gives cause for. */
const add = (id, keep) => ev(`(()=>{const d=document.createElement('div');d.id=${JSON.stringify(id)};${keep ? "d.dataset.keep='';" : ""}d.className='px-3 py-2 text-sm bg-panel border-t';d.style.minHeight='52px';d.textContent='Test note';(${notes}).append(d)})()`);
await round("as it comes");
await add("t1", false); await round("one more note");
await add("t2", false); await round("two more notes");
await add("t3", true); await round("and one always in view");

// Turned while open, and back
if (await ev(`!!${pill}`)) { await tap(pill); await sleep(600); }
await phone(H, W); await sleep(900); await shot("turned");
ok("turned: no pill", !(await ev(`!!${pill}`)));
await phone(W, H); await round("turned back");
ok("no page errors", errors.length === 0, JSON.stringify(errors.slice(0, 3)));
console.log(`${size}:`, problems.length ? "PROBLEMS " + JSON.stringify(problems) : "all ok");
process.exit(problems.length ? 1 : 0);
