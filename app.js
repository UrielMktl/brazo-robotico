// ===== Config =====
const DEFAULT_IP = "192.168.4.1";
const SERVOS = [
  {id:1, name:"Base (Giro)", min:0, max:180, val:90},
  {id:2, name:"Mano A", min:0, max:100, val:45},
  {id:3, name:"Mano B", min:0, max:180, val:90},
  {id:4, name:"Pinzas", min:0, max:80, val:45},
];
const COLOR_NAMES = ["rojo","azul","verde","amarillo"];
const COLOR_HEX = {rojo:"#e53935",azul:"#1e88e5",verde:"#43a047",amarillo:"#fdd835"};
const PRESET_NAMES = ["home","pickApproach","pickGrab","place_rojo","place_azul","place_verde","place_amarillo"];

let ip = DEFAULT_IP;
let servos = SERVOS.map(s=>({...s}));
let presets = {};
let autoRunning = false;
let camStream = null;
let detectionCooldown = false;
let lastDetected = null;

// color training data: {name: {h:[], s:[], v:[]}} averages + tolerance
let colorModels = {}; // name -> {h, s, v, n}
let hueTolerance = 18; // degrees
let minSaturation = 0.25;
let minValue = 0.2;
let minBlobCells = 3;
// calibration for variable positions/sizes
let posCalib = []; // {x,y,base,mano1,mano2}
let gripperCalib = {smallW:40, smallAng:20, largeW:80, largeAng:60};
let aimMode = "largest"; // largest | center
let lastDetection = null;
let auth = {user:"admin", pass:"1234"};

// load config
function loadConfig(){
  try{
    const raw = localStorage.getItem("brazo_config_v2");
    if(raw){
      const c = JSON.parse(raw);
      if(c.ip) ip = c.ip;
      if(c.servos) servos = c.servos;
      if(c.presets) presets = c.presets;
      if(c.colorModels) colorModels = c.colorModels;
      if(typeof c.hueTolerance==="number") hueTolerance = c.hueTolerance;
      if(typeof c.minSaturation==="number") minSaturation = c.minSaturation;
      if(typeof c.minValue==="number") minValue = c.minValue;
      if(Array.isArray(c.posCalib)) posCalib = c.posCalib;
      if(c.gripperCalib) gripperCalib = c.gripperCalib;
      if(c.aimMode) aimMode = c.aimMode;
      if(c.auth) auth = c.auth;
    }
  }catch(e){}
  if(!presets.home) presets.home = {1:90,2:45,3:90,4:45};
  if(!presets.pickApproach) presets.pickApproach = {1:90,2:30,3:60,4:80};
  if(!presets.pickGrab) presets.pickGrab = {1:90,2:30,3:60,4:10};
  COLOR_NAMES.forEach(cd=>{
    const k = "place_"+cd;
    if(!presets[k]) presets[k] = {1:90,2:45,3:90,4:45};
  });
  // default color models if empty
  if(Object.keys(colorModels).length===0){
    const defaults = {rojo:[0,1,0.8], azul:[240,1,0.7], verde:[120,1,0.6], amarillo:[60,1,0.9]};
    for(const n in defaults){
      const [h,s,v]=defaults[n];
      colorModels[n]={h,s,v,n:1};
    }
  }
}
function saveConfig(){
  localStorage.setItem("brazo_config_v2", JSON.stringify({ip, servos, presets, colorModels, hueTolerance, minSaturation, minValue, posCalib, gripperCalib, aimMode, auth}));
}

// ===== Color helpers (HSV) =====
function rgbToHsv(r,g,b){
  r/=255;g/=255;b/=255;
  const max=Math.max(r,g,b), min=Math.min(r,g,b);
  const d=max-min;
  let h=0;
  if(d!==0){
    if(max===r) h=((g-b)/d)%6;
    else if(max===g) h=(b-r)/d+2;
    else h=(r-g)/d+4;
    h*=60; if(h<0) h+=360;
  }
  const s = max===0?0:d/max;
  const v=max;
  return [h,s,v];
}
function hueDist(a,b){
  let d=Math.abs(a-b)%360;
  if(d>180) d=360-d;
  return d;
}
function classifyHSV(h,s,v){
  if(s<minSaturation || v<minValue) return null;
  let best=null, bestD=1e9;
  for(const name of COLOR_NAMES){
    const m=colorModels[name];
    if(!m) continue;
    const d=hueDist(h, m.h);
    if(d<bestD){bestD=d; best=name;}
  }
  if(best && bestD<=hueTolerance) return best;
  return null;
}

