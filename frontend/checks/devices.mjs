// node devices.mjs <base url>: a phone (390) and a computer (1440), each its own browser profile. Photos and drafts
// added on the phone show on the computer; one deleted on the phone leaves it. Public stand-ins only.
import fs from "node:fs";import os from "node:os";import {spawn} from "node:child_process";
const [U]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});
const CDP=process.env.CDP||"9351",prof=D+"/prof-devices";fs.rmSync(prof,{recursive:true,force:true});
// One Chrome for both devices: each has a browser context of its own, so its own storage
const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+prof,"--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=code=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||180000));
const problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch(`http://127.0.0.1:${CDP}/json/version`)).json()}catch{}}
const main=new WebSocket(v.webSocketDebuggerUrl);await new Promise(r=>main.onopen=r);let asked=0;const answers={};
main.onmessage=e=>{const m=JSON.parse(e.data);answers[m.id]?.(m.result??m)};
const ask=(method,params={})=>new Promise(r=>{answers[++asked]=r;main.send(JSON.stringify({id:asked,method,params}))});
async function browser(name,W,H){
 const{browserContextId}=await ask("Target.createBrowserContext"),{targetId}=await ask("Target.createTarget",{url:"about:blank",browserContextId});
 const ws=new WebSocket(`ws://127.0.0.1:${CDP}/devtools/page/${targetId}`);await new Promise(r=>ws.onopen=r);
 let k=0;const Q={},bad=[],posts=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push(m.params.exceptionDetails.exception?.description);else if(m.method=="Network.requestWillBeSent"&&m.params.request.method==="POST")posts.push(m.params.request.url)};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 for(const d of["Page","DOM","Runtime","Network"])await c(d+".enable");
 const touch=W<1024;await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});
 const text=()=>ev("document.body.innerText");
 const has=async(s,ms=4000)=>{for(let t=0;t<ms;t+=100){if((await text()).includes(s))return true;await sleep(100)}return false};
 const shot=async s=>fs.writeFileSync(`${D}/devices-${name}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
 const go=async()=>{await c("Page.navigate",{url:U+"/"});await sleep(1200)};
 return{c,ev,bad,posts,text,has,shot,go};
}
// Nothing from an earlier run on the server
for(const i of (await(await fetch(U+"/api/images")).json()).images)await fetch(U+"/api/images/"+i.image_id+"?collages=keep",{method:"DELETE"});
const phone=await browser("phone",390,844),computer=await browser("computer",1440,900);
await phone.go();await computer.go();
ok("computer starts empty",!(await computer.ev("!!document.querySelector('a[href^=\"#/photo/\"]')")));
// The phone takes a photo, and answers the draft
const add=async(file)=>{const doc=await phone.c("DOM.getDocument"),q=await phone.c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});await phone.c("DOM.setFileInputFiles",{nodeId:q.nodeIds[0],files:[P+file]})};
await add("laptop.jpg");
let id;for(let i=0;i<60&&!id;i++){await sleep(250);id=await phone.ev("JSON.parse(localStorage['studio.photos']||'[]').find(p=>p.name==='laptop.jpg')?.imageId")}
ok("phone uploaded",!!id);
let cut;for(let i=0;i<120&&!cut;i++){await sleep(250);cut=(await(await fetch(U+"/api/images")).json()).images.find(x=>x.image_id===id)?.version_revisions?.nobg}
ok("cutout made",!!cut);
await phone.ev(`fetch('/api/images/${id}/listing',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({category:'laptop',brand:'Lenovo',model:'ThinkPad T480',condition:'used_good',tested:'yes'})}).then(r=>r.status)`);
// The computer: coming back into view shows it, with a picture
await computer.ev("window.dispatchEvent(new Event('focus'))");
ok("computer sees the phone's photo",await computer.has("laptop.jpg"));
await sleep(1500);
const pic=await computer.ev("(()=>{const i=document.querySelector('a[href^=\"#/photo/\"] img');return i?{w:i.naturalWidth,src:i.getAttribute('src')}:null})()");
ok("thumbnail shows "+JSON.stringify(pic),pic&&pic.w>0&&/\/api\/images\//.test(pic.src)&&/revision=/.test(pic.src));
await computer.shot("1-start");
// Opened on the computer: the photo and the phone's draft
await computer.ev("document.querySelector('a[href^=\"#/photo/\"]').click()");await sleep(2500);
ok("editor opens",await computer.ev("!!document.querySelector('canvas')"));
await computer.ev("[...document.querySelectorAll('button')].find(b=>b.ariaLabel==='Listing draft')?.click()");
ok("draft from the phone",await computer.has("ThinkPad T480",6000));
const title=await computer.ev("document.querySelector('#draft-title')?.value");ok("title "+title,/Lenovo ThinkPad T480/.test(title||""));
await computer.shot("2-draft");
ok("the computer started no cutout: "+computer.posts.filter(u=>/cutout/.test(u)).join(" "),!computer.posts.some(u=>/cutout/.test(u)));
// A second photo on the phone, while the computer's page is open
await computer.go();
await phone.go();await add("headphones.jpg");
for(let i=0;i<60;i++){await sleep(250);if((await(await fetch(U+"/api/images")).json()).images.length===2)break}
await computer.ev("window.dispatchEvent(new Event('focus'))");
ok("second photo shows",await computer.has("headphones.jpg"));
const order=await computer.ev("[...document.querySelectorAll('a[href^=\"#/photo/\"]')].map(a=>a.innerText.split('\\n')[0])");
ok("newest first "+JSON.stringify(order),order?.[0]==="headphones.jpg");
// Deleted on the phone: gone from the computer, with no alarm
await phone.ev(`fetch('/api/images/${id}?collages=keep',{method:'DELETE'}).then(r=>r.status)`);
await computer.ev("window.dispatchEvent(new Event('focus'))");await sleep(1500);
ok("deleted photo leaves",!(await computer.text()).includes("laptop.jpg"));
await computer.go();
ok("no alarm after a reload",!(await computer.text()).includes("no longer here"));
await computer.shot("3-after");
// A collage made on the phone: its tile on the computer shows its photos
await phone.go();
{const doc=await phone.c("DOM.getDocument"),q=await phone.c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});await phone.c("DOM.setFileInputFiles",{nodeId:q.nodeIds.at(-1),files:[P+"console.jpg",P+"watch.jpg",P+"handheld.jpg"]})}
let sid;for(let i=0;i<120&&!sid;i++){await sleep(250);sid=await phone.ev("JSON.parse(localStorage['studio.collages']||'[]')[0]?.serverId")}
ok("collage saved on the server",!!sid);await sleep(2500);
await computer.go();
let tile;for(let i=0;i<40;i++){await sleep(250);tile=await computer.ev("(()=>{const a=document.querySelector('a[href^=\"#/collage/\"]');if(!a)return null;const imgs=[...a.querySelectorAll('img')];return{n:imgs.length,loaded:imgs.filter(i=>i.complete&&i.naturalWidth>0).length,data:imgs.some(i=>i.src.startsWith('data:'))}})()");if(tile&&tile.n>0&&tile.loaded===tile.n)break}
ok("collage tile shows its 3 photos "+JSON.stringify(tile),tile&&tile.n===3&&tile.loaded===3&&!tile.data);
await computer.shot("4-collage-tile");
ok("page errors: "+[...phone.bad,...computer.bad].join("|"),phone.bad.length+computer.bad.length===0);
console.log(problems.length?"PROBLEMS "+JSON.stringify(problems,null,1):"devices: all ok");
end(problems.length?1:0);
