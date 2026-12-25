// node homeprof.mjs <base url> <WxH...>: a Home profile (a measuring tool: never fails on numbers; see docs/home-performance.md). PHOTOS (300), CUT=1 for cutouts, EDITOR=1 to open one and come back. Prints PERF and PROFILE lines; never fails on numbers
import fs from "node:fs";import os from "node:os"; import {spawn,execFileSync} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-hp",{recursive:true,force:true});
const CDP=process.env.CDP||"9362";const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+D+"/prof-hp","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||150000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch(`http://127.0.0.1:${CDP}/json/version`)).json()}catch{}}
const open=async()=>{const t=await(await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`,{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Fetch.requestPaused")globalThis.onPaused?.(m.params);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,close:()=>ws.close()}};
let T0=0;const innerHeightOf=h=>h;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/homeprof-${W}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
 const click=async s=>{const r=await ev(`(()=>{const b=[...document.querySelectorAll('button,a')].filter(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);b.at(-1)?.click();return b.length})()`);ok("no button "+s,r>0);await sleep(250)};
 const body=()=>ev("document.body.innerText");const has=async(s,ms=3000)=>{for(let t=0;t<ms;t+=100){if((await body()).includes(s))return true;await sleep(100)}return false};
 const N=+(process.env.PHOTOS||300),CUT=!!process.env.CUT,GEN=D+"/gen-hp";
 // Generated stand-ins (genphotos.py): never real photos
 if(!fs.existsSync(GEN+"/item-"+String(N).padStart(3,"0")+".jpg"))execFileSync(process.env.PYTHON||"python3",["frontend/checks/genphotos.py",GEN,String(N),"1600x1200"]);
 await c("Page.addScriptToEvaluateOnNewDocument",{source:`window.__lt=[];window.__gaps=[];try{new PerformanceObserver(l=>l.getEntries().forEach(e=>__lt.push([e.startTime,Math.round(e.duration)]))).observe({type:'longtask',buffered:true})}catch{};(()=>{let last=performance.now();const f=t=>{if(t-last>100)__gaps.push([last,Math.round(t-last)]);last=t;requestAnimationFrame(f)};requestAnimationFrame(f)})()`});
 await c("Page.navigate",{url:U+"/"});await sleep(800);
 // A clean server: this size's photos only
 for(const x of ((await (await fetch(U+"/api/images")).json()).images||[]))await fetch(U+"/api/images/"+x.image_id+"?collages=delete",{method:"DELETE"});
 const t0=Date.now();
 for(let i=0;i<N;i+=10){const f=new FormData();for(let k=i;k<Math.min(N,i+10);k++){const name="item-"+String(k+1).padStart(3,"0")+".jpg";f.append("files",new Blob([fs.readFileSync(GEN+"/"+name)],{type:"image/jpeg"}),name)}f.append("remove_bg",CUT?"true":"false");const r=await fetch(U+"/api/upload",{method:"POST",body:f});if(!r.ok)console.log("upload",i,r.status,(await r.text()).slice(0,200))}
 let cut=0;if(CUT)for(let t=0;t<300;t++){const l=(await (await fetch(U+"/api/images")).json()).images;cut=l.filter(x=>x.version_revisions?.nobg).length;if(cut>=N)break;await sleep(2000)}
 console.log("PERF "+JSON.stringify({size:W,seed:{photos:N,cut,seconds:Math.round((Date.now()-t0)/1000)}}));
 const metrics=async()=>{const m=(await c("Performance.getMetrics")).metrics;const g=n=>m.find(x=>x.name===n)?.value;return{heapMB:Math.round(g("JSHeapUsedSize")/1e5)/10,nodes:g("Nodes")}};
 await c("Performance.enable");
 const now=()=>ev("performance.now()");
 const phase=async(name,fn)=>{
  await c("Profiler.enable");await c("Profiler.setSamplingInterval",{interval:250});await c("Profiler.start");const t0=await now();
  let extra={};try{extra=await fn()||{}}catch(e){extra={error:String(e).slice(0,200)}}
  // A reload starts the page's clock again: the phase then counts from 0
  const t1=await now();const from=t1<t0?0:t0;const {profile:p}=await c("Profiler.stop");
  const own=new Map();p.samples.forEach((x,i)=>own.set(x,(own.get(x)||0)+(p.timeDeltas[i]||0)));
  const kids=new Map(p.nodes.map(n=>[n.id,n.children||[]]));const memo=new Map();const total=id=>{if(memo.has(id))return memo.get(id);const v=(own.get(id)||0)+kids.get(id).reduce((t,k)=>t+total(k),0);memo.set(id,v);return v};
  const incl=new Map(),self=new Map();for(const n of p.nodes){const cf=n.callFrame;const where=(cf.functionName||"(anon)")+"@"+(cf.url.split("/").pop()||"native")+":"+(cf.lineNumber+1);self.set(where,(self.get(where)||0)+(own.get(n.id)||0));
   if(cf.functionName&&/assets\//.test(cf.url))incl.set(where,Math.max(incl.get(where)||0,total(n.id)))}
  const fmt=m=>[...m].filter(([k])=>!/^\((idle|program|root)\)/.test(k)).sort((a,b)=>b[1]-a[1]).slice(0,15).map(([k,us])=>`${Math.round(us/1000)}ms ${k}`);
  const lt=await ev(`__lt.filter(e=>e[0]>=${from}&&e[0]<=${t1})`),gaps=await ev(`__gaps.filter(e=>e[0]>=${from}&&e[0]<=${t1})`);
  console.log("PERF "+JSON.stringify({size:W,phase:name,ms:Math.round(t1-from),longTasks:lt.length,longMs:lt.reduce((s,e)=>s+e[1],0),worst:Math.max(0,...lt.map(e=>e[1])),gaps:gaps.length,worstGap:Math.max(0,...gaps.map(e=>e[1])),...(await metrics()),...extra}));
  console.log("PROFILE "+W+" "+name+" self "+JSON.stringify(fmt(self)));console.log("PROFILE "+W+" "+name+" inclusive "+JSON.stringify(fmt(incl)));
 };
 const tiles=()=>ev("document.querySelectorAll('#your-photos li').length");
 // 1. First load: Home from the server's list, with nothing in this browser
 await phase("home-first-load",async()=>{await ev("localStorage.clear()");await c("Page.reload");let n=0;for(let i=0;i<60;i++){await sleep(250);n=await tiles();if(n>=N)break}await sleep(4000);return{tiles:await tiles()}});
 ok("the whole grid is drawn: "+await tiles()+" of "+N,(await tiles())>=N);
 // 2. Scroll to the end, in steps, as a seller would
 await phase("scroll-to-end",async()=>{const h=await ev("document.documentElement.scrollHeight");for(let y=0;y<h;y+=Math.round(H*0.8)){await ev(`scrollTo(0,${y})`);await sleep(120)}await ev("scrollTo(0,document.documentElement.scrollHeight)");await sleep(1500);return{tiles:await tiles(),atEnd:await ev("Math.round(scrollY+innerHeight)>=document.documentElement.scrollHeight-2")}});
 await shot("1-end");
 // 3. Select all, and the bar
 await ev("scrollTo(0,0)");await sleep(300);
 await phase("select-all",async()=>{await click("Select…");await sleep(300);await click("Select all");await sleep(2500);return{}});
 await click("Cancel");await sleep(500);
 // 4. An editor visit and back (EDITOR=1)
 if(process.env.EDITOR){
  const first=await ev("document.querySelector('#your-photos li a[href^=\"#/photo/\"]')?.getAttribute('href')");
  await ev(`location.hash=${JSON.stringify(first||"")}`);await sleep(5000);
  await phase("back-from-editor",async()=>{await ev("history.back()");await sleep(5000);return{tiles:await tiles()}});
 }
 console.log(`${W}x${H}: `+(problems.length?"PROBLEMS: "+problems.join("; "):"all ok"));if(bad.length)console.log("page errors",bad.join(" | "));
 await c("Page.close").catch(()=>{});close();return problems.length};
let fail=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fail+=await run(W,H)}
end(fail?1:0);
