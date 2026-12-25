// node slowload.mjs <base url> <WxH...>: a second device with a slow server: opening writes and sends nothing, Save waits for the server's edit, which then shows whole; a failed load holds Save; leaving while loading writes nothing; two tabs: an unchanged or only-turned tab never writes over the other tab's hidden parts
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-sl",{recursive:true,force:true});
const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port=9365","--user-data-dir="+D+"/prof-sl","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||150000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch("http://127.0.0.1:9365/json/version")).json()}catch{}}
const open=async()=>{const t=await(await fetch("http://127.0.0.1:9365/json/new?about:blank",{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.method==="Fetch.requestPaused")globalThis.onPaused?.(m.params);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,close:()=>ws.close()}};
let T0=0;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime","Network"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/slowload-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
 const click=async s=>{const r=await ev(`(()=>{const b=[...document.querySelectorAll('button,a')].filter(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);b.at(-1)?.click();return b.length})()`);ok("no button "+s,r>0);await sleep(250)};
 const drag=async(pts)=>{
  if(touch){await c("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:pts[0][0],y:pts[0][1]}]});for(const p of pts.slice(1)){await c("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:p[0],y:p[1]}]});await sleep(16)}await c("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await sleep(250);return}
  await c("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",clickCount:1,x:pts[0][0],y:pts[0][1]});for(const p of pts.slice(1)){await c("Input.dispatchMouseEvent",{type:"mouseMoved",button:"left",buttons:1,x:p[0],y:p[1]});await sleep(16)}const l=pts.at(-1);await c("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,x:l[0],y:l[1]});await sleep(250)};
 const line=(a,b)=>Array.from({length:13},(_,i)=>[a[0]+(b[0]-a[0])*i/12,a[1]+(b[1]-a[1])*i/12]);
 const key=async(k,mods=0)=>{await c("Input.dispatchKeyEvent",{type:"keyDown",key:k,code:"Key"+k.toUpperCase(),modifiers:mods,windowsVirtualKeyCode:k.toUpperCase().charCodeAt(0)});await c("Input.dispatchKeyEvent",{type:"keyUp",key:k,code:"Key"+k.toUpperCase(),modifiers:mods});await sleep(200)};
 const files=async(list)=>{const doc=await c("DOM.getDocument"),q=await c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});await c("DOM.setFileInputFiles",{nodeId:q.nodeIds[0],files:list.map(f=>P+f+".jpg")})};
 const text=()=>ev("document.body.innerText");
 const has=async(s,ms=3000)=>{for(let t=0;t<ms;t+=100){if((await text()).includes(s))return true;await sleep(100)}return false};
 const api=async p=>ev(`fetch(${JSON.stringify(p)}).then(r=>r.json())`);
 const id=()=>ev("JSON.parse(localStorage['studio.photos']||'[]')[0]?.imageId");
 const ends=()=>ev("JSON.stringify([...document.querySelectorAll('[data-straight-end]')].map(b=>{const r=b.getBoundingClientRect();return[r.x+r.width/2,r.y+r.height/2,r.width,r.height]}))").then(JSON.parse);
 // The stage's own pixels (alpha), along one row: which columns a stroke changed
 const row=(fy)=>ev(`(()=>{const cv=[...document.querySelectorAll('canvas')].sort((a,b)=>b.width*b.height-a.width*a.height)[0];const o=new OffscreenCanvas(cv.width,cv.height),x=o.getContext('2d');x.drawImage(cv,0,0);const y=Math.round(cv.height*${"fy"});const d=x.getImageData(0,y,cv.width,1).data;return Array.from({length:cv.width},(_,i)=>d[i*4+3])})()`.replace('${"fy"}',String(fy)));
 // The local edit (the server refuses version 4 until it draws edges)
 const local=()=>ev("JSON.stringify(Object.entries(localStorage).filter(([k])=>k.startsWith('studio.edit.')).map(([,v])=>JSON.parse(v).state).at(-1))").then(s=>s&&JSON.parse(s));
 for(const x of (await (await fetch(U+"/api/images")).json()).images)await fetch(U+"/api/images/"+x.image_id+"?collages=delete",{method:"DELETE"});
 try{
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 await files(["headphones"]);
 for(let i=0;i<60&&!(await id());i++)await sleep(250);
 let st;for(let i=0;i<120;i++){st=await api("/api/images/"+(await id())+"/status");if(st?.version_revisions?.nobg)break;await sleep(250)}
 ok("cutout done",!!st?.version_revisions?.nobg);await sleep(2500);
 const iid=await id(),key=await ev("JSON.parse(localStorage['studio.photos']||'[]')[0]?.key"),route=await ev("location.hash");
 // This browser's editor closes first, its last save settled: from here it plays the second device only
 await ev("location.hash='#/'");await sleep(2500);
 // The first device's work, on the server: cropped, a part hidden, brighter
 const got=await api("/api/images/"+iid+"/edit");
 // As a real first device's edit: the cutout already applied (the editor would otherwise apply it, a change of its own)
 const mine={...(got.state||{}),source:{removeBackground:true,originalRevision:null,cutoutRevision:st.version_revisions.nobg},subject:got.state?.subject?.mode==="fit"?got.state.subject:{mode:"fit",padding:0.05},version:2,crop:{x:0.2,y:0.1,width:0.6,height:0.8},covers:[{x:0.4,y:0.4,width:0.1,height:0.05,color:"#14161a"}],adjust:{...(got.state?.adjust||{}),brightness:0.3}};
 const put=await ev(`fetch("/api/images/${iid}/edit",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({state:${JSON.stringify(mine)},base_revision:${got.revision??0}})}).then(r=>r.json())`);
 const rev=put?.revision;ok("first device's edit saved: "+JSON.stringify(put).slice(0,120),typeof rev==="number");
 // Straight from the server, not through the page: the page's edit reads are held back on purpose
 const serverNow=async()=>(await fetch(U+"/api/images/"+iid+"/edit")).json();
 const localNow=()=>ev(`localStorage['studio.edit.${key}']||''`);
 const saveDisabled=()=>ev("[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()==='Save'&&b.offsetParent).every(b=>b.disabled)");
 // Each time: this browser as a second device (no copy of the edit), and the edit's GET answered late or not at all
 const T0s=Date.now();let hold="delay";await c("Fetch.enable",{patterns:[{urlPattern:"*/api/images/*/edit",requestStage:"Request"}]});
 const puts=[];globalThis.onPaused=(p)=>{if(p.request.method!=="GET"){try{const b=JSON.parse(p.request.postData||"{}");const st=b.state||{};puts.push({full:st,at:Date.now()-T0s,base:b.base_revision,v:st.version,covers:(st.covers||[]).length,crop:st.crop&&[st.crop.x,st.crop.width].join("/"),br:st.adjust?.brightness,orig:st.source?.originalRevision,cut:st.source?.cutoutRevision,bg:st.background?.kind,texts:(st.texts||[]).length,brush:(st.brush||[]).length})}catch{}return c("Fetch.continueRequest",{requestId:p.requestId})}
  setTimeout(()=>hold==="fail"?c("Fetch.fulfillRequest",{requestId:p.requestId,responseCode:503,responseHeaders:[{name:"Content-Type",value:"application/json"}],body:Buffer.from('{"detail":"busy"}').toString("base64")}):c("Fetch.continueRequest",{requestId:p.requestId}),3000)};
 const open2=async()=>{const t=await(await fetch("http://127.0.0.1:9365/json/new?about:blank",{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={};ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m)};
  const c2=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});await c2("Page.enable");await c2("Page.navigate",{url:U+"/"});await sleep(1500);
  return{ev:async x=>{const r=await c2("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true});return r.result?.value},close2:async()=>{await c2("Page.close").catch(()=>{});ws.close()}}};
 // Home first, so the editor really closes (the same address again would keep the old editor open), then no copy here
 const aside=async()=>{if(await has("Not now ×",600))await click("Not now ×")};
 const open=async()=>{await ev("location.hash='#/'");await sleep(1500);await ev("Object.keys(localStorage).filter(k=>k.startsWith('studio.edit.')).forEach(k=>localStorage.removeItem(k))");await ev(`location.hash=${JSON.stringify(route)}`);await sleep(1800);await aside()};
 // A. Slow, then in: nothing written or sent while loading, Save waits; then the server's edit whole
 await open();
 ok("A: Save waits while loading",await saveDisabled());
 ok("A: nothing written while loading: "+(await localNow()).slice(0,80),(await localNow())==="");
 await sleep(3000);
 const a=JSON.parse((await localNow())||"null");
 ok("A: the server's edit, whole: "+JSON.stringify(a?.state?.crop),a&&JSON.stringify(a.state.crop)===JSON.stringify(mine.crop)&&a.state.covers?.length===1&&a.state.adjust.brightness===0.3&&a.unsent===false);
 ok("A: Save open once in",!(await saveDisabled()));
 await sleep(1500);
 const sa=await serverNow();
 const diff=(x,y)=>{const out={};for(const k of new Set([...Object.keys(x||{}),...Object.keys(y||{})]))if(JSON.stringify(x?.[k])!==JSON.stringify(y?.[k]))out[k]=[x?.[k],y?.[k]];return out};
 const firstBefore=puts.length?diff(puts.at(-1).full,mine):{};
 ok("A: nothing sent over it: revision "+sa.revision+" put vs first device's: "+JSON.stringify(firstBefore).slice(0,900)+" puts "+JSON.stringify(puts.map(({full,...p})=>p))+" server "+JSON.stringify({v:sa.state?.version,adjust:sa.state?.adjust,bg:sa.state?.background,src:sa.state?.source}),sa.revision===rev);puts.length=0;
 await shot("a-loaded");
 // B. The load fails, with no copy here: Save stays held, with the reason
 hold="fail";await open();await sleep(2500);
 const screen=async()=>JSON.stringify(String(await ev("document.body.innerText")).replace(/\s+/g," ").slice(0,600));
 const bSays=await has("Couldn't load this photo's edits.",2000);ok("B: says the edits couldn't be loaded"+(bSays?"":" "+await screen()+" in DOM "+await ev("document.body.textContent.includes(\"Couldn't load this photo\")")),bSays);
 ok("B: Save held",await saveDisabled());
 ok("B: nothing written",(await localNow())==="");
 await shot("b-failed");
 // C. Leaving while loading: nothing written, nothing sent
 hold="delay";await open();
 await c("Page.navigate",{url:U+"/"});await sleep(4000);
 ok("C: nothing written on leaving",(await localNow())==="");
 const sc=await serverNow();ok("C: nothing sent: revision "+sc.revision,sc.revision===rev);
 await c("Fetch.disable");hold="none";
 // D and E, Akil's: two tabs of this browser. Tab 2 hides a part (as its saver does: server, then the shared copy)
 const tab2=await open2();
 // The server part from here (tab 2's page only writes the shared copy): what tab 2's saver sends, without its page timing
 const hideIn2=async(x)=>{const g=await serverNow();if(!g?.state)throw new Error("no edit on the server: "+JSON.stringify(g).slice(0,200));
  const st={...g.state,version:Math.max(2,g.state.version||1),covers:[...(g.state.covers||[]),{x,y:0.6,width:0.08,height:0.05,color:"#14161a"}]};
  const r=await (await fetch(U+"/api/images/"+iid+"/edit",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({state:st,base_revision:g.revision})})).json();
  if(typeof r?.revision!=="number")throw new Error("tab 2's save refused: "+JSON.stringify(r).slice(0,200));
  const w=await tab2.ev(`(localStorage['studio.edit.${key}']=JSON.stringify(${JSON.stringify({state:st,base:r.revision,unsent:false})}),"ok")`);
  if(w!=="ok")throw new Error("tab 2 could not write its copy");return st.covers.length};
 // D: tab 1 open and changed nothing; tab 2 hides; tab 1 goes Home
 await c("Page.navigate",{url:U+"/"+route});await sleep(2500);
 const n1=await hideIn2(0.1);
 await ev("location.hash='#/'");await sleep(2500);
 const dl=JSON.parse((await localNow())||"null"),ds=await serverNow();
 ok("D: tab 1 unchanged, Home: the other tab's hidden parts stay ("+n1+"): here "+dl?.state?.covers?.length+", server "+ds.state?.covers?.length,dl?.state?.covers?.length===n1&&ds.state?.covers?.length===n1);
 // E: tab 1 open; tab 2 hides another; tab 1 only turns the photo
 await ev(`location.hash=${JSON.stringify(route)}`);await sleep(2500);
 const n2=await hideIn2(0.3);
 await aside();await click("Crop");if(!(await has("Turn",4000)))ok("E: the Crop panel "+await screen(),false);await sleep(300);await click("Turn");await sleep(400);if(touch&&await has("Done",300))await click("Done");
 await sleep(2500);await ev("location.hash='#/'");await sleep(2500);
 const el=JSON.parse((await localNow())||"null"),es=await serverNow();
 ok("E: tab 1 turned only: turned, and the hidden parts stay ("+n2+"): here "+el?.state?.covers?.length+"/"+el?.state?.orient?.rotate+", server "+es.state?.covers?.length+"/"+es.state?.orient?.rotate,
  el?.state?.covers?.length===n2&&es.state?.covers?.length===n2&&el?.state?.orient?.rotate!==0&&es.state?.orient?.rotate!==0);
 await tab2.close2();
 const real=bad.filter(b=>!/503|busy|Failed to load resource/i.test(b));ok("no page errors: "+real.join("|"),real.length===0);
 }finally{
  globalThis.onPaused=undefined;
  for(const x of (await (await fetch(U+"/api/images")).json()).images)await fetch(U+"/api/images/"+x.image_id+"?collages=delete",{method:"DELETE"}).catch(()=>{});
  await c("Page.close").catch(()=>{});close();
 }
 if(problems.length)console.log(`${W}x${H}: PROBLEMS`,JSON.stringify(problems));else console.log(`${W}x${H}: all ok`);
 return problems.length};
let fails=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fails+=await run(W,H)}
end(fails?1:0);
