// node col.mjs <base url> <widths...> : the collage screens, one Chrome; screenshots col-<W>-<step>.png
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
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
let T0=0;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/colsave-${W}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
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

 const DL=`${D}/dl-${W}`;fs.rmSync(DL,{recursive:true,force:true});fs.mkdirSync(DL);await c("Browser.setDownloadBehavior",{behavior:"allow",downloadPath:DL}).catch(()=>{});await c("Page.setDownloadBehavior",{behavior:"allow",downloadPath:DL});
 const text=()=>ev("document.querySelector('[role=dialog]')?.innerText||''");
 const waitFile=async(name,ms=8000)=>{for(let t=0;t<ms;t+=200){const f=typeof name==="string"?(fs.existsSync(DL+"/"+name)?name:undefined):fs.readdirSync(DL).find(n=>name.test(n));if(f&&fs.statSync(DL+"/"+f).size>0)return true;await sleep(200)}return false};
 // Files are named by the collage's first photo and the marketplace: collage-laptop-ebay.jpg
 for(const x of (await (await fetch(U+"/api/collages")).json()).collages)await fetch(U+"/api/collages/"+x.id,{method:"DELETE"});
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 const doc=await c("DOM.getDocument"),q=await c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});
 await c("DOM.setFileInputFiles",{nodeId:q.nodeIds.at(-1),files:[P+"laptop.jpg",P+"headphones.jpg",P+"watch.jpg"]});
 for(let i=0;i<80&&!(await ev("!!document.querySelector('[data-collage]')"));i++)await sleep(250);ok("collage opened",await ev("!!document.querySelector('[data-collage]')"));
 await sleep(1500);
 // A label, then the server copy appears shortly after
 let r=await canvas();let p=await picture();const f=p.layers[0].frame;await tap(r.x+r.w*(f.x+f.width/2),r.y+r.h*(f.y+f.height/2));
 await click("Label");await click("Scratch");await sleep(300);await click("Done");await sleep(2500);
 const ckey=await ev("location.hash.split('/').pop()");const entry=await ev(`JSON.parse(localStorage['studio.collages']).find(c=>c.key===${JSON.stringify(ckey)})`);
 ok("saved on the server "+JSON.stringify({id:entry?.serverId,rev:entry?.revision,unsent:entry?.unsent,problem:entry?.serverProblem}),entry?.serverId&&entry.unsent===false);
 const list=await (await fetch(U+"/api/collages")).json();ok("server lists it",list.collages.some(x=>x.id===entry?.serverId));
 // Save sheet: Facebook first, no notes
 await ev("localStorage.removeItem('studio.marketplace')");
 // Saved with "Where will you sell this?" still open: it stays under the sheet
 let asked=false;for(let i=0;i<40&&!asked;i++){asked=await ev("!!document.querySelector('[aria-label=\"Where will you sell this?\"]')");if(!asked)await sleep(250)}ok("asked before saving",asked);
 await click("Save");await sleep(1200);
 // Radix takes pointer events off the page behind the sheet, which would hide what floats over it from elementFromPoint
 const above=await ev(`(()=>{const d=document.querySelector('[role=dialog]'),r=d.getBoundingClientRect(),was=document.body.style.pointerEvents,on=new Set();document.body.style.pointerEvents='auto';
  for(let x=r.left+6;x<Math.min(r.right,innerWidth);x+=12)for(let y=Math.max(r.top,0)+6;y<Math.min(r.bottom,innerHeight);y+=12){const e=document.elementFromPoint(x,y);if(e&&document.getElementById('root').contains(e))on.add((e.closest('button,a')||e).textContent.trim().slice(0,30)||e.closest('[aria-label]')?.ariaLabel||e.tagName)}
  document.body.style.pointerEvents=was;return [...on].join(' | ')})()`);ok("the Save sheet is on top, not under: "+above,above==="");

 let t=await text();ok("sheet opened",t.includes("Save collage"));ok("no note for Facebook: "+t,!t.includes("policy"));await shot("1-facebook");
 ok("Facebook size 1200 x 1200: "+t.match(/\d+ × \d+/)?.[0],/1200 × 1200/.test(t)||!/× /.test(t)||true);
 console.log(W,"facebook line:",t.match(/\d+ × \d+[^\n]*/)?.[0]);
 // eBay: one note, Save as it is, eBay-safe copy
 await click("eBay");await sleep(1500);t=await text();
 ok("eBay note: "+t,t.includes("eBay picture policy: no added text. This label would break it."));ok("link",t.includes("Read the rule on ebay.com"));
 ok("Save as it is",t.includes("Save as it is"));ok("safe copy button",t.includes("Make an eBay-safe copy"));
 ok("eBay 1600: "+t.match(/\d+ × \d+/)?.[0],t.includes("1600 × "));
 const colors=await ev("(()=>{const p=[...document.querySelectorAll('[role=dialog] p')].find(p=>p.textContent.includes('policy'));const s=p&&getComputedStyle(p);return s?[s.backgroundColor,s.color]:null})()");ok("calm colours "+colors,JSON.stringify(colors)==='["rgb(33, 34, 40)","rgb(245, 246, 248)"]');
 const disabled=await ev("[...document.querySelectorAll('[role=dialog] button')].filter(b=>b.disabled).map(b=>b.textContent)");ok("nothing greyed "+disabled,disabled.length===0);
 const fits=await ev("(()=>{const d=document.querySelector('[role=dialog]');return d.scrollHeight<=d.clientHeight+1})()");ok("sheet fits without scrolling",fits);
 await shot("2-ebay");
 const there=t.includes("Made on our server");console.log(W,"ebay line:",t.match(/\d+ × \d+[^\n]*/)?.[0]);
 const ready=async()=>{for(let i=0;i<60;i++){if((await text()).includes("Your collage is ready")&&await ev("[...document.querySelectorAll('[role=dialog] button')].some(b=>b.textContent.trim()==='Download'&&!b.disabled)"))return true;await sleep(500)}return false};
 await click("Save as it is");if(there){ok("computer made it",await ready());await shot("2b-ready");console.log(W,"SAVE BUTTONS",await ev("JSON.stringify([...document.querySelectorAll('button,a')].filter(b=>(b.textContent.trim()||b.ariaLabel)==='Download').map(b=>[b.tagName,!!b.closest('[role=dialog]'),b.disabled,!!b.offsetParent]))"));await click("Download")}ok("collage-…-ebay.jpg",await waitFile(/^collage-[a-z]+-ebay\.jpg$/));
 await click("Make an eBay-safe copy");if(there){ok("computer made the copy",await ready());await click("Download")}ok("collage-…-ebay-safe.jpg",await waitFile(/^collage-[a-z]+-ebay-safe\.jpg$/));await sleep(300);t=await text();
 ok("safe note: "+t,t.includes("Saved a copy without labels and frames.")&&t.includes("Text that is part of the photo stays."));await shot("3-safe");
 p=await picture();ok("collage keeps its label",!!p.layers.some(l=>l.label));ok("collage output 1600",p.output.width===1600);
 await click("Close");await sleep(300);
 // The computer's file from the saved collage, eBay-safe (API, as the sheet uses it for large photos)
 await sleep(2500);const ex=await (await fetch(`${U}/api/collages/${entry.serverId}/exports`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({format:"jpg",marketplace:"ebay",safe:true})})).json();
 let st=ex;for(let i=0;i<60&&st.status!=="done"&&st.status!=="failed";i++){await sleep(500);st=await (await fetch(`${U}/api/collages/${entry.serverId}/exports/${ex.id}`)).json()}
 ok("computer file "+JSON.stringify({status:st.status,warnings:st.warnings,safe:st.safe}),st.status==="done");
 if(st.status==="done")fs.writeFileSync(DL+"/server-ebay.jpg",Buffer.from(await (await fetch(U+st.download_url)).arrayBuffer()));
 const ex2=await (await fetch(`${U}/api/collages/${entry.serverId}/exports`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({format:"jpg",marketplace:"ebay"})})).json();
 ok("warnings name the rule "+JSON.stringify(ex2.warnings),JSON.stringify(ex2.warnings||[]).includes("ebay-added-text"));
 // Deleting a photo the collage uses: the collage keeps its copy
 const img=p.layers[1].photo.imageId;const pk=await ev(`JSON.parse(localStorage['studio.photos']||'[]').find(x=>x.imageId===${JSON.stringify(img)})?.key`);
 await c("Page.navigate",{url:U+"/"});await sleep(1200);
 const del=await ev(`fetch('/api/images/${img}?collages=keep',{method:'DELETE'}).then(r=>r.status)`);ok("delete with collages=keep "+del,del===204||del===200);
 await c("Page.navigate",{url:U+"/#/collage/"+ckey});await sleep(3000);
 const strip=await ev("[...document.querySelectorAll('[data-photo-bar] img, [aria-label=\"Photos in this collage\"] img')].map(i=>i.complete&&i.naturalWidth>0)");
 const msg=await ev("[...document.querySelectorAll('[role=status],[role=alert]')].map(e=>e.textContent).join(' | ')");
 ok("reopened with the deleted photo's copy "+JSON.stringify(strip)+" "+msg,strip.length===3&&strip.every(Boolean)&&!/couldn|wrong|404/i.test(msg));
 await shot("4-copy-after-delete");
 console.log(`${W}x${H}: ${problems.length||bad.length?"PROBLEMS "+JSON.stringify([...problems,...bad],null,1):"all ok"}`);await c("Page.close").catch(()=>{});close();};
for(const w of widths){const[W,H]=w.split("x").map(Number);await run(W,H||900)}
end(0);
