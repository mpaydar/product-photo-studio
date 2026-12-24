// node barpad.mjs <base url> <WxH...>: in select mode the Save bar never hides the last row, scrolled to the bottom or part way
import fs from "node:fs";import os from "node:os"; import {spawn,execFileSync} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-bp",{recursive:true,force:true});
const CDP=process.env.CDP||"9361";const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+D+"/prof-bp","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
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
 const shot=async s=>fs.writeFileSync(`${D}/barpad-${W}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
 const click=async s=>{const r=await ev(`(()=>{const b=[...document.querySelectorAll('button,a')].filter(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);b.at(-1)?.click();return b.length})()`);ok("no button "+s,r>0);await sleep(250)};
 const body=()=>ev("document.body.innerText");const has=async(s,ms=3000)=>{for(let t=0;t<ms;t+=100){if((await body()).includes(s))return true;await sleep(100)}return false};
 await c("Page.navigate",{url:U+"/"});await sleep(800);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 const names=["laptop","headphones","watch","console","handheld","two-handhelds"];
 const d2=await c("DOM.getDocument"),q2=await c("DOM.querySelectorAll",{nodeId:d2.root.nodeId,selector:"input[type=file][multiple]"});
 await c("DOM.setFileInputFiles",{nodeId:q2.nodeIds[0],files:[...names,...names].map(n=>P+n+".jpg")});
 for(let i=0;i<80;i++){if((await ev("JSON.parse(localStorage['studio.photos']||'[]').filter(p=>p.imageId).length"))>=12)break;await sleep(250)}
 await sleep(1500);if(await has("Not now",300))await click("Not now ×");
 await click("Select…");await sleep(400);await click("Select all");await sleep(800);
 // Where the bar's top is, and the last row's bottom, at the page's end and as it scrolls
 const measure=()=>ev(`(()=>{const del=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Delete'&&b.offsetParent);let bar=del;while(bar&&getComputedStyle(bar).position!=='fixed')bar=bar.parentElement;const top=bar?.getBoundingClientRect().top??innerHeight;
  const tiles=[...document.querySelectorAll('#your-photos li')];const last=tiles.at(-1)?.getBoundingClientRect();
  const hidden=tiles.filter(t=>{const r=t.getBoundingClientRect();return r.top<top&&r.bottom>top+1&&r.top>=0}).length;
  return {barTop:Math.round(top),lastBottom:Math.round(last?.bottom??0),tiles:tiles.length,cutByBar:hidden,scrollY:Math.round(scrollY),max:Math.round(document.documentElement.scrollHeight-innerHeight)}})()`);
 await ev("scrollTo(0,document.documentElement.scrollHeight)");await sleep(600);
 const atEnd=await measure();console.log(W,"at the end:",JSON.stringify(atEnd));
 ok("at the end the last row is above the bar: "+atEnd.lastBottom+" ≤ "+atEnd.barTop,atEnd.lastBottom<=atEnd.barTop);
 await shot("1-end");
 // And the footer text below the grid, at the end, isn't under the bar
 const foot=await ev(`(()=>{const p=[...document.querySelectorAll('main p')].at(-1);return p?Math.round(p.getBoundingClientRect().bottom):0})()`);
 console.log(W,"last paragraph bottom",foot);
 ok("at the end the licences line is above the bar: "+foot+" ≤ "+atEnd.barTop,foot>0&&foot<=atEnd.barTop);
 for(const f of[.25,.5,.75]){await ev(`scrollTo(0,Math.round((document.documentElement.scrollHeight-innerHeight)*${f}))`);await sleep(300);console.log(W,"at",f,JSON.stringify(await measure()))}
 await shot("2-mid");
 console.log(`${W}x${H}: `+(problems.length?"PROBLEMS: "+problems.join("; "):"all ok"));if(bad.length)console.log("page errors",bad.join(" | "));
 await c("Page.close").catch(()=>{});close();return problems.length};
let fail=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fail+=await run(W,H)}
end(fail?1:0);
