// node retake.mjs <base url> <WxH...>: Retake, its line, Undo and the busy case
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-r",{recursive:true,force:true});
const CDP=process.env.CDP||"9350";const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+D+"/prof-r","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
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
 const shot=async s=>fs.writeFileSync(`${D}/retake-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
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
 // The photo menu: the header shows the item's name, not the file (Spotlight §4), so it's found by its role. `s` names the photo for the log
 const openMenu=async s=>{const r=await ev("(()=>{const b=[...document.querySelectorAll('header [aria-haspopup=menu]')].find(b=>b.offsetParent);b?.click();return !!b})()");ok("no photo menu for "+s,r);await sleep(300)};
 const type=async(sel,val)=>{await ev(`(()=>{const i=document.querySelector(${JSON.stringify(sel)});Object.getOwnPropertyDescriptor(i.constructor.prototype,'value').set.call(i,${JSON.stringify(val)});i.dispatchEvent(new Event('input',{bubbles:true}))})()`);await sleep(150)};
 const text=()=>ev("document.body.innerText");
 const has=async(s,ms=3000)=>{for(let t=0;t<ms;t+=100){if((await text()).includes(s))return true;await sleep(100)}return false};
 const server=async()=>ev(`(async()=>{const id=JSON.parse(localStorage['studio.photos']||'[]').at(-1)?.imageId;if(!id)return null;return await (await fetch('/api/images/'+id+'/listing')).json()})()`);
 const api=async p=>ev(`fetch(${JSON.stringify(p)}).then(r=>r.json())`);
 const id=()=>ev("JSON.parse(localStorage['studio.photos']||'[]')[0]?.imageId");
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 await files(["laptop"]);
 for(let i=0;i<60&&!(await id());i++)await sleep(250);
 // wait for the cutout
 let st;for(let i=0;i<+(process.env.CUTLOOPS||120);i++){st=await api("/api/images/"+(await id())+"/status");if(st?.version_revisions?.nobg)break;await sleep(250)}
 ok("cutout done",!!st?.version_revisions?.nobg);
 await sleep(1200);
 if(await has("Not now",300))await click("Not now ×");
 // the editor shows the cutout (the look the seller sees), then the retake comes at once
 for(let i=0;i<40&&!(await ev("document.body.innerText.includes('Choose now')===false"));i++)await sleep(100);
 const iid=await id();const dims0=[st.width,st.height];
 // The bare URLs, through the browser's cache, as another page or device would fetch them
 const sizes=async()=>ev(`Promise.all(["?size=preview",""].map(q=>fetch("/api/images/${iid}"+q).then(r=>r.blob()).then(createImageBitmap).then(b=>b.width/b.height))).then(a=>a.map(x=>x.toFixed(3)).join(" "))`);
 // the busy case is checked on the second photo below; here: menu, Retake
 await c("Page.setInterceptFileChooserDialog",{enabled:true}).catch(()=>{});
 await openMenu("laptop.jpg");
 const menu=await text();ok("menu has Retake",menu.includes("Retake photo"));ok("no Bring back yet",!menu.includes("Bring back the earlier photo"));
 await shot("1-menu");
 // Retaken right away: the app must send the look the seller sees first (no waiting for its save here)
 let before=await api("/api/images/"+iid+"/edit");
 console.log(W,"edit before retake: removeBackground",before?.state?.source?.removeBackground,"rev",before?.revision);
 // the file chooser: set the hidden input's file, as the picker would
 if(process.env.CACHECHECK){await key("Escape");const seen=await sizes();console.log(W,"preview/full aspect before:",seen);await openMenu("laptop.jpg")}
 await click("Retake photo");
 const doc=await c("DOM.getDocument",{depth:-1}),q=await c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][title='Choose the new photo']"});
 ok("retake input",q.nodeIds?.length===1);
 await c("DOM.setFileInputFiles",{nodeId:q.nodeIds[0],files:[P+"headphones.jpg"]});
 const replacing=await has("Replacing the photo…",1500);
 ok("new photo line, waiting for the cutout",await has("New photo in. Its look comes back once the background is removed.",8000));
 console.log(W,"saw Replacing line:",replacing);
 // name: the open photo's file name, from this browser's photo list (the header shows the item's name instead, Spotlight §4)
 const ui=()=>ev("JSON.stringify({disabledTools:document.querySelectorAll('nav[aria-label=Tools] button:disabled').length,aside:!!document.querySelector('main')?.parentElement?.querySelector('aside'),looks:document.body.innerText.includes('Choose now'),name:(JSON.parse(localStorage['studio.photos']||'[]').find(p=>location.hash.endsWith('/'+p.key))?.name||'')})");
 await sleep(2000);console.log(W,"2 s after:",await ui());
 ok("editor usable while the cutout runs",JSON.parse(await ui()).disabledTools===0);
 ok("name follows the photo",JSON.parse(await ui()).name.startsWith("headphones.jpg"));
 await shot("2-done-before-cutout");
 ok("line after the cutout",await has("New photo in. Its look is kept.",+(process.env.CUTMS||20000)));
 await sleep(800);console.log(W,"after cutout:",await ui());
 await shot("2-done-after-cutout");
 if(process.env.CACHECHECK){
  const seen=await sizes();console.log(W,"preview/full aspect after retake:",seen,"(new 1.501, old 1.333)");ok("preview and full show the new photo",seen==="1.501 1.501");
 }
 const after=await api("/api/images/"+iid+"/status");const edit=await api("/api/images/"+iid+"/edit");
 console.log(W,"dims",JSON.stringify(dims0),"->",JSON.stringify([after.width,after.height]),"edit rev",before.revision,"->",edit.revision);
 ok("server has the new photo",after.width!==dims0[0]||after.height!==dims0[1]);
 ok("server kept the removed background",edit.state?.source?.removeBackground===true||(edit.state?.source&&after.processing));ok("look kept (background)",JSON.stringify(edit.state?.background)===JSON.stringify(before.state?.background));
 ok("editor still open on it",(await ev("location.hash")).startsWith("#/photo/"));
 // its cutout comes back
 let st2;for(let i=0;i<+(process.env.CUTLOOPS||120);i++){st2=await api("/api/images/"+iid+"/status");if(st2?.version_revisions?.nobg&&st2.version_revisions.nobg!==st.version_revisions.nobg)break;await sleep(250)}
 console.log(W,"new cutout revision",st2?.version_revisions?.nobg,"was",st.version_revisions.nobg);
 // the menu now offers Bring back; Undo from the line if still there, else the menu
 await openMenu("headphones.jpg");ok("menu has Bring back",(await text()).includes("Bring back the earlier photo"));await key("Escape");
 if(await has("New photo in.",200))await click("Undo");else{await openMenu("headphones.jpg");await click("Bring back the earlier photo")}
 ok("earlier photo back",await has("Earlier photo back, with its edits.",8000));
 if(process.env.CACHECHECK){const seen=await sizes();console.log(W,"preview/full aspect after undo:",seen);ok("preview and full show the old photo again",seen==="1.333 1.333")}
 const back=await api("/api/images/"+iid+"/status");ok("server has the earlier photo",back.width===dims0[0]&&back.height===dims0[1]);
 await shot("3-undone");ok("old name back",JSON.parse(await ui()).name.startsWith("laptop.jpg"));
 // Opened again later, the earlier photo has its own cutout, never the retaken one's, on the screen and in what's saved
 const own=(await api("/api/images/"+iid+"/edit"))?.state?.source?.cutoutRevision??st.version_revisions.nobg,theirs=st2?.version_revisions?.nobg;
 ok("two cutouts to tell apart "+JSON.stringify([own,theirs]),!!theirs&&own!==theirs);
 console.log(W,"after the undo: own cutout",own,", the retaken one's",theirs,", the status names",(await api("/api/images/"+iid+"/status"))?.version_revisions?.nobg);
 await c("Page.reload");await sleep(3500);
 const asked=JSON.parse(await ev(`JSON.stringify([...new Set(performance.getEntriesByType("resource").map(e=>new URL(e.name)).filter(u=>u.pathname==="/api/images/${iid}").map(u=>+u.searchParams.get("revision")).filter(Boolean))])`));
 await shot("5-opened-again");
 ok("still on the photo",(await ev("location.hash")).startsWith("#/photo/"));
 ok("opened again: its own cutout is loaded, not the retaken one's "+JSON.stringify(asked),asked.includes(own)&&!asked.includes(theirs));
 const r0=(await api("/api/images/"+iid+"/edit"))?.revision;
 if(await has("Not now",300))await click("Not now ×");
 await click("Crop");await sleep(300);await click("Turn");let saved;for(let i=0;i<40;i++){await sleep(250);saved=await api("/api/images/"+iid+"/edit");if(saved?.revision>r0)break}
 ok("a change is saved",saved?.revision>r0);ok("and with its own cutout "+saved?.state?.source?.cutoutRevision,saved?.state?.source?.cutoutRevision===own);
 // Busy: a photo whose cutout runs says so before asking for a photo
 await c("Page.navigate",{url:U+"/"});await sleep(900);
 await files(["watch"]);await sleep(1500);
 if(await has("Not now",300))await click("Not now ×");
 await openMenu("watch.jpg");await click("Retake photo");
 ok("busy line",await has("Wait until this photo's background is removed, then retake.",2000));
 await shot("4-busy");
 ok("no page overflow",!(await overflow()));
 console.log(W,"page errors:",JSON.stringify(bad.slice(0,4)));
 ok("no page errors",bad.length===0);
 await c("Page.close").catch(()=>{});close();
 if(problems.length)console.log(`${W}x${H}: PROBLEMS`,JSON.stringify(problems));else console.log(`${W}x${H}: all ok`);
 return problems.length};
let fails=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fails+=await run(W,H)}
end(fails?1:0);
