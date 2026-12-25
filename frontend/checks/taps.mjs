// node taps.mjs <base url> <WxH...>: Fix taps ask first (nothing changes until Remove), Cancel changes nothing, a second tap on the same thing within 5 s goes on without asking; an Erase tap still draws a dot (#44)
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-tp",{recursive:true,force:true});
const CDP=process.env.CDP||"9355";const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+D+"/prof-tp","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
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
 if(await has("Not now",300))await click("Not now ×");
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
 // 4. A tap to add where nothing is missing: the hint, no new step, and its button opens Bring back. The server's word is stood in for: its simple cutout has no slivers
 if((await text()).includes("Got it"))await click("Got it");
 await sleep(5200); // past the time in which a tap goes on removing without asking
 await ev("(()=>{const real=window.fetch;window.fetch=async(u,i)=>{const r=await real(u,i);if(window.addsNothing===undefined||!String(u).includes('/select/apply')||!r.ok)return r;return new Response(JSON.stringify({...await r.json(),added:!window.addsNothing}),{status:r.status,headers:{'Content-Type':'application/json'}})}})()");
 const rev3=await rev();await ev("window.addsNothing=true");await tap(...mid(.5,.5));
 ok("a tap where it's cut away asks to add",await has("Add this?",8000));
 const blue=JSON.parse(await ev("(()=>{const l=[...document.querySelectorAll('[role=status]')].find(e=>e.textContent.includes('Add this?')),s=l.lastElementChild,r=l.getBoundingClientRect(),g=document.createRange();g.selectNodeContents(s);const t=g.getBoundingClientRect();return JSON.stringify({says:s.textContent,lines:Math.round(t.height/parseFloat(getComputedStyle(s).lineHeight)),in:t.left>=r.left&&t.right<=r.right&&r.right<=innerWidth&&r.bottom<=innerHeight})})()"));
 // Beside the photo, on a phone held sideways, the column is narrower: three lines there
 ok("adding: says what the blue is, whole, on two lines at most (three sideways) "+JSON.stringify(blue),blue.says==="Blue is what the tap found. Only the missing part you tapped is added. Tap another to add it too."&&blue.lines<=(W>H&&H<500?3:2)&&blue.in);await shot("4-ask-add");await click("Add");
 ok("nothing added: it says so",await has("Nothing to add here with a tap. Use Bring back to paint it in.",8000));await shot("4-nothing-added");
 ok("nothing added: never Brought back",!(await text()).includes("Brought back."));
 const line4=JSON.parse(await ev("(()=>{const l=[...document.querySelectorAll('[role=status]')].find(e=>e.textContent.startsWith('Nothing to add')),r=l.getBoundingClientRect();return JSON.stringify({in:r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,b:[...l.querySelectorAll('button')].map(b=>b.textContent.trim()||b.ariaLabel)})})()"));
 ok("nothing added: on the screen, with Bring back and Close only "+JSON.stringify(line4),line4.in&&line4.b.join()==="Bring back,Close message");
 await sleep(2000);ok("nothing added: the photo keeps its cutout",(await rev())===rev3);
 await ev("[...document.querySelectorAll('[role=status] button')].find(b=>b.textContent.trim()==='Bring back').click()");await sleep(500);
 ok("its button opens Bring back",await ev("[...document.querySelectorAll('button[aria-pressed=true]')].some(b=>b.textContent.trim()==='Bring back'&&b.offsetParent)")&&!(await text()).includes("Nothing to add here"));
 const until4=async(want)=>{let r;for(let i=0;i<40;i++){r=await rev();if(want(r))return true;await sleep(250)}console.log(W,"revision stays",r);return false};
 const top=async(name)=>{await ev(`[...document.querySelectorAll('button')].filter(b=>b.ariaLabel?.startsWith(${JSON.stringify(name)})&&b.offsetParent&&!b.disabled)[0]?.click()`);await sleep(300)};
 await top("Undo");ok("nothing added: the next Undo takes back what came before it",await until4(r=>r!==rev3));
 await top("Redo");ok("and Redo brings it back",await until4(r=>r===rev3));
 await click("Tap");await ev("window.addsNothing=false");await tap(...mid(.5,.5));
 ok("asks to add again",await has("Add this?",8000));await click("Add");ok("something added: Brought back.",await has("Brought back.",8000));
 ok("something added: a new cutout",await until4(r=>r!==rev3));
 await ev("window.addsNothing=true");await click("Less");
 ok("Less that leaves nothing added: it says so, never Brought back",await has("Nothing to add here with a tap.",8000)&&!(await text()).includes("Brought back."));
 ok("Less that leaves nothing added: back on the cutout from before the tap",await until4(r=>r===rev3));
 ok("Less that leaves nothing added: no Redo to a cutout that may be gone",await ev("![...document.querySelectorAll('button')].some(b=>b.ariaLabel?.startsWith('Redo')&&b.offsetParent&&!b.disabled)"));
 await top("Undo");ok("and the next Undo is the one before it, not an empty one",await until4(r=>r!==rev3));await top("Redo");await until4(r=>r===rev3);
 // The same after a stroke drawn since the tap: the tap goes, the stroke stays
 const strokes=async()=>(await api("/api/images/"+iid+"/edit"))?.state?.brush?.length??0;
 await ev("window.addsNothing=false");await tap(...mid(.5,.5));
 ok("asks to add a third time",await has("Add this?",8000));await click("Add");ok("added again",await has("Brought back.",8000)&&await until4(r=>r!==rev3));
 const drawn=await strokes();await click("Erase");await sleep(400);await tap(...mid(.3,.3));let more=0;for(let i=0;i<40&&(more=await strokes())<=drawn;i++)await sleep(250);
 ok("a stroke after the tap",more===drawn+1);ok("its message is still there",(await text()).includes("Brought back."));
 await ev("window.addsNothing=true");await click("Less");ok("Less after a stroke: it says so",await has("Nothing to add here with a tap.",8000));
 ok("Less after a stroke: the tap is taken back, the stroke stays",await until4(r=>r===rev3)&&(await strokes())===more);
 await top("Undo");let left=more;for(let i=0;i<40&&(left=await strokes())===more;i++)await sleep(250);
 ok("then Undo takes back the stroke, on the same cutout",left===drawn&&(await rev())===rev3);
 // 5. Brush tap fix (#44): a single Erase tap still changes the picture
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
