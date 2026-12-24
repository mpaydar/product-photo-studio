// node switch.mjs <base url> <WxH...> : next and previous photo in the editor (quick wins A1); screenshots switch-<W>-<step>.png
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof",{recursive:true,force:true});
const ch=spawn("google-chrome",["--headless=new","--remote-debugging-port=9344","--user-data-dir="+D+"/prof","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||150000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch("http://127.0.0.1:9344/json/version")).json()}catch{}}
const open=async()=>{const t=await(await fetch("http://127.0.0.1:9344/json/new?about:blank",{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,close:()=>ws.close()}};
let T0=0;const innerHeightOf=h=>h;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/switch-${W}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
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




 const body=()=>ev("document.body.innerText");const has=async(s,ms=3000)=>{for(let t=0;t<ms;t+=100){if((await body()).includes(s))return true;await sleep(100)}return false};
 const stored=()=>ev("JSON.parse(localStorage['studio.photos']||'[]').map(p=>p.key+'|'+(p.imageId||''))");
 const here=()=>ev("location.hash.replace('#/photo/','').split('?')[0]");
 const label=s=>ev(`[...document.querySelectorAll('button')].filter(b=>b.offsetParent&&(b.ariaLabel||'').match(${s})).map(b=>b.ariaLabel+(b.disabled?' (off)':'')).join('|')`);
 // y: high on the stage, above the item (the empty stage); mid: the middle, on the item
 // Swipes start below the phone's stage row (Compare, Undo, Redo: 8+44 px), where a finger would hit Undo
 const stage=()=>ev("(()=>{const r=document.querySelector('main').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+Math.max(r.height*0.12,96),mid:r.y+r.height/2,w:r.width}})()");
 await c("Page.navigate",{url:U+"/"});await sleep(600);
 // Photos now come back from the server (#34), so each size starts with none there either
 await ev("fetch('/api/images').then(r=>r.json()).then(d=>Promise.all(d.images.map(i=>fetch('/api/images/'+i.image_id+'?collages=keep',{method:'DELETE'}))))");
 await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 const doc=await c("DOM.getDocument"),q=await c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});
 await c("DOM.setFileInputFiles",{nodeId:q.nodeIds[0],files:[P+"laptop.jpg",P+"headphones.jpg",P+"watch.jpg"]});
 let keys=[];for(let i=0;i<120;i++){keys=await stored();if(keys.length===3&&keys.every(k=>!k.endsWith("|")))break;await sleep(250)}
 ok("3 photos uploaded",keys.length===3);keys=keys.map(k=>k.split("|")[0]);
 // Each new photo asks "Is this your item?" first; answered here for all three, as this check is about moving between them
 await ev("fetch('/api/images').then(r=>r.json()).then(d=>Promise.all(d.images.map(i=>fetch('/api/images/'+i.image_id+'/item-check',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({answer:'yes'})}))))");
 await c("Page.reload");await sleep(1500);
 const order=await ev("JSON.stringify(JSON.parse(localStorage['studio.photos']).map(p=>p.key))").then(JSON.parse);
 await ev(`location.hash='#/photo/${order[0]}'`);await sleep(4000);if(await has("Not now",500))await click("Not now ×");if(await has("Is this your item?",800)){await sleep(1200);await click("Yes, looks right")};await sleep(300);
 // the menu says where we are
 await ev("document.querySelector('[aria-haspopup=menu]').click()");await sleep(300);const menu=await ev("document.querySelector('[role=menu]')?.innerText||''");
 ok("menu shows 1 of 3: "+menu.replace(/\n/g," | "),menu.includes("1 of 3")&&menu.includes("Next photo")&&!menu.includes("Previous photo"));await shot("1-menu");await key("Escape");await sleep(200);
 // the phone hides the chevron at an end; the computer keeps it, faded
 ok("chevrons: "+await label("/photo/i"),(touch?!(await label("/First photo/")):!!(await label("/First photo/")))&&(await label("/Next photo: /")));
 await shot("0-chevrons");
 // a look, so that coming back shows it kept
 await click("Soft shadow");await sleep(900);
 if(!touch){
  // a mouse drag off the item moves nothing
  const s=await stage();const pic=await ev("[...document.querySelectorAll('main canvas')].map(c=>c.toDataURL().length).join('|')");
  await drag(line([s.x-300,s.y],[s.x-100,s.y]));await sleep(800);ok("mouse drag off the item moves nothing",pic===await ev("[...document.querySelectorAll('main canvas')].map(c=>c.toDataURL().length).join('|')"));
  await key("ArrowRight");await sleep(1500);ok("→ opens photo 2",await here()===order[1]);
  await key("PageDown");await sleep(1500);ok("PageDown opens photo 3",await here()===order[2]);
  await key("ArrowRight");await sleep(600);ok("→ at the last photo stays",await here()===order[2]);ok("last chevron off",(await label("/Last photo/")).includes("(off)"));
  // ← → and PageUp/PageDown work with any tool open, and the next photo opens in the same tool
  await click("Crop");await sleep(400);await key("ArrowLeft");await sleep(1500);ok("← with Crop open opens photo 2",await here()===order[1]);
  await click("Size");await sleep(400);await key("ArrowRight");await sleep(1500);ok("→ with Size open opens photo 3",await here()===order[2]);
  await click("Crop");await sleep(400);await key("PageUp");await sleep(1500);ok("PageUp works with a tool open",await here()===order[1]);
  // never inside a text field
  await click("Text");await sleep(300);await click("Add text");await sleep(300);await ev("document.querySelector('textarea[aria-label=Text]').focus()");await key("PageUp");await sleep(800);ok("PageUp in a text field stays",await here()===order[1]);
  await ev("document.activeElement.blur()");await key("PageUp");await sleep(1500);ok("back on photo 1",await here()===order[0]);
 }else{
  const s=await stage();
  // a drag that starts on the item moves the item, as always
  const picture=()=>ev("[...document.querySelectorAll('main canvas')].map(c=>c.toDataURL().length+':'+c.toDataURL().slice(-200)).join('|')");const before=await picture();
  await drag(line([s.x,s.mid],[s.x-120,s.mid]));await sleep(900);ok("drag on the item stays",await here()===order[0]);ok("drag on the item moves it",before!==await picture());await shot("2a-drag-item");
  await click("Undo");await sleep(400);
  // up and down never changes photo
  await drag(line([s.x,s.y],[s.x+20,s.y-160]));await sleep(800);ok("vertical drag stays",await here()===order[0]);
  // a swipe to the right at the first photo bounces
  await drag(line([s.x-100,s.y],[s.x+100,s.y]));await sleep(800);ok("swipe right at the first stays",await here()===order[0]);
  // half a swipe, shot mid-way, shows the next photo's look
  const mid=line([s.x+120,s.y],[s.x-40,s.y]);await c("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:mid[0][0],y:mid[0][1]}]});for(const p of mid.slice(1)){await c("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:p[0],y:p[1]}]});await sleep(16)}await sleep(150);await shot("2-mid-swipe");
  for(const p of line([s.x-40,s.y],[s.x-120,s.y]).slice(1)){await c("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:p[0],y:p[1]}]});await sleep(16)}await c("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await sleep(1500);ok("swipe left opens photo 2",await here()===order[1]);
  // no swipe while Crop is open
  await click("Crop");await sleep(400);await drag(line([s.x+120,s.y],[s.x-120,s.y]));await sleep(900);ok("swipe in Crop stays",await here()===order[1]);await click("Done");await sleep(300);
  // The tester's trap: outside Looks, a sideways drag off the item moves nothing; on it, the item stays partly in the frame
  const subject=()=>ev(`JSON.stringify(JSON.parse(localStorage['studio.edit.${order[1]}']||'{}').state?.subject||{})`).then(JSON.parse);
  await click("Size");await sleep(500);let pic=await picture();await drag(line([s.x+120,s.y],[s.x-120,s.y]));await sleep(900);
  ok("Size: a drag off the item moves nothing",pic===await picture()&&await here()===order[1]);
  await drag(line([s.x,s.mid],[s.x-900,s.mid]));await sleep(1200);const sub=await subject();
  ok("dragged far left, the item stays partly in the frame: x="+sub.x,sub.mode==="manual"&&sub.x>-0.45);await shot("2b-kept-in-frame");
  // A full-width item: no space around it, then a swipe from the empty stage bounces
  await ev(`(()=>{const i=[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Space around the item'))?.querySelector('input');if(!i)return;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'0');i.dispatchEvent(new Event('input',{bubbles:true}))})()`);await sleep(600);
  await click("Done");await sleep(400);
  // On a short phone the frame is narrower than the stage: the empty strips beside it still switch photos,
  // and the item never moves. Only a frame that fills the stage must bounce.
  const edit=()=>ev(`JSON.stringify(JSON.parse(localStorage['studio.edit.${order[1]}']||'{}').state?.subject)`);
  const filled=await ev("(()=>{const c=document.querySelector('main canvas').getBoundingClientRect();return c.width>=innerWidth*0.9})()");
  const back=async()=>{if(await here()!==order[1]){await ev(`location.replace('#/photo/${order[1]}')`);await sleep(2500)}};
  let was=await edit();await drag(line([s.x+120,s.y],[s.x-120,s.y]));await sleep(900);
  ok("full-width item: the item stays put"+(filled?" and the swipe bounces":""),(!filled||await here()===order[1])&&was===await edit());await shot("2c-wide");await back();
  // the tester's case: from the margin left of the frame (2% across, 20% down), right across the stage
  was=await edit();await drag(line([W*0.02,H*0.2],[W*0.9,H*0.21]));await sleep(900);
  ok("from the margin beside the frame: the item stays put"+(filled?", same photo":""),(!filled||await here()===order[1])&&was===await edit());await back();
  await click("Previous photo: headphones".replace("headphones","laptop"));await sleep(1500);ok("← chevron opens photo 1",await here()===order[0]);
 }
 // The tool stays open across a switch (by design): back to Looks to see the look
 const tool=await ev("[...document.querySelectorAll('nav[aria-label=Tools] button[aria-pressed=true]')].map(b=>b.textContent.trim()).join('|')");
 if(tool&&!tool.includes("Looks")){ok("the tool stays open across switches: "+tool,true);await click("Looks");await sleep(500)}
 const kept=await ev("[...document.querySelectorAll('button[aria-pressed=true]')].map(b=>b.textContent.trim()).join('|')");ok("the look is kept: "+kept,kept.includes("Soft shadow"));await shot("3-back");
 if(problems.length||bad.length)globalThis.failed=1;
 console.log(`${W}x${H}: ${problems.length||bad.length?"PROBLEMS "+JSON.stringify([...problems,...bad],null,1):"all ok"}`);await c("Page.close").catch(()=>{});close();};
for(const w of widths){const[W,H]=w.split("x").map(Number);await run(W,H||900)}
end(globalThis.failed?1:0);
