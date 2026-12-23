// node garage.mjs <base url> <WxH...>: the garage sale page preview (behind its flag) at phone and computer sizes
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-h",{recursive:true,force:true});
const ch=spawn("google-chrome",["--headless=new","--remote-debugging-port=9351","--user-data-dir="+D+"/prof-h","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||150000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch("http://127.0.0.1:9351/json/version")).json()}catch{}}
const open=async()=>{const t=await(await fetch("http://127.0.0.1:9351/json/new?about:blank",{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,close:()=>ws.close()}};
let T0=0;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/garage-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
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
 await c("Page.navigate",{url:U+"/"});await sleep(300);await ev("localStorage.clear()");await c("Page.reload");await sleep(1200);
 if(!T0){T0=1;await files(["headphones","laptop","watch"]);await sleep(1500)}
 // Wait for the cutouts (fake models)
 for(let i=0;i<60;i++){const s=await ev("JSON.stringify(JSON.parse(localStorage['studio.photos']||'[]').map(p=>p.cutoutRevision||0))");if(s&&JSON.parse(s).length===3&&JSON.parse(s).every(Boolean))break;await sleep(500)}
 // Off by default: the route falls back to Home and Home has no entry
 await c("Page.navigate",{url:U+"/#/garage"});await sleep(800);
 ok("off by default",!(await text()).includes("Garage sale page"));
 // A listing draft for two of the photos, so they group into one item
 await ev(`(()=>{const ps=JSON.parse(localStorage['studio.photos']||'[]');const l={revision:0,category:"headphones",category_other:null,guess_label:null,guess_confirmed:null,brand:"Sony",model:"WH-1000XM4",condition:"used_good",tested:"yes",issue_note:null,included:["Case"],title:{},description:{},cards_done:[],cards_dismissed:true};const e={};ps.slice(0,2).forEach(p=>e[p.key]={listing:l,unsent:{},open:false});localStorage['studio.listings']=JSON.stringify(e);localStorage['studio.askWhileProcessing']='false'})()`);
 await c("Page.navigate",{url:U+"/#/garage?preview=on"});await c("Page.reload");await sleep(2000);
 ok("opens with the flag",(await text()).includes("Garage sale page"));
 const t0=await text();
 ok("hide exact address chosen first",await ev("document.querySelector('input[type=radio]').checked"));
 ok("photo warning",t0.includes("Photos can show the inside of your home"));
 ok("sign rules",t0.includes("Check your town's sign rules"));
 ok("no moving sale",!/moving/i.test(t0));
 await shot("1-empty");
 await clickStart("Pick all");await sleep(500);
 ok("two items (grouped by draft)",(await ev("document.querySelectorAll('li input[type=checkbox]').length"))===2);
 await type("input[maxlength='80']","Saturday <script>alert(1)</script> sale");
 await type("input[inputmode=numeric]","94110");
 await type("input[maxlength='100']","Elm St & 3rd Ave");
 await type("input[maxlength='120']","123 Example Ln");
 await type("input[inputmode=decimal]","40");
 await type("textarea[maxlength='600']","Pay @someone, cash preferred.");
 for(let i=0;i<60;i++){if(!(await text()).includes("Getting photos ready"))break;await sleep(500)}
 const doc=await ev("document.querySelector('iframe').srcdoc");
 ok("photos embedded",(doc.match(/src="data:image\/jpeg/g)||[]).length===2);
 ok("title escaped",doc.includes("&lt;script&gt;")&&!/<script/i.test(doc));
 ok("address hidden",!doc.includes("123 Example Ln")&&doc.includes("Near Elm St &amp; 3rd Ave · 94110"));
 ok("seller price only",(doc.match(/class="price"/g)||[]).length===1&&doc.includes("$40"));
 ok("no handle",!doc.includes("@someone"));
 ok("noindex",doc.includes('content="noindex"'));
 ok("no external URLs",!/https?:|blob:/.test(doc));
 ok("one Download button in view",(await ev("[...document.querySelectorAll('button')].filter(b=>b.offsetParent&&b.textContent.trim()==='Download page (.html)').length"))===1);
 ok("no page overflow",!(await overflow()));
 const tiny=await small();ok("small targets: "+tiny,!tiny);
 await shot("2-form");
 await ev("document.querySelector('section[aria-label=\"Page preview\"]').scrollIntoView()");await sleep(400);await shot("3-preview");
 // The page itself at this size, as a buyer opens it
 const {c:c2,ev:ev2,close:close2}=await open();await c2("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});
 await c2("Page.enable");const fr=await c2("Page.getFrameTree");await c2("Page.setDocumentContent",{frameId:fr.frameTree.frame.id,html:doc});await sleep(600);
 ok("page: no overflow",!(await ev2("document.documentElement.scrollWidth>innerWidth")));
 fs.writeFileSync(`${D}/garage-${W}x${H}-4-page.png`,Buffer.from((await c2("Page.captureScreenshot")).data,"base64"));close2();
 // The preview frame at 1x and without mobile emulation: a scaled, sandboxed frame can be drawn at half size by headless Chrome
 if(touch){for(const[n,o]of[["5-dpr1",{deviceScaleFactor:1,mobile:true}],["6-desktop-mode",{deviceScaleFactor:2,mobile:false}]]){await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,...o});await sleep(500);await ev("document.querySelector('section[aria-label=\"Page preview\"]').scrollIntoView()");await sleep(400);await shot(n)}
  await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:2,mobile:true});await sleep(300)}
 // Show exact address
 await ev("document.querySelectorAll('input[type=radio]')[1].click()");await sleep(400);
 ok("address shown when chosen",(await ev("document.querySelector('iframe').srcdoc")).includes("123 Example Ln"));
 console.log(W,"page errors:",JSON.stringify(bad.slice(0,4)));
 ok("no page errors",bad.length===0);
 close();
 if(problems.length)console.log(`${W}x${H}: PROBLEMS`,JSON.stringify(problems));else console.log(`${W}x${H}: all ok`);
 return problems.length};
let fails=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fails+=await run(W,H)}
end(fails?1:0);
