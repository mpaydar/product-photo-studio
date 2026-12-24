// node col.mjs <base url> <widths...> : the collage screens, one Chrome; screenshots col-<W>-<step>.png
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof",{recursive:true,force:true});
const CDP=process.env.CDP||"9344";const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+D+"/prof","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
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
let T0=0;const innerHeightOf=h=>h;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/textnotes-${W}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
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



 const DL=`${D}/dl-text-${W}`;fs.rmSync(DL,{recursive:true,force:true});fs.mkdirSync(DL);await c("Page.setDownloadBehavior",{behavior:"allow",downloadPath:DL});
 const waitFile=async(name,ms=10000)=>{for(let t=0;t<ms;t+=200){if(fs.existsSync(DL+"/"+name)&&fs.statSync(DL+"/"+name).size>0)return true;await sleep(200)}return false};
 const body=()=>ev("document.body.innerText");const has=async(s,ms=3000)=>{for(let t=0;t<ms;t+=100){if((await body()).includes(s))return true;await sleep(100)}return false};
 const markers=()=>ev("document.querySelectorAll('[data-rule-marker]').length");
 const id=()=>ev("JSON.parse(localStorage['studio.photos']||'[]')[0]?.imageId");
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 const doc=await c("DOM.getDocument"),q=await c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});await c("DOM.setFileInputFiles",{nodeId:q.nodeIds[0],files:[P+"laptop.jpg"]});
 for(let i=0;i<60&&!(await id());i++)await sleep(250);await sleep(3000);
 if(await has("Not now",500))await click("Not now ×");await sleep(500);
 // eBay's photo sizes, once (A3): the first photo opens eBay ready
 ok("eBay size tip",await has("eBay needs photos at least 500 px on the longest side",3000));await shot("0-ebay-tip");
 await click("Got it");await sleep(300);ok("tip closed",!(await body()).includes("eBay needs photos"));
 await ev("document.querySelector('[aria-label=\"eBay photo sizes\"]')?.click()");await sleep(250);ok("ⓘ opens it again",(await body()).includes("eBay needs photos"));await click("Got it");await sleep(200);
 await click("Text");await sleep(300);await click("Add text");await sleep(300);

 await ev(`(()=>{const i=document.querySelector('textarea[aria-label=Text]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(i,'Call 555-123-4567');i.dispatchEvent(new Event('input',{bubbles:true}))})()`);
 await sleep(700);ok("no note while typing",!(await body()).includes("would break it"));
 ok("note after typing stops",await has("eBay picture policy: no added text. This text would break it.",4000));ok("one marker",await markers()===1);
 ok("why it matters, under the rule",(await body()).includes("Put labels like \"with mouse\" in the title or description instead."));await shot("1-note");
 const photoH=await ev("Math.max(...[...document.querySelectorAll('canvas')].map(c=>c.getBoundingClientRect().height))");console.log(W,"photo height with the note open:",Math.round(photoH));ok("photo at least 200 px tall: "+Math.round(photoH),photoH>=200);
 ok("no item question while a tool is open",!(await body()).includes("Is this your item?"));
 await click("Got it");await sleep(300);let t=await body();
 // the contact rule is the second note, shown once in turn
 const second=t.includes("This text has a phone number");ok("the contact note follows, one at a time",second);if(second){await shot("1b-contact");await click("Got it")}
 ok("marker stays",await markers()===1);await ev("document.querySelector('[data-rule-marker]').click()");await sleep(300);ok("marker shows the note",(await body()).includes("would break it"));await shot("2-marker");
 await click("Got it");await sleep(200);if((await body()).includes("would break it"))await click("Got it");
 await click("Save");await sleep(1000);
 // The file is made when the sheet opens: wait for it (its button says "Save as it is"), not a fixed time
 for(let i=0;i<40&&!(await ev("(document.querySelector('[role=dialog]')?.innerText||'').includes('Save as it is')"));i++)await sleep(250);
 t=await ev("document.querySelector('[role=dialog]')?.innerText||''");
 ok("merged box: "+t.replace(/\n/g," | ").slice(0,400),t.includes("eBay's picture rules: this text breaks 2 of them.")&&t.includes("No added text: eBay's picture policy doesn't allow")&&t.includes("Buyers must contact you through eBay.")&&t.includes("No contact details: it has a phone number.")&&t.includes("Read the rules on ebay.com"));
 ok("no item question over the sheet",!(await body()).includes("Is this your item?"));
 const fit=await ev("(()=>{const b=[...document.querySelectorAll('[role=dialog] button, [role=dialog] a')].filter(e=>/Save as it is|Fix for eBay and save/.test(e.textContent));return b.map(e=>Math.round(e.getBoundingClientRect().bottom))})()");ok("both buttons visible "+JSON.stringify(fit)+" of "+H,fit.length===2&&fit.every(y=>y<=H));
 ok("no Good for eBay",!t.includes("Good for eBay"));ok("Save as it is",t.includes("Save as it is"));await shot("3-sheet");
 // Nothing on the page floats over the sheet. Radix takes pointer events off the page behind it, which would hide that from elementFromPoint
 const above=await ev(`(()=>{const d=document.querySelector('[role=dialog]'),r=d.getBoundingClientRect(),was=document.body.style.pointerEvents,on=new Set();document.body.style.pointerEvents='auto';
  for(let x=r.left+6;x<Math.min(r.right,innerWidth);x+=12)for(let y=Math.max(r.top,0)+6;y<Math.min(r.bottom,innerHeight);y+=12){const e=document.elementFromPoint(x,y);if(e&&document.getElementById('root').contains(e))on.add((e.closest('button,a')||e).textContent.trim().slice(0,30)||e.closest('[aria-label]')?.ariaLabel||e.tagName)}
  document.body.style.pointerEvents=was;return [...on].join(' | ')})()`);ok("the Save sheet is on top, not under: "+above,above==="");
 ok("the problem named over the fix",(await body()).includes("Not allowed on eBay: added text, contact details in pictures."));await click("Fix for eBay and save");await sleep(1500);const files=fs.readdirSync(DL);console.log(W,"downloads:",files.join(", "));
 ok("safe copy named laptop-ebay-safe.jpg",files.includes("laptop-ebay-safe.jpg"));ok("safe message",(await body()).includes("Saved a copy without the text."));
 await click("Save as it is");await sleep(1500);console.log(W,"downloads:",fs.readdirSync(DL).join(", "));await shot("4-saved");
 await click("Close");await sleep(300);
 // Deleting the text removes the marker
 if(!(await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Text'&&b.offsetParent)")))await click("Done");await sleep(300);
 await click("Text");await sleep(200);await ev("[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Call 555'))?.click()");await sleep(300);await click("Delete");await sleep(2500);ok("no marker without text",await markers()===0);
 const s2=await small();ok("small targets: "+s2,!s2);
 // Delete from the photo's menu. Since editor-fixes (#74) it doesn't ask: it goes at once and Home offers Undo
 // (was: a "This can't be undone." dialog with Keep focused, then Delete)
 await ev("document.querySelector('[aria-haspopup=menu]').click()");await sleep(300);await click("Delete photo");await sleep(1500);
 ok("no question",!(await ev("!!document.querySelector('[role=alertdialog]')")));ok("Undo offered",await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Undo'&&b.offsetParent)"));await shot("5-delete");
 const left=await ev("JSON.parse(localStorage['studio.photos']||'[]').length");ok("photo deleted, "+left+" left",left===0);
 console.log(`${W}x${H}: ${problems.length||bad.length?"PROBLEMS "+JSON.stringify([...problems,...bad],null,1):"all ok"}`);await c("Page.close").catch(()=>{});close();};
for(const w of widths){const[W,H]=w.split("x").map(Number);await run(W,H||900)}
end(0);
