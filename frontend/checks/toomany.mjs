// node toomany.mjs <base url> <WxH...>: 21 finds on a photo (more than one photo can hide): the editor hides none and says so,
// its Save sheet holds (no Share, no "when checked" button, only the note and Save as it is), and Save all leaves it out
// and says so. The read is answered here with made-up finds on a public stand-in photo.
import { spawnSync } from "node:child_process";
{
  const [u, ...all] = process.argv.slice(2);
  await (await import("./guard.mjs")).throwaway(u); // never anything but run.sh's throwaway server
  if (all.length > 1) {
    let bad = 0;
    for (const s of all) bad |= spawnSync(process.execPath, [new URL(import.meta.url).pathname, u, s], { stdio: "inherit" }).status ?? 1;
    console.log(bad ? "SOME FAILED" : "all sizes ok: " + all.join(", "));
    process.exit(bad ? 1 : 0);
  }
}
import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
const [U, ...sizes] = process.argv.slice(2), size = sizes[0], sleep = (t) => new Promise((r) => setTimeout(r, t));
const OUT = process.env.OUT || (process.env.TMPDIR || "/tmp") + "/checks", P = (process.env.STANDINS || os.homedir() + "/photo-studio/standins") + "/";
const PORT = +(process.env.CDP || 9371), prof = `${OUT}/prof-toomany-${process.pid}`, [W, H] = size.split("x").map(Number), touch = W < 1024;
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
// One size a run: more sizes run this again, one after another (one Chrome at a time)

