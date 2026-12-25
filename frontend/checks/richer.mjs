// node richer.mjs <base url> <WxH...>: Richer darks by itself (rule B), its chip with Undo, the card tag, the Light chip
import fs from "node:fs";import os from "node:os"; import {spawn,execFileSync} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
// two-handhelds is always the drawn one (standins.py): the public photo has no grey blacks, so rule B can't fire on it
const DRAWN=D+"/richer-drawn/";fs.mkdirSync(DRAWN,{recursive:true});
{const py=`import sys;sys.path.insert(0,"frontend/checks");import standins as s;n,f,b,z=next(p for p in s.PHOTOS if p[0]=="two-handhelds.jpg");s.draw(f,b,z).save(sys.argv[1]+n,quality=88)`;
 const ran=[process.env.PYTHON,"python","python3"].filter(Boolean).some(x=>{try{execFileSync(x,["-c",py,DRAWN],{stdio:"pipe"});return true}catch{return false}});
 if(!ran){console.log("ERROR: couldn't draw two-handhelds (Python with Pillow and NumPy)");process.exit(1)}}
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-rd",{recursive:true,force:true});
const CDP=process.env.CDP||"9352";const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+D+"/prof-rd","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||150000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch(`http://127.0.0.1:${CDP}/json/version`)).json()}catch{}}
const open=async()=>{const t=await(await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`,{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,close:()=>ws.close()}};
let T0=0;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});
 const shot=async s=>fs.writeFileSync(`${D}/richer-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
 const click=async s=>{const r=await ev(`(()=>{const b=[...document.querySelectorAll('button,a')].filter(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);b.at(-1)?.click();return b.length})()`);ok("no button "+s,r>0);await sleep(250)};
 const overflow=()=>ev("document.documentElement.scrollWidth>innerWidth");
 const text=()=>ev("document.body.innerText");
 const has=async(s,ms=3000)=>{for(let t=0;t<ms;t+=100){if((await text()).includes(s))return true;await sleep(100)}return false};
 const api=async p=>ev(`fetch(${JSON.stringify(p)}).then(r=>r.json())`);
 const photos=()=>ev("JSON.parse(localStorage['studio.photos']||'[]')");
 const files=async(list)=>{const doc=await c("DOM.getDocument"),q=await c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});await c("DOM.setFileInputFiles",{nodeId:q.nodeIds[0],files:list.map(f=>(f==="two-handhelds"?DRAWN:P)+f+".jpg")})};
 const names=["two-handhelds","handheld","console","laptop","headphones","watch"];
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 // Photos already on the server (an earlier size's) come back into the list once storage is cleared: never taken for this size's
 const old=new Set(((await api("/api/images")).images||[]).map(i=>i.image_id));
 await files(names);
 let list=[];for(let i=0;i<120;i++){list=(await photos()).filter(p=>!old.has(p.imageId));if(list.length===names.length&&list.every(p=>p.imageId))break;await sleep(250)}
 ok("all uploaded",list.length===names.length&&list.every(p=>p.imageId));
 for(const p of list){for(let i=0;i<160;i++){const st=await api("/api/images/"+p.imageId+"/status");if(st?.version_revisions?.nobg)break;await sleep(250)}}
 const fired=[];
 for(const p of list){
  const name=(p.name||"").replace(/\.jpg$/,"");
  await c("Page.navigate",{url:U+"/#/photo/"+p.key});await sleep(2500);if(await has("Not now",300))await click("Not now ×");
  const on=await has("Richer darks applied",4000);
  if(on){fired.push(name);
   // The chip sits on the stage, inside the screen, with a 44 px Undo
   const box=await ev("(()=>{const s=[...document.querySelectorAll('[role=status]')].find(e=>e.innerText.includes('Richer darks applied'));if(!s)return null;const r=s.getBoundingClientRect(),u=[...s.querySelectorAll('button')].find(b=>b.textContent.trim()==='Undo')?.getBoundingClientRect();const m=document.querySelector('main').getBoundingClientRect();return{inside:r.left>=m.left-1&&r.right<=m.right+1&&r.bottom<=innerHeight,undo:u?u.height>=43.5:false}})()");
   ok(name+": chip on the stage",box?.inside);ok(name+": Undo 44 px",box?.undo);await shot(name+"-chip");
   await click("Undo");ok(name+": Undo takes it off",!(await has("Richer darks applied",1200)));
   // Light shows the chip not pressed
   await click("Light");await sleep(400);ok(name+": Light chip off after Undo",await ev("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Richer darks')?.getAttribute('aria-pressed')==='false'"));
   // Once only: opening it again doesn't put it back
   await c("Page.reload");await sleep(2500);ok(name+": not put back",!(await has("Richer darks applied",2500)));
  }
  ok(name+": no sideways scroll",!(await overflow()));
 }
 // The Light chip by hand, on a photo it didn't fire on
 const other=list.find(p=>!fired.includes((p.name||"").replace(/\.jpg$/,"")));
 if(other){await c("Page.navigate",{url:U+"/#/photo/"+other.key});await sleep(2500);await click("Light");await sleep(400);
  const pressed=()=>ev("[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()==='Richer darks'&&b.offsetParent).map(b=>b.getAttribute('aria-pressed')).join(',')");
  // Not ready yet until the cutout is in: dimmed, aria-disabled, "Ready once the background is removed"
  const waiting=()=>ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Richer darks'&&b.offsetParent&&b.getAttribute('aria-disabled')==='true')");
  const w0=Date.now();const wasWaiting=await waiting();
  if(wasWaiting){ok("Light chip says why it waits",await has("Ready once the background is removed",500));await click("Richer darks");await sleep(300);ok("Light chip waiting: a tap does nothing",(await pressed())!=="true")}
  for(let i=0;i<150&&(await waiting());i++)await sleep(100);
  console.log(W,"Light chip",wasWaiting?`waited ${Date.now()-w0} ms for the cutout`:"ready at once");
  console.log(W,"Light chip before the tap:",await pressed(),"undo",await ev("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Undo')?.disabled"),"photo",(other.name||""));
  await click("Richer darks");for(let i=0;i<30&&(await pressed())!=="true";i++)await sleep(100);
  const st=await ev("JSON.stringify({light:[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()==='Light').map(b=>[b.offsetParent!==null,b.ariaPressed]),chips:[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()==='Richer darks').map(b=>[b.offsetParent!==null,b.ariaPressed])})");
  if(!(await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Richer darks'&&b.offsetParent&&b.getAttribute('aria-pressed')==='true')")))console.log(W,"LIGHTDBG",st);
  ok("Light chip by hand turns on",await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Richer darks'&&b.offsetParent&&b.getAttribute('aria-pressed')==='true')"));await shot("light-chip")}
 // Home: the tag marks only what turned on by itself and is still on (none here: taken off, or set by hand)
 await c("Page.navigate",{url:U+"/"});await sleep(1500);
 // Only this size's cards: an earlier size's photos are still on the server, with their own edits
 const tags=await ev(`(()=>{const mine=new Set(${JSON.stringify(list.map(p=>p.key))});return [...document.querySelectorAll('li')].filter(li=>{const a=li.querySelector('a[href^="#/photo/"]');return a&&mine.has(decodeURIComponent(a.getAttribute('href').slice(8)))}).flatMap(li=>[...li.querySelectorAll('span')]).filter(s=>s.textContent.trim()==='Richer darks'&&s.offsetParent).length})()`);
 ok("card tags: "+tags,tags===0);await shot("home");
 console.log(`${W}x${H}: fired on ${fired.join(", ")||"none"} (expected two-handhelds only)`);
 ok("fires on two-handhelds",fired.includes("two-handhelds"));
 ok("no page errors",bad.length===0);if(bad.length)console.log(bad.slice(0,5));
 await c("Page.close").catch(()=>{});close();
 if(problems.length)console.log(`${W}x${H}: PROBLEMS`,JSON.stringify(problems));else console.log(`${W}x${H}: all ok`);
 return problems.length};
let fails=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fails+=await run(W,H)}
end(fails?1:0);
