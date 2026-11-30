// ===== Config =====
const DEFAULT_IP = "192.168.4.1";
const SERVOS = [
  {id:1, name:"Base (Giro)", min:0, max:180, val:90},
  {id:2, name:"Mano A", min:0, max:100, val:45},
  {id:3, name:"Mano B", min:0, max:180, val:90},
  {id:4, name:"Pinzas", min:0, max:80, val:45},
];
const COLOR_DEFS = [
  {name:"rojo", rgb:[220,40,40], hex:"#e53935"},
  {name:"azul", rgb:[40,80,200], hex:"#1e88e5"},
  {name:"verde", rgb:[40,180,60], hex:"#43a047"},
  {name:"amarillo", rgb:[220,200,40], hex:"#fdd835"},
];
const PRESET_NAMES = ["home","pickApproach","pickGrab","place_rojo","place_azul","place_verde","place_amarillo"];

let ip = DEFAULT_IP;
let servos = SERVOS.map(s=>({...s}));
let presets = {};
let autoRunning = false;
let camStream = null;
let detectionCooldown = false;
let lastDetected = null;

// load config
function loadConfig(){
  try{
    const raw = localStorage.getItem("brazo_config");
    if(raw){
      const c = JSON.parse(raw);
      if(c.ip) ip = c.ip;
      if(c.servos) servos = c.servos;
      if(c.presets) presets = c.presets;
    }
  }catch(e){}
  // defaults presets
  if(!presets.home) presets.home = {1:90,2:45,3:90,4:45};
  if(!presets.pickApproach) presets.pickApproach = {1:90,2:30,3:60,4:80};
  if(!presets.pickGrab) presets.pickGrab = {1:90,2:30,3:60,4:10};
  COLOR_DEFS.forEach(cd=>{
    const k = "place_"+cd.name;
    if(!presets[k]) presets[k] = {1:90,2:45,3:90,4:45};
  });
}
function saveConfig(){
  localStorage.setItem("brazo_config", JSON.stringify({ip, servos, presets}));
}

