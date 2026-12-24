// node col.mjs <base url> <widths...> : the collage screens, one Chrome; screenshots col-<W>-<step>.png
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof",{recursive:true,force:true});
const CDP=process.env.CDP||"9367";const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+D+"/prof","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||150000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch(`http://127.0.0.1:${CDP}/json/version`)).json()}catch{}}
const open=async()=>{const t=await(await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`,{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[],hooks=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);for(const h of hooks)h(m);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,hooks,close:()=>ws.close()}};
let T0=0;const innerHeightOf=h=>h;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,hooks,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/textwait-${W}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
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



 const DL=`${D}/dl-text-${W}`;fs.rmSync(DL,{recursive:true,force:true});fs.mkdirSync(DL);await c("Page.setDownloadBehavior",{behavior:"allow",downloadPath:DL});
 const waitFile=async(name,ms=10000)=>{for(let t=0;t<ms;t+=200){if(fs.existsSync(DL+"/"+name)&&fs.statSync(DL+"/"+name).size>0)return true;await sleep(200)}return false};
 const body=()=>ev("document.body.innerText");const has=async(s,ms=3000)=>{for(let t=0;t<ms;t+=100){if((await body()).includes(s))return true;await sleep(100)}return false};
 const markers=()=>ev("document.querySelectorAll('[data-rule-marker]').length");
 const id=()=>ev("JSON.parse(localStorage['studio.photos']||'[]')[0]?.imageId");
 // The text API, answered here: idle "none" at first; after Hide serials, queued then running with an estimate
 let phase="none",asks=0,cancels=0,gets=0,finishEmpty=false;
 await c("Fetch.enable",{patterns:[{urlPattern:"*/api/images/*/text*",requestStage:"Request"}]});
 const answer=(o)=>Buffer.from(JSON.stringify(o)).toString("base64");
 const onPaused=async m=>{const{requestId,request}=m.params;const meth=request.method;
  if(meth==="POST"){asks++;phase=finishEmpty?"done":"queued"}else if(meth==="DELETE"){cancels++;phase="none"}else gets++;
  const body=phase==="done"?{status:"done",cover:[]}:phase==="queued"?{status:"queued",estimate_seconds:32,started_at:null}:phase==="running"?{status:"running",estimate_seconds:20,started_at:new Date().toISOString()}:{status:"none"};
  if(phase==="queued"&&meth==="GET")phase="running";
  await c("Fetch.fulfillRequest",{requestId,responseCode:meth==="POST"?202:200,responseHeaders:[{name:"Content-Type",value:"application/json"}],body:answer(body)})};
 hooks.push(m=>{if(m.method==="Fetch.requestPaused")void onPaused(m)});
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 const doc=await c("DOM.getDocument"),q=await c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});await c("DOM.setFileInputFiles",{nodeId:q.nodeIds[0],files:[P+"laptop.jpg"]});
 for(let i=0;i<60&&!(await id());i++)await sleep(250);await sleep(3000);
 if(await has("Not now",500))await click("Not now ×");await sleep(500);
 if(await has("Got it",500))await click("Got it");await sleep(300);
 const coversNow=()=>ev("(()=>{const k=Object.keys(localStorage).find(k=>k.startsWith('studio.edit.'));return k?(JSON.parse(localStorage[k]).state?.covers??[]).length:0})()");
 const before=await coversNow();
 // Hide serials from the photo's menu: the note says how long, and counts down
 await ev("document.querySelector('[aria-haspopup=menu]').click()");await sleep(300);await click("Hide serials");
 ok("asked once: "+asks,await (async()=>{for(let t=0;t<3000&&!asks;t+=100)await sleep(100);return asks===1})());
 ok("note: reading",await has("Reading the photo for serials…",3000));
 let first;for(let t=0;t<3000&&!first;t+=100){first=(await body()).match(/about (\d+) s/)?.[1];if(!first)await sleep(100)}
 ok("says how long: about "+first+" s",first&&+first>=20&&+first<=35);
 await sleep(3000);
 const later=(await body()).match(/about (\d+) s/)?.[1];
 // The server's estimate counted down here, each answer starting it afresh
 ok("counts down: "+first+" then "+later,later&&+later<+first);
 ok("Cancel is there, a full-size target: "+await small(),!(await small()).split("|").includes("Cancel"));
 await shot("1-reading");
 // Cancel: the server is told, the note goes, nothing is covered
 await click("Cancel");
 for(let t=0;t<3000&&!cancels;t+=100)await sleep(100);
 ok("server told: "+cancels,cancels===1);
 ok("note gone",!(await has("Reading the photo for serials",800)));
 ok("no wait line left",!/about \d+ s/.test(await body()));
 await sleep(1500);ok("nothing covered: "+(await coversNow()),(await coversNow())===before);
 const getsAfter=gets;await sleep(2500);ok("stopped asking after Cancel: "+(gets-getsAfter),gets-getsAfter<=1);
 ok("no overflow",!(await overflow()));
 await shot("2-cancelled");
 // Asked again, and it finds nothing: never a promise. "Small labels can be missed", and the Save sheet says to check
 finishEmpty=true;
 await ev("document.querySelector('[aria-haspopup=menu]').click()");await sleep(300);await click("Hide serials");
 ok("nothing found: small labels can be missed",await has("No serial numbers found. Small labels can be missed, so zoom in and check.",8000));
 ok("no tick on it",!(await ev("document.querySelector('[data-hide-said]')?.textContent.includes('✓')")));
 await shot("3-none-found");
 await click("Save");ok("Save sheet: check small labels",await has("Check small labels yourself.",5000));
 ok("no sideways scroll on the sheet",!(await overflow()));await shot("4-save-sheet");
 ok("no page errors: "+bad.join("|"),bad.length===0);
 await c("Page.close").catch(()=>{});close();
 if(problems.length)console.log(`${W}x${H}: PROBLEMS`,JSON.stringify(problems));else console.log(`${W}x${H}: all ok`);
 return problems.length};
let fails=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fails+=await run(W,H)}
end(fails?1:0);
