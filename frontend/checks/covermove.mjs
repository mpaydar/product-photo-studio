// covermove.mjs <base url> <WxH...>: a serial cover that lands while the item is being moved stays on, and the save has it; an undone one makes Save ask first
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-covermove",{recursive:true,force:true});
const ch=spawn("google-chrome",["--headless=new","--remote-debugging-port=9360","--user-data-dir="+D+"/prof-covermove","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||150000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch("http://127.0.0.1:9360/json/version")).json()}catch{}}
const open=async()=>{const t=await(await fetch("http://127.0.0.1:9360/json/new?about:blank",{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Fetch.requestPaused")globalThis.onPaused?.(m.params);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,close:()=>ws.close()}};
import {execFileSync} from "node:child_process";
const here=new URL(".",import.meta.url).pathname;
const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});
 const shot=async s=>fs.writeFileSync(`${D}/covermove-${W}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
 const click=async s=>{const r=await ev(`(()=>{const b=[...document.querySelectorAll('button,a')].filter(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);b.at(-1)?.click();return b.length})()`);ok("no button "+s,r>0);await sleep(300);return r>0};
 const body=()=>ev("document.body.innerText");const has=async(s,ms=3000)=>{for(let t=0;t<ms;t+=100){if((await body()).includes(s))return true;await sleep(100)}return false};
 // The photo open in the editor, else the newest (the server may hold photos from an earlier size's run)
 // A different stand-in at each size, so neither is taken for one uploaded before
 const stand=touch?"console":"laptop";
 let old=[];
 const photo=()=>ev("(()=>{const ps=JSON.parse(localStorage['studio.photos']||'[]');const k=decodeURIComponent(location.hash.split('/').pop());const mine=ps.filter(p=>!OLD.includes(p.imageId));return ps.find(p=>p.key===k)||mine.find(p=>p.name===NAME)||mine[0]})()".replace("NAME",JSON.stringify(stand+".jpg")).replace("OLD",JSON.stringify(old)));
 const covers=()=>ev("(()=>{const ps=JSON.parse(localStorage['studio.photos']||'[]');const k=decodeURIComponent(location.hash.split('/').pop());const p=ps.find(p=>p.key===k)||ps[0];const e=JSON.parse(localStorage['studio.edit.'+p.key]||'null');return (e?.state?.covers||[]).length})()");
 // The edit is written to storage a moment after it changes: wait for it
 // On the photo: the stored edit, or the editor's own "Serial covered" chip (the store can lag on a phone)
 const coversAre=async(n,ms=4000)=>{for(let t=0;t<ms;t+=200){const chip=await ev("/Serial covered/.test(document.body.innerText)");if((await covers())===n||(n===1&&chip))return true;await sleep(200)}return false};
 const closeSheet=async()=>{for(let i=0;i<10&&await ev("!!document.querySelector('[role=dialog]')");i++){await c("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});await c("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});await sleep(300)}};
 const missing=()=>ev("!!document.querySelector('[data-missing-cover]')");
 const DL=`${D}/dl-covermove-${W}`;fs.rmSync(DL,{recursive:true,force:true});fs.mkdirSync(DL);await c("Page.setDownloadBehavior",{behavior:"allow",downloadPath:DL});
 const newFile=async(before,ms=15000)=>{for(let t=0;t<ms;t+=200){const f=fs.readdirSync(DL).filter(n=>!n.endsWith(".crdownload")&&!before.includes(n));if(f.length&&fs.statSync(DL+"/"+f[0]).size>0)return f[0];await sleep(200)}return undefined};
 let saves=0;
 const save=async()=>{const before=fs.readdirSync(DL);await click("Save");for(let i=0;i<60;i++){if(await ev("!![...document.querySelectorAll('[role=dialog] a[download]')].find(a=>a.offsetParent)"))break;await sleep(250)}
  await ev("[...document.querySelectorAll('[role=dialog] a[download]')].find(a=>a.offsetParent)?.click()");const f=await newFile(before);if(f){const kept=`${D}/covermove-${W}-${++saves}-${f}`;fs.copyFileSync(DL+"/"+f,kept);fs.unlinkSync(DL+"/"+f);await closeSheet();return kept}await closeSheet();return undefined};
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 // Photos already on the server (an earlier size's): never taken for this size's upload
 old=((await (await fetch(U+"/api/images")).json()).images||[]).map(i=>i.image_id);
 const doc=await c("DOM.getDocument"),q=await c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});await c("DOM.setFileInputFiles",{nodeId:q.nodeIds[0],files:[P+stand+".jpg"]});
 for(let i=0;i<60&&!(await photo())?.imageId;i++)await sleep(250);
 const p=await photo();for(let i=0;i<160;i++){const st=await (await fetch(U+"/api/images/"+p.imageId+"/status")).json();if(st?.version_revisions?.nobg)break;await sleep(250)}
 const st=await (await fetch(U+"/api/images/"+p.imageId+"/status")).json();const [w,h]=[st.width,st.height];
 // The text read: still running until the drag has started, then a serial in the middle of the photo
 let hold=true,served=0,asked=0;
 globalThis.onPaused=async(r)=>{served++;if(r.request.method==="POST")asked++;const body=hold?{status:"running",error:null}:{status:"done",brand:null,model:null,error:null,summary:{lines:2,personal:false},cover:[{id:"s1",kind:"serial",conf:"high",apply:true,why:"serial on a label",box:[Math.round(.35*w),Math.round(.47*h),Math.round(.65*w),Math.round(.53*h)],line_height:.04*h}]};
  return c("Fetch.fulfillRequest",{requestId:r.requestId,responseCode:200,responseHeaders:[{name:"Content-Type",value:"application/json"}],body:Buffer.from(JSON.stringify(body)).toString("base64")})};
 await c("Fetch.enable",{patterns:[{urlPattern:"*/api/images/"+p.imageId+"/text*",requestStage:"Request"}]});
 await ev(`location.hash='#/photo/${p.key}'`);await sleep(3000);for(const s of["Not now ×","Got it"])if(await has(s.replace(" ×",""),300))await click(s);
 ok("no cover before the read",(await covers())===0);
 ok("no sheet left open",!(await ev("!!document.querySelector('[role=dialog]')")));
 // 1. Move the item, and the read lands while the finger is still down
 const r=await ev("(()=>{const cs=[...document.querySelectorAll('[data-stage] canvas')].map(c=>c.getBoundingClientRect()).sort((a,b)=>b.width*b.height-a.width*a.height);const r=cs[0];return{x:r.x,y:r.y,w:r.width,h:r.height}})()");
 const x0=r.x+r.w*.5,y0=r.y+r.h*.62;let x=x0,y=y0;
 const at=(x,y)=>touch?c("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x,y}]}):c("Input.dispatchMouseEvent",{type:"mouseMoved",button:"left",buttons:1,x,y});
 if(touch)await c("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});else await c("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",clickCount:1,x,y});
 for(let i=0;i<6;i++){x+=2;await at(x,y);await sleep(60)}
 hold=false;const servedAt=served;let landed=false;
 for(let i=0;i<200&&!landed;i++){x+=(i%2?-1:1)*2;y+=i%10<5?.5:-.5;await at(x,y);await sleep(50);landed=served>servedAt&&await has("covered",50)}
 for(let i=0;i<8;i++){x+=2;await at(x,y);await sleep(60)}
 if(touch)await c("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});else await c("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,x,y});
 await sleep(1500);await shot("1-after-move");
 ok("the read landed during the move",landed);
 ok("the cover is still on after the move: "+await covers(),await coversAre(1));ok("no undone note",!(await missing()));
 // 2. The save has it: compared with a save where the seller showed it on purpose
 const withCover=await save();ok("saved with the cover",!!withCover);
 const btns=()=>ev("[...document.querySelectorAll('button')].filter(b=>b.offsetParent).map(b=>(b.ariaLabel||b.textContent.trim()).slice(0,24)+(b.disabled?'(off)':'')).filter(t=>/show|undo|redo|cover/i.test(t)).join('|')");
 console.log(W,"before Show:",await btns(),"covers",await covers());
 // Which edits are stored, and with how many covers (a phone showed the chip with none stored)
 console.log(W,"stored:",await ev("JSON.stringify(Object.keys(localStorage).filter(k=>k.startsWith('studio.edit.')).map(k=>[k.slice(12,20),(JSON.parse(localStorage[k])?.state?.covers||[]).length,JSON.parse(localStorage[k])?.unsent]))"),"photos:",await ev("JSON.stringify(JSON.parse(localStorage['studio.photos']||'[]').map(p=>p.key.slice(0,8)))"));
 await click("Show");await sleep(300);console.log(W,"after Show:",await btns());
 if(await has("Show it",300))await click(await has("Show it anyway",100)?"Show it anyway":"Show it");
 await sleep(600);console.log(W,"after Show it:",await btns(),"covers",await covers());
 ok("Show takes the cover off",await coversAre(0));
 ok("shown on purpose: no undone note",!(await missing()));
 const without=await save();ok("saved without, after Show",!!without);
 let d={};if(withCover&&without){try{d=JSON.parse(execFileSync(process.env.PYTHON||"python",[here+"coverdiff.py",withCover,without,".jpg"]).toString())}catch(e){d={error:String(e).slice(0,200)}}}
 console.log(W,"saved with vs without the cover:",JSON.stringify(d));const [bx0,by0,bx1,by1]=d.box||[0,0,0,0];
 ok("the saves differ only in a strip: "+d.changed,d.changed>0&&d.changed<0.12);ok("over the serial: "+JSON.stringify(d.box),bx0>0.2&&bx1<0.8&&by0>0.3&&by1<0.7);
 ok("the covered save is a mosaic there",d.detail_with<0.6*d.detail_without);
 // 3. Undone (not shown): said, and Save asks first
 await ev("[...document.querySelectorAll('button')].filter(b=>/^undo$/i.test(b.ariaLabel||b.textContent.trim())&&b.offsetParent&&!b.disabled).at(-1)?.click()");await sleep(600);
 ok("Undo of Show brings the cover back",await coversAre(1));
 for(let i=0;i<6&&!(await missing());i++){await ev("[...document.querySelectorAll('button')].filter(b=>/^undo$/i.test(b.ariaLabel||b.textContent.trim())&&b.offsetParent&&!b.disabled).at(-1)?.click()");await sleep(600)}
 console.log(W,"after the Undos:",await btns(),"covers",await covers());
 ok("an undone cover is said",await has("A hidden serial number was shown again by Undo.",2000));await shot("2-undone");
 await click("Save");await sleep(1200);
 ok("Save asks first",await ev("!!document.querySelector('[role=dialog] [data-missing-cover]')"));
 ok("no Download while it asks",!(await ev("!![...document.querySelectorAll('[role=dialog] a[download]')].find(a=>a.offsetParent)")));await shot("3-save-asks");
 await click("Hide it again");ok("covered again from Save",await coversAre(1));
 ok("then Download",await ev("!![...document.querySelectorAll('[role=dialog] a[download]')].find(a=>a.offsetParent)"));
 // 4. The seller's own Hide serials, then Undo: said too
 await closeSheet();await sleep(400);
 await click("Show");await sleep(300);if(await has("Show it",300))await click(await has("Show it anyway",100)?"Show it anyway":"Show it");
 ok("Show again: cover off",await coversAre(0));
 const askedBefore=asked;
 await ev("document.querySelector('[aria-haspopup=menu]').click()");await sleep(300);await click("Hide serials");
 // From the read it has: at once, said, no new read (a real one reads three ways and takes a while)
 ok("the seller's Hide serials covers it at once",await coversAre(1,1000));ok("no note yet",!(await missing()));
 ok("and says \"Serial hidden.\"",await has("Serial hidden.",1000));ok("without reading again: "+asked,asked===askedBefore);
 await ev("[...document.querySelectorAll('button')].filter(b=>/^undo$/i.test(b.ariaLabel||b.textContent.trim())&&b.offsetParent&&!b.disabled).at(-1)?.click()");await sleep(600);
 ok("Undo of the seller's Hide serials takes it off",await coversAre(0));
 ok("and says so",await has("A hidden serial number was shown again by Undo.",2000));await shot("4-own-hide-undone");
 ok("no \"Serial hidden.\" beside it",!(await has("Serial hidden.",300)));
 console.log(`${W}x${H}: `+(problems.length?"PROBLEMS: "+problems.join("; "):"all ok"));if(bad.length)console.log("page errors",bad.join(" | "));
 await c("Page.close").catch(()=>{});close();return problems.length};
let fail=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fail+=await run(W,H)}
end(fail?1:0);
