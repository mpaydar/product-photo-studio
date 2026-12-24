// node taps.mjs <base url> <WxH...>: Fix taps ask first (nothing changes until Remove), Cancel changes nothing, a second tap on the same thing within 5 s goes on without asking; an area that is part of the item, or most of the picture, always warns first, also at More; an Erase tap still draws a dot (#44)
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-tp",{recursive:true,force:true});
const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port=9355","--user-data-dir="+D+"/prof-tp","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||150000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch("http://127.0.0.1:9355/json/version")).json()}catch{}}
const open=async()=>{const t=await(await fetch("http://127.0.0.1:9355/json/new?about:blank",{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,close:()=>ws.close()}};
let T0=0;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/taps-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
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
 const api=async p=>ev(`fetch(${JSON.stringify(p)}).then(r=>r.json())`);
 const id=()=>ev("JSON.parse(localStorage['studio.photos']||'[]')[0]?.imageId");
 for(const x of (await (await fetch(U+"/api/images")).json()).images)await fetch(U+"/api/images/"+x.image_id+"?collages=delete",{method:"DELETE"});
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 await files(["headphones"]);
 for(let i=0;i<60&&!(await id());i++)await sleep(250);
 let st;for(let i=0;i<+(process.env.CUTLOOPS||120);i++){st=await api("/api/images/"+(await id())+"/status");if(st?.version_revisions?.nobg)break;await sleep(250)}
 ok("cutout done",!!st?.version_revisions?.nobg);
 await sleep(1200);
 if(await has("Not now",300))await click("Not now ×");if(await has("Is this your item?",800)){await sleep(1200);await click("Yes, looks right")};
 const iid=await id();
 const rev=async()=>(await api("/api/images/"+iid+"/edit"))?.state?.source?.cutoutRevision??null;
 const stageBox=async()=>ev("(()=>{const r=[...document.querySelectorAll('canvas')].sort((a,b)=>b.width*b.height-a.width*a.height)[0].getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()");
 const stagePixels=()=>ev("(()=>{const c=[...document.querySelectorAll('canvas')].sort((a,b)=>b.width*b.height-a.width*a.height)[0];try{return c.toDataURL().length+':'+c.toDataURL().slice(-200)}catch(e){return 'ERR'}})()");
 await click("Fix");
 ok("help line says we ask first",await has("We'll ask first.",4000));
 // Tapping waits for the server's preparation; taps made meanwhile wait too, so wait for it here
 for(let i=0;i<60&&(await has("Getting ready",100));i++)await sleep(250);
 await sleep(500);
 const sb=await stageBox(),mid=(fx,fy)=>[sb.x+sb.w*fx,sb.y+sb.h*fy];
 const rev0=await rev();console.log(W,"revision before",rev0);
 // 1. A tap highlights and asks; nothing changes until Remove
 await tap(...mid(.5,.5));
 ok("asks: Remove this?",await has("Remove this?",8000));
 await shot("1-ask");
 await sleep(2000);
 ok("nothing removed while asking",(await rev())===rev0&&!(await text()).includes("Removed."));
 await click("Cancel");await sleep(1500);
 ok("Cancel changes nothing",(await rev())===rev0&&!(await text()).includes("Remove this?"));
 // 2. Remove after asking
 await tap(...mid(.5,.5));
 ok("asks again",await has("Remove this?",8000));
 await click("Remove");
 ok("Removed. after Remove",await has("Removed.",8000));
 let rev1=rev0;for(let i=0;i<40&&rev1===rev0;i++){await sleep(250);rev1=await rev()}
 ok(`revision changed after Remove (${rev0} → ${rev1})`,rev1!==rev0);
 await shot("2-removed");
 // 3. The rest of the same thing, within 5 s: no second question
 // On phones the covered-part note sits over the photo's bottom: put away first, as a seller would
 if((await text()).includes("Got it"))await click("Got it");
 await tap(...mid(.5,.6));
 let asked=false,removed=false;for(let i=0;i<40&&!removed;i++){const t=await text();asked||=t.includes("Remove this?")||t.includes("Add this?");removed=t.includes("Removed.")&&(await rev())!==rev1;await sleep(200)}
 console.log(W,"second tap:",asked?"asked":"no question",removed?"removed":"not removed","|",(await ev("[...document.querySelectorAll('[role=status],[role=alert]')].map(e=>e.textContent.trim()).filter(Boolean).join(' / ')")).slice(0,160));
 ok("second tap on the same thing goes on without asking",!asked&&removed);
 await shot("3-again");
 // 3b. Never the item without asking. The fake model's areas are discs, so the sizes the server reports are set here
 const PART="This looks like part of your item. Remove anyway?",MOST="This is most of your picture. Remove it?";
 await ev(`(()=>{const real=window.fetch;window.fetch=async(u,i)=>{const r=await real(u,i);if(!String(u).endsWith('/select')||i?.method!=='POST'||!window.__areas)return r;const j=await r.json();j.areas.forEach((a,n)=>Object.assign(a,window.__areas[n]));return new Response(JSON.stringify(j),{status:r.status,headers:{'Content-Type':'application/json'}})}})()`);
 const areas=async(...l)=>ev("window.__areas="+JSON.stringify(l)+";1");
 const settled=async(old)=>{for(let i=0;i<40&&(await rev())===old;i++)await sleep(250);return rev()};
 await sleep(5200);// past the time in which a tap on the same thing isn't asked about
 // More from the question into the item, and Less out of it again; nothing is confirmed, so only the size warns
 await areas({share:.1,inside_item:null},{share:.2,inside_item:null},{share:.7,inside_item:null});
 let r0=await rev();await tap(...mid(.5,.7));ok("a plain area asks plainly",await has("Remove this?",8000));
 while((await text()).includes("Remove this?")&&await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='More')"))await click("More");
 ok("More to most of the picture says so",(await text()).includes(MOST));await shot("4-most");
 await click("Less");ok("Less takes the warning away",(await text()).includes("Remove this?")&&!(await text()).includes(MOST));
 await click("Cancel");await sleep(600);ok("nothing changed by looking",(await rev())===r0);
 // A first tap that is part of the item asks too, and Erase stays the second choice
 await areas({share:.1,inside_item:.9},{share:.2,inside_item:.9},{share:.7,inside_item:.9});
 await tap(...mid(.5,.7));ok("part of the item asks",await has(PART,8000));ok("Erase is offered",await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Use Erase')"));
 ok("no overflow with the warning",!(await overflow()));await shot("5-part");await click("Cancel");await sleep(600);ok("Cancel keeps the item",(await rev())===r0);
 // More after Removed.: asks first, Cancel keeps what was removed, Remove goes on
 await areas({share:.1,inside_item:0},{share:.2,inside_item:0},{share:.4,inside_item:.8});
 await tap(...mid(.5,.7));await has("Remove this?",8000);await click("Remove");ok("removed",await has("Removed.",8000));const r1=await settled(r0);
 for(let i=0;i<2&&!(await text()).includes(PART);i++){await click("More");await sleep(1200)}
 const r2=await rev();ok("More after Removed. asks",(await text()).includes(PART));await sleep(1500);ok("nothing more goes while it asks",(await rev())===r2);await shot("6-more-part");
 await click("Cancel");ok("Cancel is back at Removed.",await has("Removed."));await sleep(800);ok("Cancel keeps what was removed",(await rev())===r2);
 await click("More");await has(PART);await click("Remove");ok("Remove goes on",await has("Removed.",8000));ok("the larger area is removed",(await settled(r2))!==r2);
 await click("Undo");await sleep(1200);ok(`one Undo takes all of it back (${r0} → ${await rev()})`,(await rev())===r0);
 // Two parts, each small, together most of it
 await areas({share:.3,inside_item:null},{share:.3,inside_item:null},{share:.3,inside_item:null});
 await tap(...mid(.38,.7));ok("one part asks plainly",await has("Remove this?",8000));await tap(...mid(.62,.7));ok("together they warn",await has("Together this is most of your picture. Remove it?",8000));
 // The second part, found again, turns out to be the item: it asks before going on
 await areas({share:.3,inside_item:.9},{share:.3,inside_item:.9},{share:.3,inside_item:.9});
 await click("Remove");ok("a part that became the item asks again",await has(PART,8000));await click("Cancel");ok("the first part stays removed",await has("Removed.")&&(await settled(r0))!==r0);
 await click("Undo");await sleep(1200);ok("Undo after that",(await rev())===r0);
 await ev("window.__areas=null;1");
 // 4. Brush tap fix (#44): a single Erase tap still changes the picture
 await click("Erase");await sleep(400);
 const before=await stagePixels();
 await tap(...mid(.3,.35));await sleep(800);
 const after=await stagePixels();
 ok("an Erase tap draws a dot",before!=="ERR"&&before!==after);
 ok("no page overflow",!(await overflow()));
 console.log(W,"page errors:",JSON.stringify(bad.slice(0,4)));
 ok("no page errors",bad.length===0);
 close();
 if(problems.length)console.log(`${W}x${H}: PROBLEMS`,JSON.stringify(problems));else console.log(`${W}x${H}: all ok`);
 return problems.length};
let fails=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fails+=await run(W,H)}
end(fails?1:0);
