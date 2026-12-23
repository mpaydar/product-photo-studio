// node saveall.mjs <base url> <WxH...> : select several photos, Save all and Delete (quick wins A4); screenshots saveall-<W>-<step>.png
import fs from "node:fs";import os from "node:os"; import {spawn,execFileSync} from "node:child_process";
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
 const shot=async s=>fs.writeFileSync(`${D}/saveall-${W}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
 const click=async s=>{const r=await ev(`(()=>{const b=[...document.querySelectorAll('button,a')].filter(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);b.at(-1)?.click();return b.length})()`);ok("no button "+s,r>0);await sleep(250)};
 const body=()=>ev("document.body.innerText");const has=async(s,ms=3000)=>{for(let t=0;t<ms;t+=100){if((await body()).includes(s))return true;await sleep(100)}return false};
 const CTRL=2,SHIFT=8;
 await c("Page.navigate",{url:U+"/"});await sleep(600);
 const overflow=()=>ev("document.documentElement.scrollWidth>innerWidth");
 const small=()=>ev("[...document.querySelectorAll('button,a[href]')].filter(b=>b.offsetParent).filter(b=>{const r=b.getBoundingClientRect();return r.width<43.5||r.height<43.5}).map(b=>b.textContent.trim()||b.ariaLabel).join('|')");
 const key=async(k,mods=0)=>{await c("Input.dispatchKeyEvent",{type:"keyDown",key:k,code:k.length===1?"Key"+k.toUpperCase():k,modifiers:mods});await c("Input.dispatchKeyEvent",{type:"keyUp",key:k,code:k.length===1?"Key"+k.toUpperCase():k,modifiers:mods});await sleep(150)};
 const stored=()=>ev("JSON.parse(localStorage['studio.photos']||'[]').map(p=>p.key+'|'+(p.imageId||''))");
 const dialog=()=>ev("[...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map(d=>d.getAttribute('aria-label')||d.querySelector('h2')?.textContent||d.innerText.slice(0,30)).join('|')");
 const zipList=f=>JSON.parse(execFileSync("python3",["-c","import json,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\ndef dims(b):\n i=2\n while i<len(b):\n  m=b[i+1];L=b[i+2]*256+b[i+3]\n  if 0xC0<=m<=0xC2: return b[i+7]*256+b[i+8]\n  i+=2+L\nprint(json.dumps([[i.filename,i.file_size,dims(z.read(i.filename)) if i.filename.endswith('.jpg') else 0] for i in z.infolist()]+[z.read(n).decode() for n in z.namelist() if n.endswith('.txt')]))",f],{encoding:"utf8"}));
 await c("Page.navigate",{url:U+"/"});await sleep(600);
 await ev("fetch('/api/images').then(r=>r.json()).then(d=>Promise.all(d.images.map(i=>fetch('/api/images/'+i.image_id+'?collages=keep',{method:'DELETE'}))))");
 await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 const dl=D+"/dl-"+W;fs.rmSync(dl,{recursive:true,force:true});fs.mkdirSync(dl,{recursive:true});
 await c("Browser.setDownloadBehavior",{behavior:"allow",downloadPath:dl}).catch(()=>c("Page.setDownloadBehavior",{behavior:"allow",downloadPath:dl}));
 const doc=await c("DOM.getDocument"),q=await c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});
 await c("DOM.setFileInputFiles",{nodeId:q.nodeIds[0],files:[P+"laptop.jpg",P+"headphones.jpg",P+"watch.jpg"]});
 let keys=[];for(let i=0;i<160;i++){keys=await stored();if(keys.length===3&&keys.every(k=>!k.endsWith("|")))break;await sleep(250)}
 const [k1,k2]=keys.map(k=>k.split("|"));
 // the fake model cuts one photo at a time: wait for the first two
 for(let i=0;i<240;i++){if(await ev("JSON.parse(localStorage['studio.photos']||'[]').every(p=>p.cutoutRevision)"))break;await sleep(250)}
 // an item name for the first; the second stays untitled; the third is never opened, so it has no look yet
 await ev(`fetch('/api/images/${k1[1]}/listing',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({brand:'Dell',model:'Latitude 7490',category:'laptop'})}).then(r=>r.status)`);
 const giveLook=async(key,look)=>{await ev(`location.hash='#/photo/${key}'`);await sleep(3500);if(look)ok("look "+look,await ev(`(()=>{const b=[...document.querySelectorAll('button')].filter(b=>b.textContent.includes(${JSON.stringify(look)})&&b.offsetParent);b[0]?.click();return b.length>0})()`));await sleep(1200);await ev("location.hash='#/'");await sleep(1200)};
 await giveLook(k1[0],null);/* a new photo starts eBay ready */await giveLook(k2[0],"White");
 // Select…, Select all, the bar
 await click("Select…");await sleep(300);await click("Select all");await sleep(300);
 ok("3 selected",(await body()).includes("3 selected"));ok("no sideways scroll",!(await overflow()));
 ok("44 px targets: "+await small(),!(await small()));await shot("1-selected");
 ok("the earlier version line is gone",!(await body()).includes("Open the earlier version"));
 await click("Save all for eBay");
 let zip;for(let i=0;i<120&&!zip;i++){await sleep(250);zip=fs.readdirSync(dl).find(f=>f.endsWith(".zip"))}
 ok("a ZIP is saved",!!zip);
 if(zip){ok("named by the date: "+zip,/^photo-studio-\d{4}-\d\d-\d\d\.zip$/.test(zip));
  const got=zipList(dl+"/"+zip);const names=got.filter(Array.isArray).map(e=>e[0]);console.log(W,"zip:",names.join(", "));
  ok("eBay size 1600: "+JSON.stringify(got.filter(Array.isArray)),got.filter(e=>Array.isArray(e)&&e[0].endsWith(".jpg")).every(e=>e[2]===1600));
  ok("all three, the unopened one too, named by item or photo name",JSON.stringify(names.filter(n=>n.endsWith(".jpg")))===JSON.stringify(["01-dell-latitude-7490-ebay.jpg","02-headphones-ebay.jpg","03-watch-ebay.jpg"])&&names.length===(touch?3:4));
  if(!touch){const txt=got.find(x=>typeof x==="string")||"";ok("listing text: "+JSON.stringify(txt.slice(0,60)),names.includes("dell-latitude-7490.txt")&&txt.includes("Dell")&&txt.includes("Brand: Dell"))}}
 ok("nothing left out",!(await body()).includes("still processing"));ok("still 3 selected after saving",(await body()).includes("3 selected"));
 ok("the first row is above the bar",await ev("(()=>{const r=document.querySelector('#your-photos li').getBoundingClientRect(),b=document.querySelector('[aria-label=\"Selected photos\"]').getBoundingClientRect();window.scrollTo(0,0);document.getElementById('your-photos').scrollIntoView({block:'start'});const r2=document.querySelector('#your-photos li').getBoundingClientRect();return r2.top<b.top})()"));await shot("2-saved");
 // for Facebook: 1200 px, named for Facebook
 fs.rmSync(dl,{recursive:true,force:true});fs.mkdirSync(dl,{recursive:true});await click("Save all for Facebook");
 let fb;for(let i=0;i<120&&!fb;i++){await sleep(250);fb=fs.readdirSync(dl).find(f=>f.endsWith(".zip"))}
 if(fb){const g=zipList(dl+"/"+fb).filter(Array.isArray);console.log(W,"facebook zip:",g.map(e=>e[0]+":"+e[2]).join(", "));ok("Facebook: 1200 px, named for it",JSON.stringify(g.map(e=>e[0]).filter(n=>n.endsWith(".jpg")))===JSON.stringify(["01-dell-latitude-7490-facebook.jpg","02-headphones-facebook.jpg","03-watch-facebook.jpg"])&&g.filter(e=>e[0].endsWith(".jpg")).every(e=>e[2]===1200))}else ok("a Facebook ZIP is saved",false);
 // Delete two at once; Keep first
 if(!touch){await key("Escape");await sleep(300);ok("Escape leaves select mode",!(await body()).includes("selected"))}else await click("Cancel");
 await click("Select…");await sleep(300);
 await ev("[...document.querySelectorAll('button[aria-pressed][aria-label^=Select]')].slice(0,2).forEach(b=>b.click())");await sleep(300);
 ok("2 selected",(await body()).includes("2 selected"));
 await click("Delete");let left;for(let i=0;i<40;i++){left=(await stored()).length;if(left===1)break;await sleep(250)}
 ok("two deleted at once, one left: "+left,left===1);ok("select mode closed",!(await body()).includes("selected"));
 ok("2 photos deleted. Undo",await has("2 photos deleted",1500));await shot("3-deleted");
 const order=await stored();await click("Undo");let back;for(let i=0;i<40;i++){back=await stored();if(back.length===3)break;await sleep(250)}
 ok("Undo brings both back, in place: "+back.length,back.length===3&&back[2]===order[0]);
 ok("the toast is gone",!(await body()).includes("photos deleted"));
 // two deletes in a row: one toast for both; Ctrl/⌘+Z undoes them all
 const trash=()=>ev("document.querySelector('#your-photos li button[aria-label^=Delete]').click()");
 await trash();await sleep(600);await trash();await sleep(600);
 ok("one toast: 2 photos deleted",await has("2 photos deleted",1500)&&(await ev("document.querySelectorAll('[role=status]').length"))>=1);await shot("4-merged");
 await key("z",2);let again;for(let i=0;i<40;i++){again=await stored();if(again.length===3)break;await sleep(250)}
 ok("Ctrl+Z brings both back: "+again.length,again.length===3);
 if(problems.length||bad.length)globalThis.failed=1;
 console.log(`${W}x${H}: ${problems.length||bad.length?"PROBLEMS "+JSON.stringify([...problems,...bad],null,1):"all ok"}`);await c("Page.close").catch(()=>{});close();};
for(const w of widths){const[W,H]=w.split("x").map(Number);await run(W,H||900)}
end(globalThis.failed?1:0);