// ===== Communication =====
function sleep(ms){return new Promise(r=>setTimeout(r,ms));}
function mover(s,a){
  return new Promise((resolve)=>{
    const url = `http://${ip}/mover?s=${s}&a=${a}&_=${Date.now()}`;
    // try fetch (works in http context)
    let done=false;
    const finish=()=>{if(!done){done=true;resolve();}};
    try {
      fetch(url, {mode:'no-cors'}).then(finish).catch(()=>{});
    } catch(e){}
    // image ping (works cross-origin/mixed content in many browsers)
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
  COLOR_DEFS.forEach(cd=>{
    cont.innerHTML += `<div><span class="colorchip" style="background:${cd.hex}"></span>${cd.name}</div>`;
  });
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
document.getElementById("ip").value=ip;
renderServos();
renderPresets();
renderColors();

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

function colorDistance(a,b){
  return Math.sqrt((a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2);
}
function classifyColor(rgb){
  let best=null, bestD=90;
  for(const cd of COLOR_DEFS){
    const d=colorDistance(rgb, cd.rgb);
    if(d<bestD){bestD=d; best=cd;}
  }
  return best;
}

// tap to calibrate a color sample (just logs)
video.addEventListener("click", (e)=>{
  const rect=video.getBoundingClientRect();
  const sx = (e.clientX-rect.left)/rect.width * (video.videoWidth||640);
  const sy = (e.clientY-rect.top)/rect.height * (video.videoHeight||480);
  sampleAt(sx,sy);
});
function sampleAt(x,y){
  // draw current frame to temp canvas
  const c=document.createElement("canvas");
  c.width=video.videoWidth||640; c.height=video.videoHeight||480;
  const cx=c.getContext("2d");
  cx.drawImage(video,0,0,c.width,c.height);
  const data=cx.getImageData(x-10,y-10,20,20).data;
  let r=0,g=0,b=0,n=0;
  for(let i=0;i<data.length;i+=4){r+=data[i];g+=data[i+1];b+=data[i+2];n++;}
  r/=n;g/=n;b/=n;
  const cd=classifyColor([r,g,b]);
  const det=document.getElementById("detections");
  det.innerHTML = `<div class="det">Muestra: rgb(${r|0},${g|0},${b|0}) → ${cd?cd.name:"ninguno"}</div>` + det.innerHTML;
}

function loopCam(){
  if(!camStream){return;}
  resizeOverlay();
  const w=overlay.width, h=overlay.height;
  // draw video to offscreen for analysis
  const tmp=document.createElement("canvas");
  tmp.width=w; tmp.height=h;
  const tc=tmp.getContext("2d");
  tc.drawImage(video,0,0,w,h);
  const img=tc.getImageData(0,0,w,h);
  const data=img.data;

  octx.clearRect(0,0,w,h);
  // scan grid
  const cell=40;
  const found=[];
  for(let y=0;y<h;y+=cell){
    for(let x=0;x<w;x+=cell){
      let r=0,g=0,b=0,n=0;
      for(let yy=y;yy<y+cell && yy<h;yy+=4){
        for(let xx=x;xx<x+cell && xx<w;xx+=4){
          const i=(yy*w+xx)*4;
          r+=data[i];g+=data[i+1];b+=data[i+2];n++;
        }
      }
      r/=n;g/=n;b/=n;
      const cd=classifyColor([r,g,b]);
      if(cd){
        found.push({x,y,cd});
        octx.strokeStyle=cd.hex;
        octx.lineWidth=2;
        octx.strokeRect(x,y,cell,cell);
        octx.fillStyle=cd.hex;
        octx.font="10px Arial";
        octx.fillText(cd.name,x+2,y+12);
      }
    }
  }

  if(autoRunning && !detectionCooldown && found.length>0){
    // prefer detections in the lower half (zona de recogida)
    const pick = found.find(f=>f.y > h*0.45) || found[0];
    triggerAuto(pick.cd.name);
  }
  requestAnimationFrame(loopCam);
}

async function triggerAuto(colorName){
  detectionCooldown=true;
  const det=document.getElementById("detections");
  det.innerHTML = `<div class="det">Detectado: ${colorName} → recogiendo...</div>` + det.innerHTML;
  try{
    await irA(presets.pickApproach);
    await sleep(500);
    await irA(presets.pickGrab);
    await sleep(500);
    // close gripper
    await mover(4, presets.pickGrab[4]===undefined?10:presets.pickGrab[4]);
    // actually close
    await mover(4, 10);
    await sleep(500);
    await irA(presets.pickApproach);
    await sleep(500);
    const placeKey="place_"+colorName;
    if(presets[placeKey]) await irA(presets[placeKey]);
    await sleep(500);
    await mover(4, 80); // open
    await sleep(500);
    await home();
  }catch(e){
    det.innerHTML = `<div class="det">Error: ${e}</div>` + det.innerHTML;
  }
  setTimeout(()=>{detectionCooldown=false;}, 3000);
}

document.getElementById("btnAutoToggle").addEventListener("click",()=>{
  autoRunning = !autoRunning;
  document.getElementById("autoState").textContent = "AUTO: " + (autoRunning?"ON":"OFF");
  document.getElementById("btnAutoToggle").textContent = autoRunning?"Detener AUTO":"Iniciar AUTO";
});

// ===== Config tab =====
document.getElementById("btnExport").addEventListener("click",()=>{
  document.getElementById("cfgText").value = JSON.stringify({ip,servos,presets},null,2);
});
document.getElementById("btnImport").addEventListener("click",()=>{
  try{
    const c=JSON.parse(document.getElementById("cfgText").value);
    if(c.ip) ip=c.ip;
    if(c.servos) servos=c.servos;
    if(c.presets) presets=c.presets;
    document.getElementById("ip").value=ip;
    saveConfig(); renderServos(); renderPresets();
    alert("Importado");
  }catch(e){alert("JSON invalido");}
});

saveConfig();
