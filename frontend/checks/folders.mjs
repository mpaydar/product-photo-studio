// node folders.mjs <base url> <WxH...>: Home's Folders, Put in folder with a new folder, the toast and its Undo
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-f",{recursive:true,force:true});
const CDP=process.env.CDP||"9356";const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+D+"/prof-f","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||150000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch(`http://127.0.0.1:${CDP}/json/version`)).json()}catch{}}
const open=async()=>{const t=await(await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`,{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[],down={};
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Fetch.requestPaused"){const{requestId,request:q}=m.params;if(m.params.responseStatusCode?down.answer?.(q):down.on?.(q))c("Fetch.failRequest",{requestId,errorReason:"ConnectionReset"});else c("Fetch.continueRequest",{requestId})}else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,down,close:()=>ws.close()}};
let T0=0;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,down,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/folders-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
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
 const old=((await api("/api/images")).images||[]).map(i=>i.image_id);
 // Drawn here, a different picture per size (the server keeps one copy of identical files)
 const pick=async(n)=>ev(`(async()=>{const d=new DataTransfer();for(let k=1;k<=${n};k++){const cv=document.createElement('canvas');cv.width=640;cv.height=480;const x=cv.getContext('2d');
  x.fillStyle='hsl('+((k*71+${W})%360)+' 55% 60%)';x.fillRect(0,0,640,480);x.fillStyle='#222';x.fillRect(150+k*30,130,300,210);x.font='36px sans-serif';x.fillText('${W} '+k+' '+Math.random(),40,440);
  const b=await new Promise(r=>cv.toBlob(r,'image/jpeg',.9));d.items.add(new File([b],'part'+k+'.jpg',{type:'image/jpeg'}))}
  const i=document.querySelector('input[type=file][multiple]');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));return 'ok'})()`);
 ok("3 photos picked",(await pick(3))==="ok");
 const mine=async()=>JSON.parse(await ev("JSON.stringify(JSON.parse(localStorage['studio.photos']||'[]').filter(p=>p.imageId).map(p=>({key:p.key,id:p.imageId,name:p.name})))")).filter(p=>!old.includes(p.id));
 let ps=[];for(let t=0;t<80;t++){ps=await mine();if(ps.length>=3)break;await sleep(250)}
 ok("3 sent: "+ps.length,ps.length>=3);
 await ev("location.hash=''");await sleep(800);
 await click("Select…");await sleep(300);
 for(const p of ps.slice(0,2))await ev(`document.querySelector('button[aria-label="Select ${p.name}"]')?.click()`);
 await sleep(300);ok("2 selected",(await text()).includes("2 selected"));
 await click("Put in folder");ok("the sheet",await has("in a folder",3000));
 ok("+ New folder first",await has("+ New folder",1000));
 ok("no sideways scroll on the sheet",!(await overflow()));await shot("1-sheet");
 await click("+ New folder");ok("a name to edit",await ev("!!document.querySelector('#folder-name')"));
 await type("#folder-name","Test folder "+W);await click("Create");
 ok("toast: 2 photos added",await has("2 photos added to Test folder "+W,15000));
 ok("the toast is a status",await ev("document.querySelector('[data-moved-toast]')?.getAttribute('role')")==="status");
 await shot("2-toast");
 const ids=ps.slice(0,2).map(p=>p.id);
 const holding=async()=>((await api("/api/items")).items||[]).filter(i=>i.photo_ids.some(p=>ids.includes(p)));
 let f=[];for(let t=0;t<20;t++){f=await holding();if(f.length===1)break;await sleep(300)}
 ok("one folder holds both: "+JSON.stringify(f.map(i=>[i.title,i.photo_ids.length])),f.length===1&&f[0].photo_ids.length===2&&f[0].title==="Test folder "+W);
 ok("Folders on Home",await has("Folders",3000));ok("the folder tile",await has("Test folder "+W,3000));
 // the photos flew into the tile, which bumped once, and no flying copy is left behind
 let bumped=0;for(let t=0;t<30&&!bumped;t++){await sleep(200);bumped=+(await ev(`document.querySelector('[data-folder="${f[0]?.id}"]')?.dataset.bumped||0`))}
 ok("the tile bumped",bumped===1);ok("no flying copy left",await ev("![...document.querySelectorAll('body > img[aria-hidden]')].length"));
 ok("44 px targets: "+await small(),!(await small()));ok("no sideways scroll",!(await overflow()));
 await shot("3-folder");
 // Undo: each photo back where it was
 await ev("[...document.querySelectorAll('[data-moved-toast] button')].find(b=>b.textContent.trim()==='Undo')?.click()");
 let apart=[];for(let t=0;t<30;t++){apart=await holding();if(apart.length===2)break;await sleep(300)}
 ok("Undo puts them back: "+JSON.stringify(apart.map(i=>i.photo_ids.length)),apart.length===2&&apart.every(i=>i.photo_ids.length===1));
 await shot("4-undone");
 // Save folder (the user's ask by name): the whole folder through Save all's pipeline, from the folder's screen
 const name="Test folder "+W;
 await ev(`(()=>{window.__sawCard=false;new MutationObserver(()=>{if(document.querySelector('[data-saving-card]'))window.__sawCard=true}).observe(document.body,{childList:true,subtree:true});
  window.__files={};const dir=(n,path)=>({kind:'directory',name:n,
   getDirectoryHandle:async(m,o)=>{const k=path+m+'/';if(!o?.create&&!Object.keys(__files).some(f=>f.startsWith(k)))throw new DOMException('no','NotFoundError');return dir(m,k)},
   removeEntry:async(m)=>{delete __files[path+m]},
   getFileHandle:async(m,o)=>{const k=path+m;if(!(k in __files)){if(!o?.create)throw new DOMException('no','NotFoundError');__files[k]=null}return{createWritable:async()=>({write:async d=>{__files[k]=d},close:async()=>{},abort:async()=>{}})}},
   queryPermission:async()=>'granted',requestPermission:async()=>'granted'});
  window.showDirectoryPicker=async(o)=>{window.__startIn=o?.startIn;return dir('eBay photos','')};
  navigator.canShare=()=>true;navigator.share=async d=>{window.__shared=d.files.map(f=>f.name)};return 1})()`);
 const again=await ev(`fetch('/api/items',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:${JSON.stringify("Test folder "+W)},photo_ids:${JSON.stringify(ids)}})}).then(r=>r.json()).then(j=>j.item?.id)`);
 ok("the folder again, for Save folder: "+again,typeof again==="string"&&!again.startsWith("ERR"));
 await ev(`location.hash='#/item/${again}'`);ok("the folder's screen",await has("Save folder",8000));
 await click("Save folder");await sleep(500);
 const where=await ev("document.querySelector('[data-save-where]')?.textContent||''");
 ok("says where it'll go: "+where,touch?where.includes("to Files › Downloads"):where.includes("Saves a folder named "+name));
 ok("no Delete on Save folder's bar",!(await ev("[...document.querySelectorAll('[aria-label=\"Selected photos\"] button')].some(b=>b.textContent.trim()==='Delete')")));
 ok("44 px targets on Save folder: "+await small(),!(await small()));ok("no sideways scroll on Save folder",!(await overflow()));await shot("5-save-folder");
 if(touch){
  // Phones: the ZIP is the main button (it lands in Downloads); Add to Photos is the share
  const dl=D+"/dl-"+W;fs.rmSync(dl,{recursive:true,force:true});fs.mkdirSync(dl,{recursive:true});
  await c("Browser.setDownloadBehavior",{behavior:"allow",downloadPath:dl}).catch(()=>c("Page.setDownloadBehavior",{behavior:"allow",downloadPath:dl}));
  const zipNow=async()=>{let z;for(let i=0;i<120&&!z;i++){await sleep(250);z=fs.readdirSync(dl).find(f=>f.endsWith(".zip"))}return z};
  ok("iPhone: says where before the tap",await has("Saves "+name+".zip to Files › Downloads",1000));
  await click("Save folder for eBay");let zip=await zipNow();
  ok("iPhone: "+name+".zip downloaded: "+zip,zip===name+".zip");
  ok("iPhone: where it went",await has("Saved "+name+".zip to Files › Downloads",5000));
  await click("Add to Photos");ok("Add to Photos: 2 photos are ready",await has("2 photos are ready",30000));
  ok("the Photos hint",await has("To put them in Photos, choose Save Images.",1000));
  await click("Save 2 to Photos");ok("shared: "+name,await has("Shared 2 photos of "+name,8000));
  const sent=await ev("window.__shared");ok("both shared: "+sent,Array.isArray(sent)&&sent.length===2&&sent[0]==="01-"+name.toLowerCase().replace(/ /g,"-")+"-ebay.jpg");
  // Android: the same ZIP to Downloads, and how to open it in Files
  fs.rmSync(dl,{recursive:true,force:true});fs.mkdirSync(dl,{recursive:true});
  await c("Emulation.setUserAgentOverride",{userAgent:"Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"});
  // close and open the bar again from the header (so it sees Android)
  const toggle=()=>ev("document.querySelector('[data-save-folder]')?.click(),1");
  await toggle();await sleep(400);await toggle();await sleep(600);
  ok("Android: says where before the tap",await has("Saves "+name+".zip to Downloads.",1000));
  await click("Save folder for eBay");zip=await zipNow();
  ok("Android: "+name+".zip downloaded: "+zip,zip===name+".zip");
  ok("Android: where it went",await has("Saved "+name+".zip to Downloads",5000)&&await has("Files app",1000));
  await c("Emulation.setUserAgentOverride",{userAgent:""});
 }else{
  await click("Save to Downloads…");ok("saved: where it went",await has("Saved to eBay photos › "+name,30000));
  ok("the picker opens in Downloads",await ev("window.__startIn")==="downloads");
  const keys=await ev("JSON.stringify(Object.keys(window.__files))").then(JSON.parse);
  ok("one folder named "+name+": "+keys.join(", "),keys.length===2&&keys.every(k=>k.startsWith(name+"/")));
  // Saving again never writes over the first: a second folder, said plainly
  await click("Save to eBay photos");ok("again: said plainly",await has("Saved as "+name+"-2 ("+name+" was already there)",30000));
  const keys2=await ev("JSON.stringify(Object.keys(window.__files))").then(JSON.parse);
  ok("the first folder untouched, a second beside it",keys2.filter(k=>k.startsWith(name+"/")).length===2&&keys2.filter(k=>k.startsWith(name+"-2/")).length===2);
 }
 ok("the progress card showed",await ev("window.__sawCard"));await shot("6-saved");
 // Inside a folder: rename, arrange by drag (mouse, or a long press on a phone) and by keyboard, back to shot order
 await ev("document.querySelector('[data-save-folder]')?.click(),1");await sleep(500);
 const itemNow=()=>ev(`fetch('/api/items/${again}').then(r=>r.json())`);
 ok("N photos under the name",await has("2 photos",3000));
 await ev(`document.querySelector('button[aria-label$=". Rename"]').click(),1`);await sleep(300);
 const renamed="Renamed "+W;
 await ev(`(()=>{const f=document.querySelector('#folder-name');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(f,${JSON.stringify(renamed)});f.dispatchEvent(new Event('input',{bubbles:true}));f.form.requestSubmit();return 1})()`);
 let got;for(let i=0;i<20&&got?.title!==renamed;i++){await sleep(250);got=await itemNow()}
 ok("renamed on the server: "+got?.title,got?.title===renamed);ok("renamed on screen",await has(renamed,2000));
 const before=got.photo_ids;
 const rects=async()=>JSON.parse(await ev("JSON.stringify([...document.querySelectorAll('[data-tile]')].map(t=>{t.scrollIntoView({block:'center'});const r=t.getBoundingClientRect();return[r.left+r.width/2,r.top+r.height/2]}))"));
 let r=await rects();ok("a numbered tile per photo",r.length===2&&await has("01",500)&&await has("02",500));
 await shot("7-inside");
 if(touch){
  // a long press, then the finger moves: the page doesn't scroll, the photo moves
  const tp=(type,[x,y])=>c("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x,y}]});
  await tp("touchStart",r[1]);await sleep(500);for(let k=1;k<=6;k++){await tp("touchMove",[r[1][0]+(r[0][0]-r[1][0])*k/6,r[1][1]+(r[0][1]-r[1][1])*k/6]);await sleep(40)}
  await tp("touchEnd",r[0]);
 }else{
  const m=(type,[x,y])=>c("Input.dispatchMouseEvent",{type,x,y,button:"left",buttons:type==="mouseReleased"?0:1,clickCount:1});
  await m("mousePressed",r[1]);for(let k=1;k<=6;k++){await m("mouseMoved",[r[1][0]+(r[0][0]-r[1][0])*k/6,r[1][1]+(r[0][1]-r[1][1])*k/6]);await sleep(40)}
  await m("mouseReleased",r[0]);
 }
 for(let i=0;i<20&&!got?.custom_order;i++){await sleep(250);got=await itemNow()}
 ok("dragged: the second is first on the server: "+JSON.stringify(got.photo_ids),got.custom_order===true&&got.photo_ids[0]===before[1]&&got.photo_ids[1]===before[0]);
 ok("Back to shot order shows",await has("Back to shot order",2000));await shot("8-arranged");
 // the keyboard: Space picks up, an arrow moves, Space puts down
 await ev(`document.querySelector('[data-tile]').focus(),1`);
 const press=(k,code,kc)=>c("Input.dispatchKeyEvent",{type:"keyDown",key:k,code,windowsVirtualKeyCode:kc}).then(()=>c("Input.dispatchKeyEvent",{type:"keyUp",key:k,code,windowsVirtualKeyCode:kc}));
 await press(" ","Space",32);await sleep(150);await press("ArrowRight","ArrowRight",39);await sleep(150);await press(" ","Space",32);
 for(let i=0;i<20&&got.photo_ids[0]!==before[0];i++){await sleep(250);got=await itemNow()}
 ok("keyboard: moved back: "+JSON.stringify(got.photo_ids),got.photo_ids[0]===before[0]);
 ok("a screen reader hears where it went",await ev("document.querySelector('[aria-live]')?.textContent?.includes('Moved to')"));
 await click("Back to shot order");for(let i=0;i<20&&got.custom_order;i++){await sleep(250);got=await itemNow()}
 ok("back to shot order on the server",got.custom_order===false);
 ok("44 px inside a folder: "+await small(),!(await small()));ok("no sideways scroll inside a folder",!(await overflow()));
 await ev("location.hash=''");await sleep(1200);
 if(!touch){
  // On a computer: a photo dragged from Home's grid and let go on a folder's tile goes in it
  const third=ps[2];
  const dropped=await ev(`(()=>{const li=[...document.querySelectorAll('[data-photo-key]')].find(l=>l.textContent.includes(${JSON.stringify(third.name)}));
   const tile=document.querySelector('[data-folder="${again}"]');if(!li||!tile)return 'missing '+!!li+' '+!!tile;
   if(!li.draggable)return 'not draggable';
   const dt=new DataTransfer();window.__fire=(el,type)=>el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt}));
   window.__drag=[li,tile];__fire(li,'dragstart');__fire(tile,'dragenter');__fire(tile,'dragover');return 'ok'})()`);
  await sleep(200);
  ok("the tile lights while over it",await ev(`__drag[1].firstElementChild&&document.querySelector('[data-folder="${again}"]').className.includes('ring-accent')`));
  await ev("__fire(__drag[1],'drop'),__fire(__drag[0],'dragend'),1");
  ok("dropped on the tile ("+dropped+")",dropped==="ok");
  ok("dropped: the toast",await has("1 photo added to "+renamed,8000));
  let into;for(let t=0;t<20;t++){into=await itemNow();if(into.photo_ids.length===3)break;await sleep(250)}
  ok("dropped: the folder holds it on the server",into.photo_ids.length===3&&into.photo_ids.includes(third.id));
  let b2=0;for(let t=0;t<30&&!b2;t++){await sleep(200);b2=+(await ev(`document.querySelector('[data-folder="${again}"]')?.dataset.bumped||0`))}
  ok("dropped: the tile bumped",b2>=1);await shot("9-dropped");
 }
 ok("no page errors: "+bad.join(" | "),bad.length===0);
 await c("Page.close").catch(()=>{});close();
 if(problems.length)console.log(`${W}x${H}: PROBLEMS`,JSON.stringify(problems));else console.log(`${W}x${H}: all ok`);
 return problems.length};
let fails=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fails+=await run(W,H)}
end(fails?1:0);