// ===== Communication =====
function sleep(ms){return new Promise(r=>setTimeout(r,ms));}
function mover(s,a){
  return new Promise((resolve)=>{
    const url = `http://${ip}/mover?s=${s}&a=${a}&_=${Date.now()}`;
    let done=false;
    const finish=()=>{if(!done){done=true;resolve();}};
    try { fetch(url, {mode:'no-cors'}).then(finish).catch(()=>{}); } catch(e){}
    const img = new Image();
    img.onload = img.onerror = finish;
    img.src = url;
    setTimeout(finish, 400);
  });
}
async function irA(pos, delay=350){
  for(const s of servos){
    await mover(s.id, pos[s.id]);
    await sleep(delay);
  }
}
async function home(){ await irA(presets.home); }

// ===== Affine mapping from image (x,y) to servo angles =====
function solveLinear3(A, b){
  // A: 3x3, b: length3. Gaussian elimination.
  const M = A.map((row,i)=>row.concat(b[i]));
  const n=3;
  for(let col=0;col<n;col++){
    // pivot
    let piv=-1, best=1e-9;
    for(let r=col;r<n;r++){ if(Math.abs(M[r][col])>best){best=Math.abs(M[r][col]);piv=r;} }
    if(piv===-1) return null;
    if(piv!==col){ const tmp=M[col]; M[col]=M[piv]; M[piv]=tmp; }
    const pv=M[col][col];
    for(let j=col;j<=n;j++) M[col][j]/=pv;
    for(let r=0;r<n;r++){
      if(r===col) continue;
      const f=M[r][col];
      for(let j=col;j<=n;j++) M[r][j]-=f*M[col][j];
    }
  }
  return [M[0][n], M[1][n], M[2][n]];
}
function affineCoeffs(pts, key){
  // pts: array {x,y}+angle via pts[i][key]. Returns [a,b,c] for a*x+b*y+c
  if(pts.length<3) return null;
  let Sxx=0,Sxy=0,Sx=0, Syy=0,Sy=0, n=pts.length;
  let Sxz=0,Syz=0,Sz=0;
  for(const p of pts){
    Sxx+=p.x*p.x; Sxy+=p.x*p.y; Sx+=p.x;
    Syy+=p.y*p.y; Sy+=p.y;
    const z=p[key];
    Sxz+=p.x*z; Syz+=p.y*z; Sz+=z;
  }
  const A=[[Sxx,Sxy,Sx],[Sxy,Syy,Sy],[Sx,Sy,n]];
  const b=[Sxz,Syz,Sz];
  return solveLinear3(A,b);
}
function predictAngles(x,y){
  const cb=affineCoeffs(posCalib,"base");
  const c1=affineCoeffs(posCalib,"mano1");
  const c2=affineCoeffs(posCalib,"mano2");
  if(!cb||!c1||!c2) return null;
  const base = cb[0]*x + cb[1]*y + cb[2];
  const mano1 = c1[0]*x + c1[1]*y + c1[2];
  const mano2 = c2[0]*x + c2[1]*y + c2[2];
  return {1:Math.round(base),2:Math.round(mano1),3:Math.round(mano2)};
}
function gripperForWidth(w){
  const {smallW,smallAng,largeW,largeAng}=gripperCalib;
  if(largeW===smallW) return smallAng;
  const t=(w-smallW)/(largeW-smallW);
  const ang=smallAng + t*(largeAng-smallAng);
  return Math.round(Math.max(0,Math.min(80,ang)));
}

