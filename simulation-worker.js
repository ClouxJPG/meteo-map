import {createParcelModel} from "./parcel-model.js";

let model=null;
let running=false;
let timer=null;
let settings={heat:65,moist:85,wind:12,shear:15,lapse:8.5};

function makeSettings(){
 return {
  heat:()=>settings.heat,
  moist:()=>settings.moist,
  wind:()=>settings.wind,
  shear:()=>settings.shear,
  lapse:()=>settings.lapse
 };
}

function publish(){
 if(!model)return;
 const qc=model.fields.qc.slice();
 const qi=model.fields.qi.slice();
 self.postMessage({
  type:"state",
  qc,
  qi,
  diagnostics:{...model.diagnostics}
},[qc.buffer,qi.buffer]);
}

function stopTimer(){
 if(timer!==null){
  clearTimeout(timer);
  timer=null;
 }
}

function schedule(){
 stopTimer();
 if(!running)return;
 const speed=Math.max(.2,Math.min(4,Number(settings.speed)||1));
 timer=setTimeout(runOneStep,Math.max(20,140/speed));
}

function runOneStep(){
 timer=null;
 if(!running||!model)return;
 try{
  model.step(.35);
  publish();
  schedule();
 }catch(error){
  running=false;
  self.postMessage({type:"error",message:error?.stack||String(error)});
 }
}

function reset(){
 if(!model)return;
 const resume=running;
 running=false;
 stopTimer();
 model.initialize();
 publish();
 running=resume;
 if(running)schedule();
}

self.onmessage=event=>{
 const message=event.data||{};
 try{
  if(message.type==="init"){
   settings={...settings,...message.settings};
   model=createParcelModel(makeSettings());
   publish();
   self.postMessage({type:"ready"});
  }else if(message.type==="settings"){
   settings={...settings,...message.settings};
  }else if(message.type==="start"){
   if(!model)return;
   running=true;
   schedule();
  }else if(message.type==="stop"){
   running=false;
   stopTimer();
  }else if(message.type==="step"){
   if(!model||running)return;
   model.step(.35);
   publish();
  }else if(message.type==="reset"){
   settings={...settings,...message.settings};
   reset();
  }
 }catch(error){
  running=false;
  stopTimer();
  self.postMessage({type:"error",message:error?.stack||String(error)});
 }
};
