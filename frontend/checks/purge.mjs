// node purge.mjs <base url> <WxH...>: deleting a photo collages use: at once, with Undo, collages keep their copy; deleting all asks
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof",{recursive:true,force:true});
const CDP=process.env.CDP||"9344";const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+D+"/prof","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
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
 const shot=async s=>fs.writeFileSync(`${D}/purge-${W}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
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

 const text=()=>ev("document.querySelector('[role=alertdialog]')?.innerText||''");
 const api=async(path,init)=>{const r=await fetch(U+path,init);return{status:r.status,body:r.status===204?null:await r.json().catch(()=>null)}};
 for(const x of (await api("/api/collages")).body.collages)await fetch(U+"/api/collages/"+x.id,{method:"DELETE"});
 // And the photos of an earlier size's run: its Undo brought "laptop.jpg" back, and two tiles of one name would
 // have this run delete the other one
 for(const x of (await api("/api/images")).body.images)await fetch(U+"/api/images/"+x.image_id+"?collages=delete",{method:"DELETE"});
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 // A collage of three stand-ins, made on the collage screen
 const doc=await c("DOM.getDocument"),q=await c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});
 await c("DOM.setFileInputFiles",{nodeId:q.nodeIds.at(-1),files:[P+"laptop.jpg",P+"headphones.jpg",P+"watch.jpg"]});
 for(let i=0;i<80&&!(await ev("!!document.querySelector('[data-collage]')"));i++)await sleep(250);ok("collage opened",await ev("!!document.querySelector('[data-collage]')"));
 await sleep(3000);
 const three=await ev("JSON.parse(localStorage['studio.collages'])[0]");ok("three on the server",three?.serverId&&three.picture.layers.length===3);
 const gone=three.picture.layers[0].photo.imageId,stays=three.picture.layers[1].photo.imageId;
 // A second collage of two of them, as from another visit: sent at start-up
 await ev(`(()=>{const l=JSON.parse(localStorage['studio.collages']);const c=l[0];l.unshift({key:"c-two",picture:{...c.picture,layers:c.picture.layers.slice(0,2)},updatedAt:Date.now()});localStorage['studio.collages']=JSON.stringify(l)})()`);
 await ev("location.hash='#/'");await sleep(300);await c("Page.reload");
 for(let i=0;i<40&&!(await ev("location.hash==='#/'&&!document.querySelector('[data-collage]')"));i++)await sleep(250);await sleep(2500);
 const two=await ev("JSON.parse(localStorage['studio.collages']).find(c=>c.key==='c-two')");ok("two on the server",!!two?.serverId);
 // A finished file for the three-photo collage, which has the photo in it
 const job=await api(`/api/collages/${three.serverId}/exports`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({format:"jpg",marketplace:"facebook",safe:false})});
 let ex;for(let i=0;i<40;i++){ex=(await api(`/api/collages/${three.serverId}/exports/${job.body.id}`)).body;if(ex?.status==="done")break;await sleep(500)}ok("export done",ex?.status==="done");if(ex?.status!=="done")console.log(W,"EXPORT",JSON.stringify(job),JSON.stringify(ex));
 await ev(`localStorage['studio.collageFile.${three.key}']=JSON.stringify({serverId:${JSON.stringify(three.serverId)},file:${JSON.stringify(ex)}})`);
 ok("copy there before",(await api(`/api/collages/${three.serverId}/files/${gone}/0?size=preview`)).status===200);
 // Delete it from the start screen. Since editor-fixes (#74) a delete doesn't ask: it goes at once, with Undo, and
 // collages keep their own copy. The old "This can't be undone." dialog and its "Also remove it from the collages"
 // box are gone, with the permanent removal they did (collages.takeOut is no longer called)
 const name=await ev(`JSON.parse(localStorage['studio.photos']).find(p=>p.imageId===${JSON.stringify(gone)}).name`);
 const count=()=>ev("JSON.parse(localStorage['studio.photos']||'[]').length");
 const before=await count();
 await click("Delete "+name);
 for(let i=0;i<30&&(await ev(`JSON.parse(localStorage['studio.photos']).some(p=>p.imageId===${JSON.stringify(gone)})`));i++)await sleep(100);await sleep(300);
 ok("one photo: no question",!(await ev("!!document.querySelector('[role=alertdialog]')")));
 ok("photo gone here",!(await ev(`JSON.parse(localStorage['studio.photos']).some(p=>p.imageId===${JSON.stringify(gone)})`)));
 ok("Undo offered",await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Undo'&&b.offsetParent)"));
 await shot("1-deleted");
 // Collages keep their own copy: nothing of them changes, here or on the server
 const local=await ev("JSON.parse(localStorage['studio.collages'])");
 ok("two-photo collage kept",local.some(c=>c.key==="c-two"));
 ok("three keeps 3",local.find(c=>c.key===three.key)?.picture.layers.length===3);
 ok("copy kept there",(await api(`/api/collages/${three.serverId}/files/${gone}/0?size=preview`)).status===200);
 ok("export kept",(await api(`/api/collages/${three.serverId}/exports/${job.body.id}`)).status===200);
 // Undo brings it back
 await click("Undo");await sleep(1500);
 ok("Undo brings it back",(await count())===before);
 // Deleting every photo at once still asks (the user's rule), with Keep focused; Keep deletes nothing
 await click("Select…");await sleep(300);await click("Select all");await sleep(300);
 await ev("[...document.querySelectorAll('[aria-label=\"Selected photos\"] button')].find(b=>b.textContent.trim()==='Delete'&&b.offsetParent)?.click()");await sleep(600);
 const t=await text();ok("all: asks: "+t,new RegExp(`Delete all ${before} photos\\?`).test(t)&&t.includes("You can undo for 10 seconds."));
 ok("Keep focused",await ev("document.activeElement?.textContent.trim()==='Keep'"));
 ok("small targets in the dialog: "+await small(),!(await ev("[...document.querySelectorAll('[role=alertdialog] button')].some(b=>b.getBoundingClientRect().height<43.5)")));
 await shot("2-asks");
 await click("Keep");await sleep(500);
 ok("Keep keeps them",(await count())===before&&!(await ev("!!document.querySelector('[role=alertdialog]')")));
 await ev("[...document.querySelectorAll('[aria-label=\"Selected photos\"] button')].find(b=>b.textContent.trim()==='Delete'&&b.offsetParent)?.click()");await sleep(600);
 await ev("[...document.querySelectorAll('[role=alertdialog] button')].find(b=>b.textContent.trim()==='Delete')?.click()");await sleep(1200);
 ok("all deleted, with Undo",(await count())===0&&await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Undo'&&b.offsetParent)"));
 await click("Undo");await sleep(2000);
 ok("Undo brings them all back",(await count())===before);
 ok("no page errors: "+bad.join("|"),bad.length===0);
 await c("Page.close").catch(()=>{});close();return problems};
for(const s of widths){const[W,H]=s.split("x").map(Number);const p=await run(W,H);console.log(`${s}: ${p.length?"PROBLEMS "+JSON.stringify(p,null,1):"all ok"}`)}
end(0);
