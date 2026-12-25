// node network.mjs <base url> <WxH...> : uploads and saves on a bad connection; screenshots network-<W>-<step>.png
// Uses cam-1080.png and laptop-gps.png from STANDINS (generated pictures). CDP picks Chrome's port (default 9345).
import fs from "node:fs";
import { spawn } from "node:child_process";
const [U, ...sizes] = process.argv.slice(2), PORT = process.env.CDP || "9345";
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
const OUT = process.env.OUT || (process.env.TMPDIR || "/tmp") + "/checks", P = (process.env.STANDINS || process.env.HOME + "/photo-studio/standins") + "/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const prof = `${OUT}/prof-${PORT}`;
fs.mkdirSync(OUT, { recursive: true });
fs.rmSync(prof, { recursive: true, force: true });
// A browser left there by another run would be driven instead of this one's
if (await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false)) { console.log(`Port ${PORT} is in use: close that Chrome, or set CDP`); process.exit(1); }
const chrome = spawn(process.env.CHROME || "google-chrome", ["--headless=new", "--remote-debugging-port=" + PORT, "--user-data-dir=" + prof, "--no-first-run", "--disable-component-update", "about:blank"], { stdio: "ignore", detached: true });
let failed = 0;
const end = (code) => { try { process.kill(-chrome.pid, "SIGKILL"); } catch { /* gone */ } process.exit(code); };
// Never leaves its Chrome behind, also when a step throws or the run is stopped
process.on("exit", () => { try { process.kill(-chrome.pid, "SIGKILL"); } catch { /* gone */ } });
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => end(1));
process.on("unhandledRejection", (e) => { console.log("ERROR", e?.stack); end(1); });
setTimeout(() => { console.log("TIMEOUT"); end(1); }, +(process.env.LIMIT || 110000));
for (let i = 0; i < 60; i++) { await sleep(250); try { await fetch(`http://127.0.0.1:${PORT}/json/version`); break; } catch { /* starting */ } }

