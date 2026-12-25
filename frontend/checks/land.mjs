// node land.mjs <base url> <WxH...>: the stage keeps 60% of the height with Looks, Fix and Text open; sideways phones get the rail left and the panel right with the notes in it (UX §17)
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-l",{recursive:true,force:true});
const CDP=process.env.CDP||"9357";const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+D+"/prof-l","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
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
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/land-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
 const click=async s=>{const r=await ev(`(()=>{const b=[...document.querySelectorAll('button,a')].filter(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);b.at(-1)?.click();return b.length})()`);ok("no button "+s,r>0);await sleep(250)};
 const overflow=()=>ev("document.documentElement.scrollWidth>innerWidth");
 const small=()=>ev("[...document.querySelectorAll('button,a[href]')].filter(b=>b.offsetParent).filter(b=>{const r=b.getBoundingClientRect();return r.width<43.5||r.height<43.5}).map(b=>b.textContent.trim()||b.ariaLabel).join('|')");
 const canvas=()=>ev("(()=>{const r=document.querySelector('[data-collage]').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()");
 const tap=async(x,y)=>{if(touch){await c("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});await c("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]})}else{await c("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",clickCount:1,x,y});await c("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,x,y})}await sleep(250)};
 const drag=async(pts,second)=>{const at=p=>[{x:p[0],y:p[1],id:0},...(second?[{x:second(p)[0],y:second(p)[1],id:1}]:[])];
  if(touch){await c("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:at(pts[0])});for(const p of pts.slice(1)){await c("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:at(p)});await sleep(16)}await c("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await sleep(200);return}
  await c("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",clickCount:1,x:pts[0][0],y:pts[0][1]});for(const p of pts.slice(1)){await c("Input.dispatchMouseEvent",{type:"mouseMoved",button:"left",buttons:1,x:p[0],y:p[1]});await sleep(16)}const l=pts.at(-1);await c("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,x:l[0],y:l[1]});await sleep(200)};
 const line=(a,b)=>Array.from({length:9},(_,i)=>[a[0]+(b[0]-a[0])*i/8,a[1]+(b[1]-a[1])*i/8]);
 const key=async(k,mods=0)=>{await c("Input.dispatchKeyEvent",{type:"keyDown",key:k,code:k.length===1?"Key"+k.toUpperCase():k,modifiers:mods});await c("Input.dispatchKeyEvent",{type:"keyUp",key:k,code:k.length===1?"Key"+k.toUpperCase():k,modifiers:mods});await sleep(150)};
 const selectedId=()=>ev("document.querySelector('[aria-label=\"Photos in this collage\"] [aria-pressed=true]')?.ariaLabel||''");
 const until=async(f,ms=2000)=>{let q;for(let t=0;t<ms;t+=100){q=await picture();if(q&&f(q))return q;await sleep(100)}return q};
 const picture=()=>ev("JSON.stringify(JSON.parse(localStorage['studio.collages']||'[]').find(c=>location.hash.endsWith(c.key))?.picture)").then(s=>s&&JSON.parse(s));
 const files=async(list)=>{const doc=await c("DOM.getDocument"),q=await c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});await c("DOM.setFileInputFiles",{nodeId:q.nodeIds[0],files:list.map(f=>P+f+".jpg")})};
 await c("Network.enable");
 const clickStart=async s=>{const r=await ev(`(()=>{const b=[...document.querySelectorAll('button,a')].filter(b=>b.textContent.trim().startsWith(${JSON.stringify(s)})&&b.offsetParent&&!b.disabled);b[0]?.click();return b.length})()`);ok("no button starting "+s,r>0);await sleep(300)};
 const type=async(sel,val)=>{await ev(`(()=>{const i=document.querySelector(${JSON.stringify(sel)});Object.getOwnPropertyDescriptor(i.constructor.prototype,'value').set.call(i,${JSON.stringify(val)});i.dispatchEvent(new Event('input',{bubbles:true}))})()`);await sleep(150)};
 const text=()=>ev("document.body.innerText");
 const has=async(s,ms=3000)=>{for(let t=0;t<ms;t+=100){if((await text()).includes(s))return true;await sleep(100)}return false};
 const server=async()=>ev(`(async()=>{const id=JSON.parse(localStorage['studio.photos']||'[]').at(-1)?.imageId;if(!id)return null;return await (await fetch('/api/images/'+id+'/listing')).json()})()`);
 const api=async p=>ev(`fetch(${JSON.stringify(p)}).then(r=>r.json())`);
 const id=()=>ev("JSON.parse(localStorage['studio.photos']||'[]')[0]?.imageId");
 for(const x of (await (await fetch(U+"/api/images")).json()).images)await fetch(U+"/api/images/"+x.image_id+"?collages=delete",{method:"DELETE"});
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 await files(["headphones"]);
 for(let i=0;i<60&&!(await id());i++)await sleep(250);
 let st;for(let i=0;i<+(process.env.CUTLOOPS||120);i++){st=await api("/api/images/"+(await id())+"/status");if(st?.version_revisions?.nobg)break;await sleep(250)}
 ok("cutout done",!!st?.version_revisions?.nobg);
 await sleep(1200);
 if(await has("Not now",300))await click("Not now ×");
 const iid=await id();
 const sideways=H<500&&W>=640;
 const geo=()=>ev(`JSON.stringify((()=>{const r=e=>{if(!e)return null;const b=e.getBoundingClientRect();return{x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}};
  return{stage:r(document.querySelector('main')),rail:r(document.querySelector('nav[aria-label=Tools]')),panel:r([...document.querySelectorAll('aside')].find(a=>a.offsetParent)),header:r(document.querySelector('header')),
   notesInPanel:!![...document.querySelectorAll('aside [role=status],aside [role=alert]')].length,notesOverStage:[...document.querySelectorAll('[role=status],[role=alert]')].filter(n=>n.offsetParent&&!n.closest('aside')&&n.textContent.trim()).map(n=>n.textContent.trim().slice(0,40))}})())`).then(JSON.parse);
 for(const tool of["Looks","Fix","Text"]){
  if(tool!=="Looks"){if(sideways||!touch)await click(tool);else await click(tool)}
  await sleep(1200);
  const g=await geo();console.log(W,tool,JSON.stringify(g));
  ok(`${tool}: stage ${g.stage?.h}px of ${H} (60% is ${Math.ceil(H*.6)})`,g.stage&&g.stage.h>=H*.6);
  ok(`${tool}: no page overflow`,!(await overflow()));
  if(sideways){
   ok(`${tool}: header 48 px (${g.header?.h})`,g.header?.h===48);
   ok(`${tool}: rail on the left, 64 px (${JSON.stringify(g.rail)})`,g.rail&&g.rail.x===0&&g.rail.w===64);
   ok(`${tool}: panel on the right, 300 px (${JSON.stringify(g.panel)})`,g.panel&&g.panel.w===300&&g.panel.x+g.panel.w===W);
   ok(`${tool}: stage between them`,g.stage&&g.rail&&g.panel&&g.stage.x>=g.rail.w&&g.stage.x+g.stage.w<=g.panel.x);
   ok(`${tool}: no notes over the photo: ${g.notesOverStage}`,g.notesOverStage.length===0);
   const rail=await ev("(()=>{const n=document.querySelector('nav[aria-label=Tools]');const last=[...n.querySelectorAll('button')].at(-1).getBoundingClientRect();return{fits:n.scrollHeight<=n.clientHeight+1,lastBottom:Math.round(last.bottom)}})()");
   ok(`${tool}: every tool in the rail without scrolling (${JSON.stringify(rail)})`,rail.fits&&rail.lastBottom<=H);
   if(tool!=="Looks")ok(`${tool}: Done shown`,await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Done'&&b.offsetParent&&b.getBoundingClientRect().bottom<=innerHeight)"));
  }
  // Fix's help line and its ⋯ (Start over is behind it) are whole, without scrolling
  if(tool==="Fix"&&await has("Tap something to remove",1500)){
   const b=await ev("(()=>{const e=document.querySelector('[aria-label=\"More ways to fix\"]');if(!e)return null;const p=e.parentElement.getBoundingClientRect(),a=e.closest('aside').getBoundingClientRect();return{bottom:Math.round(p.bottom),panel:Math.round(a.bottom)}})()");
   ok(`Fix: help line and ⋯ in view without scrolling (${JSON.stringify(b)})`,b&&b.bottom<=Math.min(H,b.panel));
  }
  await shot((tool).toLowerCase());
  if(tool!=="Looks"&&touch&&!sideways&&await has("Done",300))await click("Done");
  if(tool!=="Looks"&&sideways)await click("Looks");
 }
 console.log(W,"page errors:",JSON.stringify(bad.slice(0,4)));
 ok("no page errors",bad.length===0);
 close();
 if(problems.length)console.log(`${W}x${H}: PROBLEMS`,JSON.stringify(problems));else console.log(`${W}x${H}: all ok`);
 return problems.length};
let fails=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fails+=await run(W,H)}
end(fails?1:0);
