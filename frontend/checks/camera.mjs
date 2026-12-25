// node camera.mjs <base url> <WxH...>: the camera in the page (camera-1): Chrome's own fake camera (a moving test
// pattern, no photos of anyone), the guides, the level from a set tilt, one tip at a time, Ready, capture and upload
import fs from "node:fs"; import { spawn } from "node:child_process";
const [U, ...sizes] = process.argv.slice(2), D = process.env.OUT || (process.env.TMPDIR || "/tmp") + "/checks", sleep = (t) => new Promise((r) => setTimeout(r, t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
fs.mkdirSync(D, { recursive: true }); fs.rmSync(D + "/prof-cam", { recursive: true, force: true });
const CDP = process.env.CDP || "9351";
const ch = spawn(process.env.CHROME || "google-chrome", ["--headless=new", "--remote-debugging-port=" + CDP, "--user-data-dir=" + D + "/prof-cam", "--no-first-run", "--disable-component-update",
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "about:blank"], { stdio: "ignore", detached: true });
const end = (code) => { try { process.kill(-ch.pid, "SIGKILL"); } catch {} process.exit(code); };
process.on("exit", () => { try { process.kill(-ch.pid, "SIGKILL"); } catch {} });
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => end(1));
process.on("uncaughtException", (e) => { console.log("ERROR", e?.stack); end(1); }); process.on("unhandledRejection", (e) => { console.log("ERROR", e?.stack); end(1); });
setTimeout(() => { console.log("TIMEOUT"); end(1); }, +(process.env.LIMIT || 480000));
for (let i = 0, v; i < 60 && !v; i++) { await sleep(250); try { v = await (await fetch(`http://127.0.0.1:${CDP}/json/version`)).json(); } catch {} }
const open = async () => {
  const t = await (await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`, { method: "PUT" })).json(); const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let k = 0; const Q = {}, bad = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) Q[m.id]?.(m.result ?? m); else if (m.method == "Runtime.exceptionThrown") bad.push("JS " + m.params.exceptionDetails.exception?.description); else if (m.method == "Runtime.consoleAPICalled" && String(m.params.args[0]?.value ?? "").startsWith("[gum]")) console.log("  page:", m.params.args.map((a) => a.value ?? a.description).join(" ")); else if (m.method == "Runtime.consoleAPICalled" && m.params.type == "error") bad.push("console " + m.params.args.map((a) => a.value ?? a.description).join(" ")); };
  const c = (method, params = {}) => new Promise((r) => { Q[++k] = r; ws.send(JSON.stringify({ id: k, method, params })); });
  const ev = async (x) => { const r = await c("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true, userGesture: true }); return r.exceptionDetails ? "ERR " + r.exceptionDetails.exception?.description : r.result?.value; };
  return { c, ev, bad };
};
const until = async (f, ms = 8000) => { for (let t = 0; t < ms; t += 200) { if (await f()) return true; await sleep(200); } return false; };
let failed = [];
const start = await (await import("./guard.mjs")).imagesNow(U);
for (const size of sizes) {
  const [W, H] = size.split("x").map(Number), touch = W < 1024, problems = [];
  const ok = (name, x, more = "") => { if (!x) problems.push(name); console.log(W, x ? "ok  " : "FAIL", name, more); };
  const { c, ev, bad } = await open();
  for (const d of ["Page", "Runtime"]) await c(d + ".enable");
  // Every camera request that fails says so in this log (Akil: a camera stopped starting once, with nothing recorded)
  await c("Page.addScriptToEvaluateOnNewDocument", { source: `(()=>{const M=MediaDevices.prototype,g=M.getUserMedia;M.getUserMedia=function(...a){const t0=performance.now();return g.apply(this,a).catch(e=>{console.info('[gum] failed after '+Math.round(performance.now()-t0)+' ms:',e&&e.name,e&&e.message,JSON.stringify(a[0]));throw e})}})()` });
  await c("Page.setInterceptFileChooserDialog", { enabled: true }); // a picker opened by a fallback stays shut
  await c("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: touch ? 2 : 1, mobile: touch });
  if (touch) await c("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const tilt = (beta, gamma) => c("DeviceOrientation.setDeviceOrientationOverride", { alpha: 0, beta, gamma });
  await tilt(90, 0);
  const shot = async (s) => fs.writeFileSync(`${D}/camera-${W}x${H}-${s}.png`, Buffer.from((await c("Page.captureScreenshot")).data, "base64"));
  const text = () => ev("document.querySelector('[role=dialog]')?.innerText ?? ''");
  const click = async (s) => { const n = await ev(`(()=>{const b=[...document.querySelectorAll('button')].filter(b=>(b.ariaLabel||b.textContent.trim())===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);b.at(-1)?.click();return b.length})()`); ok("button " + s, n > 0); await sleep(300); };
  // The start screen says "Take photos" before any photo, "Take photo" after
  const openCam = async () => { const n = await ev(`(()=>{const b=[...document.querySelectorAll('button')].filter(b=>/^Take photos?$/.test(b.textContent.trim())&&b.offsetParent);b[0]?.click();return b.length})()`); ok("a Take photo button", n > 0); await sleep(300); };
  // Only this check's own images count, and only they are deleted
  const { imagesNow } = await import("./guard.mjs"), had = await imagesNow(U);
  const images = async () => [...(await imagesNow(U))].filter((id) => !had.has(id)).length;
  // A clean start; stand-in uploads are only the fake camera's pattern
  await c("Page.navigate", { url: U + "/" }); await sleep(400); await ev("localStorage.clear()");
  // The live checks look at the picture; the fake camera's test pattern isn't a product shot, so they're forced ok
  // here and the level is what moves Ready (camtilt not set: the tilt comes from the orientation override)
  await c("Page.navigate", { url: U + "/?camtest=ok#/" }); await sleep(1500);
  ok("Take photos is offered (a camera is there)", await until(() => ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Take photos'&&b.offsetParent)")));
  await openCam();
  // A toast as the app shows them (fixed at the bottom, z-50), put up after the camera and last in the page
  await ev(`(()=>{const t=document.createElement('div');t.id='toast-stand-in';t.className='fixed z-50 inset-x-3 bottom-3 mx-auto max-w-3xl rounded-sheet bg-panel p-5';t.innerHTML='<button style="width:100%;height:96px">New item</button>';document.body.append(t)})()`);
  ok("the camera starts", await until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&v.videoWidth>0&&!v.paused})()")));
  const box = await ev("JSON.stringify((()=>{const d=document.querySelector('[role=dialog]').getBoundingClientRect(),v=document.querySelector('[role=dialog] video').getBoundingClientRect();return{d:[d.width,d.height],v:[Math.round(v.width),Math.round(v.height)]}})())").then(JSON.parse);
  ok(touch ? "full screen on a phone" : "a window on a computer", touch ? box.d[0] === W && box.d[1] === H : box.d[0] < W && box.d[0] >= 900, JSON.stringify(box));
  // Held sideways, the picture still gets most of the height (the shutter moves to the side)
  if (H < 500) ok("sideways: the picture keeps the height", box.v[1] >= H * 0.75, JSON.stringify(box));
  ok("the guides show", await ev("!!document.querySelector('[role=dialog] svg path')"));
  // The guides sit on the picture as shown (the fake camera is 640x480, landscape: bars on a portrait phone)
  const fit = await ev(`JSON.stringify((()=>{const v=document.querySelector('[role=dialog] video'),p=document.querySelector('[data-camera-picture]').getBoundingClientRect(),g=document.querySelector('[data-camera-picture] svg').getBoundingClientRect();return{ratio:v.videoWidth/v.videoHeight,box:p.width/p.height,p:[p.x,p.y,p.width,p.height].map(Math.round),g:[g.x,g.y,g.width,g.height].map(Math.round)}})())`).then(JSON.parse);
  ok("the guides cover the picture, not the bars", Math.abs(fit.ratio - fit.box) < 0.02 && fit.p.join() === fit.g.join(), JSON.stringify(fit));
  // Nothing on the page covers the camera: a toast showing as it opens (as the item's "Added to this item" does)
  const free = () => ev(`(()=>{const b=document.querySelector('[role=dialog] button[aria-label^="Take photo"]').getBoundingClientRect(),e=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return !!e?.closest('button[aria-label^="Take photo"]')})()`);
  ok("the shutter can be tapped", await free());
  const bar = await ev(`JSON.stringify([...document.querySelectorAll('[role=dialog] button')].filter(b=>b.offsetParent&&b.textContent.trim()).map(b=>{const r=b.getBoundingClientRect(),lh=parseFloat(getComputedStyle(b).lineHeight)||20;return[b.textContent.trim(),Math.round(r.height/lh)]}))`).then(JSON.parse);
  ok("no button wraps", bar.every(([, lines]) => lines <= 2), JSON.stringify(bar));
  const clear = await ev(`(()=>{const p=document.querySelector('[data-camera-picture]').getBoundingClientRect(),l=[...document.querySelectorAll('[role=dialog] p')].find(x=>/Angle/.test(x.textContent));if(!l)return 'no readout';const r=l.getBoundingClientRect();return r.bottom<=p.top||r.top>=p.bottom||r.right<=p.left||r.left>=p.right?'clear':'over the picture'})()`);
  ok("the level's numbers sit clear of the picture", clear === "clear", clear);
  ok("the level and angle show", await until(() => text().then((t) => /Level 0° · Angle 0°/.test(t))), await text());
  ok("level: Ready", await until(() => ev("!!document.querySelector('button[aria-label=\"Take photo, ready\"]')"), 3000));
  await shot("1-level");
  await tilt(80, 89.9); // turned 10° clockwise (Chrome takes gamma below 90 only)
  ok("turned: one tip, to level it", await until(() => text().then((t) => t.includes("Turn the phone left to level it"))), await text());
  ok("turned: the arrow says which way", (await text()).includes("↺"));
  ok("and not Ready", await until(() => ev("!document.querySelector('button[aria-label=\"Take photo, ready\"]')"), 3000));
  await shot("2-turned");
  // Looking down: the bubble goes to the raised side, on both axes. Any angle of the phone in the table's plane is fine
  const bubble = () => ev("(()=>{const m=[...document.querySelectorAll('[role=dialog] [data-bubble]')][0];if(!m)return null;const t=new DOMMatrix(getComputedStyle(m).transform);return JSON.stringify([Math.round(t.e),Math.round(t.f)])})()");
  for (const [name, b, g, want] of [["flat", 0, 0, "[0,0]"], ["top raised", 10, 0, "[0,-40]"], ["top lowered", -10, 0, "[0,40]"], ["left raised", 0, 10, "[-40,0]"], ["right raised", 0, -10, "[40,0]"]]) {
    await tilt(b, g);
    ok("bubble: " + name, await until(async () => (await bubble()) === want, 3000), String(await bubble()));
    if (name === "top raised") {
      // From the start page the angle follows how the phone is held: 10° off straight down is not Ready
      ok("off straight down: a tip, not Ready", await until(async () => (await text()).includes("Hold the phone flat") && !(await ev("!!document.querySelector('button[aria-label=\"Take photo, ready\"]')")), 3000), await text());
      await shot("2b-bubble");
    }
  }
  // On its side with the screen turned along: level, not 180
  if (touch) {
    const turned = (angle) => c("Emulation.setDeviceMetricsOverride", { width: angle ? H : W, height: angle ? W : H, deviceScaleFactor: 2, mobile: true, screenOrientation: angle ? { type: "landscapePrimary", angle } : { type: "portraitPrimary", angle: 0 } });
    await turned(90); await tilt(0, -89.9);
    ok("on its side: level", await until(() => text().then((t) => /Level 0° · Angle 0°/.test(t)), 3000), await text());
    await shot("2c-side");
    await turned(0);
  }
  await tilt(80, 89.9); await sleep(300);
  // The camera's Pick a photo opens the library: no capture on the input it opens
  const picked = await ev(`(()=>{let got;const o=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){got=this;};[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.trim()==='Pick a photo')?.click();HTMLInputElement.prototype.click=o;return got?JSON.stringify({capture:got.getAttribute('capture'),type:got.type}):''})()`);
  ok("Pick a photo opens the library (no capture)", picked && JSON.parse(picked).capture === null, picked);
  // Capture never waits for Ready (the hold waits for the level only: level again, and at once, before Ready)
  await tilt(90, 0); await sleep(250);
  ok("level, Ready or not: the shutter works", await ev("(()=>{const b=document.querySelector('[role=dialog] button[aria-label^=\"Take photo\"]:not([disabled])');b?.click();return !!b})()"), await text());
  ok("1 photo taken", await until(() => text().then((t) => t.includes("1 photo"))), await text());
  await tilt(90, 0); await sleep(600);
  if (touch) await click("Take photo, ready");
  else { // a computer: the Space key takes it
    ok("Ready shows by the shutter", await until(() => text().then((t) => t.includes("Ready")), 3000));
    await c("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 }); await c("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 }); await sleep(400);
  }
  ok("2 photos taken", await until(() => text().then((t) => t.includes("2 photos"))));
  ok("both uploaded", await until(async () => (await images()) === 2, 30000), String(await images()));
  const names = await ev("JSON.stringify(JSON.parse(localStorage['studio.photos']||'[]').map(p=>p.name??p.fileName))").catch(() => "");
  await click("Close camera");
  await ev("document.getElementById('toast-stand-in')?.remove()");
  ok("closed, back on the start screen", await until(() => ev("!document.querySelector('[role=dialog]') && location.hash.replace('#','').replace('/','')===''")), await ev("location.hash"));
  // The test flag: one forced tip, and the tilt it gives
  await c("Page.navigate", { url: U + "/?camtest=glare&camtilt=0,0#/" }); await sleep(1500);
  await openCam();
  await until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&v.videoWidth>0})()"));
  ok("camtest=glare: its tip", await until(() => text().then((t) => t.includes("Glare on the item"))), await text());
  ok("glare is a quiet hint: still Ready", await until(() => ev("!!document.querySelector('button[aria-label=\"Take photo, ready\"]')"), 3000));
  // Where the quiet hint sits: a phone held upright, a strip of its own above the picture; never over the item
  const tipBox = () => ev("(()=>{const t=document.querySelector('[role=dialog] .cam-tip'),p=document.querySelector('[data-camera-picture]');if(!t||!p)return null;const a=t.getBoundingClientRect(),b=p.getBoundingClientRect();return {inside:a.bottom>b.top+1&&a.top<b.bottom-1,lines:Math.round(a.height/parseFloat(getComputedStyle(t).lineHeight))}})()");
  const tb = await tipBox();
  if (W < 640 || (W < 1024 && H >= 500)) ok("upright phone: the quiet hint above the picture, not on it", tb && !tb.inside, JSON.stringify(tb));
  ok("quiet hint: one line", tb && tb.lines <= 1, JSON.stringify(tb));
  await shot("3-glare");
  // Unchanged for 3 s, it fades; Ready stays
  ok("quiet hint fades after 3 s unchanged", await until(() => ev("!document.querySelector('[role=dialog] .cam-tip')"), 5000));
  ok("…and still Ready", await ev("!!document.querySelector('button[aria-label=\"Take photo, ready\"]')"));
  await click("Close camera");
  // The gyroscope says shaking: the loud Hold still, Ready held back, the shutter still works
  await c("Page.navigate", { url: U + "/?camtest=ok&camtilt=0,0&camshake=1#/" }); await sleep(1500);
  await openCam();
  ok("camshake: Hold still", await until(() => text().then((t) => t.includes("Hold still"))), await text());
  ok("shaking: not Ready, the shutter still works", await until(() => ev("(()=>{const b=document.querySelector('[role=dialog] button[aria-label^=\"Take photo\"]');return b&&!b.disabled&&b.ariaLabel==='Take photo'})()"), 3000));
  await click("Close camera");
  // Blur is loud and holds back Ready
  await c("Page.navigate", { url: U + "/?camtest=blur&camtilt=0,0#/" }); await sleep(1500);
  await openCam();
  ok("camtest=blur: the loud tip", await until(() => text().then((t) => t.includes("Hold still"))), await text());
  ok("blur: not Ready, the shutter still works", await until(() => ev("(()=>{const b=document.querySelector('[role=dialog] button[aria-label^=\"Take photo\"]');return b&&!b.disabled&&b.ariaLabel==='Take photo'})()"), 3000));
  await click("Close camera");
  // The live checks on the real frames: they run, say at most one tip, and never stop a photo
  await c("Page.navigate", { url: U + "/#/" }); await sleep(1500);
  await openCam();
  await until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&v.videoWidth>0})()"));
  await sleep(1500);
  const tips = await ev("[...document.querySelectorAll('[role=dialog] .cam-tip')].length");
  ok("live checks: at most one tip", tips <= 1, String(tips));
  await click("Close camera");
  const fresh = async (script) => { const id = (await c("Page.addScriptToEvaluateOnNewDocument", { source: script })).identifier; await c("Page.navigate", { url: U + "/#/" }); await c("Page.reload"); await sleep(1500); return id; }; // a new page, so the script runs
  // Real phones (camera-5). A double tap saves one photo; a photo the browser can't save says so
  const live = () => until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video'),b=document.querySelector('[role=dialog] button[aria-label^=\"Take photo\"]');return !!v&&v.videoWidth>0&&!v.paused&&!!b&&!b.disabled})()"));
  const streamId = () => ev("document.querySelector('[role=dialog] video')?.srcObject?.id ?? ''");
  await c("Page.navigate", { url: U + "/?camtest=ok&camtilt=0,0&camcaps=1#/" }); await sleep(1500);
  await openCam();
  ok("phone: the camera starts", await live());
  // camcaps: what the camera lets the page control (Chrome's fake camera: little or nothing)
  ok("camcaps: the readout", await until(() => ev("document.querySelector('[data-camera-caps]')?.textContent.includes('camera controls:')")), await ev("document.querySelector('[data-camera-caps]')?.textContent ?? ''"));
  console.log(W, "caps", JSON.stringify(await ev("document.querySelector('[data-camera-caps]')?.textContent ?? ''")));
  await ev("(()=>{const b=document.querySelector('[role=dialog] button[aria-label^=\"Take photo\"]');b.click();b.click()})()");
  ok("double tap: one photo", await until(() => text().then((t) => t.includes("1 photo"))), await text());
  await sleep(800);
  ok("…and only one", !(await text()).includes("2 photos"), await text());
  await ev("window.__toBlob=HTMLCanvasElement.prototype.toBlob;HTMLCanvasElement.prototype.toBlob=function(cb){setTimeout(()=>cb(null))}");
  await click("Take photo, ready");
  ok("photo not saved: the loud tip", await until(() => text().then((t) => t.includes("Couldn't save that photo"))), await text());
  ok("…and no photo counted", (await text()).includes("1 photo") && !(await text()).includes("2 photos"), await text());
  await ev("HTMLCanvasElement.prototype.toBlob=window.__toBlob");
  ok("the shutter works again after", await live());
  // The phone takes the camera away for a while (a call): paused, no shutter; then back
  await ev("document.querySelector('[role=dialog] video').srcObject.getVideoTracks()[0].dispatchEvent(new Event('mute'))");
  ok("muted: Camera paused, the shutter off", await until(() => ev("document.querySelector('[role=dialog] button[aria-label^=\"Take photo\"]').disabled").then(async (d) => d && (await text()).includes("Camera paused"))), await text());
  await ev("document.querySelector('[role=dialog] video').srcObject.getVideoTracks()[0].dispatchEvent(new Event('unmute'))");
  ok("unmuted: live again", await live());
  // The camera ends under us (iOS: another app took it): it starts afresh
  let was = await streamId();
  await ev("(()=>{const t=document.querySelector('[role=dialog] video').srcObject.getVideoTracks()[0];t.stop();t.dispatchEvent(new Event('ended'))})()");
  ok("ended: the camera starts again", await until(async () => (await streamId()) !== was && (await live())), await streamId());
  // Ended while the page is hidden (the screen locked): it waits, then starts when the page shows again
  const hide = (h) => ev(`(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>${h}});Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'${h ? "hidden" : "visible"}'});document.dispatchEvent(new Event('visibilitychange'))})()`);
  was = await streamId();
  await hide(true);
  await ev("(()=>{const t=document.querySelector('[role=dialog] video').srcObject.getVideoTracks()[0];t.stop();t.dispatchEvent(new Event('ended'))})()");
  await sleep(800);
  ok("hidden: no restart while hidden", (await streamId()) === was);
  await hide(false);
  ok("shown again: the camera starts again", await until(async () => (await streamId()) !== was && (await live())), await streamId());
  await ev("delete document.hidden; delete document.visibilityState");
  // The gyroscope's shake clears when its readings stop
  // The save tip goes after a few seconds (until then it wins over every other tip)
  ok("the save tip goes by itself", await until(() => text().then((t) => !t.includes("Couldn't save")), 6000), await text());
  // Readings sent from the page; Hold still looked for while they still come (no round trip in between)
  const shook = await ev(`new Promise((r)=>{const e=()=>new DeviceMotionEvent('devicemotion',{rotationRate:{alpha:40,beta:0,gamma:0},interval:16});const i=setInterval(()=>window.dispatchEvent(e()),16);const t0=performance.now();const j=setInterval(()=>{const seen=(document.querySelector('[role=dialog]')?.innerText??'').includes('Hold still');if(seen||performance.now()-t0>2000){clearInterval(i);clearInterval(j);r(JSON.stringify({seen,rate:e().rotationRate?.alpha??null}))}},50)})`);
  ok("shaking: Hold still", JSON.parse(shook).seen, shook);
  ok("readings stop: Hold still goes", await until(() => text().then((t) => !t.includes("Hold still")), 2000), await text());
  await click("Close camera");
  // Pro controls (6b), on a camera that reports them as Chrome on Android does (a stand-in: the track's controls are
  // stubbed, the picture is still the fake camera's): continuous focus, tap, drag, lock, unlock, and the main lens
  const android = `(()=>{const P=MediaStreamTrack.prototype;window.__applied=[];window.__gum=[];
    const caps={focusMode:["manual","single-shot","continuous"],exposureMode:["manual","continuous"],exposureCompensation:{min:-2,max:2,step:0.5},focusDistance:{min:0.1,max:10,step:0.01}};
    const set={focusMode:"single-shot",exposureMode:"continuous",exposureCompensation:0,focusDistance:0.5};
    const gc=P.getCapabilities,gs=P.getSettings;
    P.getCapabilities=function(){return {...gc.call(this),...(this.kind==="video"?caps:{})}};
    P.getSettings=function(){return {...gs.call(this),...(this.kind==="video"?set:{})}};
    P.applyConstraints=function(c){const a=(c&&c.advanced&&c.advanced[0])||{};window.__applied.push(a);Object.assign(set,a);return Promise.resolve()};
    const md=navigator.mediaDevices,sc=md.getSupportedConstraints.bind(md),gum=md.getUserMedia.bind(md);
    md.getSupportedConstraints=()=>({...sc(),focusMode:true,exposureMode:true,exposureCompensation:true,focusDistance:true,pointsOfInterest:true});
    md.enumerateDevices=()=>Promise.resolve([{deviceId:"ultra",label:"Back Ultra Wide Camera",kind:"videoinput",groupId:"g"},{deviceId:"main",label:"Back Camera",kind:"videoinput",groupId:"g"}]);
    md.getUserMedia=(c)=>{window.__gum.push(JSON.stringify(c.video));const v={...c.video};delete v.deviceId;return gum({...c,video:v})};
  })()`;
  const ptr = (type, fx, fy) => ev(`(()=>{const el=document.querySelector('[data-camera-picture]'),r=el.getBoundingClientRect();el.dispatchEvent(new PointerEvent('${type}',{bubbles:true,cancelable:true,pointerId:7,isPrimary:true,pointerType:'touch',button:0,clientX:r.left+r.width*${fx},clientY:r.top+r.height*${fy}}));return 1})()`);
  const applied = () => ev("JSON.stringify(window.__applied)").then(JSON.parse);
  let pd = await fresh(android);
  await c("Page.navigate", { url: U + "/?camtest=ok&camtilt=0,0#/" }); await sleep(1500);
  await openCam();
  ok("controls: live", await live());
  ok("lens: the main back lens pinned", await until(() => ev("window.__gum.some(g=>g.includes('\"exact\":\"main\"'))")), await ev("JSON.stringify(window.__gum)"));
  ok("lens: live on it", await live());
  ok("focus: set to continuous", await until(() => applied().then((a) => a.some((x) => x.focusMode === "continuous" && !x.pointsOfInterest))), JSON.stringify(await applied()));
  let before = (await applied()).length;
  await ptr("pointerdown", 0.25, 0.5); await sleep(80); await ptr("pointerup", 0.25, 0.5);
  ok("tap: focus and expose at the point", await until(() => applied().then((a) => a.slice(before).some((x) => x.pointsOfInterest?.[0]?.x === 0.25 && x.pointsOfInterest?.[0]?.y === 0.5 && x.focusMode === "single-shot"))), JSON.stringify((await applied()).slice(before)));
  ok("tap: the square, with the exposure", await until(() => ev("document.querySelector('[data-camera-point]')?.textContent.includes('☀ 0')")));
  // A drag up a quarter of the picture after the tap: +1 EV
  await ptr("pointerdown", 0.25, 0.5);
  for (const f of [0.45, 0.4, 0.35, 0.3, 0.25]) { await ptr("pointermove", 0.25, f); await sleep(30); }
  await ptr("pointerup", 0.25, 0.25);
  ok("drag after a tap: exposure +1", await until(() => applied().then((a) => a.some((x) => x.exposureCompensation === 1))), JSON.stringify((await applied()).slice(before)));
  ok("…shown by the square", (await ev("document.querySelector('[data-camera-point]')?.textContent ?? ''")).includes("+1.0"));
  // The point gone (3 s), a swipe changes nothing
  await sleep(3400);
  before = (await applied()).length;
  await ptr("pointerdown", 0.5, 0.7);
  for (const f of [0.65, 0.55, 0.45, 0.35]) { await ptr("pointermove", 0.5, f); await sleep(30); }
  await ptr("pointerup", 0.5, 0.35); await sleep(400);
  ok("a swipe with no point set: nothing", (await applied()).slice(before).length === 0, JSON.stringify((await applied()).slice(before)));
  // A long press: AE/AF lock at the camera's current values; a tap unlocks
  await ptr("pointerdown", 0.6, 0.4); await sleep(900); await ptr("pointerup", 0.6, 0.4);
  ok("long press: AE/AF lock", await until(() => text().then((t) => t.includes("AE/AF lock"))), await text());
  ok("…held at the current focus and exposure", (await applied()).some((x) => x.focusMode === "manual" && x.focusDistance === 0.5) && (await applied()).some((x) => x.exposureMode === "manual"), JSON.stringify((await applied()).slice(-3)));
  await ptr("pointerdown", 0.5, 0.5); await sleep(80); await ptr("pointerup", 0.5, 0.5);
  ok("tap: unlocked", await until(() => text().then((t) => !t.includes("AE/AF lock"))), await text());
  ok("…the camera finds them again", await until(() => applied().then((a) => { const t = a.slice(-4); return t.some((x) => x.focusMode === "continuous") && t.some((x) => x.exposureMode === "continuous"); })), JSON.stringify((await applied()).slice(-4)));
  ok("the shutter still works", await live());
  await click("Close camera");
  await c("Page.removeScriptToEvaluateOnNewDocument", { identifier: pd });
  // A camera that can't be pointed (as an iPhone): the tap shows the square, and a phone gets the link to its own camera.
  // Chrome's fake camera says it can focus on a point now, so it's told it can't, as an iPhone's browser does
  const { identifier: nofocus } = await c("Page.addScriptToEvaluateOnNewDocument", { source: `(()=>{const T=MediaStreamTrack.prototype,g=T.getCapabilities;T.getCapabilities=function(){const c={...g.call(this)};for(const k of ['focusMode','focusDistance','pointsOfInterest','exposureMode','exposureCompensation','exposureTime','iso'])delete c[k];return c};
    const s=MediaDevices.prototype.getSupportedConstraints;MediaDevices.prototype.getSupportedConstraints=function(){const c={...s.call(this)};delete c.pointsOfInterest;delete c.focusMode;return c}})()` });
  await c("Page.navigate", { url: U + "/?camtest=ok&camtilt=0,0#/" }); await c("Page.reload"); await sleep(1500);
  await openCam();
  await live();
  await ptr("pointerdown", 0.5, 0.5); await sleep(80); await ptr("pointerup", 0.5, 0.5);
  ok("no live focus: the square still shows", await until(() => ev("!!document.querySelector('[data-camera-point]')")));
  if (touch) {
    ok("no live focus, a phone: the link to its own camera", await until(() => text().then((t) => t.includes("Focus on a part?"))), await text());
    await ev("[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.startsWith('Focus on a part?'))?.click()"); await sleep(300);
    ok("…its 3-line guide", (await text()).includes("Press and hold to lock focus and exposure"), await text());
    await shot("5-guide");
    await click("Back to this camera");
    ok("…and back", !(await text()).includes("Press and hold to lock"));
  } else ok("a computer: no link", !(await text()).includes("Focus on a part?"));
  await click("Close camera");
  await c("Page.removeScriptToEvaluateOnNewDocument", { identifier: nofocus });
  // A camera stopped without an "ended" event (track.stop()): the picture freezes, and the camera starts again by itself
  await c("Page.navigate", { url: U + "/?camtest=ok&camtilt=0,0#/" }); await sleep(1500);
  await openCam();
  await live();
  await ev("window.__was=document.querySelector('[role=dialog] video').srcObject;window.__was.getVideoTracks()[0].stop()");
  ok("stopped silently: the camera starts again", await until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&!!v.srcObject&&v.srcObject!==window.__was&&v.srcObject.getVideoTracks()[0]?.readyState==='live'})()"), 8000), await text());
  await click("Close camera");
  // While the camera starts (or the browser asks), Pick a photo after a second, not 8
  const { identifier: hang } = await c("Page.addScriptToEvaluateOnNewDocument", { source: "MediaDevices.prototype.getUserMedia=function(){return new Promise(()=>{})}" });
  await c("Page.navigate", { url: U + "/?camtest=ok#/" }); await c("Page.reload"); await sleep(1500);
  await openCam();
  ok("starting: Pick a photo within 2 s", await until(() => text().then((t) => t.includes("Starting the camera") && t.includes("Pick a photo")), 2000), await text());
  await click("Close camera");
  await c("Page.removeScriptToEvaluateOnNewDocument", { identifier: hang });
  // The shutter holds by default (the user's choice): tilted, it waits and says why; "Take it anyway" after ~3 s
  const shutterOn = "document.querySelector('[role=dialog] button[aria-label^=\"Take photo\"]')";
  await c("Page.navigate", { url: U + "/?camtest=ok&camtilt=0,10#/" }); await sleep(1500);
  await openCam();
  await until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&v.videoWidth>0})()"));
  const t0 = Date.now();
  ok("hold, tilted: the shutter waits, dimmed", await until(() => ev(shutterOn + "?.disabled === true")), await text());
  ok("…saying why", await until(() => ev("document.querySelector('[data-camera-word]')?.textContent === 'Level the phone'") ), await ev(shutterOn + "?.ariaLabel"));
  ok("…not Take it anyway at once", !(await text()).includes("Take it anyway"), await text());
  const appeared = await until(() => text().then((t) => t.includes("Take it anyway")), 5000), after = Date.now() - t0;
  ok("…then Take it anyway, after about 3 s", appeared && after >= 2500 && after <= 5500, String(after) + " ms");
  await click("Take it anyway");
  ok("…which takes it", await until(() => text().then((t) => t.includes("1 photo"))), await text());
  // Many photos: once taken anyway, the shutter doesn't wait again until the camera closes; the tip stays
  await sleep(500);
  ok("multi, once taken anyway: tilted, the shutter works at once", await until(() => ev(shutterOn + "?.disabled === false"), 1500) && !(await text()).includes("Take it anyway"), await text());
  ok("…and the tip stays", (await text()).includes("to level it"), await text());
  // A second photo, then closed: with two or more, Home stays and offers "Take photo" (one alone opens its page)
  await ev(shutterOn + "?.click()");
  ok("…a second photo, not held", await until(() => text().then((t) => t.includes("2 photos"))), await text());
  await click("Close camera");
  // Opened again in the same page, through Home's own button: it waits again
  ok("Home after photos offers Take photo", await until(() => ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Take photo'&&b.offsetParent)")), await ev("document.body.innerText.slice(0,300)"));
  await openCam();
  await until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&v.videoWidth>0})()"));
  ok("opened again: it waits again", await until(() => ev(shutterOn + "?.disabled === true")), await text());
  await click("Close camera");
  await c("Page.navigate", { url: U + "/?camtest=ok&camtilt=0,0#/" }); await sleep(1500);
  await openCam();
  await until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&v.videoWidth>0&&!v.paused})()"));
  ok("hold, level: the shutter works at once", await ev(shutterOn + "?.disabled === false"), await text());
  ok("…and Ready", await until(() => ev("!!document.querySelector('button[aria-label=\"Take photo, ready\"]:not([disabled])')")));
  await click("Close camera");
  // A blind round never holds: round 1 mustn't give itself away
  await c("Page.navigate", { url: U + "/?camtest=ok&camtilt=0,10&camblind=1#/" }); await sleep(1500);
  await openCam();
  await until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&v.videoWidth>0&&!v.paused})()"));
  await sleep(500);
  ok("blind, tilted: never held", await ev(shutterOn + "?.disabled === false") && !(await text()).includes("Level the phone"), await text());
  await click("Close camera");
  await c("Page.navigate", { url: U + "/?camtest=ok&camtilt=0,10&camshutter=tip#/" }); await sleep(1500);
  await openCam();
  await until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&v.videoWidth>0&&!v.paused})()"));
  ok("tip (a switch now): tilted, the shutter works", await until(() => ev(shutterOn + "?.disabled === false")), await text());
  await click("Close camera");
  await c("Page.navigate", { url: U + "/?camtest=ok&camtilt=0,10&camshutter=off#/" }); await sleep(1500);
  await openCam();
  ok("off: no level tip, Ready even tilted", await until(() => ev("!!document.querySelector('button[aria-label=\"Take photo, ready\"]')")) && !(await text()).includes("to level it"), await text());
  await click("Close camera");
  // A blind round (the user's phone test): nothing shown, but each photo's name says what would have been
  await c("Page.navigate", { url: U + "/?camtest=blur&camtilt=0,0&camblind=1#/" }); await sleep(1500);
  await openCam();
  await until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&v.videoWidth>0&&!v.paused})()"));
  await sleep(800);
  ok("blind: no tip shown", !(await text()).includes("Hold still") && !(await ev("!!document.querySelector('[role=dialog] .cam-tip')")), await text());
  ok("blind: no level readout", !(await text()).includes("Angle"), await text());
  ok("blind: no guides (grid, corners, horizon) and no Show the level", !(await ev("!!document.querySelector('[data-camera-picture] svg')")) && !(await text()).includes("Show the level"), await text());
  await ev("window.__names=[];const F=window.File;window.File=class extends F{constructor(b,n,o){super(b,n,o);window.__names.push(n)}}");
  await click("Take photo");
  ok("blind: the photo's name says blur", await until(() => ev("window.__names.some(n=>/^camera-.*-r1-blur\\.jpg$/.test(n))")), await ev("JSON.stringify(window.__names)"));
  await click("Close camera");
  await c("Page.navigate", { url: U + "/?camtest=ok&camtilt=0,0&camblind=1#/" }); await sleep(1500);
  await openCam();
  await until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&v.videoWidth>0&&!v.paused})()"));
  await sleep(800);
  ok("blind, all right: no Ready shown", !(await ev("!!document.querySelector('button[aria-label=\"Take photo, ready\"]')")) && !(await text()).includes("Ready"), await text());
  await ev("window.__names=[];const F=window.File;window.File=class extends F{constructor(b,n,o){super(b,n,o);window.__names.push(n)}}");
  await click("Take photo");
  ok("blind: the photo's name says ready", await until(() => ev("window.__names.some(n=>/^camera-.*-r1-ready\\.jpg$/.test(n))")), await ev("JSON.stringify(window.__names)"));
  await click("Close camera");
  // The log: both photos, on the phone only, shown with ?camblindlog=1
  const log = await ev("JSON.parse(localStorage['studio.camblind']||'[]').map(e=>e.name.replace(/^camera-.*?-r(?=\\d)/,'r')+':'+e.ready+':'+e.tips.join(','))");
  ok("blind: the log has both photos", Array.isArray(log) && log.length === 2 && log[0].startsWith("r1-blur.jpg:false:blur") && log[1] === "r1-ready.jpg:true:", JSON.stringify(log));
  await c("Page.navigate", { url: U + "/?camtest=ok&camtilt=0,0&camblindlog=1#/" }); await sleep(1500);
  await openCam();
  ok("blind log: shown to copy", await until(() => ev("(document.querySelector('[data-camera-caps]')?.textContent??'').startsWith('camera log: 2 photos')")), await text());
  await click("Close camera");
  // Blind with real motion readings (not camtilt): tilted, then shaking, then motion refused. Nothing of the level,
  // the shake or the motion note may show
  const quiet = async (what) => {
    const t = await text();
    const shown = await ev("JSON.stringify({svg:!!document.querySelector('[data-camera-picture] svg'),bubble:!!document.querySelector('[data-bubble]'),held:!!document.querySelector('[role=dialog] button[aria-label^=\"Take photo\"]')?.disabled})");
    const s = JSON.parse(shown);
    ok("blind, " + what + ": nothing of the level, shake or motion shows", !/Level|Angle|↺|↻|↑|↓|No level|Hold still|Hold it flat|Aim /.test(t) && !s.svg && !s.bubble && !s.held, t.replace(/\n/g, " | ") + " " + shown);
  };
  await c("Page.navigate", { url: U + "/?camtest=ok&camblind=1#/" }); await sleep(1500);
  await tilt(70, 20); // aimed 20° low, turned
  await openCam();
  await live(); await sleep(1200);
  await quiet("tilted");
  await ev("(()=>{const e=()=>new DeviceMotionEvent('devicemotion',{rotationRate:{alpha:60,beta:20,gamma:0},interval:16});window.__shake=setInterval(()=>window.dispatchEvent(e()),16)})()");
  await sleep(1500);
  await quiet("shaking");
  await ev("clearInterval(window.__shake)");
  await click("Close camera");
  await tilt(90, 0);
  if (touch) {
    // An iPhone that was refused motion: no readings, and its ask says no
    const { identifier: refuse } = await c("Page.addScriptToEvaluateOnNewDocument", { source: "window.__asks=0;for(const E of [DeviceOrientationEvent,DeviceMotionEvent])E.requestPermission=()=>{window.__asks++;return Promise.resolve('denied')}" });
    await c("DeviceOrientation.clearDeviceOrientationOverride");
    await c("Page.navigate", { url: U + "/?camtest=ok&camblind=1#/" }); await c("Page.reload"); await sleep(1500);
    await openCam();
    ok("blind: motion asked in the tap that opened the camera", await until(() => ev("window.__asks >= 2"), 2000), String(await ev("window.__asks")));
    await live(); await sleep(1500);
    await quiet("motion refused");
    await c("Page.removeScriptToEvaluateOnNewDocument", { identifier: refuse });
    await click("Close camera");
    await tilt(90, 0);
  }
  // ?camlog=1: everything shown, the hold too, and the photo in the log as "shown"
  await c("Page.navigate", { url: U + "/?camtest=ok&camtilt=0,10&camlog=1#/" }); await sleep(1500);
  await openCam();
  // The picture only: live() waits for a working shutter, and the hold keeps it dimmed until Take it anyway
  await until(() => ev("(()=>{const v=document.querySelector('[role=dialog] video');return !!v&&v.videoWidth>0&&!v.paused})()"));
  ok("camlog: the hold shows as usual", await until(() => ev("document.querySelector('[data-camera-word]')?.textContent === 'Level the phone'")), await text());
  ok("camlog: Take it anyway", await until(() => text().then((t) => t.includes("Take it anyway")), 5000), await text());
  await click("Take it anyway");
  ok("camlog: kept in the log, as shown, with the tilt", await until(() => ev("JSON.parse(localStorage['studio.camblind']||'[]').some(e=>e.round===0&&e.roll===10&&!e.ready)")), await ev("localStorage['studio.camblind']"));
  await click("Close camera");
  // A camera that never answers, and a picture the browser won't play until a tap
  const wl = "window.__wl=[];if(navigator.wakeLock)navigator.wakeLock.request=()=>{const s={released:false,release(){s.released=true;return Promise.resolve()}};window.__wl.push(s);return Promise.resolve(s)};";
  let jd = await fresh(wl + "navigator.mediaDevices.getUserMedia=()=>new Promise(()=>{})");
  await openCam();
  ok("no answer: still starting at first", (await text()).includes("Starting the camera"), await text());
  ok("no answer: after 8 s, the other ways in and Try again", await until(() => text().then((t) => t.includes("hasn't started") && t.includes("Use your phone's camera or a photo") && t.includes("Try again")), 12000), await text());
  await click("Close camera");
  await c("Page.removeScriptToEvaluateOnNewDocument", { identifier: jd });
  jd = await fresh(wl + "(()=>{const p=HTMLMediaElement.prototype.play;let n=0;HTMLMediaElement.prototype.play=function(){return n++?p.call(this):Promise.reject(new DOMException('no','NotAllowedError'))}})()");
  await openCam();
  ok("play refused: Start the camera", await until(() => text().then((t) => t.includes("Start the camera"))), await text());
  await click("Start the camera");
  ok("tapped: live", await live());
  // The screen kept on while the camera is open, let go when it closes (only where the browser has a wake lock)
  if (await ev("!!navigator.wakeLock")) {
    ok("live: the screen is kept on", await until(() => ev("window.__wl.length>0&&window.__wl.some(s=>!s.released)"), 3000), await ev("JSON.stringify(window.__wl)"));
    await click("Close camera");
    ok("closed: the screen is let go", await until(() => ev("window.__wl.every(s=>s.released)"), 3000), await ev("JSON.stringify(window.__wl)"));
  } else await click("Close camera");
  await c("Page.removeScriptToEvaluateOnNewDocument", { identifier: jd });
  // An iPhone where motion isn't allowed: one quiet line, the shutter still Ready
  if (touch) {
    await c("DeviceOrientation.clearDeviceOrientationOverride");
    jd = await fresh("DeviceOrientationEvent.requestPermission=()=>Promise.resolve('denied');DeviceMotionEvent.requestPermission=()=>Promise.resolve('denied')");
    await c("Page.navigate", { url: U + "/?camtest=ok#/" }); await sleep(1500);
    await openCam();
    ok("iPhone: Show the level offered", await until(() => text().then((t) => t.includes("Show the level")), 4000), await text());
    await click("Show the level");
    ok("motion denied: the quiet line", await until(() => text().then((t) => t.includes("No level: motion access wasn't allowed"))), await text());
    ok("…and still Ready", await until(() => ev("!!document.querySelector('button[aria-label=\"Take photo, ready\"]')"), 3000));
    await click("Close camera");
    await c("Page.removeScriptToEvaluateOnNewDocument", { identifier: jd });
    await tilt(90, 0);
  }
  // The check frame's downscale (Habibi): one drawImage step vs halving, from a 4K source with fine grain over a
  // soft picture. Cost per frame, and how much the grain survives (Laplacian variance at 320: lower = less fooled)
  const down = await ev(`(()=>{const W=3840,H=2160,src=document.createElement('canvas');src.width=W;src.height=H;const g=src.getContext('2d');
    const grad=g.createLinearGradient(0,0,W,H);grad.addColorStop(0,'#555');grad.addColorStop(1,'#999');g.fillStyle=grad;g.fillRect(0,0,W,H);
    const d=g.getImageData(0,0,W,H),p=d.data;let s=7;for(let i=0;i<p.length;i+=4){s=(s*1103515245+12345)&0x7fffffff;const n=(s%41)-20;p[i]+=n;p[i+1]+=n;p[i+2]+=n;}g.putImageData(d,0,0);
    const out=document.createElement('canvas');out.width=320;out.height=180;const o=out.getContext('2d',{willReadFrequently:true});
    const keep=[];const halve=()=>{let f=src,fw=W,fh=H,i=0;while(fw>640&&fh>360){const c=keep[i]??=document.createElement('canvas');const nw=Math.ceil(fw/2),nh=Math.ceil(fh/2);if(c.width!==nw){c.width=nw;c.height=nh;}const x=c.getContext('2d');x.imageSmoothingQuality='high';x.drawImage(f,0,0,nw,nh);f=c;fw=nw;fh=nh;i++;}return f;};
    const lap=(im)=>{const q=im.data,w=320,h=180;let m=0,m2=0,n=0;for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const c=(y*w+x)*4,v=4*q[c]-q[c-4]-q[c+4]-q[c-w*4]-q[c+w*4];m+=v;m2+=v*v;n++;}return m2/n-(m/n)**2;};
    const run=(two)=>{o.imageSmoothingQuality=two?'high':'low';const t0=performance.now();let im;for(let k=0;k<30;k++){o.drawImage(two?halve():src,0,0,320,180);im=o.getImageData(0,0,320,180);}return {ms:+((performance.now()-t0)/30).toFixed(2),lap:Math.round(lap(im))};};
    run(false);run(true);return JSON.stringify({one:run(false),halving:run(true)});})()`).then(JSON.parse).catch((e) => ({ err: String(e) }));
  console.log(W, "downscale", JSON.stringify(down));
  ok("halving downscale: under 15 ms a frame here", down.halving && down.halving.ms < 15, JSON.stringify(down));
  // Own photos can always come in: the camera refused, and a computer with no camera at all
  const uploads = () => ev("[...document.querySelectorAll('main button')].filter(b=>b.offsetParent).map(b=>b.textContent.trim()).join('|')");
  let id = await fresh("navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('denied','NotAllowedError'))");
  ok("denied: Choose photos still there", /Choose photos|Add your photos/.test(await uploads()), await uploads());
  await openCam();
  ok("denied: the camera says so, with a way on", await until(() => text().then((t) => t.includes("isn't available here") && t.includes("Use your phone's camera or a photo"))), await text());
  const lib = await ev(`(()=>{let got;const o=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){got=this;};[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.trim()==='Pick a photo')?.click();HTMLInputElement.prototype.click=o;return got?String(got.getAttribute('capture')):'none'})()`);
  ok("denied: Pick a photo opens the library too", lib === "null", lib);
  await openCam(); await until(() => text().then((t) => t.includes("isn't available here")));
  await shot("4-denied");
  await click("Use your phone's camera or a photo");
  ok("denied: closed, the picker was opened", !(await ev("!!document.querySelector('[role=dialog]')")));
  await c("Page.removeScriptToEvaluateOnNewDocument", { identifier: id });
  id = await fresh("navigator.mediaDevices.enumerateDevices=()=>Promise.resolve([])");
  const list = await uploads();
  ok(touch ? "no camera found: a phone still offers Take photo" : "no camera on a computer: no Take photos, Choose photos still there",
    touch ? /Take photos?/.test(list) : !/Take photos?/.test(list) && /Choose photos|Add your photos/.test(list), list);
  await c("Page.removeScriptToEvaluateOnNewDocument", { identifier: id });
  ok("no errors", bad.length === 0, bad.join(" | ").slice(0, 400));
  console.log(W, "names", names);
  if (problems.length) { console.log(W, problems.length, "FAILED"); failed.push(size); } else console.log(W, "all ok");
}
await (await import("./guard.mjs")).deleteOwn(U, start);
if (failed.length) console.log("FAILED at", failed.join(", "));
end(failed.length ? 1 : 0);
