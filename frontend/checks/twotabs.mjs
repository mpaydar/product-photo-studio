// node twotabs.mjs <base url> <WxH...> : one collage OPEN in two tabs of this browser while another device hides a
// part of it on the server. Tab A's save is refused and meets it; tab B's next change must not take it out again
// (Arshia's finding 1 on e7c6aa7). The other device is played through the API. Only stand-in photos; fake models.
// Only stand-in photos; needs the app served with fake models.
import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import { eachSize } from "./sizes.mjs";
await eachSize(import.meta.url);
const [U, size] = process.argv.slice(2), sleep = (t) => new Promise((r) => setTimeout(r, t));
const OUT = process.env.OUT || (process.env.TMPDIR || "/tmp") + "/checks", P = (process.env.STANDINS || os.homedir() + "/photo-studio/standins") + "/";
const PORT = +(process.env.CDP || 9349), prof = `${OUT}/prof-tabs-${process.pid}`, [W, H] = size.split("x").map(Number), touch = W < 1024;
if (await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false)) { console.log(`Port ${PORT} is in use`); process.exit(1); }
fs.mkdirSync(prof, { recursive: true });
const chrome = spawn(process.env.CHROME || "google-chrome", ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, "--no-first-run", "--disable-component-update", "about:blank"], { stdio: "ignore", detached: true });
const kill = () => { try { process.kill(-chrome.pid, "SIGKILL"); } catch { /* gone */ } };
process.on("exit", kill);
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => process.exit(1));
for (const s of ["uncaughtException", "unhandledRejection"]) process.on(s, (e) => { console.log("ERROR", e?.stack); process.exit(1); });
setTimeout(() => { console.log("TIMEOUT"); process.exit(1); }, +(process.env.LIMIT || 150000));
let up; for (let i = 0; i < 60 && !up; i++) { await sleep(250); up = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false); }
let failed = 0;
const errors = [];
const ok = (name, good, more = "") => { if (!good) failed++; console.log(W, good ? "ok  " : "FAIL", name, more); };
const until = async (f, ms = 15000) => { for (let t = 0; t < ms; t += 150) { if (await f()) return true; await sleep(150); } return false; };
const nothing = { status: "done", error: null, screen: [], unread: [], summary: { lines: 0, personal: false }, cover: [] };
/** One tab: its own connection, the same browser storage. */
async function tab(name) {
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: "PUT" })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let n = 0;
  const waiting = {};
  const c = (method, params = {}) => new Promise((r) => { waiting[++n] = r; ws.send(JSON.stringify({ id: n, method, params })); });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) waiting[m.id]?.(m.result ?? m);
    else if (m.method === "Runtime.exceptionThrown") errors.push(name + ": " + m.params.exceptionDetails.exception?.description);
    else if (m.method === "Fetch.requestPaused") {
      const body = m.params.request.url.endsWith("/text/shown") ? { shown: [] } : nothing;
      void c("Fetch.fulfillRequest", { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
    }
  };
  const ev = async (x) => { const r = await c("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true, userGesture: true }); return r.exceptionDetails ? "ERR " + r.exceptionDetails.exception?.description : r.result?.value; };
  for (const d of ["Page", "DOM", "Runtime"]) await c(d + ".enable");
  await c("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: touch ? 2 : 1, mobile: touch });
  if (touch) await c("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await c("Fetch.enable", { patterns: [{ urlPattern: "*/api/images/*/text*", requestStage: "Request" }] });
  const mine = async () => JSON.parse(await ev("JSON.stringify(JSON.parse(localStorage['studio.collages']||'[]').find(c=>location.hash.endsWith(c.key))??null)"));
  const shown = async () => JSON.parse(await ev("JSON.stringify([...document.querySelectorAll('[role=group][aria-label=Shape] button')].findIndex(b=>b.getAttribute('aria-pressed')==='true'))"));
  return { c, ev, mine, shown, shot: async (s) => fs.writeFileSync(`${OUT}/twotabs-${W}-${name}-${s}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64")) };
}
const json = async (path, method = "GET", body) => { const r = await fetch(U + path, { method, ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const at = (l) => (l?.edit.covers ?? []).map((k) => `${k.x.toFixed(2)},${k.y.toFixed(2)}`).join(" ");

const A = await tab("A");
await A.c("Page.navigate", { url: U + "/" });
await sleep(1200);
await until(() => A.ev("!!document.querySelector('input[type=file][multiple]')"));
const doc = await A.c("DOM.getDocument"), q = await A.c("DOM.querySelectorAll", { nodeId: doc.root.nodeId, selector: "input[type=file][multiple]" });
await A.c("DOM.setFileInputFiles", { nodeId: q.nodeIds.at(-1), files: ["laptop.jpg", "headphones.jpg"].map((f) => P + f) });
ok("the collage opens in tab A", await until(() => A.ev("!!document.querySelector('[data-collage]')"), 20000));
const there = async () => (await json(`/api/collages/${(await A.mine()).serverId}`)).body;
const settled = async (t) => { await sleep(300); return until(async () => { const m = await t.mine(); return m?.serverId && !m.unsent && (await there()).revision === m.revision; }, 25000); };
ok("on the server", await settled(A));
await sleep(1500);
const hash = await A.ev("location.hash");
const B = await tab("B");
await B.c("Page.navigate", { url: U + "/" + hash });
ok("the same collage opens in tab B", await until(() => B.ev("!!document.querySelector('[data-collage]')"), 20000));
await sleep(1500);
const first = (await A.mine()).picture.layers[0], id = first.photo.imageId;
const layer = async () => (await there()).state.layers.find((l) => l.photo.imageId === id);
ok("nothing hidden at the start", at(first) === "", at(first));

// The other device hides a part and saves
const cover = { x: 0.3, y: 0.4, width: 0.4, height: 0.2, color: "#14161a", style: "mosaic", line: 0.15 };
const now = await there();
now.state.layers = now.state.layers.map((l) => (l.photo.imageId === id ? { ...l, edit: { ...l.edit, version: 3, covers: [cover] } } : l));
const put = await json(`/api/collages/${now.id}`, "PUT", { state: now.state, base_revision: now.revision, title: now.title });
ok("hidden on the other device", put.status === 200 && at(await layer()) === "0.30,0.40", `${put.status} ${at(await layer())}`);
/** One change in a tab: another shape. Then its save is done. */
const reshape = async (t, what) => {
  const was = JSON.stringify((await t.mine()).picture.output);
  await t.ev("[...document.querySelectorAll('[role=group][aria-label=Shape] button')].find(b=>b.getAttribute('aria-pressed')!=='true')?.click()");
  ok(`${what}: changed`, await until(async () => JSON.stringify((await t.mine()).picture.output) !== was, 5000));
  ok(`${what}: saved`, await settled(t));
};
await reshape(A, "tab A, refused once and met");
ok("still hidden on the server after tab A", at(await layer()) === "0.30,0.40", at(await layer()));
await sleep(800);
await reshape(B, "tab B, open all the time");
ok("STILL hidden on the server after tab B", at(await layer()) === "0.30,0.40", at(await layer()));
await reshape(A, "tab A again");
ok("and after tab A again", at(await layer()) === "0.30,0.40", at(await layer()));
ok("both tabs show the same shape", (await A.shown()) === (await B.shown()), `${await A.shown()} ${await B.shown()}`);
const revs = [(await there()).revision];
await sleep(4000);
revs.push((await there()).revision);
ok("the two tabs don't keep saving over each other", revs[0] === revs[1], revs.join(" -> "));
await A.shot("end");
ok("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