// capture calibration point
function captureCalibPoint(){
  if(!lastDetection){ alert("No hay deteccion. Apunta la camara a una tapita."); return; }
  const d=lastDetection;
  const pos={};
  servos.forEach(s=>pos[s.id]=s.val);
  posCalib.push({x:d.cx, y:d.cy, base:pos[1], mano1:pos[2], mano2:pos[3], size:d.size, width:d.width});
  saveConfig();
  renderCalib();
}
function renderCalib(){
  const cont=document.getElementById("calibList");
  if(!cont) return;
  cont.innerHTML = posCalib.map((p,i)=>`<div class="det">#${i+1}: img(${p.x|0},${p.y|0}) → base ${p.base}, mano1 ${p.mano1}, mano2 ${p.mano2} <button data-del="${i}">x</button></div>`).join("");
  cont.querySelectorAll("button[data-del]").forEach(b=>{
    b.addEventListener("click",()=>{ posCalib.splice(+b.dataset.del,1); saveConfig(); renderCalib(); });
  });
  const info=document.getElementById("calibInfo");
  if(info) info.textContent = "Puntos: "+posCalib.length + (posCalib.length>=3?" (mapeo activo)":" (necesitas >=3)");
}

// ===== UI Manual =====
function renderServos(){
  const cont = document.getElementById("servos");
  cont.innerHTML = "";
  servos.forEach(s=>{
    const div = document.createElement("div");
    div.className="servo";
    div.innerHTML = `
      <div class="title">${s.id}. ${s.name}</div>
      <div class="controls">
        <button data-s="${s.id}" data-d="-5">◀</button>
        <input type="range" min="${s.min}" max="${s.max}" value="${s.val}" data-s="${s.id}">
        <button data-s="${s.id}" data-d="5">▶</button>
        <span class="val" id="val-${s.id}">${s.val}</span>
      </div>`;
    cont.appendChild(div);
  });
  cont.querySelectorAll("input[type=range]").forEach(inp=>{
    inp.addEventListener("input", e=>{
      const id=+e.target.dataset.s;
      const v=+e.target.value;
      servos.find(x=>x.id===id).val=v;
      document.getElementById("val-"+id).textContent=v;
    });
    inp.addEventListener("change", e=>{
      const id=+e.target.dataset.s;
      const v=+e.target.value;
      mover(id,v);
    });
  });
  cont.querySelectorAll("button[data-s]").forEach(b=>{
    b.addEventListener("click", e=>{
      const id=+b.dataset.s; const d=+b.dataset.d;
      const s=servos.find(x=>x.id===id);
      let nv=s.val+d;
      if(nv<s.min)nv=s.min; if(nv>s.max)nv=s.max;
      s.val=nv;
      const inp=cont.querySelector(`input[data-s="${id}"]`);
      inp.value=nv;
      document.getElementById("val-"+id).textContent=nv;
      mover(id,nv);
    });
  });
}

function renderPresets(){
  const cont=document.getElementById("presets");
  cont.innerHTML="";
  PRESET_NAMES.forEach(name=>{
    const p=presets[name];
    const div=document.createElement("div");
    div.className="preset";
    div.innerHTML=`<h4>${name}</h4>
      <div class="row">${servos.map(s=>`<span>${s.id}:${p[s.id]}</span>`).join(" ")}</div>
      <button data-preset="${name}">Guardar posicion actual</button>
      <button data-goto="${name}">Ir a este preset</button>`;
    cont.appendChild(div);
  });
  cont.querySelectorAll("button[data-preset]").forEach(b=>{
    b.addEventListener("click",()=>{
      const n=b.dataset.preset;
      const pos={};
      servos.forEach(s=>pos[s.id]=s.val);
      presets[n]=pos; saveConfig(); renderPresets();
    });
  });
  cont.querySelectorAll("button[data-goto]").forEach(b=>{
    b.addEventListener("click", async ()=>{
      await irA(presets[b.dataset.goto]);
    });
  });
}

