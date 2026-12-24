// node keys.mjs <base url> <WxH...> : keyboard shortcuts and the "?" sheet (quick wins A2); screenshots keys-<W>-<step>.png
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
 const shot=async s=>fs.writeFileSync(`${D}/keys-${W}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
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
 const pressed=()=>ev("[...document.querySelectorAll('aside button[aria-pressed=true]')].map(b=>b.textContent.trim()).join('|')");
 const dialog=()=>ev("[...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map(d=>d.getAttribute('aria-label')||d.querySelector('h2')?.textContent||d.innerText.slice(0,30)).join('|')");
 const down=async(k,mods=0)=>{await c("Input.dispatchKeyEvent",{type:"keyDown",key:k,code:k.length===1?(/[0-9]/.test(k)?"Digit"+k:"Key"+k.toUpperCase()):k,modifiers:mods});await sleep(150)};
 const up=async(k)=>{await c("Input.dispatchKeyEvent",{type:"keyUp",key:k,code:"Key"+k.toUpperCase()});await sleep(150)};
 const CTRL=2,SHIFT=8;
 await c("Page.navigate",{url:U+"/"});await sleep(600);
 await ev("fetch('/api/images').then(r=>r.json()).then(d=>Promise.all(d.images.map(i=>fetch('/api/images/'+i.image_id+'?collages=keep',{method:'DELETE'}))))");
 await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 const doc=await c("DOM.getDocument"),q=await c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});
 await c("DOM.setFileInputFiles",{nodeId:q.nodeIds[0],files:[P+"laptop.jpg",P+"headphones.jpg"]});
 let keys=[];for(let i=0;i<120;i++){keys=await stored();if(keys.length===2&&keys.every(k=>!k.endsWith("|")))break;await sleep(250)}
 const first=keys[0].split("|")[0];await ev(`location.hash='#/photo/${first}'`);await sleep(4000);if(await has("Not now",500))await click("Not now ×");if(await has("Is this your item?",800)){await sleep(1200);await click("Yes, looks right")};
 await ev("document.querySelectorAll('[aria-label=\"Hide this message\"], [aria-label=Close]').forEach(()=>{})");
 // the tip, once per device
 if(!touch){ok("tip shown",await has("Tip: press ? for keyboard shortcuts",2000));await shot("1-tip");
 await ev("document.querySelector('[aria-label=\"Hide this tip\"]').click()");await sleep(300);ok("tip gone",!(await body()).includes("Tip: press ?"));
 await c("Page.reload");await sleep(3500);ok("tip stays gone after a reload",!(await body()).includes("Tip: press ?"));if(await has("Not now",300))await click("Not now ×");if(await has("Is this your item?",800)){await sleep(1200);await click("Yes, looks right")};}
 // ? opens the sheet; Escape closes it
 await down("?",SHIFT);await up("?");ok("? opens the sheet",(await has("Keyboard shortcuts",1500))&&(await body()).includes("In a collage"));await shot("2-sheet");
 await key("Escape");await sleep(300);ok("Escape closes it",!(await dialog()));
 // from the menu, on a computer; Close gives focus back to the menu button
 if(!touch){await ev("document.querySelector('[aria-haspopup=menu]').focus()");await ev("document.querySelector('[aria-haspopup=menu]').click()");await sleep(300);await click("Keyboard shortcuts");await sleep(400);
 ok("menu opens the sheet",(await dialog()).length>0);await click("Close");await sleep(400);ok("focus back on the menu button: "+await ev("document.activeElement?.ariaLabel||document.activeElement?.tagName"),await ev("document.activeElement?.getAttribute('aria-haspopup')==='menu'"))}
 await ev("document.activeElement.blur()");
 // 1-4 pick a look; Ctrl+Z undoes it
 await key("3");await sleep(600);ok("3 picks Soft shadow: "+await pressed(),(await pressed()).includes("Soft shadow"));
 await key("4");await sleep(600);ok("4 picks Light gray",(await pressed()).includes("Light gray"));
 await key("z",CTRL);await sleep(600);ok("Ctrl+Z goes back to Soft shadow: "+await pressed(),(await pressed()).includes("Soft shadow"));
 // hold B
 const comparing=()=>ev("document.querySelector('[aria-label=\"Hold to see the photo before\"]')?.getAttribute('aria-pressed')");
 await down("b");ok("B held shows the original",await comparing()==="true");await shot("3-hold-b");await up("b");ok("let go, the edit is back",await comparing()==="false");
 // L, Ctrl+S, Delete: each opens its sheet, and keys don't act under it
 // On a computer (Spotlight §5.4) the listing is a state of the right panel, not a sheet: the stage stays in use
 const inPanel=()=>ev("!!document.querySelector('aside[aria-label=\"Listing draft\"]')");
 await key("l");await sleep(500);
 if(await inPanel()){
  ok("L opens the listing in the panel, focus on its heading",await ev("document.activeElement?.textContent.trim()==='Listing draft'"));
  ok("the Listing pill shows pressed",await ev("document.querySelector('header button[aria-label=\"Listing draft\"]')?.getAttribute('aria-pressed')==='true'"));
  ok("no sheet over the editor",!(await ev("!!document.querySelector('[role=dialog]')")));
  await key("Escape");await sleep(400);ok("Escape returns to the tool, focus on Listing",!(await inPanel())&&await ev("document.activeElement?.ariaLabel==='Listing draft'"));
  await key("l");await sleep(400);await key("l");await sleep(400);ok("L toggles the listing",!(await inPanel()));
 }else{
  ok("L opens the listing: "+await dialog(),(await dialog()).includes("Listing draft"));await key("2");await sleep(300);ok("no look change under the listing",(await pressed()).includes("Soft shadow"));
  await key("Escape");await sleep(300);
 }
 await key("s",CTRL);await sleep(1200);ok("Ctrl+S opens Save: "+await dialog(),(await body()).includes("Save photo"));await key("Escape");await sleep(400);

 ok("still 2 photos",(await stored()).length===2);
 // [ and ] in Fix's brush
 await click("Fix");await sleep(1500);
 // Ctrl+Z also drops a waiting "Add …?" question, as the header Undo does
 {const addShown=()=>ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Add'&&b.offsetParent)");
  const cv=await ev("(()=>{const r=document.querySelector('canvas').getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()");
  let asked=false;for(const [fx,fy] of [[0.5,0.5],[0.3,0.4],[0.7,0.6],[0.15,0.15]]){if(asked)break;await tap(cv[0]+cv[2]*fx,cv[1]+cv[3]*fy);for(let t=0;t<30&&!asked;t++){asked=await addShown();if(!asked)await sleep(100)}}
  if(asked){await key("z",CTRL);await sleep(500);ok("Ctrl+Z drops the Add question",!(await addShown()))}else console.log(W,"note: the stand-in never asked Add?; Ctrl+Z step not reached");}
 if(await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Erase'&&b.offsetParent)"))await click("Erase");await sleep(300);
 const size=()=>ev("Number([...document.querySelectorAll('label')].find(l=>l.textContent.includes('Brush size'))?.querySelector('input')?.value)");const s0=await size();
 if(s0){await key("]");await sleep(300);const s1=await size();ok(`] makes the brush bigger ${s0} → ${s1}`,s1>s0);await key("[");await key("[");await sleep(300);ok("[ makes it smaller",await size()<s1)}else console.log(W,"no brush slider shown (tap mode only); [ ] not checked");
 // The brush's circle goes with the brush, also when Done is pressed by keyboard and the mouse stays where it is
 const circle=()=>ev("[...document.querySelectorAll('[data-stage]>div')].some(d=>d.className.includes('outline-black')&&!d.hidden)");
 if(s0&&!touch){const r=await ev("(()=>{const r=document.querySelector('[data-stage] canvas').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()");await c("Input.dispatchMouseEvent",{type:"mouseMoved",x:r[0],y:r[1]});await sleep(200);ok("a circle shows the brush",await circle())}
 if(s0&&!touch){await ev("[...document.querySelectorAll('aside button')].find(b=>b.textContent.trim()==='Done').focus()");for(const type of ["keyDown","keyUp"])await c("Input.dispatchKeyEvent",{type,key:"Enter",code:"Enter",text:type==="keyDown"?"\r":undefined,windowsVirtualKeyCode:13});await sleep(400);
  ok("Enter on Done leaves Fix",!(await body()).includes("Brush size"));ok("the brush's circle is gone",!(await circle()))}
 await key("Escape");await sleep(300);
 if(await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Done'&&b.offsetParent)"))await click("Done");
 // Escape closes the open tool, also from its text box, and only what is on top: a sheet or the listing first
 const doneShown=()=>ev("[...document.querySelectorAll('aside button')].some(b=>b.textContent.trim()==='Done'&&b.offsetParent)");
 await click("Light");await sleep(300);ok("Light is open",await doneShown());await key("Escape");await sleep(300);ok("Escape closes the tool",!(await doneShown()));
 await key("Escape");await sleep(300);ok("Escape with no tool open stays on the photo",(await ev("location.hash")).includes("/photo/"));
 await click("Light");await sleep(300);await key("s",CTRL);await sleep(1200);ok("Save over Light",(await body()).includes("Save photo"));
 await key("Escape");await sleep(400);ok("Escape closes only the sheet",!(await dialog())&&await doneShown());
 await key("l");await sleep(500);const listing=()=>ev("!!document.querySelector('[aria-label=\"Listing draft\"]:is(aside,[role=dialog])')||[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='Listing draft')");
 ok("the listing over Light",await listing());await key("Escape");await sleep(400);ok("Escape closes only the listing",!(await listing())&&await doneShown());
 await ev("document.querySelector('aside input[type=range]').focus()");await key("Escape");await sleep(300);ok("Escape from a slider closes the tool",!(await doneShown()));
 await click("Text");await sleep(300);await click("Add text");await sleep(400);await ev("document.querySelector('textarea[aria-label=Text]').focus()");await c("Input.insertText",{text:"Works"});await sleep(400);
 await key("Escape");await sleep(400);ok("Escape from the text box closes the tool",!(await doneShown()));
 await click("Text");await sleep(300);ok("and keeps the text",await has("Works",500)||await ev("document.querySelector('textarea[aria-label=Text]')?.value==='Works'"));await click("Done");await sleep(300);await key("z",CTRL);await sleep(500);
 // never while typing
 // a new text is an empty box asking "Type your text"; nothing is drawn until something is typed
 const pixels=()=>ev("(()=>{const c=document.querySelector('canvas');return c.toDataURL().length+':'+c.toDataURL().slice(-200)})()");
 await click("Text");await sleep(300);const blank=await pixels();const steps=await ev("document.querySelector('[aria-label=Undo]').disabled");await click("Add text");await sleep(500);
 ok("empty, with a placeholder",await ev("(()=>{const t=document.querySelector('textarea[aria-label=Text]');return t.value===''&&t.placeholder==='Type your text'&&document.activeElement===t})()"));
 ok("nothing drawn yet",await pixels()===blank);ok("the box says Type your text",await has("Type your text",500));await shot("6-new-text");
 // Done with nothing typed: the box goes, with no step to undo
 await click("Done");await sleep(400);ok("the empty box is gone",!(await has("Type your text",300)));
 ok("no undo step left: "+steps,await ev("document.querySelector('[aria-label=Undo]').disabled")===steps);
 // nothing drawn: Undo now goes back past the look change before, not to an empty text
 const drawn=await pixels();if(drawn!==blank){await click("Text");await sleep(400);ok("nothing drawn into the photo",await pixels()===blank);await click("Done");await sleep(300)}
 await click("Text");await sleep(300);await click("Add text");await sleep(400);
 ok("Done on the computer",await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Done'&&b.offsetParent)"));
 await ev("document.querySelector('textarea[aria-label=Text]').focus()");
 const before=await pressed();await key("l");await key("2");await key("Delete");await sleep(400);
 ok("letters in the text field do nothing: "+await dialog(),!(await dialog()));
 // Delete with a text chosen (not typing) is about the text, not the photo
 await ev("document.activeElement.blur()");await key("Delete");await sleep(400);ok("Delete with a text chosen doesn't ask to delete the photo: "+await dialog(),!(await dialog()));
 // with a tool open, the chevrons show and → still switches photos
 if(touch)await click("Done");
 await click("Size");await sleep(400);ok("chevron with Size open",await ev("!!document.querySelector('[aria-label^=\"Next photo\"],[aria-label^=\"Previous photo\"]')"));
 const was=await ev("location.hash");await key("ArrowRight");await sleep(900);const now=await ev("location.hash");
 if(now===was){await key("ArrowLeft");await sleep(900)}ok("← or → switches with Size open",await ev("location.hash")!==was);
 await key(now===was?"ArrowRight":"ArrowLeft");await sleep(900);if(await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Done'&&b.offsetParent)"))await click("Done");await sleep(300);
 // Delete deletes at once; Home offers Undo, which brings the photo back
 await ev("document.activeElement.blur()");if(await ev("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Done'&&b.offsetParent)"))await click("Done");await sleep(300);const here=await ev("location.hash");
 await key("Delete");await sleep(800);ok("Delete goes Home: "+await ev("location.hash"),!(await ev("location.hash")).includes("/photo/"));
 ok("Photo deleted · Undo",await has("Photo deleted",1500));ok("one photo left",(await stored()).length===1);await shot("5-deleted");
 await click("Undo");let back;for(let i=0;i<30;i++){back=(await stored()).length;if(back===2)break;await sleep(200)}ok("Undo brings it back: "+back,back===2);
 ok("and the server lists it again",await ev("fetch('/api/images').then(r=>r.json()).then(d=>d.images.length)")===2);
 if(problems.length||bad.length)globalThis.failed=1;
 console.log(`${W}x${H}: ${problems.length||bad.length?"PROBLEMS "+JSON.stringify([...problems,...bad],null,1):"all ok"}`);await c("Page.close").catch(()=>{});close();};
for(const w of widths){const[W,H]=w.split("x").map(Number);await run(W,H||900)}
end(globalThis.failed?1:0);