for (const size of sizes) {
  const [W, H] = size.split("x").map(Number), touch = W < 1024;
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: "PUT" })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let n = 0, onPaused;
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
  const until = async (x, ms = 15000) => { for (let t = 0; t < ms; t += 150) { if (await ev(x) === true) return true; await sleep(150); } return false; };
  const says = (s, ms) => until(`document.body.innerText.includes(${JSON.stringify(s)})`, ms);
  const quiet = (s, ms) => until(`!document.body.innerText.includes(${JSON.stringify(s)})`, ms);
  const click = async (s) => ok("button " + s, await until(`(()=>{const b=[...document.querySelectorAll('button,a')].find(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);b?.click();return !!b})()`, 5000));
  const shot = async (s) => fs.writeFileSync(`${OUT}/network-${W}-${s}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
  const net = (offline, up = -1) => c("Network.emulateNetworkConditions", { offline, latency: up > 0 ? 150 : 0, downloadThroughput: -1, uploadThroughput: up });
  // One photo opens its editor, so each step starts and goes on from Home
  const home = async () => { await ev("location.hash='/'"); await until("!!document.querySelector('input[type=file][multiple]')"); };
  const files = async (...names) => {
    await home();
    const doc = await c("DOM.getDocument"), q = await c("DOM.querySelectorAll", { nodeId: doc.root.nodeId, selector: "input[type=file][multiple]" });
    await c("DOM.setFileInputFiles", { nodeId: q.nodeIds[0], files: names.map((f) => (f.startsWith("/") ? f : P + f)) });
    await sleep(400);
    await home();
  };
  const onServer = () => ev("fetch('/api/images').then(r=>r.json()).then(r=>r.images.length)");
  const tiles = () => ev("JSON.parse(localStorage['studio.photos']||'[]').length");
  const uploaded = async (name, count) => {
    const all = await until(`JSON.parse(localStorage['studio.photos']||'[]').length===${count}&&!localStorage['studio.uploads']`, 25000);
    ok(name, all && (await onServer()) === count, `(server ${await onServer()}, page ${await tiles()}, wanted ${count})`);
  };
  for (const d of ["Page", "DOM", "Runtime", "Network"]) await c(d + ".enable");
  await c("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: touch ? 2 : 1, mobile: touch });
  if (touch) await c("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await c("Page.navigate", { url: U + "/" });
  await until("!!document.querySelector('input[type=file][multiple]')");

  // 1. The network goes away in the middle of an upload, and comes back
  const kb = fs.statSync(P + "cam-1080.png").size / 1024;
  await net(false, (kb * 1024) / 4);
  await files("cam-1080.png", "laptop-gps.png");
  await sleep(2000);
  await net(true);
  ok("offline banner", await says("You're offline."));
  ok("the photos wait", await until("document.body.innerText.includes('Waiting')", 6000));
  await shot("offline");
  ok("banner fits", await ev("(()=>{const r=document.querySelector('[role=status]:is(.fixed,.sticky) p')?.getBoundingClientRect();return !!r&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<100})()"));
  await sleep(1500);
  await net(false);
  ok("banner goes by itself", await quiet("You're offline."));
  await uploaded("both arrive, once each", 2);

  // 2. The server takes the photo, but the answer is lost
  await c("Fetch.enable", { patterns: [{ urlPattern: "*/api/upload", requestStage: "Response" }] });
  onPaused = (p) => { onPaused = (q) => c("Fetch.continueRequest", { requestId: q.requestId }); void c("Fetch.failRequest", { requestId: p.requestId, errorReason: "ConnectionReset" }); };
  await files("cam-1080.png");
  await uploaded("a lost answer makes no second copy", 3);

  // 3. Every try fails: one line, one tap
  let tries = 0;
  await c("Fetch.enable", { patterns: [{ urlPattern: "*/api/upload", requestStage: "Request" }] });
  onPaused = (p) => { tries++; void c("Fetch.failRequest", { requestId: p.requestId, errorReason: "ConnectionFailed" }); };
  await files("laptop-gps.png");
  ok("gives up after three tries and says so", (await says("Couldn't upload 1 photo", 25000)) && tries === 3, `(${tries} tries)`);
  await ev("scrollTo(0,0)");
  await shot("failed");
  await c("Fetch.disable");
  await click("Try again");
  await uploaded("Try again sends it", 4);
  ok("the line goes", await quiet("Couldn't upload"));

  // 4. The page is reloaded in the middle of an upload
  await net(false, 20000);
  await files("cam-1080.png", "laptop-gps.png");
  await sleep(1500);
  await net(false);
  await c("Page.reload");
  ok("says what didn't finish", await says("2 photos didn't finish", 8000));
  await shot("reloaded");
  await click("Add them again");
  await uploaded("they are uploaded after all", 6);

  // 5. The same, but the browser didn't keep the files
  await net(false, 20000);
  await files("laptop-gps.png");
  await sleep(1500);
  await ev("new Promise((y,n)=>{const r=indexedDB.open('studio-uploads');r.onsuccess=()=>{const t=r.result.transaction('files','readwrite');t.objectStore('files').clear();t.oncomplete=()=>y(true)};r.onerror=n})");
  await net(false);
  await c("Page.reload");
  ok("says honestly that it's gone", await says("this browser didn't keep it. Choose it again: laptop-gps.png", 8000));
  await shot("lost");
  await click("Close message");
  await quiet("didn't keep it");
  await c("Page.reload");
  await sleep(2500);
  ok("said once", !(await ev("document.body.innerText.includes(\"didn't keep it\")")));

  // 6. An edit while offline
  await ev("(()=>{const p=JSON.parse(localStorage['studio.photos']).find(p=>p.cutoutRevision);location.hash='/photo/'+p.key;window.__id=p.imageId})()");
  const canSave = "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Save'&&!b.disabled)";
  ok("the editor opens after the reloads", await until(canSave));
  await sleep(3500);
  if (await ev("document.body.innerText.includes('Not now')")) await ev("[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Not now'))?.click()");
  ok("nothing said when all is saved", await ev("!document.querySelector('[role=status]:is(.fixed,.sticky) p')"));
  const revision = () => ev("fetch('/api/images/'+window.__id+'/edit').then(r=>r.json()).then(r=>r.revision)");
  // The looks come with the editor, which can take a while on a busy computer
  const look = async (name) => {
    await until(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()===${JSON.stringify(name)}&&b.offsetParent)`, 10000);
    return ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(name)}&&b.offsetParent);b?.click();return b?.textContent.trim()})()`);
  };
  const before = await revision();
  await net(true);
  const chose = await look("Soft shadow");
  ok("not saved yet, while offline", (await says("You're offline. Not saved yet.", 6000)), `(${chose})`);
  await shot("edit-offline");
  ok("the note hides no button", await ev("(()=>{const r=document.querySelector('[role=status].fixed p').getBoundingClientRect();return ![...document.querySelectorAll('button,a')].some(b=>{const q=b.getBoundingClientRect();return b.offsetParent&&q.width&&!b.matches('[aria-label*=photo]')&&q.left<r.right&&q.right>r.left&&q.top<r.bottom&&q.bottom>r.top})})()"));
  await net(false);
  ok("the note goes once it's saved", await quiet("Not saved yet", 15000));
  ok("the edit reached the server", (await revision()) > before, `(${before} → ${await revision()})`);

  // 7. A save that takes long
  await c("Fetch.enable", { patterns: [{ urlPattern: "*/edit", requestStage: "Request" }] });
  onPaused = (p) => void sleep(p.request.method === "PUT" ? 4000 : 0).then(() => c("Fetch.continueRequest", { requestId: p.requestId }));
  await look("Light gray");
  await sleep(1200);
  ok("no word about a quick save", !(await ev("document.body.innerText.includes('Saving…')")));
  ok("a slow one says Saving…", await says("Saving…", 3000));
  await shot("saving");
  ok("and then nothing", await quiet("Saving…", 9000));
  await c("Fetch.disable");

  // 8. Two photos of the same name, as iPhones make them: the first one's try fails once the second has arrived
  const twins = ["cam-1080.png", "laptop-gps.png"].map((f, i) => {
    const dir = `${prof}-twin${i}`;
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(P + f, `${dir}/image.png`);
    return `${dir}/image.png`;
  });
  const already = await tiles();
  let held;
  await c("Fetch.enable", { patterns: [{ urlPattern: "*/api/upload", requestStage: "Request" }] });
  onPaused = (p) => { if (held) void c("Fetch.continueRequest", { requestId: p.requestId }); else held = p.requestId; };
  await files(twins[0]);
  await files(twins[1]);
  for (let t = 0; t < 15000 && (await onServer()) !== already + 1; t += 150) await sleep(150);
  await c("Fetch.failRequest", { requestId: held, errorReason: "ConnectionReset" });
  await uploaded("two photos of the same name both arrive", already + 2);
  const twinIds = await ev("JSON.parse(localStorage['studio.photos']).filter(p=>p.name==='image.png').map(p=>p.imageId)");
  ok("each tile has its own photo", twinIds?.length === 2 && twinIds[0] !== twinIds[1], `(${twinIds})`);
  await c("Fetch.disable");

  // 9. The connection goes while a photo opens: its request fails, or hangs without a word. It opens once that's back
  const last = await ev("JSON.parse(localStorage['studio.photos']).find(p=>p.cutoutRevision).key");
  await c("Network.setCacheDisabled", { cacheDisabled: true });
  for (const [which, how] of [["original", "fails"], ["cutout", "fails"], ["original", "hangs"], ["cutout", "hangs"]]) {
    await home();
    await c("Page.reload");
    await until("!!document.querySelector('input[type=file][multiple]')");
    let cuts = 0;
    await c("Fetch.enable", { patterns: [{ urlPattern: "*size=preview*", requestStage: "Request" }] });
    onPaused = (p) => {
      if (p.request.url.includes("revision=") !== (which === "cutout")) return void c("Fetch.continueRequest", { requestId: p.requestId });
      cuts++;
      if (how === "fails") void c("Fetch.failRequest", { requestId: p.requestId, errorReason: "InternetDisconnected" });
    };
    // Straight to the editor: a photo with its questions still open would show those instead
    await ev(`localStorage['studio.askWhileProcessing']='false';location.hash='/photo/${last}'`);
    for (let t = 0; t < 8000 && !cuts; t += 100) await sleep(100);
    await net(true);
    const offline = await says("You're offline.", 6000);
    // A phone folds several notes into one line
    if (!(await says("Waiting for connection…", 2000))) await ev("[...document.querySelectorAll('button')].find(b=>/^\\d+ notes$/.test(b.textContent.trim()))?.click()");
    ok(`${which} ${how}: says it waits`, cuts > 0 && offline && (await says("Waiting for connection…", 3000)));
    if (how === "fails") await shot("open-" + which);
    // What was held stays held: only a new request can bring the picture
    onPaused = (p) => c("Fetch.continueRequest", { requestId: p.requestId });
    await net(false);
    ok(`${which} ${how}: opens once the connection is back`, (await until(canSave, 12000)) && (await quiet("Waiting for connection…", 3000)));
    await c("Fetch.disable");
  }

  // 10. The browser can't keep anything: its storage is full, or switched off. An edit still reaches the server
  const firstTile = "[...document.querySelectorAll('a[href^=\"#/photo/\"]')][0]";
  const pressed = (name) => `[...document.querySelectorAll('button')].some(b=>b.textContent.trim()===${JSON.stringify(name)}&&b.ariaPressed==='true')`;
  const openFirst = async () => { await until(`!!${firstTile}`); await ev(`${firstTile}.click()`); return until(canSave); };
  // Listing questions still open from before cover the looks. A full storage can't remember they were closed, so they come back
  const closeQuestions = async () => { await sleep(1500); await ev("[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Not now'))?.click()"); };
  for (const [how, source, name] of [
    ["full", "Storage.prototype.setItem=()=>{throw new DOMException('full','QuotaExceededError')}", "Soft shadow"],
    ["off", "Object.defineProperty(window,'localStorage',{get(){throw new DOMException('denied','SecurityError')}})", "Light gray"],
  ]) {
    await home();
    const { identifier } = await c("Page.addScriptToEvaluateOnNewDocument", { source });
    await c("Page.reload");
    await sleep(1500);
    ok(`storage ${how}: a photo opens`, await openFirst());
    await closeQuestions();
    ok(`storage ${how}: another look to choose`, !(await ev(pressed(name))));
    await net(true);
    ok(`storage ${how}: chooses ${name}`, (await look(name)) === name);
    ok(`storage ${how}: says it isn't saved while offline`, await says("Not saved yet", 6000));
    await net(false);
    ok(`storage ${how}: the note goes once it's saved`, await quiet("Not saved yet", 15000));
    await home();
    await c("Page.reload");
    await sleep(1500);
    ok(`storage ${how}: the photo opens again`, await openFirst());
    await closeQuestions();
    ok(`storage ${how}: with its edit`, await until(pressed(name), 5000));
    await shot("storage-" + how);
    await c("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  }
  ok("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
  ws.close();
}
console.log(failed ? `${failed} FAILED` : "all ok");
end(failed ? 1 : 0);