function renderColors(){
  const cont=document.getElementById("colors");
  cont.innerHTML="";
  COLOR_NAMES.forEach(name=>{
    const m=colorModels[name]||{h:0,s:0,v:0,n:0};
    cont.innerHTML += `<div><span class="colorchip" style="background:${COLOR_HEX[name]}"></span>${name} — H:${m.h.toFixed(0)} S:${m.s.toFixed(2)} V:${m.v.toFixed(2)} (n=${m.n})</div>`;
  });
  // tolerance controls
  cont.innerHTML += `
    <div class="row">
      <label>Tolerancia Hue: <span id="tolVal">${hueTolerance}</span>°</label>
      <input type="range" id="tolSlider" min="5" max="40" value="${hueTolerance}">
    </div>
    <div class="row">
      <label>Sat. minima: <span id="satVal">${minSaturation.toFixed(2)}</span></label>
      <input type="range" id="satSlider" min="5" max="80" value="${(minSaturation*100)|0}">
    </div>
    <div class="row">
      <label>Valor minimo: <span id="valVal">${minValue.toFixed(2)}</span></label>
      <input type="range" id="valSlider" min="5" max="80" value="${(minValue*100)|0}">
    </div>
    <div class="row">
      <label>Min. celdas blob: <span id="blobVal">${minBlobCells}</span></label>
      <input type="range" id="blobSlider" min="1" max="12" value="${minBlobCells}">
    </div>`;
  document.getElementById("tolSlider").addEventListener("input",e=>{hueTolerance=+e.target.value; document.getElementById("tolVal").textContent=hueTolerance; saveConfig();});
  document.getElementById("satSlider").addEventListener("input",e=>{minSaturation=e.target.value/100; document.getElementById("satVal").textContent=minSaturation.toFixed(2); saveConfig();});
  document.getElementById("valSlider").addEventListener("input",e=>{minValue=e.target.value/100; document.getElementById("valVal").textContent=minValue.toFixed(2); saveConfig();});
  document.getElementById("blobSlider").addEventListener("input",e=>{minBlobCells=+e.target.value; document.getElementById("blobVal").textContent=minBlobCells; saveConfig();});
}

// training
let trainingColor = COLOR_NAMES[0];
function trainColor(name){
  trainingColor = name;
  document.getElementById("trainStatus").textContent = "Entrenando: "+name+" — toca la tapita en la camara";
}
function addSample(h,s,v){
  const m = colorModels[trainingColor] || {h:0,s:0,v:0,n:0};
  // circular mean for hue
  if(m.n===0){ m.h=h;m.s=s;m.v=v;m.n=1; }
  else {
    // convert to cartesian
    let sx = m.s*Math.cos(m.h*Math.PI/180)*m.n + s*Math.cos(h*Math.PI/180);
    let sy = m.s*Math.sin(m.h*Math.PI/180)*m.n + s*Math.sin(h*Math.PI/180);
    let sv = m.v*m.n + v;
    m.n++;
    m.h = Math.atan2(sy/m.n, sx/m.n)*180/Math.PI;
    if(m.h<0) m.h+=360;
    m.s = Math.sqrt(sx*sx+sy*sy)/m.n;
    m.v = sv/m.n;
  }
  colorModels[trainingColor]=m;
  saveConfig();
  renderColors();
  const det=document.getElementById("detections");
  det.innerHTML = `<div class="det">Muestra añadida a ${trainingColor}: H${h.toFixed(0)} S${s.toFixed(2)} V${v.toFixed(2)}</div>` + det.innerHTML;
}

// ===== Tabs =====
document.querySelectorAll(".tab").forEach(t=>{
  t.addEventListener("click",()=>{
    document.querySelectorAll(".tab").forEach(x=>x.classList.remove("active"));
    document.querySelectorAll(".tabpane").forEach(x=>x.classList.remove("active"));
    t.classList.add("active");
    document.getElementById("tab-"+t.dataset.tab).classList.add("active");
  });
});

// ===== Init =====
loadConfig();

