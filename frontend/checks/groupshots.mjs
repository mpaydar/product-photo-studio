// node groupshots.mjs <base url> <WxH...>: photos taken back to back on Home become one item (grouping, SHA A)
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-g",{recursive:true,force:true});
const CDP=process.env.CDP||"9356";const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+D+"/prof-g","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||600000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch(`http://127.0.0.1:${CDP}/json/version`)).json()}catch{}}
const open=async()=>{const t=await(await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`,{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[],down={};
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Fetch.requestPaused"){const{requestId,request:q}=m.params;const wait=!m.params.responseStatusCode&&down.delay?.(q);if(wait)setTimeout(()=>c("Fetch.continueRequest",{requestId}),wait);else if(m.params.responseStatusCode?down.answer?.(q):down.on?.(q))c("Fetch.failRequest",{requestId,errorReason:"ConnectionReset"});else c("Fetch.continueRequest",{requestId})}else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,down,close:()=>ws.close()}};
let T0=0;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,down,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/groupshots-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
 const click=async s=>{const r=await ev(`(()=>{const b=[...document.querySelectorAll('button,a')].filter(b=>(b.textContent.trim()===${JSON.stringify(s)}||b.ariaLabel===${JSON.stringify(s)})&&b.offsetParent&&!b.disabled);b.at(-1)?.click();return b.length})()`);ok("no button "+s,r>0);await sleep(250)};
 const overflow=()=>ev("document.documentElement.scrollWidth>innerWidth");
 const small=()=>ev("[...document.querySelectorAll('button,a[href]')].filter(b=>b.offsetParent).filter(b=>{const r=b.getBoundingClientRect();return r.width<43.5||r.height<43.5}).map(b=>b.textContent.trim()||b.ariaLabel).join('|')");
 const canvas=()=>ev("(()=>{const r=document.querySelector('[data-collage]').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()");
 const tap=async(x,y)=>{if(touch){await c("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});await c("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]})}else{await c("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",clickCount:1,x,y});await c("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,x,y})}await sleep(250)};
 const drag=async(pts,second)=>{const at=p=>[{x:p[0],y:p[1],id:0},...(second?[{x:second(p)[0],y:second(p)[1],id:1}]:[])];
  if(touch){await c("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:at(pts[0])});for(const p of pts.slice(1)){await c("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:at(p)});await sleep(16)}await c("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await sleep(200);return}
  await c("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",clickCount:1,x:pts[0][0],y:pts[0][1]});for(const p of pts.slice(1)){await c("Input.dispatchMouseEvent",{type:"mouseMoved",button:"left",buttons:1,x:p[0],y:p[1]});await sleep(16)}const l=pts.at(-1);await c("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,x:l[0],y:l[1]});await sleep(200)};
 const line=(a,b)=>Array.from({length:9},(_,i)=>[a[0]+(b[0]-a[0])*i/8,a[1]+(b[1]-a[1])*i/8]);
 const key=async(k,mods=0)=>{await c("Input.dispatchKeyEvent",{type:"keyDown",...(k==="Enter"?{text:"\r",windowsVirtualKeyCode:13}:{}),key:k,code:k.length===1?"Key"+k.toUpperCase():k,modifiers:mods});await c("Input.dispatchKeyEvent",{type:"keyUp",key:k,code:k.length===1?"Key"+k.toUpperCase():k,modifiers:mods});await sleep(150)};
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
 const upFile=async(sel,path)=>{const doc=await c("DOM.getDocument"),q=await c("DOM.querySelector",{nodeId:doc.root.nodeId,selector:sel});await c("DOM.setFileInputFiles",{nodeId:q.nodeId,files:[path]});await ev(`document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new Event('change',{bubbles:true}))`)};
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");await c("Page.reload");await sleep(1200);
 // Photos already on the server (an earlier size's) aren't this size's
 const old=((await api("/api/images")).images||[]).map(i=>i.image_id);
 // Drawn here, a different picture per size and shot (the server keeps one copy of identical files); no EXIF, so the time of the shot counts
 const camera=async(n)=>ev(`(async()=>{const cv=document.createElement('canvas');cv.width=640;cv.height=480;const x=cv.getContext('2d');
  x.fillStyle='hsl(${(n*47+W)%360} 60% 60%)';x.fillRect(0,0,640,480);x.fillStyle='#222';x.fillRect(160+${n}*20,140,320,200);x.font='40px sans-serif';x.fillText('${W} ${n} '+Math.random(),40,440);
  const b=await new Promise(r=>cv.toBlob(r,'image/jpeg',.9));const f=new File([b],'shot${n}.jpg',{type:'image/jpeg'});
  const i=document.querySelector('input[type=file][capture]');if(!i)return 'no camera input';const d=new DataTransfer();d.items.add(f);i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));return 'ok'})()`);
 const home=async()=>{await ev("location.hash=''");for(let t=0;t<40;t++){if(await ev("!!document.querySelector('input[type=file][capture]')"))return;await sleep(100)}};
 const imageIds=()=>ev("JSON.stringify(JSON.parse(localStorage['studio.photos']||'[]').map(p=>p.imageId).filter(Boolean))").then(s=>JSON.parse(s||"[]").filter(i=>!old.includes(i)));
 const itemsOf=async(ids)=>{const all=(await api("/api/items")).items||[];return all.filter(i=>i.photo_ids.some(p=>ids.includes(p)))};
 const waitSent=async(n,ms=20000)=>{for(let t=0;t<ms;t+=250){const ids=await imageIds();if(ids.length>=n)return ids;await sleep(250)}return imageIds()};
 await home();
 ok("the switch on Home, on",await ev("document.querySelector('[data-group-switch] input')?.checked===true"));
 ok("switch label",(await text()).includes("Group photos taken together"));
 // On an empty Home it's on the first screen, by the buttons it's about
 const sw=await ev("(()=>{const r=document.querySelector('[data-group-switch]').getBoundingClientRect();return Math.round(r.bottom)+' of '+innerHeight})()");
 ok("the switch on the first screen: "+sw,parseInt(sw)<=H);
 await shot("0-empty");
 // 5 shots, a few seconds apart, back on Home between them as a seller would be
 for(let n=1;n<=5;n++){ok("shot "+n+" taken",(await camera(n))==="ok");await sleep(n===1?1500:900);await home();await sleep(300)}
 const five=await waitSent(5);ok("5 photos sent: "+five.length,five.length===5);
 let groups=[];for(let t=0;t<30;t++){groups=await itemsOf(five);if(groups.length===1&&groups[0].photo_ids.length===5)break;await sleep(300)}
 ok("one item with the 5 photos: "+JSON.stringify(groups.map(g=>g.photo_ids.length)),groups.length===1&&groups[0].photo_ids.length===5);
 const said=await ev("document.querySelector('[data-joined]')?.textContent||''");
 ok("the line: "+said,/^Added to .+ · 5 photos/.test(said));
 ok("the line is a status",await ev("document.querySelector('[data-joined]')?.getAttribute('role')")==="status");
 ok("no sideways scroll",!(await overflow()));ok("44 px targets: "+await small(),!(await small()));
 await shot("1-five");
 // Undo after upload: the last photo to an item of its own (waits out its cutout)
 const first=groups[0].id;
 await click("Undo");ok("moved: "+await ev("document.querySelector('[data-joined]')?.textContent"),await has("Moved to its own item.",130000));
 let after=[];for(let t=0;t<20;t++){after=await itemsOf(five);if(after.length===2)break;await sleep(300)}
 const sizes=JSON.stringify(after.map(g=>g.photo_ids.length).sort());ok("Undo split 4 + 1: "+sizes,sizes==="[1,4]");
 const undone=after.find(g=>g.id!==first)?.id;
 // Not this item, on the item screen
 await c("Page.navigate",{url:U+"/#/item/"+first});ok("the item screen",await has("Not this item",8000));
 ok("44 px targets on the item: "+await small(),!(await small()));await shot("2-item");
 await ev("document.querySelectorAll('[data-not-this]')[1].click()");
 ok("Not this item said",await has("Moved to an item of its own.",130000));
 let left;for(let t=0;t<20;t++){left=(await api("/api/items/"+first)).photo_ids?.length;if(left===3)break;await sleep(300)}
 ok("3 left after Not this item: "+left,left===3);
 // Put back: the Undo's item back where it came from. That's also the item made before it, so Combine isn't offered twice
 await c("Page.navigate",{url:U+"/#/item/"+undone});await sleep(1500);
 ok("Put back offered",await has("Put back in ",8000));
 ok("no Combine for the same item",!(await text()).includes("Combine with previous item"));
 await clickStart("Put back in ");
 for(let t=0;t<40;t++){if((await ev("location.hash"))==="#/item/"+first)break;await sleep(300)}
 ok("Put back opens the item it came from",(await ev("location.hash"))==="#/item/"+first);
 let back;for(let t=0;t<20;t++){back=(await api("/api/items/"+first)).photo_ids?.length;if(back===4)break;await sleep(300)}
 ok("Put back: 4 photos again: "+back,back===4);
 await shot("3-combined");
 await home();await sleep(600);
 // ✕ closes the line
 if(await ev("!!document.querySelector('[data-joined]')")){await click("Dismiss");await sleep(200)}ok("dismissed",!(await ev("!!document.querySelector('[data-joined]')")));
 // New item on a slow network: a shot taken while it's still moving goes to the new item, not the old one
 const sent=async(n)=>{for(let t=0;t<80;t++){const ids=await imageIds();if(ids.length>=n)return ids;await sleep(250)}return imageIds()};
 const before=(await imageIds()).length;
 ok("shot 8 taken",(await camera(8))==="ok");await sleep(900);await home();await sleep(300);
 const ids8=new Set(await sent(before+1));
 ok("shot 9 taken",(await camera(9))==="ok");await sleep(900);await home();await sleep(300);
 const id9=(await sent(before+2)).find(i=>!ids8.has(i));
 ok("9 joined 8: "+await ev("document.querySelector('[data-joined]')?.textContent||''"),await has("New item",8000));
 await c("Fetch.enable",{patterns:[{urlPattern:"*/api/items",requestStage:"Request"}]});
 down.delay=q=>q.method==="POST"&&/\/api\/items$/.test(q.url)?6000:0;
 const ids9=new Set(await imageIds());
 await click("New item");
 ok("moving while the next shot is taken",await has("Moving…",2000));
 ok("shot 10 taken",(await camera(10))==="ok");await sleep(900);await home();
 const ten=await sent(before+3);const id10=ten.find(i=>!ids9.has(i));
 let with10,with9;for(let t=0;t<200;t++){const all=(await api("/api/items")).items||[];with10=all.find(i=>i.photo_ids.includes(id10));with9=with10?.photo_ids.includes(id9);if(with10&&with10.photo_ids.length===2)break;await sleep(700)}
 const line10=await ev("document.querySelector('[data-joined]')?.textContent||''");
 ok("shot 10's line says the new item: "+line10,/Added to .+ · 2 photos/.test(line10)&&!line10.includes("New item started."));
 ok("shot 10 is in the new item, with shot 9 only: "+JSON.stringify(with10?.photo_ids?.length)+" with 9 "+with9,!!with10&&with10.photo_ids.length===2&&!!with9);
 down.delay=undefined;await c("Fetch.disable");
 await shot("2-newitem-slow");
 // Off: two more shots are two items of their own
 await ev("document.querySelector('[data-group-switch] input').click()");await sleep(200);
 ok("switch off is kept",await ev("localStorage['studio.groupShots']")==="off");
 const known=new Set(await imageIds());
 for(const n of[6,7]){ok("shot "+n+" taken",(await camera(n))==="ok");await sleep(1500);await home();await sleep(300)}
 const seven=await waitSent(known.size+2);const more=seven.filter(i=>!known.has(i));
 let apart=[];for(let t=0;t<20;t++){apart=await itemsOf(more);if(apart.length===2)break;await sleep(300)}
 ok("off: each shot its own item: "+JSON.stringify(apart.map(g=>g.photo_ids.length)),apart.length===2&&apart.every(g=>g.photo_ids.length===1));
 ok("no line when off",!(await ev("!!document.querySelector('[data-joined]')")));
 await shot("2-off");
 ok("no page errors: "+bad.join(" | "),bad.length===0);
 await c("Page.close").catch(()=>{});close();
 if(problems.length)console.log(`${W}x${H}: PROBLEMS`,JSON.stringify(problems));else console.log(`${W}x${H}: all ok`);
 return problems.length};
let fails=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fails+=await run(W,H)}
end(fails?1:0);
