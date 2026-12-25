// node turn.mjs <base url> <WxH...>: Crop > Turn, then Fix strokes, then the eBay file: the item is whole, in the browser's file and the server's
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
await (await import("./guard.mjs")).throwaway(U); // never anything but run.sh's throwaway server
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-t",{recursive:true,force:true});
const CDP=process.env.CDP||"9353";const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port="+CDP,"--user-data-dir="+D+"/prof-t","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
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
 const shot=async s=>fs.writeFileSync(`${D}/turn-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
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
 const server=async()=>ev(`(async()=>{const id=JSON.parse(localStorage['studio.photos']||'[]').at(-1)?.imageId;if(!id)return null;return await (await fetch('/api/images/'+id+'/listing')).json()})()`);
 const api=async p=>ev(`fetch(${JSON.stringify(p)}).then(r=>r.json())`);
 const id=()=>ev("JSON.parse(localStorage['studio.photos']||'[]')[0]?.imageId");
 for(const x of (await (await fetch(U+"/api/images")).json()).images)await fetch(U+"/api/images/"+x.image_id+"?collages=delete",{method:"DELETE"});
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 await files(["headphones"]);
 for(let i=0;i<60&&!(await id());i++)await sleep(250);
 let st;for(let i=0;i<+(process.env.CUTLOOPS||120);i++){st=await api("/api/images/"+(await id())+"/status");if(st?.version_revisions?.nobg)break;await sleep(250)}
 ok("cutout done",!!st?.version_revisions?.nobg);
 await sleep(1200);
 if(await has("Not now",300))await click("Not now ×");
 const iid=await id();
 // The item's box in a picture: what differs from its corner, as fractions of each side from each edge
 const margins=async url=>ev(`(async()=>{const b=await (await fetch(${JSON.stringify("")}+${"url"})).blob();const i=await createImageBitmap(b);const cv=new OffscreenCanvas(i.width,i.height),x=cv.getContext("2d");x.drawImage(i,0,0);const d=x.getImageData(0,0,i.width,i.height).data,w=i.width,h=i.height,c0=[d[0],d[1],d[2],d[3]];let L=w,R=-1,T=h,B=-1;for(let y=0;y<h;y+=2)for(let q=0;q<w;q+=2){const k=(y*w+q)*4;if(Math.abs(d[k]-c0[0])+Math.abs(d[k+1]-c0[1])+Math.abs(d[k+2]-c0[2])+Math.abs(d[k+3]-c0[3])>40){if(q<L)L=q;if(q>R)R=q;if(y<T)T=y;if(y>B)B=y}}return {w,h,left:+(L/w).toFixed(3),right:+(1-R/w).toFixed(3),top:+(T/h).toFixed(3),bottom:+(1-B/h).toFixed(3)}})()`.replace('""+url',JSON.stringify(url)));
 const whole=(name,m)=>{console.log(W,name,JSON.stringify(m));ok(name+" whole: "+JSON.stringify(m),m&&m.left>0.01&&m.right>0.01&&m.top>0.01&&m.bottom>0.01)};
 // As the tester did: strokes, then Crop > Turn, then strokes again
 const done=async()=>{if(touch&&await has("Done",300))await click("Done");await sleep(300)};
 const strokes=async()=>{
  await click("Fix");await has("Bring back",4000);await sleep(400);
  const stage=await ev("(()=>{const r=[...document.querySelectorAll('canvas')].sort((a,b)=>b.width*b.height-a.width*a.height)[0].getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()");
  const mid=(fx,fy)=>[stage.x+stage.w*fx,stage.y+stage.h*fy];
  await click("Erase");await drag(line(mid(.3,.5),mid(.45,.55)));
  // Bring back near an edge of the photo, where the original's background is
  await click("Bring back");await drag(line(mid(.15,.2),mid(.3,.25)));
  await done()};
 await strokes();
 await click("Crop");await has("Turn",4000);await sleep(400);
 // Crop's round handles are white: a dark ring keeps them visible on a white photo
 const handles=await ev("JSON.stringify([...document.querySelectorAll('span.bg-white.rounded-full.border-accent')].map(e=>getComputedStyle(e).boxShadow))").then(JSON.parse);
 ok("crop handles have a dark ring: "+handles[0],handles.length===8&&handles.every(s=>/rgb\(20, 22, 26\) 0px 0px 0px 1px/.test(s)));await shot("0-crop");
 await click("Turn");await sleep(600);await done();
 // The strokes held the item as a manual position; turned, it is placed afresh (the tester's cut-off file)
 await sleep(1500);{const e=(await api("/api/images/"+iid+"/edit"))?.state;ok("placed afresh after Turn: "+JSON.stringify(e?.subject),e?.subject?.mode==="fit")}
 await strokes();
 if(!touch)await click("Looks");await sleep(1500);
 await shot("1-turned");
 // More shadow settings shows the theme's ring when a keyboard reaches it
 await click("Background");await has("Shadow",3000);const shadow=on=>ev(`(()=>{const s=[...document.querySelectorAll('[role=switch]')].find(b=>/Shadow/.test(b.ariaLabel||b.textContent||b.closest('label')?.textContent));const was=s?.ariaChecked==='true'||s?.checked===true;if(s&&was!==${on})s.click();return was})()`);const had=await shadow(true);await sleep(400);
 await key("Shift");const ring=await ev("(()=>{const s=[...document.querySelectorAll('summary')].find(x=>x.textContent.includes('More shadow settings'));s?.scrollIntoView({block:'center'});s?.focus({focusVisible:true});const c=s&&getComputedStyle(s);return c?c.boxShadow+' / '+c.outlineStyle:'none found'})()");
 ok("More shadow settings has the theme's ring: "+ring,/rgb\(200, 243, 90\) 0px 0px 0px 2px/.test(ring)&&/none$/.test(ring));await shot("1b-shadow");await shadow(had);await sleep(300);await done();if(!touch)await click("Looks");
 // The eBay file, as Save makes it in this browser
 await click("Save");await sleep(400);await click("eBay");await sleep(300);
 let url;for(let i=0;i<60&&!url;i++){await sleep(250);url=await ev("document.querySelector('[role=dialog] img[alt=\"Your finished photo\"]')?.src||''")}
 ok("file made",!!url);
 let browserUrl=url;if(url){const m=await margins(url);ok("eBay size "+m?.w+"x"+m?.h,m?.w===1600&&m?.h===1600);whole("browser file",m)}
 await shot("2-save");
 // The same edit drawn by the server
 await sleep(1500);
 const state=(await api("/api/images/"+iid+"/edit"))?.state;ok("edit saved",!!state);
 if(state){const blob=await ev(`fetch("/api/images/${iid}/render",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({state:${JSON.stringify(state)},format:"png",quality:92})}).then(r=>r.ok?r.blob():null).then(b=>b&&URL.createObjectURL(b))`);
  ok("server render",!!blob);if(blob)whole("server file",await margins(blob));
  if(blob&&browserUrl){const diff=await ev(`(async()=>{const px=async(u,flip)=>{const i=await createImageBitmap(await (await fetch(u)).blob());const cv=new OffscreenCanvas(64,64),x=cv.getContext("2d");if(flip){x.translate(64,0);x.scale(-1,1)}x.drawImage(i,0,0,64,64);return x.getImageData(0,0,64,64).data};const a=await px(${JSON.stringify(browserUrl)}),b=await px("${"BLOB"}"),m=await px("${"BLOB"}",true);let s=0,t=0;for(let k=0;k<a.length;k++){s+=Math.abs(a[k]-b[k]);t+=Math.abs(a[k]-m[k])}return{same:+(s/a.length).toFixed(2),mirrored:+(t/a.length).toFixed(2)}})()`.replaceAll("BLOB",blob));
   console.log(W,"browser vs server",JSON.stringify(diff));ok("server file matches the browser's "+JSON.stringify(diff),diff&&diff.same<4&&diff.same<diff.mirrored)}}
 ok("no page errors: "+bad.join("|"),bad.length===0);
 await c("Page.close").catch(()=>{});close();
 if(problems.length)console.log(`${W}x${H}: PROBLEMS`,JSON.stringify(problems));else console.log(`${W}x${H}: all ok`);
 return problems.length};
let fails=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fails+=await run(W,H)}
end(fails?1:0);