// login
const loginOverlayEl=document.getElementById("loginOverlay");
function hideLogin(){ if(loginOverlayEl) loginOverlayEl.style.display="none"; }
function showLogin(){ if(loginOverlayEl) loginOverlayEl.style.display="flex"; }
if(localStorage.getItem("brazo_auth")==="ok"){ hideLogin(); } else { showLogin(); }
document.getElementById("btnLogin")?.addEventListener("click",()=>{
  const u=document.getElementById("loginUser").value;
  const p=document.getElementById("loginPass").value;
  if(u===auth.user && p===auth.pass){ localStorage.setItem("brazo_auth","ok"); hideLogin(); document.getElementById("loginMsg").textContent=""; }
  else { document.getElementById("loginMsg").textContent="Credenciales incorrectas"; }
});
document.getElementById("loginPass")?.addEventListener("keydown",e=>{ if(e.key==="Enter") document.getElementById("btnLogin").click(); });

// cfg auth
const cu=document.getElementById("cfgUser"), cp=document.getElementById("cfgPass");
if(cu){ cu.value=auth.user; cp.value=auth.pass; }
document.getElementById("btnSaveAuth")?.addEventListener("click",()=>{
  auth.user=cu.value; auth.pass=cp.value; saveConfig(); alert("Credenciales guardadas");
});
document.getElementById("btnLogout")?.addEventListener("click",()=>{
  localStorage.removeItem("brazo_auth"); showLogin();
});

document.getElementById("ip").value=ip;
renderServos();
renderPresets();
renderColors();
// aim mode
const aimSel=document.getElementById("aimMode");
if(aimSel){ aimSel.value=aimMode; aimSel.addEventListener("change",e=>{aimMode=e.target.value; saveConfig();}); }
document.getElementById("btnCapture")?.addEventListener("click", captureCalibPoint);
// gripper calib
const gs=document.getElementById("gSmallW"), ga=document.getElementById("gSmallA");
const gl=document.getElementById("gLargeW"), gla=document.getElementById("gLargeA");
if(gs){ gs.value=gripperCalib.smallW; ga.value=gripperCalib.smallAng; gl.value=gripperCalib.largeW; gla.value=gripperCalib.largeAng; }
document.getElementById("btnSaveGripper")?.addEventListener("click",()=>{
  gripperCalib.smallW=+gs.value; gripperCalib.smallAng=+ga.value;
  gripperCalib.largeW=+gl.value; gripperCalib.largeAng=+gla.value;
  saveConfig(); alert("Guardado");
});
renderCalib();

document.getElementById("ip").addEventListener("change",e=>{ip=e.target.value.trim(); saveConfig();});
document.getElementById("btnTest").addEventListener("click", async ()=>{
  const st=document.getElementById("status");
  st.textContent="Probando...";
  try {
    await mover(1, servos.find(s=>s.id===1).val);
    st.textContent="Conectado ✔";
  } catch(e){ st.textContent="Sin conexion ✖"; }
});
document.getElementById("btnHome").addEventListener("click", home);
document.getElementById("btnOpen").addEventListener("click", ()=>mover(4,80));
document.getElementById("btnClose").addEventListener("click", ()=>mover(4,0));

// training color selector
const trainSel=document.getElementById("trainColor");
if(trainSel){
  COLOR_NAMES.forEach(n=>{const o=document.createElement("option");o.value=n;o.textContent=n;trainSel.appendChild(o);});
  trainSel.addEventListener("change",e=>trainColor(e.target.value));
  trainColor(trainSel.value);
  document.getElementById("btnTrain").addEventListener("click",()=>trainColor(trainSel.value));
}

// ===== Camera & Detection =====
const video=document.getElementById("video");
const overlay=document.getElementById("overlay");
const octx=overlay.getContext("2d");

document.getElementById("btnStartCam").addEventListener("click", startCam);
document.getElementById("btnStopCam").addEventListener("click", stopCam);

async function startCam(){
  try{
    camStream = await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment"}, audio:false});
    video.srcObject = camStream;
    await video.play();
    resizeOverlay();
    requestAnimationFrame(loopCam);
  }catch(e){
    alert("No se pudo acceder a la camara: "+e.message);
  }
}
function stopCam(){
  if(camStream){ camStream.getTracks().forEach(t=>t.stop()); camStream=null; }
  video.srcObject=null;
}
function resizeOverlay(){
  overlay.width = video.videoWidth || 640;
  overlay.height = video.videoHeight || 480;
}

