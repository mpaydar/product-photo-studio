// labels.mjs <base url> <WxH...>: a placed text label: tapped, it shows Edit and Remove under it; Delete/Backspace on a computer; Undo brings it back. Screenshots labels-<W>-<step>.png
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-labels",{recursive:true,force:true});
const ch=spawn("google-chrome",["--headless=new","--remote-debugging-port=9358","--user-data-dir="+D+"/prof-labels","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||150000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch("http://127.0.0.1:9358/json/version")).json()}catch{}}
const open=async()=>{const t=await(await fetch("http://127.0.0.1:9358/json/new?about:blank",{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,close:()=>ws.close()}};
const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,close}=await open(),problems=[],seen=[];const ok=(name,x)=>{if(!x)problems.push(name)};const note=(k,v)=>{seen.push(k+": "+JSON.stringify(v))};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});
 const shot=async s=>fs.writeFileSync(`${D}/labels-${W}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
 const visible=s=>ev(`[...document.querySelectorAll('button,a,[role=button]')].filter(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled).map(b=>{const r=b.getBoundingClientRect();return r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth?"in view":"off screen"})`);
 const click=async s=>{const r=await ev(`(()=>{const b=[...document.querySelectorAll('button,a')].filter(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);b.at(-1)?.click();return b.length})()`);ok("no button "+s,r>0);await sleep(300);return r>0};
 const tap=async(x,y)=>{if(touch){await c("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});await c("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]})}else{await c("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",clickCount:1,x,y});await c("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,x,y})}await sleep(400)};
 const key=async(k,mods=0)=>{const vk={Delete:46,Backspace:8,z:90}[k];await c("Input.dispatchKeyEvent",{type:"rawKeyDown",key:k,code:k.length===1?"Key"+k.toUpperCase():k,modifiers:mods,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk});await c("Input.dispatchKeyEvent",{type:"keyUp",key:k,code:k.length===1?"Key"+k.toUpperCase():k,modifiers:mods,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk});await sleep(400)};
 const body=()=>ev("document.body.innerText");const has=async(s,ms=3000)=>{for(let t=0;t<ms;t+=100){if((await body()).includes(s))return true;await sleep(100)}return false};
 const photo=()=>ev("JSON.parse(localStorage['studio.photos']||'[]')[0]");
 const texts=()=>ev("(()=>{const p=JSON.parse(localStorage['studio.photos']||'[]')[0];const e=JSON.parse(localStorage['studio.edit.'+p.key]||'null');return (e?.state?.texts||[]).map(t=>({text:t.text,x:t.x,y:t.y,size:t.size,align:t.align}))})()");
 const textarea=()=>ev("(()=>{const t=document.querySelector('textarea[aria-label=Text]');if(!t||!t.offsetParent)return null;const r=t.getBoundingClientRect();return{value:t.value,focused:document.activeElement===t,inView:r.bottom>0&&r.top<innerHeight}})()");
 const stage=()=>ev("(()=>{const cs=[...document.querySelectorAll('[data-stage] canvas')].map(c=>c.getBoundingClientRect()).sort((a,b)=>b.width*b.height-a.width*a.height);const r=cs[0];return r&&{x:r.x,y:r.y,w:r.width,h:r.height}})()");
 const panelWords=()=>ev("(()=>{const t=document.querySelector('textarea[aria-label=Text]');const p=t?.closest('section,aside,[role=region],div.space-y-3')?.parentElement;return (p?.innerText||'').replace(/\\s+/g,' ').slice(0,300)})()");
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 const doc=await c("DOM.getDocument"),q=await c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});await c("DOM.setFileInputFiles",{nodeId:q.nodeIds[0],files:[P+"laptop.jpg"]});
 for(let i=0;i<60&&!(await photo())?.imageId;i++)await sleep(250);await sleep(3000);
 const p=await photo();if(!(await ev("location.hash")).includes("/photo/"))await ev(`location.hash='#/photo/${p.key}'`);await sleep(2500);
 for(const s of["Not now ×","Got it"])if(await has(s.replace(" ×",""),300))await click(s);
 const bar=()=>ev("(()=>{const b=document.querySelector('[data-text-actions]');if(!b)return null;const r=b.getBoundingClientRect();return{words:b.innerText.replace(/\\s+/g,' ').trim(),inView:r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth,h:Math.round(Math.min(...[...b.querySelectorAll('button')].map(x=>x.getBoundingClientRect().height)))}})()");
 const until=async(f,ms=3000)=>{for(let t=0;t<ms;t+=150){if(await f())return true;await sleep(150)}return false};
 const count=n=>until(async()=>(await texts()).length===n);
 const undo=()=>ev("[...document.querySelectorAll('button')].filter(b=>/^undo$/i.test(b.ariaLabel||b.textContent.trim())&&b.offsetParent&&!b.disabled).at(-1)?.click()").then(()=>sleep(400));
 const barBtn=s=>ev(`document.querySelector('[data-text-actions]')&&[...document.querySelectorAll('[data-text-actions] button')].find(b=>b.textContent.trim()===${JSON.stringify(s)})?.click()`).then(()=>sleep(400));
 // 1. Place a label, then leave the text tool, as a seller would
 await click("Text");await click("Add text");
 await ev(`(()=>{const i=document.querySelector('textarea[aria-label=Text]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(i,'Like new');i.dispatchEvent(new Event('input',{bubbles:true}))})()`);
 await sleep(600);await ev("document.activeElement?.blur()");await click(touch?"Done":"Looks");await sleep(600);
 ok("label saved",await count(1));ok("no Edit/Remove while nothing is chosen",!(await bar()));await shot("1-placed");
 const s=await stage(),t=(await texts())[0];
 const choose=async()=>{for(const dy of[0,0.5,-0.5,1]){await tap(s.x+t.x*s.w,s.y+(t.y+dy*t.size)*s.h);if(await bar())return true}return false};
 // 2. Tap it: Edit and Remove right under it, in view, 44 px
 ok("tapping the label shows Edit text and Remove label",await choose());const b=await bar();note("bar",b);await shot("2-chosen");
 ok("bar says Edit text, Remove label: "+b?.words,b?.words==="Edit text Remove label");ok("bar in view",b?.inView);ok("bar buttons 44 px: "+b?.h,b?.h>=44);
 // 3. Edit: its words open, focused and in view
 await barBtn("Edit text");const ta=await textarea();note("after Edit",ta);await shot("3-edit");
 ok("Edit text opens its words",ta?.value==="Like new");ok("Edit text focuses the words",ta?.focused);ok("the words in view",ta?.inView);
 ok("Remove label at the top of the panel, in view: "+JSON.stringify(await visible("Remove label")),(await visible("Remove label")).includes("in view"));
 // 4. Remove from the bar, then Undo brings it back
 await ev("document.activeElement?.blur()");if(!(await bar()))await choose();
 await barBtn("Remove label");ok("Remove label takes it away",await count(0));ok("no bar once it's gone",!(await bar()));await shot("4-removed");
 await undo();ok("Undo brings it back",await count(1));
 // 5. On a computer, Delete and Backspace with it chosen (not typing): the text, never the photo
 const photosBefore=await ev("JSON.parse(localStorage['studio.photos']||'[]').length");note("photos before the keys",photosBefore);
 if(!touch){for(const k of["Delete","Backspace"]){await ev("document.activeElement?.blur()");if(!(await bar()))await choose();await key(k);
   ok(k+" removes the chosen text",await count(0));ok(k+" doesn't ask to delete the photo",!(await ev("!!document.querySelector('[role=alertdialog],[role=dialog]')")));
   const n=await ev("JSON.parse(localStorage['studio.photos']||'[]').length");ok("still one photo: "+n+" "+(await ev("location.hash")),n===photosBefore);await undo();ok("Undo after "+k,await count(1))}
  // Typing in the words: Backspace edits the words only
  if(!(await bar()))await choose();await barBtn("Edit text");await key("Backspace");await sleep(500);ok("Backspace while typing keeps the text",(await texts()).length===1)}
 await shot("5-end");
 console.log(`${W}x${H} seen:\n  `+seen.join("\n  "));
 console.log(`${W}x${H}: `+(problems.length?"PROBLEMS: "+problems.join("; "):"all ok"));if(bad.length)console.log("page errors",bad.join(" | "));
 await c("Page.close").catch(()=>{});close();return problems.length};
let fail=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fail+=await run(W,H)}
end(fail?1:0);
