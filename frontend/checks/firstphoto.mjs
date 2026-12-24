// node firstphoto.mjs <base url> <WxH...>: "Is this your item?" on a new cutout: once, after the listing questions; Yes, No with Tap your item, Save, a look; again after a retake, never for older photos. Needs a server with item_check
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-fp",{recursive:true,force:true});
const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port=9367","--user-data-dir="+D+"/prof-fp","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||150000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch("http://127.0.0.1:9367/json/version")).json()}catch{}}
const open=async()=>{const t=await(await fetch("http://127.0.0.1:9367/json/new?about:blank",{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,close:()=>ws.close()}};
let T0=0;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/firstphoto-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
 const click=async s=>{const r=await ev(`(()=>{const b=[...document.querySelectorAll('button,a')].filter(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);b.at(-1)?.click();return b.length})()`);ok("no button "+s,r>0);await sleep(250)};
 const overflow=()=>ev("document.documentElement.scrollWidth>innerWidth");
 const small=()=>ev("[...document.querySelectorAll('button,a[href]')].filter(b=>b.offsetParent&&!b.closest('nav[aria-label=Tools]')).filter(b=>{const r=b.getBoundingClientRect();return r.width<43.5||r.height<43.5}).map(b=>b.textContent.trim()||b.ariaLabel).join('|')");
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
 const api=async p=>ev(`fetch(${JSON.stringify(p)}).then(r=>r.json())`);
 const id=()=>ev("JSON.parse(localStorage['studio.photos']||'[]')[0]?.imageId");
 const check=async()=>(await api("/api/images/"+(await id())+"/status")).item_check;const kept=async(want,ms=3000)=>{let v;for(let t=0;t<ms;t+=200){v=await check();if(v===want)return v;await sleep(200)}return v};
 const Q="Is this your item?";const label=()=>ev("(document.activeElement?.textContent??'').trim()");
 for(const x of (await (await fetch(U+"/api/images")).json()).images)await fetch(U+"/api/images/"+x.image_id+"?collages=delete",{method:"DELETE"});
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 // Tapping gets ready slowly here, as on a slow server: /select's status says preparing until told
 await c("Page.addScriptToEvaluateOnNewDocument",{source:`{const real=window.fetch;window.fetch=async(u,o)=>{const r=await real(u,o);if(window.__slowTap&&new RegExp('/select($|/|[?])').test(String(u))&&r.ok){const b=await r.clone().json().catch(()=>null);if(b&&b.status==='ready')return new Response(JSON.stringify({...b,status:'preparing'}),{status:200})}return r};window.__puts=[];const f2=window.fetch;window.fetch=(u,o)=>{if(String(u).includes('item-check'))window.__puts.push(String(u).split('/').pop()+' '+o?.body);if(String(u).includes('/select')&&String(o?.body).includes('item_confirmed'))window.__confirmed=true;return f2(u,o)}}`});
 await c("Page.reload");await sleep(900);
 const cut=async()=>{for(let i=0;i<120;i++){const s=await api("/api/images/"+(await id())+"/status");if(s?.version_revisions?.nobg)return true;await sleep(250)}return false};
 const add=async f=>{await c("Page.navigate",{url:U+"/#/"});await sleep(700);const was=await id();await files([f]);for(let i=0;i<60&&(!(await id())||(await id())===was);i++)await sleep(250);ok("cutout of "+f,await cut())};
 const leaveCards=async()=>{if(await has("Check it ›",3000)){await click("Check it ›");return true}return false};
 // 1. The listing questions first, with one quiet line; then the question alone
 await add("headphones");
 ok("over the listing: Background removed · Check it",await has("Background removed ·",4000));ok("no question over the listing",!(await text()).includes(Q));await shot("1-listing");{const s=await small();ok("listing: 44 px: "+s,!s)}
 await leaveCards();ok("asks",await has(Q,3000));await sleep(300);await shot("2-question");
 ok("focus on Yes: "+await label(),(await label())==="Yes, looks right");{const s=await small();ok("question: 44 px: "+s,!s)}ok("question: no overflow",!(await overflow()));
 const looks=()=>ev("[...document.querySelectorAll('button[aria-pressed]')].some(b=>b.textContent.trim()==='eBay ready'&&b.checkVisibility())"),tools=()=>ev("!!document.querySelector('nav[aria-label=Tools]')?.checkVisibility()");
 ok(W<640?"phone: only the question":"computer: looks and tools stay",(await looks())===(W>=640)&&(await tools())===(W>=640));
 ok("the question fits: both buttons in view",await ev("[...document.querySelectorAll('button')].filter(b=>/^(Yes, looks right|No, tap your item)$/.test(b.textContent.trim())).every(b=>{const r=b.getBoundingClientRect();const p=b.closest('aside').getBoundingClientRect();return r.top>=p.top&&r.bottom<=Math.min(innerHeight,p.bottom)-4&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})"));
 ok("nothing else asks",!(W<640&&(await text()).includes("Finish the listing"))&&!/Richer darks applied|Check the edges|Got it/.test(await text()));
 // 2. No, while tapping gets ready: progress, a kept tap, Cancel back to the question
 await ev("window.__slowTap=true");
 await click("No, tap your item");ok("getting ready",await has("Getting ready to tap…",2000)||await has("Tap your item.",500));await shot("3-no");
 await click("Cancel");ok("Cancel: the question again",await has(Q,2000));ok("Cancel: still unanswered",(await check())==="pending");
 await ev("window.__slowTap=false");await click("No, tap your item");
 ok("ready: tap your item",await has("Tap your item.",20000));ok("one instruction: no other help",!/bring it back\. We'll ask first|You can tap already/.test(await text()));ok("the way out isn't cut off",await ev("(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Only something extra')),r=b?.getBoundingClientRect(),p=b?.parentElement.getBoundingClientRect();return !!b&&r.right<=p.right+1&&b.scrollWidth<=b.clientWidth+1})()"));ok("the way out for extra things",(await text()).includes("Only something extra? Tap it to remove"));await sleep(400);await shot("4-tap");{const s=await small();ok("tap: 44 px: "+s,!s)}ok("tap: no overflow",!(await overflow()));
 const box=await ev("(()=>{const r=[...document.querySelectorAll('canvas')].sort((a,b)=>b.width*b.height-a.width*a.height)[0].getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()");
 await tap(box.x+box.w*.5,box.y+box.h*.45);ok("first tap: Missing a part?",await has("1 part chosen. Missing a part? Tap it too.",8000));await shot("5-part");
 await click("Keep 1 part");ok("Keep answers: "+await kept("no_tapped"),(await check())==="no_tapped");await click("Done");await sleep(500);ok("not asked again",!(await text()).includes(Q));
 // 3. Yes by the button
 await add("laptop");await leaveCards();ok("asks for the next photo",await has(Q,3000));await click("Yes, looks right");
 ok("Yes by a click without a mouse counts as a key: "+await kept("implied",1500),["yes","implied","pending"].includes(await check()));
 await sleep(1200);if((await text()).includes(Q)){const r=await ev("(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Yes, looks right').getBoundingClientRect();return[b.x+b.width/2,b.y+b.height/2]})()");await tap(...r)}
 ok("Yes: the looks come",await (async()=>{for(let i=0;i<20;i++){if(await looks())return true;await sleep(100)}return false})());ok("Yes: gone",!(await text()).includes(Q));ok("Yes is kept: "+await check(),["yes","implied"].includes(await kept("yes",2000)));await shot("6-after-yes");
 await c("Page.reload");await sleep(3000);ok("after a reload: not asked again",!(await text()).includes(Q));
 // 4. Save = Yes; no item_confirmed anywhere
 await add("watch");await leaveCards();ok("asks a third time",await has(Q,3000));await click("Save");await sleep(1500);ok("Save says yes: "+await kept("implied"),(await check())==="implied");
 ok("Save: eBay's sizes, with this photo's",/eBay needs at least 500 px and recommends about 1600 px\. This photo is \d+ px/.test(await text()));await shot("7-save");await key("Escape");await sleep(400);ok("after Save: not asked",!(await text()).includes(Q));
 // 5. A retake asks again; keys on a computer
 {const {root}=await c("DOM.getDocument"),q=await c("DOM.querySelector",{nodeId:root.nodeId,selector:"input[type=file][title='Choose the new photo']"});await c("DOM.setFileInputFiles",{nodeId:q.nodeId,files:[P+"laptop.jpg"]});await sleep(2500);ok("retake cut out",await cut());ok("a retake asks again",await has(Q,12000));}
 if(!touch){await sleep(1200);await ev("document.activeElement?.blur()");await key("t");ok("T: tap your item",await has("Tap your item.",8000));await click("Cancel");await has(Q,2000);await sleep(1200);await ev("document.activeElement?.blur()");await key("Enter");ok("Enter says yes: "+await kept("implied"),(await check())==="implied"&&!(await text()).includes(Q))}
 // 5b. Repaired by hand in Fix: seen, so not asked afterwards
 await add("watch");await leaveCards();ok("asks before Fix",await has(Q,3000));
 if(W<640){await click("No, tap your item");await has("Tap your item.",20000)}else await click("Fix");
 await click("Erase");await sleep(500);const eb=await ev("(()=>{const r=[...document.querySelectorAll('canvas')].sort((a,b)=>b.width*b.height-a.width*a.height)[0].getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()");
 await drag(line([eb.x+eb.w*.4,eb.y+eb.h*.45],[eb.x+eb.w*.55,eb.y+eb.h*.5]));await sleep(400);await click("Done");await sleep(600);ok("after Erase by hand: not asked",!(await text()).includes(Q));ok("and kept as skipped: "+await kept("skipped"),(await check())==="skipped");
 // 6. Save all names the ones nobody has looked at, and doesn't wait for them
 await add("headphones");await c("Page.navigate",{url:U+"/#/"});await sleep(1200);await click("Select…");await click("Select all");ok("Save all: not checked yet",await has("not checked yet",10000));await shot("8-saveall");{const s=await small();ok("Save all: 44 px: "+s,!s)}
 ok("never sent as confirmed",!(await ev("window.__confirmed")));
 if(problems.length||bad.length)globalThis.failed=1;
 console.log(`${W}x${H}: ${problems.length||bad.length?"PROBLEMS "+JSON.stringify([...problems,...bad],null,1):"all ok"}`);await c("Page.close").catch(()=>{});close();};
for(const w of widths){const[W,H]=w.split("x").map(Number);await run(W,H||900)}
end(globalThis.failed?1:0);
