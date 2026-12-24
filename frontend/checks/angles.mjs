// node angles.mjs <base url> <WxH...>: angles while the first cutout runs (UX 2026-12-23 §2), with Items on
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t)),PORT=process.env.CDP||9349;
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-ang"+PORT,{recursive:true,force:true});
const ch=spawn("google-chrome",["--headless=new","--remote-debugging-port="+PORT,"--user-data-dir="+D+"/prof-ang"+PORT,"--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||150000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch("http://127.0.0.1:"+PORT+"/json/version")).json()}catch{}}
const open=async()=>{const t=await(await fetch("http://127.0.0.1:"+PORT+"/json/new?about:blank",{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,close:()=>ws.close()}};
let T0=0;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/angles-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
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
 await c("Page.navigate",{url:U+"/"});await sleep(900);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 // A different stand-in at each size, so neither is taken for one uploaded before
 const [mainPhoto,anglePhoto]=touch?["laptop","headphones"]:["console","watch"];
 await files([mainPhoto]);
 // The card, above the listing's first question, at once
 const card=()=>ev("document.querySelector('[data-angles]')?.innerText||''");
 let t0="";for(let t=0;t<6000&&!t0;t+=100){t0=await card();if(!t0)await sleep(100)}
 ok("the angles card shows: "+JSON.stringify(t0),/Next: /.test(t0)&&t0.includes("While we work")&&/Shot 2 of \d+/.test(t0));
 ok("above the listing's question",await ev("(()=>{const a=document.querySelector('[data-angles]');const q=[...document.querySelectorAll('h1,h2,p,legend')].find(e=>/What are you selling\\?|Is this an? \\w+\\?/.test(e.textContent));return !!a&&!!q&&a.getBoundingClientRect().top<q.getBoundingClientRect().top})()"));
 ok("no Skip on the first card",!t0.includes("Skip this one"));
 ok("the first card can be closed: Not now",t0.includes("Not now"));
 ok("no page overflow",!(await overflow()));
 const tiny=await small();ok("small targets: "+tiny,!tiny.split("|").some(x=>/^(Take it|Skip this one)/.test(x)));
 await shot("1-card");
 // [Take it]: one photo, on that shot of the item
 // The photo open in the editor (the server may hold photos from an earlier size's run)
 const here=()=>ev("(()=>{const k=decodeURIComponent(location.hash.split('/').pop());return JSON.parse(localStorage['studio.photos']||'[]').find(p=>p.key===k)})()");
 const opened=await here();const imageId=opened?.imageId;console.log(W,"editor has",opened?.name);
 const before=await ev(`fetch('/api/images/${imageId}/status').then(r=>r.json()).then(s=>fetch('/api/items/'+s.item_id)).then(r=>r.json())`);
 const doc=await c("DOM.getDocument"),q=await c("DOM.querySelector",{nodeId:doc.root.nodeId,selector:"[data-angles] input[type=file]"});
 ok("a camera input on the card",!!q.nodeId);
 const want=/Next: (.+)/.exec(t0)?.[1]?.split("\n")[0];
 if(q.nodeId){await c("DOM.setFileInputFiles",{nodeId:q.nodeId,files:[P+anglePhoto+".jpg"]});await ev("document.querySelector('[data-angles] input[type=file]').dispatchEvent(new Event('change',{bubbles:true}))")}
 let t1="";for(let t=0;t<15000;t+=200){t1=await card();if(/added\./.test(t1))break;await sleep(200)}
 ok("✓ added, with the count: "+JSON.stringify(t1),/✓ .+ added\. \d+ of \d+/.test(t1));
 ok("then the next shot: Shot 3",/Shot 3 of \d+/.test(t1));
 ok("Skip this one from the second card",t1.includes("Skip this one"));
 const after=await ev(`fetch('/api/items/${before.id}').then(r=>r.json())`);
 ok(`the item has the photo: ${before.photo_ids?.length} → ${after.photo_ids?.length}`,after.photo_ids?.length===(before.photo_ids?.length||0)+1);
 ok("on the shot the card named",Object.values(after.shots||{}).some(s=>s.shot_id&&s.shot_id!==before.shots?.[imageId]?.shot_id));
 console.log(W,"first card was",JSON.stringify(want));
 await shot("2-next");
 // Skip: the next shot
 await click("Skip this one");await sleep(300);
 const t3=await card();ok("Skip moves on: Shot 4, or the summary after the last: "+JSON.stringify(t3.slice(0,80)),/Shot 4 of \d+/.test(t3)||/\d+ of \d+ shots/.test(t3));
 ok("no page overflow after",!(await overflow()));
 // Opened again: the card starts as the summary of done and missing
 const photoKey=opened?.key;
 await c("Page.navigate",{url:U+"/"});await sleep(1200);await c("Page.navigate",{url:U+"/#/photo/"+photoKey});
 let t2="";for(let t=0;t<6000;t+=200){t2=await ev("document.querySelector('[data-angles=summary]')?.innerText||''");if(t2)break;await sleep(200)}
 ok("reopened: the summary: "+JSON.stringify(t2.slice(0,200)),/\d+ of \d+ shots/.test(t2)&&t2.includes("Missing ones are optional")&&t2.includes("Missing"));
 ok("reopened: Take the missing",/Take the \d+ missing/.test(t2));
 await shot("3-summary");
 await c("Page.close").catch(()=>{});close();
 if(problems.length)console.log(`${W}x${H}: PROBLEMS`,JSON.stringify(problems));else console.log(`${W}x${H}: all ok`);
 return problems.length};
let fails=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fails+=await run(W,H)}
end(fails?1:0);