const until = async (f, ms = 15000) => { for (let t = 0; t < ms; t += 150) { if (await f()) return true; await sleep(150); } return false; };
const says = (t, ms = 8000) => until(() => ev(`document.body.innerText.includes(${JSON.stringify(t)})`), ms);
// Seen: laid out and not hidden by its styles (a hidden attribute can lose to a class that sets display)
const shown = (s) => ev(`[...document.querySelectorAll('button,a')].some(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&getComputedStyle(b).display!=='none'&&getComputedStyle(b).visibility!=='hidden')`);
const offered = async () => (await ev("JSON.stringify([...document.querySelectorAll('[role=dialog] button,[role=dialog] a')].filter(b=>b.offsetParent&&getComputedStyle(b).display!=='none').map(b=>b.textContent.trim()||b.ariaLabel))"));
const click = async (s) => { ok(`button ${s}`, await until(() => shown(s), 5000)); await ev(`[...document.querySelectorAll('button,a')].find(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent)?.click()`); };
for (const d of ["Page", "DOM", "Runtime"]) await c(d + ".enable");
await c("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: touch ? 2 : 1, mobile: touch });
if (touch) await c("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
await c("Page.navigate", { url: U + "/" });
await sleep(1200);
// Phones that can share: the Share button is offered as on a real phone
await c("Page.addScriptToEvaluateOnNewDocument", { source: "navigator.share = async () => {}; navigator.canShare = () => true;" });
await c("Page.reload"); await sleep(1500);
// As the real server: not read ("none", it reads by itself only when idle) until the app asks; then running a while
let answer = { status: "none" }, result, asked = 0;
onPaused = (p) => {
  if (p.request.method === "POST" && result) {
    asked++;
    answer = { status: "running" };
    setTimeout(() => { answer = result; }, 6000);
  }
  void c("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(answer)).toString("base64") });
};
await c("Fetch.enable", { patterns: [{ urlPattern: "*/api/images/*/text*", requestStage: "Request" }] });
const give = async (selector, file) => { const doc = await c("DOM.getDocument", { depth: -1 }), q = await c("DOM.querySelectorAll", { nodeId: doc.root.nodeId, selector }); await c("DOM.setFileInputFiles", { nodeId: q.nodeIds[0], files: [P + file] }); };
const photo = () => ev("JSON.parse(localStorage['studio.photos']||'[]')[0]");
const covers = async () => (await ev(`fetch('/api/images/${(await photo()).imageId}/edit').then(r=>r.json())`))?.state?.covers ?? [];
const finds = (w, h, n) => ({ status: "done", error: null, screen: [], unread: [], summary: { lines: n, personal: false }, cover: Array.from({ length: n }, (_, i) => (
  { id: `c${i}`, kind: "serial", conf: "high", apply: true, why: "serial", box: [((i % 5) * 0.19 + 0.02) * w, (Math.floor(i / 5) * 0.19 + 0.02) * h, ((i % 5) * 0.19 + 0.12) * w, (Math.floor(i / 5) * 0.19 + 0.06) * h].map(Math.round), line_height: Math.round(0.03 * h) })) });
try {
  await give("input[type=file][multiple]", "laptop.jpg");
  await until(async () => (await photo())?.imageId, 15000);
  await until(async () => { const p = await photo(); return p?.cutoutRevision && p.status !== "removing"; }, 40000);
  const p = await photo();
  result = finds(p.width, p.height, 21);
  await ev(`location.hash=${JSON.stringify("/photo/" + p.key)}`);
  await sleep(3000);
  ok("not read yet: nothing said, nothing hidden", !(await says("Too many parts", 300)) && (await covers()).length === 0);
  // Save before the read: held, and the read is asked for
  await click("Save");
  ok("Save waits for the check", await says("Still checking this photo for serials", 3000));
  ok("while checking: no Share, no Download", !(await shown("Share or save to Photos")) && !(await shown("Share")) && !(await shown("Download")), await offered());
  ok("Save asks for the read", await until(async () => asked > 0, 3000), String(asked));
  // "Download when checked" during the slow read: once it comes back with too many, no file comes, only the note
  await ev("window.__files = 0; document.addEventListener('click', (e) => { if (e.target.closest?.('a[download]')) { window.__files++; e.preventDefault(); } }, true); navigator.share = async () => { window.__files++; };")
  await click("Download when checked");
  ok("when checked: tapped while still reading", (await says("Saving when the check is done…", 2000)) && (await ev("document.body.innerText.includes('Still checking this photo for serials')")));
  ok("then the sheet says too many", await says("Too many parts to hide automatically; check this photo.", 15000));
  ok("with Save as it is, and still no file", (await shown("Save as it is")) && !(await shown("Share")) && !(await shown("Share or save to Photos")) && !(await shown("Download")));
  await sleep(2500);
  ok("when checked: no file came, only the too-many line", (await ev("window.__files")) === 0 && !(await shown("Download when checked")) && !(await shown("Saving when the check is done…")), String(await ev("window.__files")));
  await c("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await c("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await sleep(600);
  // Phones show the listing card first: the privacy line is pinned above it, and a tap opens the photo
  if (touch) {
    ok("phone: the line is pinned above the listing card", await until(() => ev("document.querySelector('[data-privacy-pin]')?.textContent.includes('Too many parts')"), 20000));
    await ev("document.querySelector('[data-privacy-pin]')?.click()");
    await sleep(800);
    ok("phone: a tap opens the photo", !(await shown("Not now ×")));
  } else if (await until(() => shown("Not now ×"), 3000)) await click("Not now ×");
  const lineShown = await says("Too many parts to hide automatically; check this photo.", 20000);
  ok("the editor says so", lineShown, lineShown ? "" : JSON.stringify(String(await ev("document.body.innerText")).replace(/\s+/g, " ").slice(0, 700)) + " in DOM: " + await ev("document.body.textContent.includes('Too many parts')"));
  fs.writeFileSync(`${OUT}/toomany-${W}-editor.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
  fs.writeFileSync(`${OUT}/toomany-${W}-editor.txt`, String(await ev("document.body.innerText")).slice(0, 3000));
  await sleep(1500);
  ok("none hidden, never 20 of 21", (await covers()).length === 0, String((await covers()).length));
  await click("Save");
  await sleep(1500);
  ok("Save sheet: the note", await says("Too many parts to hide automatically; check this photo.", 3000));
  ok("Save sheet: Save as it is", await shown("Save as it is"));
  ok("Save sheet: no Share", !(await shown("Share or save to Photos")) && !(await shown("Share")));
  ok("Save sheet: no Download, no \"when checked\"", !(await shown("Download")) && !(await shown("Download when checked")));
  await c("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await c("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await sleep(500);
  await ev("location.hash='/'"); await sleep(1500);
  await click("Select…"); await click("Select all"); await sleep(400);
  await click((await shown("Save all for eBay")) ? "Save all for eBay" : "Download a ZIP instead");
  await sleep(0);
  ok("Save all leaves it out and says so", await says("1 photo has too many parts to hide automatically, so it wasn't saved. Check it.", 40000));
  ok("with Show", await shown("Show"));
  fs.writeFileSync(`${OUT}/toomany-${W}-saveall.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
  ok("not saved", !(await ev("document.body.innerText.includes('1 photo is ready')")));
  ok("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
} finally {
  for (const x of (await (await fetch(U + "/api/images")).json()).images) await fetch(U + "/api/images/" + x.image_id + "?collages=delete", { method: "DELETE" }).catch(() => {});
}
console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
