// node saveall.mjs <base url> <WxH...> : select several photos, Save all and Delete (quick wins A4); screenshots saveall-<W>-<step>.png
import fs from "node:fs";import os from "node:os"; import {spawn,execFileSync} from "node:child_process";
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
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Fetch.requestPaused")globalThis.onPaused?.(m.params);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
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
 const [k1,k2,k3]=keys.map(k=>k.split("|"));
 // A simulated serial on the photo never opened (the third): its text read finds one, as docs/text-api.md has
 // it. Save all must cover it as the editor would, though the editor never saw this photo. Each render it asks
 // for is noted with its covers.
 const k3s=await (await fetch(U+"/api/images/"+k3[1]+"/status")).json();const [w3,h3]=[k3s.width,k3s.height];
 // Save all draws in the browser, so the check compares: the never-opened photo saved with the simulated serial
 // must differ from the same photo saved again with no serial found (covered here only by Save all)
 let serialOn=true;
 globalThis.onPaused=async(p)=>{const body=serialOn?{status:"done",brand:null,model:null,error:null,summary:{lines:2,personal:false},cover:[{id:"s1",kind:"serial",conf:"high",apply:true,why:"serial on a label",box:[Math.round(.35*w3),Math.round(.47*h3),Math.round(.65*w3),Math.round(.53*h3)],line_height:.04*h3}]}:{status:"done",brand:null,model:null,error:null,summary:{lines:0,personal:false},cover:[]};
  return c("Fetch.fulfillRequest",{requestId:p.requestId,responseCode:200,responseHeaders:[{name:"Content-Type",value:"application/json"}],body:Buffer.from(JSON.stringify(body)).toString("base64")})};
 await c("Fetch.enable",{patterns:[{urlPattern:"*/api/images/"+k3[1]+"/text*",requestStage:"Request"}]});
 const here=new URL(".",import.meta.url).pathname;
 const coveredCheck=async(where,again)=>{
  const first=fs.readdirSync(dl).find(f=>f.endsWith(".zip"));const keep=D+"/cover-with-"+W+".zip";if(first)fs.copyFileSync(dl+"/"+first,keep);
  ok(where+": the saved line says covered on 1",await has("Serial numbers covered on 1",3000));
  fs.rmSync(dl,{recursive:true,force:true});fs.mkdirSync(dl,{recursive:true});serialOn=false;await again();
  const second=await zipWait();serialOn=true;
  // The pixels: only a small strip, wider than tall like the serial's line, changed; inside it the serial save
  // is a mosaic (far less detail than the same place unsaved-covered); outside it the two match but for JPEG noise
  let d={};try{d=JSON.parse(execFileSync(process.env.PYTHON||"python",[here+"coverdiff.py",keep,dl+"/"+second,"watch-ebay.jpg"]).toString())}catch(e){d={error:String(e).slice(0,200)}}
  console.log(W,where,"never-opened photo, with vs without the serial:",JSON.stringify(d));
  const [x0,y0,x1,y1]=d.box||[0,0,0,0];
  ok(where+": the serial's place changed, and only there ("+(d.changed??"?")+")",d.changed>0&&d.changed<0.08);
  ok(where+": the changed place is a line, wider than tall",(x1-x0)>(y1-y0)*1.5);
  ok(where+": inside it, a mosaic ("+d.detail_with+" vs "+d.detail_without+")",d.detail_with<d.detail_without*0.6);
  ok(where+": outside it, the same picture ("+d.outside_p999+")",d.outside_p999<=20);
  ok(where+": no covered line when nothing was found",!(await body()).includes("Serial numbers covered"));
  fs.rmSync(dl,{recursive:true,force:true});fs.mkdirSync(dl,{recursive:true});await again();await zipWait()};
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
 const zipWait=async()=>{let z;for(let i=0;i<120&&!z;i++){await sleep(250);z=fs.readdirSync(dl).find(f=>f.endsWith(".zip"))}return z};
 const ebayNames=["01-dell-latitude-7490/01-dell-latitude-7490-ebay.jpg","02-headphones/01-headphones-ebay.jpg","03-watch/01-watch-ebay.jpg"];
 if(touch){
  // the phone without file sharing (some headless Chromes have it): a ZIP, one folder per item
  await ev("navigator.canShare=()=>false;1");
  await click("Save all for eBay");const zip=await zipWait();ok("a ZIP is saved",!!zip);await coveredCheck("phone ZIP",()=>click("Save all for eBay"));
  if(zip){ok("named by the date: "+zip,/^photo-studio-\d{4}-\d\d-\d\d\.zip$/.test(zip));
   const got=zipList(dl+"/"+zip).filter(Array.isArray);const names=got.map(e=>e[0]);console.log(W,"zip:",names.join(", "));
   ok("eBay size 1600",got.filter(e=>e[0].endsWith(".jpg")).every(e=>e[2]===1600));
   ok("one folder per item, the unopened one too: "+names,JSON.stringify(names)===JSON.stringify(ebayNames))}
  fs.rmSync(dl,{recursive:true,force:true});fs.mkdirSync(dl,{recursive:true});await click("Save all for Facebook");
  const fb=await zipWait();if(fb){const g=zipList(dl+"/"+fb).filter(Array.isArray);console.log(W,"facebook zip:",g.map(e=>e[0]+":"+e[2]).join(", "));ok("Facebook: 1200 px",g.every(e=>e[2]===1200)&&g.length===3)}else ok("a Facebook ZIP is saved",false);
  // With file sharing (a stand-in): a part hidden in another tab between "ready" and the tap keeps that photo back
  const L="'studio.edit."+k1[0]+"'",mine=await ev(`localStorage[${L}]`);ok("the first photo has an edit here",!!mine);
  await ev("navigator.canShare=()=>true;navigator.share=async d=>{window.__shared=d.files.map(f=>f.name)};1");await click("Save all for eBay");ok("3 photos are ready",await has("3 photos are ready",20000));
  await ev(`(()=>{const e=JSON.parse(localStorage[${L}]);e.state.covers=[{x:.2,y:.44,width:.6,height:.12,color:'#14161a',style:'mosaic',line:.12}];e.unsent=true;localStorage[${L}]=JSON.stringify(e)})()`);
  await click("Save 3 to Photos");ok("shared: says which stayed",await has("You changed it while it was being saved.",5000));let sent=await ev("window.__shared");console.log(W,"shared:",sent);
  ok("the changed photo wasn't shared: "+sent,!!sent&&sent.length===2&&!sent.some(n=>n.includes("dell")));await shot("2-shared");ok("44 px with the line: "+await small(),!(await small()));ok("no sideways scroll with the line",!(await overflow()));
  await ev("window.__shared=null;1");await click("Save it again");ok("again: 1 photo is ready",await has("1 photo is ready",20000));await click("Save 1 to Photos");for(let i=0;i<20&&!sent?.[0]?.includes("dell");i++){await sleep(250);sent=await ev("window.__shared")}ok("then only that one: "+sent,sent?.length===1&&sent[0].includes("dell"));
  await ev(`localStorage.setItem(${L},${JSON.stringify(mine)});1`);await sleep(300);
 }else{
  // the computer: Chrome saves into a folder picked once. The picker is a stand-in: headless can't show the real one
  await ev(`(()=>{window.__files={};let picks=0;
   const dir=(name,path)=>({kind:'directory',name,
    getDirectoryHandle:async(n,o)=>{const k=path+n+'/';if(!o?.create&&!Object.keys(__files).some(f=>f.startsWith(k)))throw new DOMException('no','NotFoundError');return dir(n,k)},
    removeEntry:async(n)=>{delete __files[path+n]},
    getFileHandle:async(n,o)=>{const k=path+n;if(!(k in __files)){if(!o?.create)throw new DOMException('no','NotFoundError');__files[k]=null}
     return{createWritable:async()=>({write:async d=>{__files[k]=d},close:async()=>{},abort:async()=>{}})}},
    queryPermission:async()=>'granted',requestPermission:async()=>'granted'});
   window.showDirectoryPicker=async()=>{picks++;window.__picks=picks;return dir('eBay photos','')};})()`);
  const saved=()=>ev("Promise.all(Object.entries(__files).map(async([k,v])=>[k,v instanceof Blob&&v.type.startsWith('image')?(await createImageBitmap(v)).width:typeof v])).then(JSON.stringify)").then(JSON.parse);
  ok("first time: Save to folder…, with the line",(await body()).includes("Pick a folder once")&&!!(await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Save to folder…')")));
  await click("Save to folder…");ok("Saved to eBay photos › 3 item folders",await has("Saved to eBay photos › 3 item folders",30000));
  let got=await saved();console.log(W,"folder:",got.map(e=>e.join(":")).join(", "));
  ok("one folder per item, numbered, main photo first, 1600 px",ebayNames.every(n=>got.some(e=>e[0]===n&&e[1]===1600)));
  ok("listing.txt in the item's folder",got.some(e=>e[0]==="01-dell-latitude-7490/listing.txt"&&e[1]==="string"));
  ok("how to add them on eBay, once",await has("Add your photos on eBay",2000));await shot("2-how-to");await click("Got it");await sleep(300);
  ok("the button names the folder",!!(await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Save to eBay photos')")));
  ok("nothing left out",!(await body()).includes("still processing"));ok("still 3 selected after saving",(await body()).includes("3 selected"));
  ok("the first row is above the bar",await ev("(()=>{const b=document.querySelector('[aria-label=\"Selected photos\"]').getBoundingClientRect();window.scrollTo(0,0);document.getElementById('your-photos').scrollIntoView({block:'start'});return document.querySelector('#your-photos li').getBoundingClientRect().top<b.top})()"));await shot("2-saved");
  // Facebook into the same folder, no picker again; then eBay again: nothing overwritten
  await click("Facebook");await click("Save to eBay photos");await has("Saved to eBay photos",30000);await sleep(500);
  got=await saved();ok("Facebook 1200 px in its own folder, no second pick",got.some(e=>e[0]==="01-dell-latitude-7490-2/01-dell-latitude-7490-facebook.jpg"&&e[1]===1200)&&await ev("__picks")===1);
  ok("how-to not again",!(await has("Add your photos on eBay",500)));
  await click("eBay");await click("Save to eBay photos");await sleep(4000);got=await saved();
  ok("never overwrites or mixes: a -2 folder",got.some(e=>e[0]==="01-dell-latitude-7490-3/01-dell-latitude-7490-ebay.jpg"));
  // the ZIP instead: one folder per item, with listing.txt
  await click("Download a ZIP instead");const zip=await zipWait();await coveredCheck("computer ZIP",()=>click("Download a ZIP instead"));
  if(zip){const all=zipList(dl+"/"+zip);const names=all.filter(Array.isArray).map(e=>e[0]);console.log(W,"zip:",names.join(", "));
   ok("ZIP: one folder per item",ebayNames.every(n=>names.includes(n))&&names.includes("01-dell-latitude-7490/listing.txt"));
   const txt=all.find(x=>typeof x==="string")||"";ok("listing text: "+JSON.stringify(txt.slice(0,60)),txt.includes("Brand: Dell"))}else ok("a ZIP is saved",false);
  ok("ZIP note by system",await has("Saved to Downloads.",2000));
  // The newest edits only. A failed read isn't "no edit": without a copy here and with the server's answer failing, the photo is left out, by name
  const clear=()=>{fs.rmSync(dl,{recursive:true,force:true});fs.mkdirSync(dl,{recursive:true})};const names=z=>zipList(dl+"/"+z).filter(Array.isArray).map(e=>e[0]);
  await ev(`(()=>{const real=window.fetch;window.__edit=null;window.fetch=async(u,o)=>{if(String(u).endsWith('/edit')&&(o?.method??'GET')==='GET'&&window.__edit){const r=window.__edit(String(u));if(r)return r}return real(u,o)}})()`);
  const E="'studio.edit."+k1[0]+"'",kept=await ev(`localStorage[${E}]`);ok("the first photo has an edit here",!!kept);
  await ev(`localStorage.removeItem(${E});window.__edit=u=>Promise.reject(new TypeError('Failed to fetch'));1`);clear();await click("Download a ZIP instead");let z=await zipWait();
  const line=()=>ev("document.querySelector('[aria-label=\"Selected photos\"]').innerText");let t=await line();console.log(W,"server down:",t.split("\n").slice(0,5).join(" / "),"|",z&&names(z).join(", "));
  ok("no copy here, server down: left out, by name",t.includes("Not saved: laptop, watch.")&&!!z&&names(z).filter(n=>n.endsWith(".jpg")).join()==="01-headphones-ebay.jpg");
  ok("saved from this device's copy, said",t.includes("Saved from this device's copy."));await shot("5-unread");ok("no sideways scroll with the lines",!(await overflow()));
  clear();await click("Try again");await sleep(1500);ok("still down: says so",(await line()).includes("Still can't reach the server. Not saved: laptop"));
  await ev("window.__edit=null;1");clear();await click("Try again");z=await zipWait();ok("Try again saves only those two, in their places: "+(z&&names(z)),!!z&&names(z).filter(n=>n.endsWith(".jpg")).join()==="01-dell-latitude-7490/01-dell-latitude-7490-ebay.jpg,03-watch/01-watch-ebay.jpg"&&(await line()).includes("Not saved")===false);
  await ev(`localStorage.setItem(${E},${JSON.stringify(kept)});1`);await sleep(300);
  // A part hidden in another tab after the photo was drawn: the files made before it never leave
  clear();await click("Download a ZIP instead");const before=await zipWait();const old=D+"/before-hidden-"+W+".zip";fs.copyFileSync(dl+"/"+before,old);clear();
  await ev(`(()=>{let n=0;window.__edit=u=>{if(u.includes('${k1[1]}')&&++n===2){const e=JSON.parse(localStorage[${E}]);e.state.covers=[{x:.2,y:.44,width:.6,height:.12,color:'#14161a',style:'mosaic',line:.12}];e.unsent=true;localStorage[${E}]=JSON.stringify(e)}}})()`);
  await click("Download a ZIP instead");ok("changed after drawing: says so",await has("You changed it while it was being saved.",20000));z=await zipWait();ok("the others are saved, not that one: "+(z&&names(z)),!!z&&names(z).some(n=>n.startsWith("02-"))&&!names(z).some(n=>n.startsWith("01-")));await shot("6-changed");clear();
  await ev("window.__edit=null;1");await click("Save it again");z=await zipWait();let d={};if(z)fs.copyFileSync(dl+"/"+z,D+"/after-hidden-"+W+".zip");if(z)try{d=JSON.parse(execFileSync(process.env.PYTHON||"python",[here+"coverdiff.py",dl+"/"+z,old,"01-dell-latitude-7490-ebay.jpg"]).toString())}catch(e){d={error:String(e).slice(0,200)}}
  console.log(W,"hidden after drawing, made again:",JSON.stringify(d));ok("the new files hide it, in the pixels",d.changed>0&&d.detail_with<d.detail_without*0.6);
  // One photo, saved from the editor: a part hidden in another window since is said before the file goes out
  clear();await ev(`localStorage.setItem(${E},${JSON.stringify(kept)});1`);await key("Escape");await ev("location.hash='#/photo/"+k1[0]+"'");await sleep(3500);await click("Save");await sleep(400);
  for(let i=0;i<60&&!(await ev("!!document.querySelector('[role=dialog] a[download]')"));i++)await sleep(250);
  await ev(`(()=>{const e=JSON.parse(localStorage[${E}]);e.state.covers=[{x:.2,y:.44,width:.6,height:.12,color:'#14161a',style:'mosaic',line:.12}];localStorage[${E}]=JSON.stringify(e)})()`);
  const press=()=>ev("document.querySelector('[role=dialog] a[download]').click()");const one=async()=>{for(let i=0;i<24;i++){const f=fs.readdirSync(dl).find(f=>f.endsWith(".jpg"));if(f)return f;await sleep(250)}};
  await press();ok("one photo: said first",await has("changed in another window or on another device",4000));ok("one photo: not saved yet",!(await one()));await shot("7-one");{const tiny=await small();ok("one photo: 44 px: "+tiny,!tiny)}
  await click("Save it as it is here");ok("one photo: saved when the seller says so",!!(await one()));
  clear();await ev(`localStorage.setItem(${E},${JSON.stringify(kept)});1`);await press();ok("one photo: nothing newer, saved at once",!!(await one()));
  const unsure="We couldn't check for changes made on another device.";ok("one photo: server asked, so no such line",!(await has(unsure,600)));
  clear();await ev("window.__edit=u=>Promise.reject(new TypeError('Failed to fetch'));1");await press();ok("one photo, server down: saved",!!(await one()));ok("one photo, server down: said",await has(unsure,2000));await shot("8-one-unasked");await ev("window.__edit=null;1");await key("Escape");await sleep(300);
  // The print page: a photo whose edits can't be read is named with the reason, its frame stays, and Try again brings it
  await ev(`localStorage.setItem("flag.printCatalog","1");localStorage.removeItem(${E});window.__edit=()=>Promise.reject(new TypeError('Failed to fetch'));location.hash='#/print';1`);
  const frame="document.querySelector('.item .pic.empty')";ok("print: says which and why",await has("Not printed: ",20000));for(let i=0;i<60&&(await body()).includes("Getting photos…");i++)await sleep(250);
  console.log(W,"print:",(await ev("document.querySelector('.print-root [role=alert]').innerText")).replace(/\n/g," / "));ok("print: an empty frame with a name",!!(await ev(frame+"?.innerText.trim()")));ok("print: the others are there",(await ev("document.querySelectorAll('.item img.pic').length"))>=1);await shot("9-print");
  await c("Emulation.setEmulatedMedia",{media:"print"});ok("on paper: no reason, and no label in the frame",await ev("document.querySelector('.print-root [role=alert]').offsetParent===null&&getComputedStyle("+frame+").color==='rgba(0, 0, 0, 0)'"));await c("Emulation.setEmulatedMedia",{media:""});
  await ev(`localStorage.setItem(${E},${JSON.stringify(kept)});window.__edit=null;1`);await click("Try again");let whole=false;for(let i=0;i<60&&!whole;i++){await sleep(250);whole=await ev("!"+frame+"&&!document.querySelector('.print-root [role=alert]')")}ok("print: Try again brings it",whole);
  await ev("location.hash='#/'");await sleep(1200);await click("Select…");await sleep(300);await click("Select all");await sleep(300);
 }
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