function loopCam(){
  if(!camStream){return;}
  resizeOverlay();
  const w=overlay.width, h=overlay.height;
  const tmp=document.createElement("canvas");
  tmp.width=w; tmp.height=h;
  const tc=tmp.getContext("2d");
  tc.drawImage(video,0,0,w,h);
  const img=tc.getImageData(0,0,w,h);
  const data=img.data;

  octx.clearRect(0,0,w,h);

  // grid classification
  const cols=24, rows=18;
  const cw=Math.floor(w/cols), ch=Math.floor(h/rows);
  // cell color counts: cellIndex -> {color: count}
  const cells = [];
  for(let r=0;r<rows;r++){
    for(let c=0;c<cols;c++){
      let rsum=0,gsum=0,bsum=0,n=0;
      for(let y=r*ch;y<(r+1)*ch && y<h;y+=2){
        for(let x=c*cw;x<(c+1)*cw && x<w;x+=2){
          const i=(y*w+x)*4;
          rsum+=data[i];gsum+=data[i+1];bsum+=data[i+2];n++;
        }
      }
      const rr=rsum/n, gg=gsum/n, bb=bsum/n;
      const [hh,ss,vv]=rgbToHsv(rr,gg,bb);
      const color=classifyHSV(hh,ss,vv);
      cells.push({r,c,x:c*cw,y:r*ch,color});
      if(color){
        octx.fillStyle=COLOR_HEX[color]+"55";
        octx.fillRect(c*cw,r*ch,cw,ch);
      }
    }
  }

  // cluster cells per color
  const clusters = {};
  COLOR_NAMES.forEach(n=>clusters[n]=[]);
  cells.forEach(cell=>{
    if(cell.color) clusters[cell.color].push(cell);
  });

  // draw centroid per color + bbox
  const detections=[];
  for(const name of COLOR_NAMES){
    const arr=clusters[name];
    if(arr.length>=minBlobCells){
      let sx=0,sy=0;
      let minX=1e9,maxX=0,minY=1e9,maxY=0;
      arr.forEach(cell=>{
        sx+=cell.x+cw/2; sy+=cell.y+ch/2;
        minX=Math.min(minX,cell.x); maxX=Math.max(maxX,cell.x+cw);
        minY=Math.min(minY,cell.y); maxY=Math.max(maxY,cell.y+ch);
      });
      const cx=sx/arr.length, cy=sy/arr.length;
      const bbox={minX,maxX,minY,maxY};
      const width=maxX-minX, height=maxY-minY;
      detections.push({name, cx, cy, size:arr.length, bbox, width, height});
      octx.strokeStyle=COLOR_HEX[name];
      octx.lineWidth=3;
      octx.strokeRect(minX,minY,width,height);
      octx.beginPath(); octx.arc(cx,cy,6,0,Math.PI*2); octx.stroke();
      octx.fillStyle="#fff"; octx.font="bold 12px Arial";
      octx.fillText(name+" ("+arr.length+")", cx+16, cy);
    }
  }
  // choose target
  if(detections.length){
    let target;
    if(aimMode==="center"){
      const cx=w/2, cy=h/2;
      target=detections.reduce((a,b)=> (Math.hypot(a.cx-cx,a.cy-cy) < Math.hypot(b.cx-cx,b.cy-cy))?a:b);
    } else {
      target=detections.reduce((a,b)=> a.size>=b.size?a:b);
    }
    lastDetection = target;
  } else {
    lastDetection = null;
  }

  // update detections text
  const det=document.getElementById("detections");
  if(detections.length){
    det.innerHTML = detections.map(d=>`<div class="det"><span class="colorchip" style="background:${COLOR_HEX[d.name]}"></span>${d.name}: ${d.size} celdas @ (${d.cx|0},${d.cy|0})</div>`).join("");
  }

  // auto trigger
  if(autoRunning && !detectionCooldown && detections.length>0){
    // prefer detection in lower half
    const pick = detections.find(d=>d.cy > h*0.4) || detections[0];
    triggerAuto(pick.name);
  }

  // tap to train: if clicked, handled separately
  requestAnimationFrame(loopCam);
}

