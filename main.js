import * as THREE from "three";
import {OrbitControls} from "three/addons/controls/OrbitControls.js";
import {N,WIDTH,HEIGHT,DEPTH} from "./physics.js";
import {createVisuals} from "./visuals.js";

/* SETTINGS */
const $=id=>document.getElementById(id);
const settingIds=["heat","moist","wind","shear","lapse","speed"];
const readSettings=()=>Object.fromEntries(settingIds.map(id=>[id,Number($(id).value)]));

/* THREE SCENE */
const container=$("view");
const scene=new THREE.Scene();
scene.background=new THREE.Color(0x9dbbd3);

const camera=new THREE.PerspectiveCamera(48,window.innerWidth/window.innerHeight,.1,250);
camera.position.set(23,17,29);

const renderer=new THREE.WebGLRenderer({antialias:false,powerPreference:"high-performance"});
renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.2));
renderer.setSize(window.innerWidth,window.innerHeight);
renderer.outputColorSpace=THREE.SRGBColorSpace;
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure=1.12;
container.appendChild(renderer.domElement);

/* CAMERA */
const controls=new OrbitControls(camera,renderer.domElement);
controls.target.set(0,HEIGHT*.43,0);
controls.enableDamping=true;
controls.dampingFactor=.075;
controls.minDistance=5;
controls.maxDistance=100;
controls.maxPolarAngle=Math.PI*.49;
controls.update();

scene.add(new THREE.HemisphereLight(0xeaf6ff,0x667b88,1.8));
const sun=new THREE.DirectionalLight(0xffffff,2.2);
sun.position.set(-22,35,18);
scene.add(sun);

/* GROUND */
const ground=new THREE.Mesh(
 new THREE.PlaneGeometry(WIDTH*1.8,DEPTH*1.8),
 new THREE.MeshStandardMaterial({color:0x829e82,roughness:1})
);
ground.rotation.x=-Math.PI/2;
ground.position.y=-.12;
scene.add(ground);

const grid=new THREE.GridHelper(Math.max(WIDTH,DEPTH)*1.8,36,0x47718a,0x658c98);
grid.position.y=-.105;
grid.material.transparent=true;
grid.material.opacity=.27;
scene.add(grid);

const frame=new THREE.LineSegments(
 new THREE.EdgesGeometry(new THREE.BoxGeometry(WIDTH,HEIGHT,DEPTH)),
 new THREE.LineBasicMaterial({color:0x42657d,transparent:true,opacity:.4})
);
frame.position.y=HEIGHT/2;
scene.add(frame);

/* VISUAL SYSTEM */
const model={
 fields:{qc:new Float32Array(N),qi:new Float32Array(N)},
 diagnostics:{
  updraft:0,downdraft:0,cloud:0,ice:0,temp:0,time:0,
  maxVorticity:0,cloudTop:0,maxDivergenceBefore:0,
  maxDivergenceAfter:0,pressureResidual:0
 }
};
const visuals=createVisuals(scene,model);

/* PHYSICS WORKER */
let paused=false;
let workerReady=false;
let workerError=false;

const worker=new Worker("./simulation-worker.js?v=grid-core-1",{type:"module"});

function refreshStats(){
 const d=model.diagnostics;
 $("updraft").textContent=d.updraft.toFixed(1)+" m/s";
 $("cloud").textContent=d.cloud.toFixed(2)+" g/kg";
 $("temp").textContent=d.temp.toFixed(1)+" °C";
 $("divBefore").textContent=d.maxDivergenceBefore.toExponential(2);
 $("divAfter").textContent=d.maxDivergenceAfter.toExponential(2);
 $("pressureResidual").textContent=d.pressureResidual.toExponential(2);
 $("vorticity").textContent=d.maxVorticity.toExponential(2);

 const seconds=Math.floor(d.time);
 const mm=String(Math.floor(seconds/60)).padStart(2,"0");
 const ss=String(seconds%60).padStart(2,"0");
 $("time").textContent=mm+":"+ss;
 $("conv").textContent=d.updraft>8?"ACTIVE":d.updraft>2?"DEVELOPING":"WEAK";
 $("status").textContent=workerError?"WORKER ERROR":!workerReady?"INITIALIZING":paused?"PAUSED":"MODEL RUNNING";
}

worker.onmessage=event=>{
 const message=event.data;
 if(message.type==="ready"){
  workerReady=true;
  worker.postMessage({type:"start"});
  refreshStats();
  return;
 }
 if(message.type==="state"){
  model.fields.qc.set(message.qc);
  model.fields.qi.set(message.qi);
  Object.assign(model.diagnostics,message.diagnostics);
  refreshStats();
  return;
 }
 if(message.type==="error"){
  workerError=true;
  paused=true;
  $("pause").textContent="Ошибка";
  refreshStats();
  console.error("StormLab worker:",message.message);
 }
};
worker.onerror=event=>{
 workerError=true;
 paused=true;
 $("status").textContent="WORKER ERROR";
 console.error("StormLab worker failed:",event.message);
};

worker.postMessage({type:"init",settings:readSettings()});

/* CONTROLS */
$("pause").onclick=()=>{
 if(!workerReady||workerError)return;
 paused=!paused;
 $("pause").textContent=paused?"Продолжить":"Пауза";
 worker.postMessage({type:paused?"stop":"start"});
 refreshStats();
};

$("step").onclick=()=>{
 if(paused&&workerReady&&!workerError)worker.postMessage({type:"step"});
};

$("reset").onclick=()=>{
 if(workerReady&&!workerError)worker.postMessage({type:"reset",settings:readSettings()});
};

$("camera").onclick=()=>{
 camera.position.set(23,17,29);
 controls.target.set(0,HEIGHT*.43,0);
 controls.update();
};

$("close").onclick=()=>{
 $("panel").classList.add("hidden");
 $("toggle").classList.add("show");
};
$("toggle").onclick=()=>{
 $("panel").classList.remove("hidden");
 $("toggle").classList.remove("show");
};

/* SLIDERS */
function bindSlider(id,label,format){
 const el=$(id);
 const output=$(label);
 const update=()=>{
  output.textContent=format(Number(el.value));
  if(settingIds.includes(id)&&workerReady){
   worker.postMessage({type:"settings",settings:readSettings()});
  }
 };
 el.addEventListener("input",update);
 update();
}
bindSlider("speed","speedV",v=>v.toFixed(1)+"×");
bindSlider("heat","heatV",v=>v+"%");
bindSlider("moist","moistV",v=>v+"%");
bindSlider("wind","windV",v=>v+" m/s");
bindSlider("shear","shearV",v=>v.toFixed(1)+" m/s");
bindSlider("lapse","lapseV",v=>v.toFixed(1)+" °C/km");

/* RESIZE */
window.addEventListener("resize",()=>{
 camera.aspect=window.innerWidth/window.innerHeight;
 camera.updateProjectionMatrix();
 renderer.setSize(window.innerWidth,window.innerHeight);
});

/* RENDER LOOP — physics runs in a separate worker */
function animate(){
 requestAnimationFrame(animate);
 controls.update();
 visuals.update(1/60,model.diagnostics.time,camera);
 renderer.render(scene,camera);
}
refreshStats();
requestAnimationFrame(animate);
