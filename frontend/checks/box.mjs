// node box.mjs <base url> <WxH...>: the box around the item. Put one, move it by its middle and a corner, Cancel, Use this box, Undo, the whole photo; it stays on its spot of the photo in every turn. Needs a server with boxes
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-box",{recursive:true,force:true});
const CDP=process.env.CDP||"9355";const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+D+"/prof-box","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||400000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch(`http://127.0.0.1:${CDP}/json/version`)).json()}catch{}}
const open=async()=>{const t=await(await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`,{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,close:()=>ws.close()}};
let T0=0;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/box-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
 const click=async s=>{const r=await ev(`(()=>{const b=[...document.querySelectorAll('button,a')].filter(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);b.at(-1)?.click();return b.length})()`);ok("no button "+s,r>0);await sleep(250)};
 const tap=async(x,y)=>{if(touch){await c("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});await c("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]})}else{await c("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",clickCount:1,x,y});await c("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,x,y})}await sleep(250)};
 const drag=async(pts,second)=>{const at=p=>[{x:p[0],y:p[1],id:0},...(second?[{x:second(p)[0],y:second(p)[1],id:1}]:[])];
  if(touch){await c("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:at(pts[0])});for(const p of pts.slice(1)){await c("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:at(p)});await sleep(16)}await c("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await sleep(200);return}
  await c("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",clickCount:1,x:pts[0][0],y:pts[0][1]});for(const p of pts.slice(1)){await c("Input.dispatchMouseEvent",{type:"mouseMoved",button:"left",buttons:1,x:p[0],y:p[1]});await sleep(16)}const l=pts.at(-1);await c("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,x:l[0],y:l[1]});await sleep(200)};
 const line=(a,b)=>Array.from({length:9},(_,i)=>[a[0]+(b[0]-a[0])*i/8,a[1]+(b[1]-a[1])*i/8]);
 const files=async(list)=>{const doc=await c("DOM.getDocument"),q=await c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});await c("DOM.setFileInputFiles",{nodeId:q.nodeIds[0],files:list.map(f=>P+f+".jpg")})};
 await c("Network.enable");
 const text=()=>ev("document.body.innerText");
 const has=async(s,ms=3000)=>{for(let t=0;t<ms;t+=100){if((await text()).includes(s))return true;await sleep(100)}return false};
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
 await click("Fix");
 await sleep(700);
 // --- the box
 const status=()=>api("/api/images/"+iid+"/status"),near=(a,b,by=.02)=>Math.abs(a-b)<=by;
 const boxes=async()=>(await status())?.cutout_boxes;
 ok("the server knows boxes",!!(await boxes()));
 const first=await rev()??st?.version_revisions?.nobg;
 // The frame's place on the photo as shown, from 0 to 1, and in the page's px
 const frame=async()=>JSON.parse(await ev("(()=>{const f=document.querySelector('[data-item-box]');if(!f)return 'null';const b=f.getBoundingClientRect(),p=[...document.querySelectorAll('canvas[role=img]')][0].getBoundingClientRect();return JSON.stringify({l:b.left,t:b.top,r:b.right,b:b.bottom,x:(b.left-p.left)/p.width,y:(b.top-p.top)/p.height,w:b.width/p.width,h:b.height/p.height,pw:p.width,ph:p.height,inside:p.left>=-1&&p.right<=innerWidth+1&&p.top>=-1})})()"));
 const button=s=>ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(s)}&&b.offsetParent);if(!b)return null;b.scrollIntoView({block:'nearest'});const r=b.getBoundingClientRect();return JSON.stringify({off:b.disabled,h:r.height,in:r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight+1})})()`).then(x=>x&&JSON.parse(x));
 await click("Put a box around your item");await sleep(500);
 let f=await frame();
 ok("the box shows, a little inside the photo "+JSON.stringify(f),f&&near(f.x,.1)&&near(f.y,.1)&&near(f.w,.8)&&near(f.h,.8)&&f.inside);
 ok("says what it does",await has("Put the box around your item. Other things outside it are left out. Your full photo is kept."));
 for(const b of["Use this box","Cancel"]){const r=await button(b);ok(b+": can be reached, 44 px "+JSON.stringify(r),r&&r.in&&r.h>=43.5)}
 ok("no whole photo to go back to yet",!(await button("Use the whole photo")));
 await shot("1-start");
 // A finger 20 px beside the corner still has it (56 px across)
 await drag(line([f.r-14,f.b-14],[f.r-14-f.pw*.2,f.b-14-f.ph*.1]));await sleep(250);
 let g=await frame();ok("the corner follows, the opposite one stays "+JSON.stringify(g),near(g.w,.6)&&near(g.h,.7)&&near(g.x,.1)&&near(g.y,.1));
 await drag(line([(g.l+g.r)/2,(g.t+g.b)/2],[(g.l+g.r)/2+g.pw*.05,(g.t+g.b)/2+g.ph*.05]));await sleep(250);
 let m=await frame();ok("the middle moves it whole "+JSON.stringify(m),near(m.x,.15)&&near(m.y,.15)&&near(m.w,g.w,.005)&&near(m.h,g.h,.005));
 ok("no swipe to another photo, no zoom",(await id())===iid&&near(m.pw,f.pw,1)&&(await ev("location.hash")).startsWith("#/photo/"));
 ok("nothing is sent while it's dragged",(await rev()??first)===first);
 await click("Cancel");await sleep(500);
 ok("Cancel: no box, no new version",!(await frame())&&Object.keys(await boxes()).length===1);
 // Two moves, one step
 await click("Put a box around your item");await sleep(400);f=await frame();
 await drag(line([f.r-4,f.b-4],[f.r-4-f.pw*.1,f.b-4-f.ph*.1]));await sleep(150);f=await frame();
 await drag(line([f.l+4,f.t+4],[f.l+4+f.pw*.05,f.t+4+f.ph*.05]));await sleep(250);
 const want=await frame();await click("Use this box");
 let after=first;for(let i=0;i<60&&after===first;i++){await sleep(250);after=await rev()??first}
 ok("a new version is saved in the edit",after!==first);
 const kept=(await boxes())?.[after];
 ok("the server has the box that was drawn "+JSON.stringify([kept,want]),kept&&near(kept.box.x,want.x,.01)&&near(kept.box.y,want.y,.01)&&near(kept.box.w,want.w,.01)&&near(kept.box.h,want.h,.01));
 const says=["We found no item in the box, so the box isn't used.","We cut off something thin at the box, like a cable.","We left out something beside your item."];
 const said=kept?.empty?says[0]:kept?.cut?.length?says[1]:kept?.left_out?says[2]:"";
 if(said)await has(said);const page=await text();
 ok("says what the server found, and only that: "+(said||"nothing to say"),says.every(s=>page.includes(s)===(s===said))&&!page.includes("reaches past the box"));
 await shot("2-used");
 await click("Undo");for(let i=0;i<40&&(await rev())!==first;i++)await sleep(250);
 ok("one Undo: the cutout from before",(await rev())===first);
 ok("and its box, none, with it",!!(await button("Put a box around your item")));
 await click("Redo");for(let i=0;i<40&&(await rev())!==after;i++)await sleep(250);
 ok("Redo: the box is back",!!(await button("Change the box around your item")));
 // The same spot of the photo in every turn, mirrored too
 const spot=(b,turn,flip)=>{let x=turn===0?b.x:turn===1?1-b.y-b.h:turn===2?1-b.x-b.w:b.y,y=turn===0?b.y:turn===1?b.x:turn===2?1-b.y-b.h:1-b.x-b.w;const[w,h]=turn%2?[b.h,b.w]:[b.w,b.h];if(flip)x=1-x-w;return{x,y,w,h}};
 if(kept)for(let n=0;n<8;n++){
  const o=(await api("/api/images/"+iid+"/edit"))?.state?.orient??{rotate:0,flip:false};
  await click("Change the box around your item");await sleep(400);
  const at=await frame(),e=spot(kept.box,o.rotate/90,o.flip);
  ok(`turned ${o.rotate}${o.flip?", mirrored":""}: same spot ${JSON.stringify([at,e])}`,at&&["x","y","w","h"].every(k=>near(at[k],e[k],.015)));
  ok("unchanged, it can't be sent again",(await button("Use this box"))?.off===true);
  if(n===1)await shot("3-turned");
  await click("Cancel");await sleep(200);
  await click("Crop");await sleep(300);await click(n===3?"Mirror":"Turn");
  for(let i=0;i<24;i++){await sleep(250);const now=(await api("/api/images/"+iid+"/edit"))?.state?.orient;if(now&&(now.rotate!==o.rotate||now.flip!==o.flip))break}
  await click("Fix");await sleep(400);
 }
 await click("Change the box around your item");await sleep(400);await click("Use the whole photo");
 let whole=after;for(let i=0;i<60&&whole===after;i++){await sleep(250);whole=await rev()??after}
 ok("the whole photo: a new version without a box",whole!==after&&(await boxes())?.[whole]===null);
 ok("the full photo is kept",(await ev(`fetch('/api/images/${iid}').then(r=>r.status)`))===200);
 await shot("4-whole");
 // Changed somewhere else meanwhile: the newest cutout comes on the screen, the drawn box stays, and nothing is lost
 const theirs=await ev(`fetch('/api/images/${iid}/box',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({box:{x:.2,y:.2,w:.6,h:.6},revision:${whole},newest_revision:${whole}})}).then(r=>r.json()).then(b=>b.revision)`);
 ok("another window made a version "+theirs,theirs>whole);
 await click("Put a box around your item");await sleep(400);f=await frame();
 await drag(line([f.r-4,f.b-4],[f.r-4-f.pw*.15,f.b-4-f.ph*.05]));await sleep(250);
 const mine=await frame();await click("Use this box");
 ok("says that it was changed somewhere else",await has("This cutout was changed somewhere else, so you see the newest one now. Your change isn't in it yet. Please try again.",8000));
 for(let i=0;i<40&&(await rev())!==theirs;i++)await sleep(250);
 ok("the newest cutout is on the screen",(await rev())===theirs);
 const still=await frame();ok("the drawn box is still there "+JSON.stringify([mine,still]),still&&["x","y","w","h"].every(k=>near(still[k],mine[k],.01)));
 await shot("5-changed");
 await click("Use this box");let own=theirs;for(let i=0;i<60&&own===theirs;i++){await sleep(250);own=await rev()??theirs}
 const got=(await boxes())?.[own];ok("sent again, it's used",own!==theirs&&got&&near(got.box.w,mine.w,.01)&&near(got.box.h,mine.h,.01));
 await click("Undo");for(let i=0;i<40&&(await rev())!==theirs;i++)await sleep(250);ok("Undo: the other window's cutout",(await rev())===theirs);
 await click("Undo");for(let i=0;i<40&&(await rev())!==whole;i++)await sleep(250);ok("Undo again: the seller's own from before",(await rev())===whole);
 // After an Undo the version on the screen is an older one: the box can still be changed
 await click("Put a box around your item");await sleep(400);f=await frame();await drag(line([f.l+4,f.t+4],[f.l+4+f.pw*.05,f.t+4+f.ph*.05]));await sleep(200);
 // The server's word that the box couldn't be used is made up here, on its real answer
 await ev(`(()=>{const real=window.fetch;window.fetch=async(u,o)=>{const r=await real(u,o);if(o?.method!=="PUT"||!String(u).endsWith("/box"))return r;window.fetch=real;const b=await r.json();if(b.cutout_boxes?.[b.revision])b.cutout_boxes[b.revision].error={code:"box_failed",message:"x"};return new Response(JSON.stringify(b),{status:r.status,headers:{"Content-Type":"application/json"}})}})()`);
 await click("Use this box");
 ok("a box that couldn't be used is told calmly",await has("We couldn't use the box this time. Your photo is fine.",8000));
 ok("after an Undo it was still accepted",(await rev())!==theirs&&!(await text()).includes("changed somewhere else"));
 await shot("6-failed");
 await click("Try again");let gone=false;for(let i=0;i<40&&!gone;i++){await sleep(250);gone=!(await text()).includes("We couldn't use the box this time.")}
 ok("Try again: used, and the message goes",gone);
 // Leaving Fix cutout while the answer is on its way: it still counts, as one step, and no box stays open
 const slow=(fail)=>ev(`(()=>{const real=window.fetch;window.sent=0;window.answered=0;window.fetch=async(u,o)=>{if(o?.method!=="PUT"||!String(u).endsWith("/box"))return real(u,o);window.fetch=real;window.sent=1;await new Promise(r=>setTimeout(r,2500));const r=${fail}?new Response(JSON.stringify({error:{code:"internal",message:"The server had a problem."}}),{status:500,headers:{"Content-Type":"application/json"}}):await real(u,o);window.answered=1;return r}})()`);
 const answered=async()=>{for(let i=0;i<40&&!(await ev("window.answered"));i++)await sleep(150);await sleep(500);return await ev("window.answered")===1};
 const pull=async()=>{await click("Change the box around your item");await sleep(400);const b=await frame();await drag(line([b.r-4,b.b-4],[b.r-4-b.pw*.06,b.b-4-b.ph*.06]));await sleep(200);return frame()};
 const before=await rev();const p1=await pull();await slow(false);await click("Use this box");
 ok("while it's sent, nothing can be sent twice",(await button("Use this box"))?.off===true&&(await button("Cancel"))?.off===true);
 await click("Crop");ok("left before the answer",await ev("window.sent===1&&window.answered===0")&&!(await frame()));
 ok("the answer came",await answered());let late=before;for(let i=0;i<40&&late===before;i++){await sleep(250);late=await rev()}
 const lb=(await boxes())?.[late];ok("the box still counts "+JSON.stringify([lb?.box,p1]),late!==before&&lb&&near(lb.box.w,p1.w,.01)&&near(lb.box.h,p1.h,.01));
 ok("no box opens over Crop",!(await frame()));await click("Fix");await sleep(400);
 ok("back in Fix: closed, no old message",!(await frame())&&!!(await button("Change the box around your item"))&&!(await text()).includes("Updating the cutout"));
 await shot("7-left");
 await click("Undo");for(let i=0;i<40&&(await rev())!==before;i++)await sleep(250);ok("one Undo takes it back",(await rev())===before);
 // The same with an answer that fails: nothing changes, and coming back says so with the box still drawn
 const p2=await pull();await slow(true);await click("Use this box");await click("Crop");ok("the failure came",await answered());
 ok("nothing changed",(await rev())===before&&!(await frame()));
 ok("said at once, over Crop",await has("We couldn't use the box this time. Your photo is fine."));
 for(const b of["Try again","Change the box"]){const r=await button(b);ok("over Crop, "+b+": can be reached, 44 px "+JSON.stringify(r),r&&r.in&&r.h>=43.5)}
 await shot("8-failed-over-crop");await click("Change the box");await sleep(400);const p3=await frame();
 ok("back in Fix: says what went wrong, the drawn box is still there "+JSON.stringify([p2,p3]),(await text()).includes("The server had a problem.")&&p3&&["x","y","w","h"].every(k=>near(p3[k],p2[k],.01)));
 await click("Cancel");await sleep(300);ok("Cancel: gone, with its message",!(await frame())&&!(await text()).includes("The server had a problem."));
 // Too little free memory, made up here for as long as the page tries by itself (four times, 5 s apart): calm words, the drawn box stays, and it can be sent again at once
 const p4=await pull();
 await ev(`(()=>{const real=window.fetch;window.boxTries=[];window.fetch=async(u,o)=>{if(o?.method!=="PUT"||!String(u).endsWith("/box"))return real(u,o);if(window.boxTries.push(Date.now())===4)window.fetch=real;const m="There is not enough free memory to process photos right now. Close other programs or try again later.";return new Response(JSON.stringify({error:{code:"low_memory",message:m},detail:m}),{status:503,headers:{"Content-Type":"application/json","Retry-After":"60"}})}})()`);
 await click("Use this box");await sleep(7000);ok("busy: at first it only works on it",(await text()).includes("Updating the cutout")&&!(await text()).includes("The app is busy"));
 ok("busy: says to try again in a moment",await has("The app is busy right now. Please try again in a moment.",15000));
 const tries=JSON.parse(await ev("JSON.stringify(window.boxTries)"));ok("busy: four tries, never without a pause "+JSON.stringify(tries.map(t=>t-tries[0])),tries.length===4&&tries.every((t,i)=>!i||t-tries[i-1]>=4900));
 const p5=await frame();ok("busy: the drawn box stays "+JSON.stringify([p4,p5]),p5&&["x","y","w","h"].every(k=>near(p5[k],p4[k],.01)));ok("busy: nothing changed",(await rev())===before);
 ok("busy: it can be sent again at once",(await button("Use this box"))?.off===false);await shot("9-busy");
 await click("Use this box");let calm=before;for(let i=0;i<60&&calm===before;i++){await sleep(250);calm=await rev()}ok("sent again, it's used",calm!==before&&!(await frame()));
 await click("Undo");for(let i=0;i<40&&(await rev())!==before;i++)await sleep(250);ok("Undo after that",(await rev())===before);
 // Leaving while choosing, before anything is sent, drops the drawn box
 await pull();await click("Crop");await sleep(200);await click("Fix");await sleep(400);ok("left while choosing: the box is as it was",!(await frame())&&(await rev())===before);
 // A tap that finds too little free memory twice (made up): sent again by itself, without a note and without a click
 for(let i=0;i<60&&(await has("Getting ready",100));i++)await sleep(250);
 const sb=await stageBox();await tap(sb.x+sb.w*.5,sb.y+sb.h*.5);ok("a tap asks",await has("Remove this?",8000));
 await ev(`(()=>{const real=window.fetch;window.taps=[];window.fetch=async(u,o)=>{if(!String(u).includes("/select/apply"))return real(u,o);window.taps.push(o.body);if(window.taps.length>2){window.fetch=real;return real(u,o)}const m="There is not enough free memory to process photos right now.";return new Response(JSON.stringify({error:{code:"low_memory",message:m},detail:m}),{status:503,headers:{"Content-Type":"application/json","Retry-After":"60"}})}})()`);
 await click("Remove");let told=false,tapped=before;for(let i=0;i<80&&tapped===before;i++){await sleep(250);const t=await text();told||=t.includes("The app is busy")||t.includes("Try again");if(i===12)await shot("10-tap-waits");tapped=await rev()}
 const two=JSON.parse(await ev("JSON.stringify(window.taps)"));ok("the same tap three times "+two.length,two.length===3&&two.every(t=>t===two[0]));
 ok("no note, no Try again meanwhile",!told);ok("and it's removed",tapped!==before&&await has("Removed.",8000));
 await click("Undo");for(let i=0;i<40&&(await rev())!==before;i++)await sleep(250);ok("one Undo takes the tap back",(await rev())===before);
 // A box the server couldn't use by itself, such as the camera's (made up on every answer): told under Looks, no chore, and over no other tool
 const word="We couldn't use the box this time. Your photo is fine.";
 const made=await c("Page.addScriptToEvaluateOnNewDocument",{source:`(()=>{const real=window.fetch,mark=o=>{if(o&&typeof o==="object"){if(o.cutout_boxes?.[${before}])o.cutout_boxes[${before}].error={code:"box_failed",message:"x"};Object.values(o).forEach(mark)}return o};window.fetch=async(u,o)=>{const r=await real(u,o);if(!r.ok||!String(r.headers.get("Content-Type")).includes("json"))return r;return new Response(JSON.stringify(mark(await r.json())),{status:r.status,headers:r.headers})}})()`});
 await c("Page.reload");await sleep(2500);
 ok("the server's own failure is told under Looks",await has(word,8000));ok("no Change the box there",!(await button("Change the box"))&&!!(await button("Close message")||await ev("!!document.querySelector('button[aria-label=\"Close message\"]')")));
 await shot("11-not-used");await click("Crop");await sleep(400);ok("not over Crop",!(await text()).includes(word));
 await c("Page.removeScriptToEvaluateOnNewDocument",{identifier:made.identifier});
 console.log(W,"page errors:",JSON.stringify(bad));if(bad.length)problems.push("page errors");
 console.log(`${W}x${H}:`,problems.length?"PROBLEMS "+JSON.stringify(problems):"all ok");close();return problems.length;
};
let failed=0;for(const s of widths){const[W,H]=s.split("x").map(Number);failed+=await run(W,H)}
end(failed?1:0);
