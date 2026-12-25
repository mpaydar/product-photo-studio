// node burst.mjs <base url> <WxH...>: fast double and triple taps on the shutter, as real touches (tester, camera-5):
// one photo per burst, in the walk and in multi mode; in the walk, the taps after the camera closes land on nothing
import fs from "node:fs"; import { spawn } from "node:child_process";
const [U, ...sizes] = process.argv.slice(2), D = process.env.OUT || (process.env.TMPDIR || "/tmp") + "/checks", sleep = (t) => new Promise((r) => setTimeout(r, t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
fs.mkdirSync(D, { recursive: true }); fs.rmSync(D + "/prof-burst", { recursive: true, force: true });
const CDP = process.env.CDP || "9351";
const ch = spawn(process.env.CHROME || "google-chrome", ["--headless=new", "--remote-debugging-port=" + CDP, "--user-data-dir=" + D + "/prof-burst", "--no-first-run", "--disable-component-update",
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "about:blank"], { stdio: "ignore", detached: true });
const end = (code) => { try { process.kill(-ch.pid, "SIGKILL"); } catch {} process.exit(code); };
process.on("exit", () => { try { process.kill(-ch.pid, "SIGKILL"); } catch {} });
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => end(1));
process.on("uncaughtException", (e) => { console.log("ERROR", e?.stack); end(1); }); process.on("unhandledRejection", (e) => { console.log("ERROR", e?.stack); end(1); });
// 8 minutes a size (a throttled machine is slow: three sizes didn't fit in 8 minutes)
setTimeout(() => { console.log("TIMEOUT"); end(1); }, +(process.env.LIMIT || 480000 * Math.max(1, sizes.length)));
for (let i = 0, v; i < 60 && !v; i++) { await sleep(250); try { v = await (await fetch(`http://127.0.0.1:${CDP}/json/version`)).json(); } catch {} }
const open = async () => {
  const t = await (await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`, { method: "PUT" })).json(); const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let k = 0; const Q = {}, bad = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) Q[m.id]?.(m.result ?? m); else if (m.method == "Runtime.exceptionThrown") bad.push("JS " + m.params.exceptionDetails.exception?.description); else if (m.method == "Runtime.consoleAPICalled" && m.params.type == "error") bad.push("console " + m.params.args.map((a) => a.value ?? a.description).join(" ")); };
  const c = (method, params = {}) => new Promise((r) => { Q[++k] = r; ws.send(JSON.stringify({ id: k, method, params })); });
  const ev = async (x) => { const r = await c("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true, userGesture: true }); return r.exceptionDetails ? "ERR " + r.exceptionDetails.exception?.description : r.result?.value; };
  return { c, ev, bad };
};
const until = async (f, ms = 8000) => { for (let t = 0; t < ms; t += 200) { if (await f()) return true; await sleep(200); } return false; };
const BURSTS = [[2, 0], [3, 0], [2, 40], [3, 40], [2, 120], [3, 120]];
let failed = [];
for (const size of sizes) {
  const [W, H] = size.split("x").map(Number), problems = [];
  const ok = (name, x, more = "") => { if (!x) problems.push(name); console.log(W + "x" + H, x ? "ok  " : "FAIL", name, more); };
  const { c, ev, bad } = await open();
  for (const d of ["Page", "Runtime"]) await c(d + ".enable");
  await c("Page.setInterceptFileChooserDialog", { enabled: true });
  await c("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: true });
  await c("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const images = async () => (await (await fetch(U + "/api/images")).json()).images ?? [];
  const { imagesNow, deleteOwn } = await import("./guard.mjs"), before = await imagesNow(U);
  await c("Page.navigate", { url: U + "/" }); await sleep(400); await ev("localStorage.clear()");
  const centre = (sel) => ev(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(sel)})].filter(b=>b.offsetParent&&!b.disabled).at(-1);if(!b)return null;const r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
  // A real finger: touch down and up at a point (Chrome makes the pointer events and the click from them)
  const tap = async ([x, y]) => {
    await c("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await c("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const burst = async (p, n, gap) => { for (let i = 0; i < n; i++) { if (i && gap) await sleep(gap); await tap(p); } };
  // When the page itself saw each finger come down: the real gaps, which a slow machine can stretch past the ones asked
  await c("Page.addScriptToEvaluateOnNewDocument", { source: "window.__downs=[];addEventListener('pointerdown',()=>window.__downs.push(Math.round(performance.now())),true)" });
  const gaps = () => ev("(()=>{const d=window.__downs||[];window.__downs=[];return JSON.stringify(d.slice(1).map((t,i)=>t-d[i]))})()");
  const live = () => until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&v.videoWidth>0&&!v.paused})()"));
  const SHUTTER = "[role=dialog] button[aria-label^='Take photo']";

  // The walk: an item of one stand-in (a drawn shape, made here), a laptop, on its Underside shot
  const itemId = await ev(`(async()=>{const cv=document.createElement('canvas');cv.width=320;cv.height=240;const g=cv.getContext('2d');g.fillStyle='#ddd';g.fillRect(0,0,320,240);g.fillStyle='#345';g.fillRect(80,60,160,120);
    const blob=await new Promise(r=>cv.toBlob(r,'image/jpeg',0.9));const f=new FormData();f.append('files',new File([blob],'stand-in.jpg',{type:'image/jpeg'}));f.append('one_item','true');
    const up=await (await fetch('/api/upload',{method:'POST',body:f})).json();const id=up.images[0].image_id;const st=await (await fetch('/api/images/'+id+'/status')).json();
    let item=await (await fetch('/api/items/'+st.item_id)).json();
    item=await (await fetch('/api/items/'+item.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({base_revision:item.revision,category:'laptop'})})).json();
    item=await (await fetch('/api/items/'+item.id+'/photos/'+id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({shot_id:'laptop.main-screen-on'})})).json();return item.id})()`);
  ok("an item: " + itemId, typeof itemId === "string" && !itemId.startsWith("ERR"));
  const ofShot = async () => { const m = {}; for (const x of await images()) if (x.item_id === itemId && x.shot_id) m[x.shot_id] = (m[x.shot_id] ?? 0) + 1; return m; };
  for (const [n, gap] of BURSTS) {
    // Underside empty again for each burst (once it has a photo its card offers a retake instead): only our photos
    for (const x of await images()) if (x.item_id === itemId && x.shot_id === "laptop.underside-label" && !before.has(x.image_id)) await fetch(U + "/api/images/" + x.image_id, { method: "DELETE" });
    await sleep(300);
    const was = await ofShot();
    // A page of its own each time: the same address again is only a hash change, and the walk wouldn't load afresh (Arshia)
    await c("Page.navigate", { url: "about:blank" });
    await c("Page.navigate", { url: U + "/?camtest=ok&camtilt=0,0#/item/" + itemId + "/walk?shot=laptop.underside-label" });
    const opener = await until(() => centre("button[aria-label='Take photo: Underside and label']"));
    if (!opener) { ok(`walk ${n}x${gap}: the Underside card`, false); continue; }
    await tap(await centre("button[aria-label='Take photo: Underside and label']"));
    if (!(await live())) { ok(`walk ${n}x${gap}: the camera opens`, false); continue; }
    await sleep(600);
    await ev("window.__downs=[]");
    await burst(await centre(SHUTTER), n, gap);
    await sleep(2500);
    const seen = await gaps();
    const after = await ofShot(), added = Object.fromEntries(Object.entries(after).map(([k, v]) => [k, v - (was[k] ?? 0)]).filter(([, v]) => v));
    const open = await ev("!!document.querySelector('[role=dialog] video')");
    ok(`walk ${n}x${gap}: one photo, on Underside; the camera stays closed`, JSON.stringify(added) === '{"laptop.underside-label":1}' && !open, JSON.stringify({ added, open, gapsMs: JSON.parse(seen) }));
  }

  // Multi mode (Home's camera): one photo per burst, the count going 1 to 6
  await c("Page.navigate", { url: U + "/?camtest=ok&camtilt=0,0#/" }); await sleep(1500);
  const home = await until(() => ev("[...document.querySelectorAll('button')].some(b=>/^Take photos?$/.test(b.textContent.trim())&&b.offsetParent)"));
  if (home) await tap(await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>/^Take photos?$/.test(b.textContent.trim())&&b.offsetParent);const r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`));
  if (home && await live()) {
    await sleep(600);
    const counts = [];
    for (const [n, gap] of BURSTS) {
      await ev("window.__downs=[]");
      await burst(await centre(SHUTTER), n, gap);
      await sleep(1200);
      const seen = await gaps();
      counts.push(Number((await ev("document.querySelector('[role=dialog] [role=status]')?.textContent ?? '0'")).match(/\d+/)?.[0] ?? 0));
      const k = counts.length, more = counts[k - 1] - (counts[k - 2] ?? 0);
      console.log(W + "x" + H, `     multi ${n}x${gap}: +${more}, the page saw the taps ${seen} ms apart${more > 1 ? " (more than one photo)" : ""}`);
    }
    ok("multi: one photo a burst (1 to 6)", JSON.stringify(counts) === "[1,2,3,4,5,6]", JSON.stringify(counts));
  } else ok("multi: the camera opens", false);

  ok("no console errors", !bad.length, bad.slice(0, 3).join(" | "));
  await deleteOwn(U, before);
  await c("Page.close");
  if (problems.length) failed.push(size + ": " + problems.join(", "));
}
console.log(failed.length ? "FAILED " + failed.join(" ; ") : "all ok");
end(failed.length ? 1 : 0);
