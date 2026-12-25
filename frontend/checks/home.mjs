// node home.mjs <base url> <WxH...>: the start screen for first-time and returning sellers (UX §15)
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-h",{recursive:true,force:true});
const CDP=process.env.CDP||"9351";const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+D+"/prof-h","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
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
 const shot=async s=>fs.writeFileSync(`${D}/home-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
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
 // A first visit: nothing on the server or in this browser (the previous size left its photos)
 for(const x of (await (await fetch(U+"/api/collages")).json()).collages??[])await fetch(U+"/api/collages/"+x.id,{method:"DELETE"});
 for(const x of (await (await fetch(U+"/api/images")).json()).images)await fetch(U+"/api/images/"+x.image_id+"?collages=delete",{method:"DELETE"});
 await c("Page.navigate",{url:U+"/"});await sleep(300);await ev("localStorage.clear()");await c("Page.reload");await sleep(1200);
 ok("first visit: the welcome shows",(await text()).includes("Make your item look worth buying."));await shot("1-first");
 // The example: four steps, really loaded, in reading order, with the button on the first screen (about 660 px of a phone's 844 are left by the browser's bars)
 const STEPS="ol[aria-label^='What you get'] li";
 const example=()=>ev(`JSON.stringify([...document.querySelectorAll("${STEPS}")].map(l=>{const i=l.querySelector('img'),r=l.getBoundingClientRect();return{ok:i.complete&&i.naturalWidth>0&&i.loading!=='lazy',name:l.querySelector('p').firstChild.textContent,x:Math.round(r.left),y:Math.round(r.top)}}))`).then(JSON.parse);
 const steps=await example();ok("first visit: 4 pictures, loaded "+JSON.stringify(steps),steps.length===4&&steps.every(s=>s.ok));
 ok("the steps in order",steps.map(s=>s.name).join()==="Your photo,Background gone,eBay ready,Facebook ready");
 const rows=new Set(steps.map(s=>s.y)).size,cols=new Set(steps.map(s=>s.x)).size;ok(`${touch?"two by two":"one row"} (${cols} x ${rows})`,touch?rows===2&&cols===2:rows===1&&cols===4);
 const buttons=await ev("JSON.stringify(Object.fromEntries([...document.querySelectorAll('main button')].filter(b=>b.offsetParent).map(b=>[b.textContent.trim(),b.getBoundingClientRect()]).map(([t,r])=>[t,[r.left,r.top,r.right,r.bottom].map(Math.round)])))").then(JSON.parse);
 const add=buttons["Add your photos"],take=buttons["Take photos"];console.log(W,"Add your photos at",JSON.stringify(add),"Take photos at",JSON.stringify(take));
 ok("Add your photos on the first screen",add&&add[3]<=(touch?(W<380?550:Math.min(660,H)):H-80));
 const sharp=await ev(`JSON.stringify([...document.querySelectorAll("${STEPS} img")].map(i=>i.naturalWidth))`).then(JSON.parse);ok("the example is sharp on a 3x phone: "+sharp,sharp.every(w=>w>=640));
 ok(touch?"Take photos right under it, as wide":"no Take photos on a computer",touch?take&&add&&take[1]>=add[3]&&take[1]-add[3]<=16&&take[0]===add[0]&&take[2]===add[2]:!take);
 ok("first visit: no page overflow",!(await overflow()));{const tiny=await small();ok("first visit: small targets: "+tiny,!tiny)}
 await files(["laptop","headphones"]);await sleep(1500);
 await c("Page.navigate",{url:U+"/#/"});await sleep(1500);
 // A collage too, so both lists are there
 await ev("[...document.querySelectorAll('button')].find(b=>/^Select…?$/.test(b.textContent.trim()))?.click()");await sleep(300);
 await ev("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Select all')?.click()");await sleep(300);
 await clickStart("Make a collage");await sleep(2500);
 // A returning seller never sees the welcome while the list loads, in a browser that knows them or a new one
 const {identifier}=await c("Page.addScriptToEvaluateOnNewDocument",{source:`window.saw=[];const look=()=>{const t=document.querySelector('main')?.innerText??'';for(const [n,x] of [['welcome','look worth buying'],['photos','Your photos'],['opening','Opening your photos']])if(t.includes(x)&&!window.saw.includes(n))window.saw.push(n);requestAnimationFrame(look)};look()`});
 await c("Network.enable");await c("Network.emulateNetworkConditions",{offline:false,latency:400,downloadThroughput:-1,uploadThroughput:-1});
 const seen=async(name)=>{await c("Page.navigate",{url:U+"/#/"});await sleep(300);await c("Page.reload");await sleep(500);await shot("3-loading-"+name);await sleep(3400);return ev("window.saw.join()")};
 const known=await seen("known");ok("returning, known here: "+known,known==="photos");
 const kept=await ev("JSON.stringify(localStorage)");await ev("localStorage.clear()");const fresh=await seen("new");ok("returning, new browser: "+fresh,fresh==="opening,photos");
 await ev(`localStorage.clear();Object.entries(JSON.parse(${JSON.stringify("")}+${"${JSON.stringify(kept)}"})).forEach(([k,v])=>localStorage.setItem(k,v))`);
 await c("Network.emulateNetworkConditions",{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});await c("Page.removeScriptToEvaluateOnNewDocument",{identifier});
 await c("Page.navigate",{url:U+"/#/"});await sleep(300);await c("Page.reload");await sleep(2500);
 // A slow server, or one that never answers: the buttons are there and work from the first moment, never move, and the welcome shows after 2 s
 const slow=async(ms,store)=>{const{identifier:i}=await c("Page.addScriptToEvaluateOnNewDocument",{source:`{const real=window.fetch;window.fetch=(u,o)=>new RegExp('/api/(images|collages)([?].*)?$').test(String(u))&&(o?.method??'GET')==='GET'?new Promise(r=>${ms===Infinity?"0":`setTimeout(()=>r(real(u,o)),${ms})`}):real(u,o)}`});
  await ev("localStorage.clear()");await c("Page.reload");await sleep(700);return()=>c("Page.removeScriptToEvaluateOnNewDocument",{identifier:i})};
 const addAt=()=>ev("(()=>{const b=[...document.querySelectorAll('main button')].find(b=>b.textContent.trim()==='Add your photos'&&b.checkVisibility({visibilityProperty:true}));if(!b)return'none';const r=b.getBoundingClientRect(),at=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return[r.x,r.y,r.width,r.height].map(Math.round).join()+(b.contains(at)?'':' covered')})()");
 const lum=`(e=>{const n=getComputedStyle(e).outlineColor.match(/[\\d.]+/g).map(Number).slice(0,3).map(v=>(v/=255)<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*n[0]+.7152*n[1]+.0722*n[2]})`;
 {const stop=await slow(3000);const at0=await addAt();ok("3 s: Add your photos at once: "+at0,/^[\d,]+$/.test(at0));ok("3 s: no welcome yet",!(await text()).includes("look worth buying"));await shot("4-slow-waiting");
  const seenAs=await ev(`(()=>{const l=${lum},p=document.querySelector('main .waiting-place');const b=document.createElement('i');b.style.outline='1px solid '+getComputedStyle(document.body).backgroundColor;document.body.append(b);const x=l(p),y=l(b);b.remove();return(Math.max(x,y)+.05)/(Math.min(x,y)+.05)})()`);console.log(W,"placeholder edge against the page:",seenAs);ok("the placeholders can be seen: "+seenAs,seenAs>1.25);
  await sleep(1700);ok("3 s: the welcome after 2 s",(await text()).includes("look worth buying"));ok("3 s: the button hasn't moved",(await addAt())===at0);await sleep(2500);
  ok("3 s: late photos are listed",await ev("!!document.querySelector('#your-photos li')"));const at1=await addAt();ok(`3 s: and the button hasn't moved (${at0} → ${at1})`,at1===at0);await shot("5-slow-late");{const tiny=await small();ok("late: small targets: "+tiny,!tiny)}ok("late: no page overflow",!(await overflow()));
  await clickStart("Your photos ›");ok("3 s: Your photos goes to the photo page",!(await text()).includes("look worth buying")&&await ev("!!document.querySelector('#your-photos li')"));await stop()}
 {const stop=await slow(Infinity);const at0=await addAt();ok("no answer: Add your photos at once: "+at0,/^[\d,]+$/.test(at0));await sleep(2000);ok("no answer: the welcome",(await text()).includes("look worth buying"));ok("no answer: the button hasn't moved",(await addAt())===at0);await shot("6-no-answer");
  await files(["laptop"]);await sleep(1500);ok("no answer: a photo opens in the editor",(await ev("location.hash")).startsWith("#/photo/"));await stop()}
 await c("Page.navigate",{url:U+"/#/"});await sleep(300);await c("Page.reload");await sleep(2500);
 const t=await text();
 ok("returning: no welcome",!t.includes("Make your item look worth buying."));
 const camera=await ev("[...document.querySelectorAll('main button')].some(b=>b.textContent.trim()==='Take photo'&&b.checkVisibility())");ok(touch?"returning: Take photo on a phone":"returning: no Take photo on a computer",camera===touch);
 ok("returning: no example",(await example()).length===0);
 ok("returning: compact Collage row",t.includes("several photos in one picture"));
 const pos=await ev("JSON.stringify((()=>{const h=[...document.querySelectorAll('h2')];const at=s=>h.find(e=>e.textContent.trim()===s)?.getBoundingClientRect().top??null;return{photos:at('Your photos'),collages:at('Your collages')}})())").then(JSON.parse);
 console.log(W,"headings at",JSON.stringify(pos));
 ok("Your photos listed",pos.photos!==null);
 ok("Your collages listed",pos.collages!==null);
 ok("photos before collages",pos.photos!==null&&pos.collages!==null&&pos.photos<pos.collages);
 // UX §15: at 390×844 the photos start within the first screen; at any size, within it plus a little
 const firstTile=await ev("(()=>{const e=document.querySelector('#your-photos li');return e?e.getBoundingClientRect().top:null})()");
 ok(`first photo within the first screen (${firstTile})`,firstTile!==null&&firstTile<H-80);
 ok("no page overflow",!(await overflow()));
 const tiny=await small();ok("small targets: "+tiny,!tiny);
 await shot("2-returning");
 console.log(W,"page errors:",JSON.stringify(bad.slice(0,4)));
 ok("no page errors",bad.length===0);
 close();
 if(problems.length)console.log(`${W}x${H}: PROBLEMS`,JSON.stringify(problems));else console.log(`${W}x${H}: all ok`);
 return problems.length};
let fails=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fails+=await run(W,H)}
end(fails?1:0);
