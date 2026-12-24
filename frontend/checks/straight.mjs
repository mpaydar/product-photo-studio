// node straight.mjs <base url> <WxH...>: Fix > Erase > Straight edge: the two ends drag onto a line, a stroke across it stops there; Undo keeps the line; R turns it off
import fs from "node:fs";import os from "node:os"; import {spawn} from "node:child_process";
const [U,...widths]=process.argv.slice(2),D=process.env.OUT||(process.env.TMPDIR||"/tmp")+"/checks",sleep=t=>new Promise(r=>setTimeout(r,t));
// Public stand-ins only (Wikimedia, see their SOURCES.md); never our user's photos
const P=(process.env.STANDINS||os.homedir()+"/photo-studio/standins")+"/";
fs.mkdirSync(D,{recursive:true});fs.rmSync(D+"/prof-se",{recursive:true,force:true});
const ch=spawn(process.env.CHROME||"google-chrome",["--headless=new","--remote-debugging-port=9361","--user-data-dir="+D+"/prof-se","--no-first-run","--disable-component-update","about:blank"],{stdio:"ignore",detached:true});
const end=(code)=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}process.exit(code)};
process.on("exit",()=>{try{process.kill(-ch.pid,"SIGKILL")}catch{}});
for(const s of["SIGTERM","SIGINT","SIGHUP"])process.on(s,()=>end(1));
process.on("uncaughtException",e=>{console.log("ERROR",e?.stack);end(1)});process.on("unhandledRejection",e=>{console.log("ERROR",e?.stack);end(1)});
setTimeout(()=>{console.log("TIMEOUT");end(1)},+(process.env.LIMIT||150000));
let v;for(let i=0;i<60&&!v;i++){await sleep(250);try{v=await(await fetch("http://127.0.0.1:9361/json/version")).json()}catch{}}
const open=async()=>{const t=await(await fetch("http://127.0.0.1:9361/json/new?about:blank",{method:"PUT"})).json();const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const Q={},bad=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id)Q[m.id]?.(m.result??m);else if(m.method=="Runtime.exceptionThrown")bad.push("JS "+m.params.exceptionDetails.exception?.description);else if(m.method=="Runtime.consoleAPICalled"&&m.params.type=="error")bad.push("console "+m.params.args.map(a=>a.value??a.description).join(" "))};
 const c=(method,params={})=>new Promise(r=>{Q[++k]=r;ws.send(JSON.stringify({id:k,method,params}))});
 const ev=async x=>{const r=await c("Runtime.evaluate",{expression:x,awaitPromise:true,returnByValue:true,userGesture:true});return r.exceptionDetails?"ERR "+r.exceptionDetails.exception?.description:r.result?.value};
 return{c,ev,bad,close:()=>ws.close()}};
