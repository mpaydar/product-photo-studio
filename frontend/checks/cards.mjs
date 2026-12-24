// node cards.mjs <base url> <WxH...>: the quick listing cards and the draft
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t)),PORT=process.env.CDP||9349;
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-c"+PORT,{recursive:true,force:true});
const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+PORT,"--user-data-dir="+D+"/prof-c"+PORT,"--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||150000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch("http://127.0.0.1:"+PORT+"/json/version")).json()}catch{}}
const open=async()=>{const t=await(await fetch("http://127.0.0.1:"+PORT+"/json/new?about:blank",{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,close:()=>ws.close()}};
let T0=0;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/cards-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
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
 const has=async(s,ms=3000)=>{for(let t=0;t<ms;t+=100){if((await text()).includes(s))return true;await sleep(100)}return false};
 // The photo open in the editor, or on Home the one opened last: the list also has the photos of the sizes before
 let mine;const openId=async()=>{for(let i=0;i<40;i++){const id=await ev("JSON.parse(localStorage['studio.photos']||'[]').find(p=>location.hash.split('?')[0]==='#/photo/'+p.key)?.imageId");if(id)return mine=id;if(!(await ev("location.hash.startsWith('#/photo/')")))break;await sleep(200)}return mine};
 const server=async()=>{const id=await openId();return id?ev(`fetch('/api/images/${id}/listing').then(r=>r.json())`):null};
 await c("Emulation.setFocusEmulationEnabled",{enabled:true});await c("Browser.grantPermissions",{permissions:["clipboardReadWrite","clipboardSanitizedWrite"]}).catch(()=>{});
 await c("Page.navigate",{url:U+"/"});await sleep(900);
 await c("Network.emulateNetworkConditions",{offline:false,latency:20,downloadThroughput:-1,uploadThroughput:60*1024});
 await files(["laptop"]);
 const card1=async(ms)=>{for(let t=0;t<ms;t+=100){const x=await text();if(x.includes("What are you selling?")||/Is this an? \w+\?/.test(x))return true;await sleep(100)}return false};
 ok("card 1 shows at once",await card1(2500));
 await sleep(400);await shot("1-what");
 await c("Network.emulateNetworkConditions",{offline:false,latency:20,downloadThroughput:-1,uploadThroughput:-1});
 if(!process.env.REAL)ok("a later guess tags its chip",await has("Looks like it",5000));
 else{let seen="";for(let t=0;t<15000&&!seen;t+=200){const x=await text();seen=(/Is this an? \w+\?/.exec(x)||[])[0]||(x.includes("Looks like it")?"chip tagged: "+(/(\w+)\s*Looks like it/.exec(x)||[])[1]:"");if(!seen)await sleep(200)}console.log(W,"REALGUESS",seen||"no guess shown in 15 s")}
 ok("no page overflow",!(await overflow()));
 await shot("1-what-guess");
 const tiny=await small();ok("small targets: "+tiny,!tiny.split("|").some(x=>/^(Laptop|Phone|Skip|Not now|‹ Back)/.test(x)));
 // What the seller began to type wins over the guess, which is in by now
 if((!touch||W>H)&&!/Is this an? \w+\?/.test(await text())){const crop="[...document.querySelectorAll('nav button')].find(b=>b.textContent.trim()==='Crop')";await click("Other…");await type('[aria-label="Something else, in your words"]',"Retro radio");
  for(let i=0;i<40&&await ev(`${crop}?.disabled!==false`);i++)await sleep(200);await ev(`${crop}.click()`);await sleep(400);await clickStart("Finish the listing");
  ok("typed words win over the guess",await ev(`document.querySelector('[aria-label="Something else, in your words"]')?.value`)==="Retro radio"&&!/Is this an? \w+\?/.test(await text()));await shot("1-typed-over-guess")}
 // Half-typed here, answered in another tab since: Home and back shows the newer answer, not the half
 if(!/Is this an? \w+\?/.test(await text())){const field=()=>ev(`document.querySelector('[aria-label="Something else, in your words"]')?.value`);if(await field()===undefined)await click("Other…");await type('[aria-label="Something else, in your words"]',"Radio ol");
  const here=await ev("location.hash"),id=await openId();
  ok("answered in another tab",(await fetch(U+"/api/images/"+id+"/listing",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({category:"other",category_other:"Desk radio"})})).ok);
  await ev("location.hash='#/'");await sleep(1000);await ev(`location.hash=${JSON.stringify(here)}`);await has("What are you selling?",4000);let now;for(let i=0;i<20&&(now=await field())!=="Desk radio";i++)await sleep(200);
  ok("the newer answer shows, not the half-typed one: "+now,now==="Desk radio");await shot("1-newer-answer")}
 if(/Is this a laptop\?/.test(await text()))await click("Yes");else await clickStart("Laptop");
 ok("brand card",await has("What brand?"));
 await click("Lenovo");
 await type("#listing-model","ThinkPad T480");await shot("2-brand");
 await click("Next");
 ok("condition card",await has("What condition?"));await shot("3-condition");
 await click("Used, good");
 ok("tested card",await has("Tested and working?"));
 await click("Yes, fully");
 ok("included card",await has("What's included?"));
 await click("Charger");await shot("5-included");
 const meter=await ev("[...document.querySelectorAll('span')].map(s=>s.textContent).find(t=>/^Listing (\\d+% ready|ready to copy)$/.test(t))||''");
 console.log(W,"meter before Done:",meter);
 await click("Done");
 ok("draft opens",await has("Listing draft"));
 await sleep(400);
 const title=await ev("document.querySelector('#draft-title')?.value");
 ok("title "+title,title==="Lenovo ThinkPad T480 Laptop – With Charger");
 await shot("6-draft");
 // The order a seller copies in, with the delete last
 const at=(x)=>ev(`(()=>{const e=${x};return e?e.getBoundingClientRect().top:-1})()`),btn=(re)=>`[...document.querySelectorAll('button')].findLast(b=>${re}.test(b.textContent))`;
 const tops=[await at("document.querySelector('[role=tablist]')"),await at("document.querySelector('#draft-title')"),await at("document.querySelector('#draft-description')"),await at(btn("/^Copy whole listing$/")),await at("document.querySelector('dl')"),await at("document.querySelector('a[href*=\"ebay.com\"]')"),await at(btn("/^Delete now$/"))];
 ok("order: marketplaces, title, description, copy all, specifics, sold prices, delete "+tops.map(Math.round),tops[0]>0&&tops.every((t,i)=>!i||t>tops[i-1]));
 ok("the description starts on screen",H<600||tops[2]<H-60);
 ok("a short kept line under the heading",/Listing draft\nKept until \w{3}, \w{3} \d+\n/.test((await text()).replace(/\n+/g,"\n")));
 // Copying, also where the browser gives no clipboard (plain http) and where nothing works
 const clip=()=>ev("navigator.clipboard.readText()"),said=()=>ev("[...document.querySelectorAll('[role=status]')].map(e=>e.textContent).join(' ')");
 const press=async(label)=>{await ev(`document.querySelector('button[aria-label="${label}"]').click()`);await sleep(200)};
 await press("Copy title");ok("the title is copied",await clip()===title);
 await click("Copy whole listing");const whole=await clip();ok("the whole listing is copied",whole?.includes(title)&&whole.includes("Included:"));
 await ev("Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true})");
 await press("Copy description");const old=await said();await click("Copy whole listing");const oldAll=await said();await click("Copy specifics");const oldSpecs=await said();await ev("delete navigator.clipboard");
 ok("without a clipboard it still copies: "+[old,oldAll,oldSpecs],/Description copied/.test(old)&&/Listing copied/.test(oldAll)&&/Item specifics copied/.test(oldSpecs)&&/Brand: Lenovo/.test(await clip()));
 await ev("Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true});document.execCommand=()=>false");
 await press("Copy title");const hint=await said(),sel=await ev("(()=>{const t=document.activeElement;return t.id+' '+(t.selectionEnd-t.selectionStart)})()");await shot("6-copy-by-hand");await ev("delete navigator.clipboard;delete document.execCommand");
 ok("copying by hand: "+hint+" / "+sel,(touch?/Long-press/:/Press (⌘C|Ctrl\+C)/).test(hint)&&sel==="draft-title "+title.length);
 // The keyboard: arrows between marketplaces, the theme's ring on everything, and Tab stays in the phone's sheet
 const tab=async(mods=0)=>{for(const t of["rawKeyDown","keyUp"])await c("Input.dispatchKeyEvent",{type:t,key:"Tab",code:"Tab",windowsVirtualKeyCode:9,modifiers:mods});await sleep(30)};
 await ev("document.querySelector('[role=tab][aria-selected=true]').focus()");await key("ArrowRight");ok("arrow keys change the marketplace",await ev("document.activeElement.textContent+document.activeElement.ariaSelected")==="Facebooktrue");await key("Home");
 const stops=[];for(let i=0;i<30;i++){await tab();const f=await ev("(()=>{const e=document.activeElement,s=getComputedStyle(e);return{what:(e.id||e.ariaLabel||e.textContent.trim()||e.type||e.tagName).slice(0,30),ring:/200, 243, 90/.test(s.boxShadow)||/200, 243, 90/.test(s.outlineColor)&&s.outlineStyle!=='none',inside:!!e.closest('[role=dialog],aside[aria-label=\"Listing draft\"]')}})()");stops.push(f);if(f.what==="Delete now")break}
 ok("the theme's focus ring on all, not on: "+stops.filter(f=>f.inside&&!f.ring).map(f=>f.what),stops.length>8&&stops.at(-1).what==="Delete now"&&stops.every(f=>f.ring));
 if(touch){let out="";for(let i=0;i<5;i++){await tab();const o=await ev("document.activeElement.closest('[role=dialog]')?'':document.activeElement.outerHTML.slice(0,80)");if(o)out=o}ok("Tab stays in the sheet "+out,!out)}
 const faint=await ev("[...document.querySelectorAll('#draft-title,#draft-description')].map(e=>getComputedStyle(e).borderTopColor).join()");ok("text boxes have the visible edge: "+faint,faint==="rgb(108, 112, 123),rgb(108, 112, 123)");
 const thin=await small();ok("small targets in the draft: "+thin,!/Copy|Delete now|sold prices|eBay|Facebook|Mercari|Swappa|Close/.test(thin));ok("no overflow in the draft",!(await overflow()));
 const kept=await text();ok("kept and more lines",/Kept with this photo until \w{3}, \w{3} \d+\./.test(kept)&&/Opening the photo again keeps it \d+ more (days|hours)\./.test(kept));
 ok("no cut values",!(await ev("[...document.querySelectorAll('dd')].some(d=>d.scrollWidth>d.clientWidth+1)")));
 await click("Copy");const toast=await ev("[...document.querySelectorAll('[role=status]')].map(e=>e.textContent).find(t=>/copied|copy/.test(t))||''");console.log(W,"toast:",toast);ok("copied toast",/copied|Couldn't copy/.test(toast));
 // what the server keeps
 let srv;for(let i=0;i<30;i++){srv=await server();if(srv?.included?.length)break;await sleep(300)}
 console.log(W,"server:",JSON.stringify({category:srv?.category,brand:srv?.brand,model:srv?.model,condition:srv?.condition,tested:srv?.tested,included:srv?.included,cards_done:srv?.cards_done,guess_label:srv?.guess_label,guess_confirmed:srv?.guess_confirmed}));
 ok("server has the answers",srv?.brand==="Lenovo"&&srv?.model==="ThinkPad T480"&&srv?.condition==="used_good"&&srv?.tested==="yes"&&srv?.included?.[0]==="Charger"&&srv?.category==="laptop");
 await click("Facebook");await sleep(200);ok("facebook condition",(await text()).includes("Used – Good"));ok("facebook short title",(await ev("document.querySelector('#draft-title')?.value"))==="Lenovo ThinkPad T480 laptop with charger");await shot("7-facebook");
 await click("eBay");
 // edit, then rebuild
 await type("#draft-title","My own title");ok("rebuild offered",await has("Rebuild from answers"));
 await click("Rebuild from answers");ok("rebuilt",(await ev("document.querySelector('#draft-title').value"))===title);
 // Delete now deletes at once, with Undo on Home; Undo brings the photo and its answers back
 const photoCount=()=>ev("JSON.parse(localStorage['studio.photos']||'[]').length");const count=await photoCount();
 await click("Delete now");ok("deleted at once: Home with Undo",await has("Photo deleted",3000)&&!(await has("This can't be undone.",300)));await shot("8-deleted");
 ok("one photo fewer",await photoCount()===count-1);
 await click("Undo");let back=false;for(let i=0;i<20&&!back;i++){await sleep(250);back=await photoCount()===count}
 ok("Undo brings the photo back",back);
 const again=await server();ok("and its answers",again?.brand==="Lenovo"&&again?.model==="ThinkPad T480");
 const backKey=await ev(`JSON.parse(localStorage['studio.photos']||'[]').find(p=>p.imageId===${JSON.stringify(mine)})?.key`);await c("Page.navigate",{url:U+"/#/photo/"+backKey});await sleep(1500);
 const after=await ev("!!document.querySelector('button[aria-label=\"Listing draft\"]')&&!document.querySelector('[role=dialog]')");if(!after)console.log("AFTERDBG",(await text()).slice(0,300));ok("editor after Undo",after);
 // Not now, three photos in a row: asked once
 let asked=false;
 for(let n=0;n<3;n++){
  await c("Page.navigate",{url:U+"/"});await sleep(700);
  await files(["headphones"]);
  ok("cards for photo "+(n+2),await card1(2500));
  if(n===1&&!process.env.REAL){await click("Skip ›");ok("skip goes on",await has("What brand?"));await click("‹ Back");ok("back",await has("What are you selling?"))}
  // Beside the stage, a tool on the rail opens in the panel, and the questions wait behind Finish the listing. It isn't a Not now
  if(n===0&&(!touch||W>H)){
   const rail=t=>`[...document.querySelectorAll('nav button')].find(b=>b.textContent.trim()==='${t}')`,panel=t=>ev(`[...document.querySelectorAll('aside')].some(a=>a.ariaLabel==='${t}'&&a.offsetParent)`),asking=()=>panel("Your listing");
   for(let i=0;i<40&&await ev(`${rail("Background")}?.disabled!==false`);i++)await sleep(200);const row=await ev("localStorage['studio.notNowInARow']");
   ok("the questions are in the panel",await asking());await ev(`${rail("Background")}.click()`);await sleep(400);ok("Background opens from the rail",await panel("Background")&&!(await asking()));await shot("10-rail");
   ok("the questions wait",await has("Finish the listing",1500));await clickStart("Finish the listing");ok("and come back",await asking());
   await ev(`${rail("Looks")}.click()`);await sleep(400);ok("Looks opens from the rail",await panel("Looks")&&!(await asking()));ok("not counted as Not now",await ev("localStorage['studio.notNowInARow']")===row);await clickStart("Finish the listing");
   // Words typed but not confirmed are there again, and were never saved as an answer
   const away=async()=>{await ev(`${rail("Crop")}.click()`);await sleep(400);ok("Crop took the panel",!(await asking()));await clickStart("Finish the listing")},value=s=>ev(`document.querySelector(${JSON.stringify(s)})?.value`);
   if(/Is this an? \w+\?/.test(await text()))await click("Yes");else await clickStart("Laptop");await has("What brand?");await click("Other…");await type('[aria-label="Brand, in your words"]',"Framew");await away();
   ok("a typed brand is kept: "+await value('[aria-label="Brand, in your words"]'),await value('[aria-label="Brand, in your words"]')==="Framew");await sleep(600);{const kept=await server();ok("but not saved as the answer: "+kept?.brand,!!kept&&!kept.brand&&!JSON.stringify(kept).includes("Framew"))}
   await click("Lenovo");await away();ok("a brand without its model is asked again",await ev("!!document.querySelector('#listing-model')"));await type("#listing-model","T48");await away();ok("a typed model is kept",await value("#listing-model")==="T48");ok("the picked brand replaces the typed one",!(await value('[aria-label="Brand, in your words"]')));
   // The same on Tested, whose first part is answered already; Skip lets the words go
   await click("Next");await has("What condition?");await click("New, sealed");await has("Tested and working?");await click("Works, with an issue…");await away();ok("an issue nobody named is asked again",await ev("!!document.querySelector('#listing-issue')"));await type("#listing-issue","battery la");await away();
   ok("a typed issue is kept",await value("#listing-issue")==="battery la");await click("Skip ›");await away();ok("after Skip, the next question",(await text()).includes("What's included?")&&!(await value("#listing-issue")));
   // A text label on the stage: on a computer it opens Text; on a phone on its side the questions stay, as it's easy to touch by accident
   await ev(`${rail("Text")}.click()`);await sleep(300);await click("Add text");await type("textarea[aria-label=Text]","Label");await sleep(400);
   const spot=await ev(`(()=>{const f=document.querySelector('.border-dashed.border-accent')?.getBoundingClientRect();return f?{x:f.x+f.width/2,y:f.y+f.height/2}:null})()`);ok("a label on the stage",!!spot);
   await ev(`${rail("Looks")}.click()`);await sleep(300);await clickStart("Finish the listing");ok("the questions before touching the label",await asking());
   if(spot){if(touch){await c("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[spot]});await c("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]})}else for(const type of["mousePressed","mouseReleased"])await c("Input.dispatchMouseEvent",{type,button:"left",clickCount:1,...spot});await sleep(500)}
   ok(touch?"the label leaves the questions open":"the label opens Text",touch?await asking():await panel("Text")&&!(await asking()));await shot("10-label");if(!touch)await clickStart("Finish the listing")}
  // Upright, the questions are the whole screen: a touch where the photo would be reaches no label
  if(n===0&&touch&&H>W){const on=await ev(`(()=>{const e=document.elementFromPoint(${W/2},${H/2});return !!e?.closest('[data-stage]')||e?.tagName==='CANVAS'||[...document.querySelectorAll('canvas')].some(c=>c.checkVisibility()&&c.getBoundingClientRect().height>200)})()`);ok("no stage behind the questions",!on)}
  if(n===0&&touch&&H>W){await ev("document.querySelector('section[aria-label=\"Your listing\"]').previousElementSibling.click()");
   // It may fold into "2 notes" at any moment, and the guess may be in by the time the questions are back
   let line=false;for(let i=0;i<20&&!line;i++){line=await has("Finish the listing (5 left)",300);if(!line)await ev("[...document.querySelectorAll('button')].find(b=>/^\\d+ notes$/.test(b.textContent.trim())&&b.ariaExpanded!=='true')?.click()")}
   ok("finish line",line);await shot("10-finish-line");await clickStart("Finish the listing");ok("cards again",await card1(3000))}
  await click("Not now ×");
  if(await has("Stop asking about the item",800)){asked=n===2;await shot("9-stop-asking");await click("Keep asking")}
  else console.log("NOTNOWDBG",n,JSON.stringify(await ev("localStorage['studio.notNowInARow']")));
 }
 ok("asked once, on the third Not now",asked);
 // A draft with nothing answered: the questions first, and nothing to copy
 await ev("(()=>{const b=document.querySelector('header button[aria-label=\"Listing draft\"]');b.focus();b.click()})()");ok("an empty draft",await has("we'll write the title and description"));await sleep(300);await shot("11-empty");
 ok("the questions come before the empty title",await at(btn("/^Answer (5 quick questions|the rest)$/"))<await at("document.querySelector('#draft-title')"));
 ok("no copy of an empty title",await ev("document.querySelector('button[aria-label=\"Copy title\"]').disabled&&[...document.querySelectorAll('button')].find(b=>b.textContent==='Copy whole listing').disabled"));
 ok("focus starts on its heading",await ev("document.activeElement?.textContent.trim()==='Listing draft'"));
 await key("Escape");await sleep(500);ok("Escape closes it, focus back on Listing",await ev("!document.querySelector('#draft-title')&&document.activeElement?.ariaLabel==='Listing draft'"));
 // Skipped questions come back in order with "Answer the rest"; an answered one doesn't
 await ev("document.querySelector('header button[aria-label=\"Listing draft\"]').click()");await sleep(300);await clickStart("Answer ");ok("the questions again",await card1(2500));
 if(/Is this an? \w+\?/.test(await text()))await click("Yes");else await clickStart("Laptop");
 await has("What brand?");await click("Skip ›");await has("What condition?");await click("Skip ›");await has("Tested and working?");await click("Yes, fully");await has("What's included?");await click("Skip ›");
 ok("the draft, with the rest to answer",await has("Answer the rest"));await click("Answer the rest");
 ok("first the skipped condition",await has("What condition?"));await click("Used, good");
 ok("then what's included, not Tested again",await has("What's included?")&&!(await text()).includes("Tested and working?"));await click("Charger");await click("Done");
 ok("and then it's complete",await has("Listing draft")&&!(await text()).includes("Answer the rest"));
 console.log(W,"page errors:",JSON.stringify(bad.slice(0,4)));
 ok("no page errors",bad.length===0);
 close();
 if(problems.length)console.log(`${W}x${H}: PROBLEMS`,JSON.stringify(problems));else console.log(`${W}x${H}: all ok`);
 return problems.length};
let fails=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fails+=await run(W,H)}
end(fails?1:0);
