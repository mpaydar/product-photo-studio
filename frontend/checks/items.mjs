// node items.mjs <base url> <WxH...>: the item page and the walk with the phone camera (Items B2, B3)
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-i",{recursive:true,force:true});
const CDP=process.env.CDP||"9356";const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+D+"/prof-i","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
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
 const shot=async s=>fs.writeFileSync(`${D}/items-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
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
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");
 // An item of one laptop photo (a public stand-in), its main photo on the laptop list's first shot
 const b64=fs.readFileSync(P+"laptop.jpg").toString("base64");
 const itemId=await ev(`(async()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(b64)}),ch=>ch.charCodeAt(0));const f=new FormData();f.append('files',new File([bytes],'laptop.jpg',{type:'image/jpeg'}));f.append('one_item','true');f.append('remove_bg','true');
  const up=await (await fetch('/api/upload',{method:'POST',body:f})).json();const id=up.images[0].image_id;const st=await (await fetch('/api/images/'+id+'/status')).json();
  let item=await (await fetch('/api/items/'+st.item_id)).json();
  item=await (await fetch('/api/items/'+item.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({base_revision:item.revision,category:'laptop'})})).json();
  item=await (await fetch('/api/items/'+item.id+'/photos/'+id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({shot_id:'laptop.main-screen-on'})})).json();return item.id})()`);
 ok("an item: "+itemId,typeof itemId==="string"&&!itemId.startsWith("ERR"));
 const item=()=>api("/api/items/"+itemId);
 // Home: the Continue card with the next shot, and + Angles on the photo's card
 await c("Page.reload");ok("Your items on Home",await has("Your items",8000));
 ok("the Continue card",(await text()).includes("Take the next shot: Keyboard and trackpad"));
 ok("+ Angles on the photo card",await ev("!!document.querySelector('a[aria-label^=\"More angles of\"]')"));
 ok("no sideways scroll on Home",!(await overflow()));ok("44 px targets on Home: "+await small(),!(await small()));await shot("0-home");
 await c("Page.navigate",{url:U+"/#/item/"+itemId});
 ok("the item page",await has("shots buyers look for",8000));
 const t=await text();
 ok("Laptop: 10 shots buyers look for",t.includes("Laptop: 10 shots buyers look for"));
 ok("rows in file order",["Keyboard and trackpad","Lid closed","Underside and label","Ports, left side","Ports, right side","Charger"].map(s=>t.indexOf(s)).every((x,i,a)=>x>0&&(i===0||x>a[i-1])));
 ok("Shows it works, 0 of 2",t.includes("Shows it works · 0 of 2"));
 ok("no Clean all",!/clean all/i.test(t));
 ok("the ring counts required shots: 1/5",t.includes("1/5"));
 ok("the light line",t.includes("Use soft, even light, and no flash."));
 ok("the turn-on tip once",t.includes("Turn the laptop on now"));
 ok("no sideways scroll",!(await overflow()));ok("44 px targets: "+await small(),!(await small()));
 await shot("1-item");
 // Take: Lid closed opens the walk on it
 await click("Take: Lid closed");ok("the walk opens on Lid closed",await has("Take photo: Lid closed",3000));
 ok("kicker: Shot 3 of 9 · Required",(await text()).includes("Shot 3 of 9 · Required"));
 ok("the chip row says where we are",await ev("document.querySelector('[aria-current=step]')?.ariaLabel")==="Lid closed");
 ok("the capture button is named for the shot",await ev("!!document.querySelector('button[aria-label=\"Take photo: Lid closed\"]')"));
 ok("no sideways scroll in the walk",!(await overflow()));await shot("2-walk");
 await upFile("input[type=file][capture]",P+"laptop.jpg");
 // The next card at once, without waiting for the upload
 ok("the next card at once: Keyboard",await has("Take photo: Keyboard and trackpad",1500));
 let placed;for(let i=0;i<60;i++){const it=await item();placed=Object.values(it.shots||{}).find(s=>s.shot_id==="laptop.lid-closed");if(placed)break;await sleep(250)}
 ok("the photo landed on laptop.lid-closed",!!placed);
 ok("progress 2 of 9",(await text()).includes("2 of 9"));
 // Optional shots say so; skip goes on, and comes back at the end
 ok("Skip, it's optional",(await text()).includes("Skip, it's optional"));
 await click("Skip, it's optional");ok("skipped to Underside",await has("Take photo: Underside and label",1500));
 ok("the sensitive line",(await text()).includes("We'll cover the serial number for you"));
 ok("the skipped chip",await ev("[...document.querySelectorAll('[aria-label=Shots] button')].some(b=>b.ariaLabel==='Keyboard and trackpad, skipped')"));
 await shot("3-skipped");
 // Retake: Lid closed again replaces its photo, no extra photo
 const before=(await item()).photo_ids.length;
 await ev("[...document.querySelectorAll('[aria-label=Shots] button')].find(b=>b.ariaLabel.startsWith('Lid closed')).click()");await sleep(300);
 await upFile("input[type=file][capture]",P+"laptop.jpg");ok("Replaced · Undo",await has("Replaced",15000));
 await sleep(800);ok("retake leaves no extra photo",(await item()).photo_ids.length===before);
 // B6: the how-to card on a "Shows it works" shot
 await ev("[...document.querySelectorAll('[aria-label=Shots] button')].find(b=>b.ariaLabel.startsWith('Battery')).click()");await sleep(300);
 ok("Shows it works · optional",(await text()).includes("Shows it works · optional"));
 await click("How do I open this screen?");ok("the how-to card",await has("From Apple Support",2000));
 ok("Mac: no command",!(await text()).includes("powercfg"));await shot("3b-howto-mac");
 await click("Windows");ok("Windows: the command waits behind Show the steps",!(await text()).includes("powercfg"));
 await click("Battery wear on Windows needs one typed command · Show the steps");
 ok("the command, typed not pasted",(await text()).includes("powercfg /batteryreport")&&!/paste|copy/i.test(await text()));
 ok("the sentence word for word",(await text()).includes("This makes a battery report file on your PC. It doesn't change settings or send anything."));
 await shot("3c-howto-windows");await key("Escape");await sleep(300);
 // Done for now: back to the item page with the slot filled
 await click("Done for now");ok("back on the item page",await has("shots buyers look for",3000));
 ok("Lid closed done",await ev("[...document.querySelectorAll('li')].some(l=>l.textContent.includes('Lid closed')&&l.textContent.includes('Done'))"));
 ok("2/5 required",(await text()).includes("2/5"));
 ok("the tip doesn't show twice",(c("Page.reload"),await sleep(1500),!(await text()).includes("Turn the laptop on now")));
 await shot("4-back");
 // B4: a chosen photo, not on a shot, placed by two taps
 await ev(`(async()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(b64)}),ch=>ch.charCodeAt(0));const f=new FormData();f.append('files',new File([bytes],'more.jpg',{type:'image/jpeg'}));f.append('item_id',${JSON.stringify(itemId)});await fetch('/api/upload',{method:'POST',body:f})})()`);
 await c("Page.reload");ok("Match your photos",await has("Match your photos",8000));await shot("5-match");
 await ev("document.querySelector('[aria-label=\"Match your photos\"] [role=button][aria-pressed]').click()");await sleep(200);
 ok("Now tap a shot",(await text()).includes("Now tap a shot for this photo"));
 await click("Charger and cable");let onCharger;for(let i=0;i<20;i++){onCharger=Object.values((await item()).shots||{}).some(s=>s.shot_id==="laptop.charger");if(onCharger)break;await sleep(250)}
 ok("placed on Charger",onCharger);
 await click("Take the photo off Charger and cable");await sleep(800);ok("× sends it back",!Object.values((await item()).shots||{}).some(s=>s.shot_id==="laptop.charger"));
 if(!touch){
  // B7: the keyboard alone: Enter picks the photo up, arrows move between slots, Enter puts it down
  await ev("document.querySelector('[aria-label=\"Match your photos\"] [role=button][aria-pressed]').focus()");await key("Enter");await sleep(200);
  await ev("document.querySelector('button[data-slot]').focus()");for(let i=0;i<8;i++)await key("ArrowRight");await key("Enter");
  let byKeys;for(let i=0;i<20;i++){byKeys=Object.values((await item()).shots||{}).some(s=>s.shot_id==="laptop.charger");if(byKeys)break;await sleep(250)}
  ok("placed with the keyboard (Charger, 9th slot)",byKeys);ok("announced",(await text()).includes("Placed in Charger and cable."));
  await click("Take the photo off Charger and cable");await sleep(800);await shot("6b-keys");
 }
 await click("Done");ok("Done says what's missing",await has("still missing",2000));await shot("6-missing");await click("Later");
 if(!touch){
  // B8: the QR code and link for the phone, drawn here; nothing goes to another host
  await click("Take the missing shots on your phone");ok("the phone dialog",await has("Scan with your phone's camera",2000));
  ok("a QR code drawn in the page",await ev("!!document.querySelector('svg[aria-label=\"QR code of the link\"] path')?.getAttribute('d')?.length"));
  ok("the link opens the walk on the first missing required shot",(await text()).includes("/#/item/"+itemId+"/walk?shot=laptop.underside-label"));
  ok("waiting for photos",(await text()).includes("Waiting for photos from your phone"));
  ok("no request to another host",await ev("performance.getEntriesByType('resource').every(e=>new URL(e.name).host===location.host)"));
  await shot("7-phone");
 await click("Done");
 }
 // A bad connection. A failed upload names its shot and can be sent again; one that later works clears the message
 const chipOf=s=>ev(`[...document.querySelectorAll('[aria-label=Shots] button')].find(b=>b.ariaLabel.startsWith(${JSON.stringify(s)}))?.ariaLabel`);
 const goTo=s=>ev(`[...document.querySelectorAll('[aria-label=Shots] button')].find(b=>b.ariaLabel.startsWith(${JSON.stringify(s)})).click()`).then(()=>sleep(300));
 const chipIs=async(s,want)=>{for(let i=0;i<40;i++){if(await chipOf(s)===want)return true;await sleep(200)}return false};
 const alerts=()=>ev("[...document.querySelectorAll('[role=alert]')].map(e=>e.textContent).join('|')");
 const on=async id=>Object.values((await item()).shots||{}).filter(s=>s.shot_id===id).length;
 await c("Page.navigate",{url:"about:blank"});await c("Page.navigate",{url:U+"/#/item/"+itemId+"/walk?shot=laptop.underside-label"});await has("Take photo: Underside and label",8000);
 await c("Fetch.enable",{patterns:[{urlPattern:"*/api/*"},{urlPattern:"*/api/upload*",requestStage:"Response"}]});
 down.on=q=>q.url.includes("/api/upload");await upFile("input[type=file][capture]",P+"laptop.jpg");
 ok("the lost shot is named",await has("Underside and label didn't upload",5000));ok("no backend in the message",!/backend/i.test(await text()));
 ok("Try again beside the message",/Try again/.test(await alerts()));ok("44 px targets beside it: "+await small(),!(await small()));
 ok("its chip says so",await chipIs("Underside","Underside and label, not sent"));await shot("8-not-uploaded");
 down.on=undefined;await goTo("Ports, left");await upFile("input[type=file][capture]",P+"laptop.jpg");ok("the next shot uploads",await chipIs("Ports, left","Ports, left side, done"));
 for(let i=0;i<20&&await alerts();i++)await sleep(200);ok("a later upload clears the message: "+await alerts(),!(await alerts()));ok("the lost shot stays marked",await chipIs("Underside","Underside and label, not sent"));
 await goTo("Underside");await shot("8b-try-again");await click("Try again");ok("sent again",await chipIs("Underside","Underside and label, done"));
 await sleep(500);ok("once on the server",await on("laptop.underside-label")===1);ok("nothing left to send again",!(await text()).includes("Try again"));
 // The photo arrived and only the look at the item after it failed: not called lost, and not sent twice
 await goTo("Ports, right");let sent=false;down.on=q=>{if(q.url.includes("/api/upload")){sent=true;return false}return sent&&q.url.includes("/api/items/")};
 await upFile("input[type=file][capture]",P+"laptop.jpg");ok("an arrived photo is done",await chipIs("Ports, right","Ports, right side, done"));await sleep(1500);ok("still done once sent",await chipOf("Ports, right")==="Ports, right side, done");ok("an arrived photo isn't called lost",!/didn't upload/.test(await text()));
 // It arrived and the answer was lost: Try again finds it there, and doesn't add it twice
 down.on=undefined;const count=(await item()).photo_ids.length;await goTo("Charger");down.answer=q=>q.url.includes("/api/upload");await upFile("input[type=file][capture]",P+"laptop.jpg");
 ok("a lost answer counts as not uploaded",await chipIs("Charger","Charger and cable, not sent"));down.answer=undefined;await goTo("Charger");await click("Try again");await chipIs("Charger","Charger and cable, done");await sleep(1500);
 ok("a lost answer: one photo, not two",(await item()).photo_ids.length===count+1&&await on("laptop.charger")===1);
 // The same on a retake: the new photo is there beside the old one, so it isn't sent again and the old one goes
 const was=(await item()),old=Object.keys(was.shots).find(k=>was.shots[k].shot_id==="laptop.charger");await goTo("Charger");down.answer=q=>q.url.includes("/api/upload");await upFile("input[type=file][capture]",P+"laptop.jpg");
 ok("a retake's lost answer counts as not uploaded",await chipIs("Charger","Charger and cable, not sent"));down.answer=undefined;await goTo("Charger");await click("Try again");await chipIs("Charger","Charger and cable, done");await sleep(2000);
 const now=await item();ok("a retake's lost answer: one photo on the shot",now.photo_ids.length===was.photo_ids.length&&await on("laptop.charger")===1);ok("a retake's lost answer: the new one stays",!now.photo_ids.includes(old));
 // Back in the app with no connection: the walk stays
 down.on=q=>q.url.includes("/api/items/");await ev("document.dispatchEvent(new Event('visibilitychange'))");await sleep(800);
 ok("the walk stays without a connection",await ev("!!document.querySelector('[aria-label=Shots]')"));ok("the item isn't called deleted",!(await text()).includes("deleted"));
 // Opened with no connection: said so, with Try again and a way Home
 await c("Page.reload");ok("opened offline: says so",await has("Check your connection",8000));ok("opened offline: a way Home",await ev("!!document.querySelector('a[href=\"#/\"]')"));ok("44 px targets offline: "+await small(),!(await small()));await shot("9-offline");
 down.on=undefined;await click("Try again");ok("Try again opens it",await has("Take photo:",8000));
 await c("Fetch.disable");
 await c("Page.navigate",{url:U+"/#/item/none"});ok("a deleted item says so",await has("It may have been deleted",8000));ok("a deleted item: a way Home",await ev("!!document.querySelector('a[href=\"#/\"]')"));
 // Screens that show it works: the way to open them is on the first screen, and the privacy line fits the shot
 await c("Page.navigate",{url:U+"/#/item/"+itemId+"/walk?shot=laptop.system-info"});await has("Take photo: Specs screen",8000);
 const how=await ev("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='How do I open this screen?')?.getBoundingClientRect().bottom");ok(`How do I open this screen, on the first screen (${how})`,how<=H);
 ok("Specs doesn't ask for a blank screen",!(await text()).includes("blank or plain"));
 await goTo("Front");ok("Front still does",(await text()).includes("blank or plain"));
 // No visible wear is kept on the server's item
 await c("Page.navigate",{url:U+"/#/item/"+itemId+"/walk?shot=wear"});await sleep(1200);
 if(await has("No visible wear",3000)){await click("No visible wear");let saved=false;for(let n=0;n<12&&!saved;n++){await sleep(250);saved=(await item())?.no_wear===true}ok("No visible wear saved on the server",saved)}else console.log("skip: close-ups already on the item, so no No visible wear");
 // The walk lives in the address (#103): Back, links to another shot, Close and the item page's own Take
 const hash=()=>ev("location.hash");const walking=()=>has("Take photo:",1500);
 const itemPage="#/item/"+itemId;
 await c("Page.navigate",{url:U+"/"+itemPage});await has("Your shots",8000).catch(()=>{});await sleep(800);
 await ev(`location.hash=${JSON.stringify(itemPage+"/walk?shot=laptop.underside-label")}`);ok("1. a link on the item page opens the walk",await has("Take photo: Underside and label",8000));
 await ev("history.back()");await sleep(800);ok("1. Back closes the walk: "+await hash(),(await hash())===itemPage&&!(await walking()));
 await ev(`location.hash=${JSON.stringify(itemPage+"/walk?shot=laptop.system-info")}`);await has("Take photo: Specs screen",8000);
 await ev(`location.hash=${JSON.stringify(itemPage+"/walk?shot=laptop.underside-label")}`);ok("2. a link to another shot moves the open walk",await has("Take photo: Underside and label",5000));
 await click("Close");await sleep(800);ok("3. Close leaves the walk's address: "+await hash(),!(await hash()).includes("/walk"));
 await c("Page.reload");await sleep(2500);ok("3. a reload after Close stays on the item page",!(await walking()));
 await ev(`location.hash=${JSON.stringify(itemPage+"/walk?shot=laptop.underside-label")}`);ok("3. the same link opens it again",await has("Take photo: Underside and label",8000));
 await click("Close");await sleep(800);
 const take=await ev("[...document.querySelectorAll('button')].find(b=>b.ariaLabel?.startsWith('Take: ')&&b.offsetParent)?.ariaLabel");
 if(take){await click(take);ok("4. the item page's Take opens the walk",await walking());await ev("history.back()");await sleep(800);ok("4. Back after Take stays on the item: "+await hash(),(await hash())===itemPage&&!(await walking()))}
 else console.log("skip 4: no Take left on the item page");
 // Not uploaded: a link to another shot keeps it; Back asks before leaving it behind
 await c("Fetch.enable",{patterns:[{urlPattern:"*/api/*"},{urlPattern:"*/api/upload*",requestStage:"Response"}]});// off since the offline steps
 // From the item page, so Back from the walk leaves it (the steps before may leave a walk address behind)
 await ev(`location.hash=${JSON.stringify(itemPage)}`);await sleep(1000);
 await ev(`location.hash=${JSON.stringify(itemPage+"/walk?shot=laptop.system-info")}`);await has("Take photo: Specs screen",8000);
 down.on=q=>q.url.includes("/api/upload");await upFile("input[type=file][capture]",P+"laptop.jpg");
 const lostOk=async()=>{for(let i=0;i<40;i++){if((await chipOf("Specs")||"").endsWith("not sent"))return true;await sleep(200)}return false};
 ok("5. an upload fails: marked",await lostOk());down.on=undefined;
 await ev(`location.hash=${JSON.stringify(itemPage+"/walk?shot=laptop.underside-label")}`);await sleep(800);ok("5. after a link to another shot it's still marked: "+await chipOf("Specs"),await lostOk());
 // Back from a linked shot returns to the one before, still in the walk: that isn't leaving, so no question
 await ev("history.back()");await sleep(800);ok("5. Back within the walk stays, still marked",(await walking())&&!(await has("didn't upload. Leave without",500))&&await lostOk());
 await ev("history.back()");ok("5. Back that leaves the walk asks first",await has("didn't upload. Leave without",4000));
 await key("Escape");await sleep(800);ok("5. Escape stays: the walk, its address and the mark",(await walking())&&(await hash()).includes("/walk")&&await lostOk());
 // Every other way out asks too; Escape stays (still marked); Stay and try again sends it once; Leave closes
 const asks=()=>has("didn't upload. Leave without",3000);
 await click("Close");ok("6. × asks",await asks());
 await key("Escape");await sleep(500);ok("6. Escape stays, still marked",!(await has("Leave without",300))&&(await walking())&&await lostOk());
 await clickStart("Done for now").catch(()=>{});ok("6. Done for now asks",await asks());
 await click("Stay and try again");let sentOnce=false;for(let i=0;i<40&&!sentOnce;i++){await sleep(250);sentOnce=(await on("laptop.system-info"))===1}
 ok("6. Stay and try again sends it once: "+await on("laptop.system-info"),sentOnce);await sleep(1500);ok("6. still once",(await on("laptop.system-info"))===1);
 await click("Close");await sleep(600);ok("6. nothing unsent: × closes with no question",!(await has("Leave without",500))&&!(await walking()));
 // And Leave: fail one more, then Leave
 await ev(`location.hash=${JSON.stringify(itemPage+"/walk?shot=laptop.system-info")}`);await has("Take photo:",8000);
 down.on=q=>q.url.includes("/api/upload");await upFile("input[type=file][capture]",P+"laptop.jpg");await lostOk();down.on=undefined;
 await ev("history.back()");await asks();await click("Leave");await sleep(800);ok("5. Leave closes it: "+await hash(),!(await walking())&&!(await hash()).includes("/walk"));
 ok("no page errors",bad.length===0);
 await c("Page.close").catch(()=>{});close();
 if(problems.length)console.log(`${W}x${H}: PROBLEMS`,JSON.stringify(problems));else console.log(`${W}x${H}: all ok`);
 return problems.length};
let fails=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fails+=await run(W,H)}
end(fails?1:0);