let T0=0;const run=async(W,H)=>{const touch=W<1024;const{c,ev,bad,close}=await open(),problems=[];const ok=(name,x)=>{if(!x)problems.push(name)};
 for(const d of["Page","DOM","Runtime","Network"])await c(d+".enable");
 await c("Emulation.setDeviceMetricsOverride",{width:W,height:H,deviceScaleFactor:touch?2:1,mobile:touch});if(touch)await c("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});if(process.env.THROTTLE)await c("Emulation.setCPUThrottlingRate",{rate:+process.env.THROTTLE});
 const shot=async s=>fs.writeFileSync(`${D}/straight-${W}x${H}-${s}.png`,Buffer.from((await c("Page.captureScreenshot")).data,"base64"));
 const click=async s=>{const r=await ev(`(()=>{const b=[...document.querySelectorAll('button,a')].filter(b=>(b.textContent.trim()||b.ariaLabel)===${JSON.stringify(s)}&&b.offsetParent&&!b.disabled);b.at(-1)?.click();return b.length})()`);ok("no button "+s,r>0);await sleep(250)};
 const drag=async(pts)=>{
  if(touch){await c("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:pts[0][0],y:pts[0][1]}]});for(const p of pts.slice(1)){await c("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:p[0],y:p[1]}]});await sleep(16)}await c("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await sleep(250);return}
  await c("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",clickCount:1,x:pts[0][0],y:pts[0][1]});for(const p of pts.slice(1)){await c("Input.dispatchMouseEvent",{type:"mouseMoved",button:"left",buttons:1,x:p[0],y:p[1]});await sleep(16)}const l=pts.at(-1);await c("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,x:l[0],y:l[1]});await sleep(250)};
 const line=(a,b)=>Array.from({length:13},(_,i)=>[a[0]+(b[0]-a[0])*i/12,a[1]+(b[1]-a[1])*i/12]);
 const key=async(k,mods=0)=>{await c("Input.dispatchKeyEvent",{type:"keyDown",key:k,code:"Key"+k.toUpperCase(),modifiers:mods,windowsVirtualKeyCode:k.toUpperCase().charCodeAt(0)});await c("Input.dispatchKeyEvent",{type:"keyUp",key:k,code:"Key"+k.toUpperCase(),modifiers:mods});await sleep(200)};
 const files=async(list)=>{const doc=await c("DOM.getDocument"),q=await c("DOM.querySelectorAll",{nodeId:doc.root.nodeId,selector:"input[type=file][multiple]"});await c("DOM.setFileInputFiles",{nodeId:q.nodeIds[0],files:list.map(f=>P+f+".jpg")})};
 const text=()=>ev("document.body.innerText");
 const has=async(s,ms=3000)=>{for(let t=0;t<ms;t+=100){if((await text()).includes(s))return true;await sleep(100)}return false};
 const api=async p=>ev(`fetch(${JSON.stringify(p)}).then(r=>r.json())`);
 const id=()=>ev("JSON.parse(localStorage['studio.photos']||'[]')[0]?.imageId");
 const ends=()=>ev("JSON.stringify([...document.querySelectorAll('[data-straight-end]')].map(b=>{const r=b.getBoundingClientRect();return[r.x+r.width/2,r.y+r.height/2,r.width,r.height]}))").then(JSON.parse);
 // The stage's own pixels (colour and alpha: the stage draws a background behind the photo), along one row: which columns a stroke changed
 const row=(fy)=>ev(`(()=>{const cv=[...document.querySelectorAll('canvas')].sort((a,b)=>b.width*b.height-a.width*a.height)[0];const o=new OffscreenCanvas(cv.width,cv.height),x=o.getContext('2d');x.drawImage(cv,0,0);const y=Math.round(cv.height*${fy});const d=x.getImageData(0,y,cv.width,1).data;return Array.from({length:cv.width},(_,i)=>d[i*4]*65536+d[i*4+1]*256+d[i*4+2]+d[i*4+3]*16777216)})()`);
 // The local edit (the server refuses version 4 until it draws edges)
 const local=()=>ev("JSON.stringify(Object.entries(localStorage).filter(([k])=>k.startsWith('studio.edit.')).map(([,v])=>JSON.parse(v).state).at(-1))").then(s=>s&&JSON.parse(s));
 for(const x of (await (await fetch(U+"/api/images")).json()).images)await fetch(U+"/api/images/"+x.image_id+"?collages=delete",{method:"DELETE"});
 try{
 await c("Page.navigate",{url:U+"/"});await sleep(600);await ev("localStorage.clear()");await c("Page.reload");await sleep(900);
 await files(["headphones"]);
 for(let i=0;i<60&&!(await id());i++)await sleep(250);
 let st;for(let i=0;i<120;i++){st=await api("/api/images/"+(await id())+"/status");if(st?.version_revisions?.nobg)break;await sleep(250)}
 ok("cutout done",!!st?.version_revisions?.nobg);await sleep(1200);
 if(await has("Not now",300))await click("Not now ×");
 await click("Fix");await has("Bring back",4000);await sleep(400);
 await click("Erase");await sleep(300);
 ok("no Straight edge before it's turned on",(await ends()).length===0);
 await click("Straight edge");await sleep(500);
 ok("its line under the chip",await has("your strokes stop at the line",1500));
 let e=await ends();ok("two ends: "+JSON.stringify(e),e.length===2);
 ok("ends are 44 px to touch: "+JSON.stringify(e.map(x=>x.slice(2))),e.every(x=>x[2]>=43.5&&x[3]>=43.5));
 ok("placed across the middle",e.length===2&&Math.abs(e[0][1]-e[1][1])<2&&e[1][0]-e[0][0]>40);
 const stage=await ev("(()=>{const r=[...document.querySelectorAll('canvas')].sort((a,b)=>b.width*b.height-a.width*a.height)[0].getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()");
 const at=(fx,fy)=>[stage.x+stage.w*fx,stage.y+stage.h*fy];
 // Stand it upright through the middle of the photo
 if(e.length===2){await drag(line([e[0][0],e[0][1]],at(.5,.15)));e=await ends();await drag(line([e[1][0],e[1][1]],at(.5,.85)));}
 e=await ends();ok("ends moved upright: "+JSON.stringify(e),e.length===2&&Math.abs(e[0][0]-e[1][0])<3&&Math.abs(e[0][0]-at(.5,0)[0])<3);
 await shot("1-line");
 // Bring back over the removed background: every pixel it paints shows, so a stroke past the line can't hide
 await click("Bring back");await sleep(400);
 ok("the line stays in Bring back",(await ends()).length===2);
 const before=await row(.12);
 // A stroke from the left, right across the line, near the top where the background was removed
 await drag(line(at(.1,.12),at(.9,.12)));await sleep(600);
 const after=await row(.12);if(!Array.isArray(before)||!Array.isArray(after))throw new Error("stage pixels: "+String(before).slice(0,200));const n=before.length,mid=Math.round(n/2),slack=Math.ceil(n*0.01);
 const changed=(a,b)=>before.slice(a,b).filter((v,i)=>Math.abs(v-after[a+i])>0).length;
 console.log(W,"changed left",changed(0,mid-slack),"right",changed(mid+slack,n));
 ok("the stroke painted on its own side",changed(Math.round(n*.25),mid-slack)>0);
 ok("nothing past the line: "+changed(mid+slack,n),changed(mid+slack,n)===0);
 const s=await local();ok("the stroke keeps the line, version 4: "+JSON.stringify({v:s?.version,edge:s?.brush?.at(-1)?.edge}),s?.version===4&&Array.isArray(s?.brush?.at(-1)?.edge));
 await shot("2-stroke");
 await click("Undo");await sleep(500);
 ok("Undo takes the stroke, not the line",(await ends()).length===2&&(await local())?.brush?.length===0);
 if(!touch){await ev("document.activeElement?.blur()");await key("r");await sleep(300);ok("R turns it off",(await ends()).length===0);await key("r");await sleep(400);ok("R turns it on again",(await ends()).length===2)}
 else{await click("Straight edge");await sleep(300);ok("the chip turns it off",(await ends()).length===0)}
 // Saving is refused (422) until the server draws edges: that's expected here, not a page error
 // Backend's fixture: the same canvas steps as render.ts (clip to the stroke's side, then a round stroke), 400×300
 if(!touch&&process.env.FIXTURE){const out=await ev(`(async()=>{const W=400,H=300,strokes=${fs.readFileSync(new URL("straight-fixture.json",import.meta.url),"utf8")};
  const cv=new OffscreenCanvas(W,H),x=cv.getContext('2d');x.fillStyle='#000';x.fillRect(0,0,W,H);x.translate(W/2,H/2);x.fillStyle=x.strokeStyle='#fff';
  for(const s of strokes){const p=s.points;x.save();if(s.edge){const e=s.edge,ax=(e[0]-.5)*W,ay=(e[1]-.5)*H,bx=(e[2]-.5)*W,by=(e[3]-.5)*H;
    const side=Math.sign((e[2]*W-e[0]*W)*(p[1]*H-e[1]*H)-(e[3]*H-e[1]*H)*(p[0]*W-e[0]*W));
    if(side){const L=Math.hypot(bx-ax,by-ay),dx=(bx-ax)/L,dy=(by-ay)/L,nx=-dy*side,ny=dx*side,f=4*(W+H);x.beginPath();x.moveTo(ax-dx*f,ay-dy*f);x.lineTo(bx+dx*f,by+dy*f);x.lineTo(bx+dx*f+nx*f,by+dy*f+ny*f);x.lineTo(ax-dx*f+nx*f,ay-dy*f+ny*f);x.closePath();x.clip()}}
   x.lineWidth=s.size*Math.min(W,H);x.lineCap='round';x.lineJoin='round';x.beginPath();
   if(p.length===2){x.arc((p[0]-.5)*W,(p[1]-.5)*H,x.lineWidth/2,0,Math.PI*2);x.fill()}else{x.moveTo((p[0]-.5)*W,(p[1]-.5)*H);for(let i=2;i<p.length;i+=2)x.lineTo((p[i]-.5)*W,(p[i+1]-.5)*H);x.stroke()}
   x.restore()}
  const d=x.getImageData(0,0,W,H).data,g=new OffscreenCanvas(W,H),gx=g.getContext('2d'),im=gx.createImageData(W,H);for(let i=0;i<W*H;i++){const v=d[i*4];im.data.set([v,v,v,255],i*4)}gx.putImageData(im,0,0);
  const b=new Uint8Array(await (await g.convertToBlob({type:'image/png'})).arrayBuffer());let t='';for(const c of b)t+=String.fromCharCode(c);
  let soft=0;for(let i=0;i<W*H;i++)if(d[i*4]>0&&d[i*4]<255)soft++;return {png:btoa(t),soft}})()`);
  console.log("FIXTURE",JSON.stringify(out))}
 const real=bad.filter(b=>!/422|Unprocessable|edit/i.test(b));ok("no page errors: "+real.join("|"),real.length===0);
 }finally{
  for(const x of (await (await fetch(U+"/api/images")).json()).images)await fetch(U+"/api/images/"+x.image_id+"?collages=delete",{method:"DELETE"}).catch(()=>{});
  await c("Page.close").catch(()=>{});close();
 }
 if(problems.length)console.log(`${W}x${H}: PROBLEMS`,JSON.stringify(problems));else console.log(`${W}x${H}: all ok`);
 return problems.length};
let fails=0;for(const s of widths){const[W,H]=s.split("x").map(Number);fails+=await run(W,H)}
end(fails?1:0);