// tap on video to sample color for training
video.addEventListener("click", (e)=>{
  const rect=video.getBoundingClientRect();
  const sx = (e.clientX-rect.left)/rect.width * (video.videoWidth||640);
  const sy = (e.clientY-rect.top)/rect.height * (video.videoHeight||480);
  // sample 10x10
  const tmp=document.createElement("canvas");
  tmp.width=video.videoWidth||640; tmp.height=video.videoHeight||480;
  const tc=tmp.getContext("2d");
  tc.drawImage(video,0,0,tmp.width,tmp.height);
  const data=tc.getImageData(sx-5,sy-5,10,10).data;
  let r=0,g=0,b=0,n=0;
  for(let i=0;i<data.length;i+=4){r+=data[i];g+=data[i+1];b+=data[i+2];n++;}
  r/=n;g/=n;b/=n;
  const [h,s,v]=rgbToHsv(r,g,b);
  addSample(h,s,v);
});

async function triggerAuto(colorName){
  detectionCooldown=true;
  const det=document.getElementById("detections");
  det.innerHTML = `<div class="det">Detectado: ${colorName} → recogiendo...</div>` + det.innerHTML;
  try{
    // compute approach angles from detection if calibrated
    let pickAngles = null;
    if(lastDetection){
      pickAngles = predictAngles(lastDetection.cx, lastDetection.cy);
    }
    const approach = pickAngles ? {...pickAngles, 4: gripperForWidth(lastDetection.width)+20} : presets.pickApproach;
    const grab = pickAngles ? {...pickAngles, 4: gripperForWidth(lastDetection.width)} : presets.pickGrab;
    // open gripper before approach
    await mover(4, 80);
    await sleep(300);
    await irA(approach);
    await sleep(600);
    await irA(grab);
    await sleep(600);
    await mover(4, grab[4]); // cerrar
    await sleep(700);
    await irA(approach);
    await sleep(600);
    const placeKey="place_"+colorName;
    if(presets[placeKey]) await irA(presets[placeKey]);
    await sleep(600);
    await mover(4, 80); // abrir
    await sleep(600);
    await home();
    det.innerHTML = `<div class="det">Colocado ${colorName} ✔</div>` + det.innerHTML;
  }catch(e){
    det.innerHTML = `<div class="det">Error: ${e}</div>` + det.innerHTML;
  }
  setTimeout(()=>{detectionCooldown=false;}, 4000);
}

document.getElementById("btnAutoToggle").addEventListener("click",()=>{
  autoRunning = !autoRunning;
  document.getElementById("autoState").textContent = "AUTO: " + (autoRunning?"ON":"OFF");
  document.getElementById("btnAutoToggle").textContent = autoRunning?"Detener AUTO":"Iniciar AUTO";
});

// ===== Config tab =====
document.getElementById("btnExport").addEventListener("click",()=>{
  document.getElementById("cfgText").value = JSON.stringify({ip,servos,presets,colorModels,hueTolerance,minSaturation,minValue},null,2);
});
document.getElementById("btnImport").addEventListener("click",()=>{
  try{
    const c=JSON.parse(document.getElementById("cfgText").value);
    if(c.ip) ip=c.ip;
    if(c.servos) servos=c.servos;
    if(c.presets) presets=c.presets;
    if(c.colorModels) colorModels=c.colorModels;
    if(typeof c.hueTolerance==="number") hueTolerance=c.hueTolerance;
    if(typeof c.minSaturation==="number") minSaturation=c.minSaturation;
    if(typeof c.minValue==="number") minValue=c.minValue;
    document.getElementById("ip").value=ip;
    saveConfig(); renderServos(); renderPresets(); renderColors();
    alert("Importado");
  }catch(e){alert("JSON invalido");}
});

saveConfig();
