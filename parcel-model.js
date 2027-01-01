import {NX,NY,NZ,N,DX,DY,DZ,WIDTH,HEIGHT,DEPTH,envTemp,pressureAt,qsat} from "./physics.js";

const G=9.81;
const CP=1004;
const LV=2.5e6;
const LF=3.34e5;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const wrap=(v,n)=>((v%n)+n)%n;

const PARCELS_X=64;
const PARCELS_Z=64;
const PARCEL_COUNT=PARCELS_X*PARCELS_Z;
const GRID_INDEX=(x,y,z)=>x+NX*(y+NY*z);

function smoothNoise(x,z){
 const broad=Math.sin(x*.19+z*.13)*Math.cos(z*.17-x*.09);
 const medium=Math.sin(x*.43-z*.37+1.7)*Math.cos(z*.31+x*.23);
 const fine=Math.sin(x*.91+z*.77+2.4)*Math.cos(z*.83-x*.69);
 return .58*broad+.29*medium+.13*fine;
}

export function createParcelModel(settings){
 const fields={
  qc:new Float32Array(N),
  qi:new Float32Array(N)
 };

 const diagnostics={
  updraft:0,downdraft:0,cloud:0,ice:0,temp:0,time:0,
  maxVorticity:0,cloudTop:0,maxDivergenceBefore:0,
  maxDivergenceAfter:0,pressureResidual:0,
  parcels:PARCEL_COUNT,cloudyParcels:0,cloudFraction:0
 };

 const parcels={
  x:new Float32Array(PARCEL_COUNT),
  y:new Float32Array(PARCEL_COUNT),
  z:new Float32Array(PARCEL_COUNT),
  u:new Float32Array(PARCEL_COUNT),
  v:new Float32Array(PARCEL_COUNT),
  w:new Float32Array(PARCEL_COUNT),
  temp:new Float32Array(PARCEL_COUNT),
  qv:new Float32Array(PARCEL_COUNT),
  qc:new Float32Array(PARCEL_COUNT),
  qi:new Float32Array(PARCEL_COUNT),
  age:new Float32Array(PARCEL_COUNT)
 };

 const weights=new Float32Array(N);
 const liquidMass=new Float32Array(N);
 const iceMass=new Float32Array(N);

 function environment(y){
  const h=clamp(y,0,HEIGHT*1000);
  const lapse=Number(settings.lapse?.()??8.5);
  const T=envTemp(h,lapse);
  const p=pressureAt(h);
  return {T,p,q:qsat(T,p)*clamp(Number(settings.moist())/100,0,1.15)};
 }

 function initialize(){
  fields.qc.fill(0);
  fields.qi.fill(0);
  for(const key of Object.keys(parcels))parcels[key].fill(0);

  const wind=Number(settings.wind());
  for(let iz=0;iz<PARCELS_Z;iz++){
   for(let ix=0;ix<PARCELS_X;ix++){
    const i=ix+PARCELS_X*iz;
    const gx=(ix+.5)*NX/PARCELS_X;
    const gz=(iz+.5)*NZ/PARCELS_Z;
    const jitterX=(Math.sin(i*12.9898)*.5)*.24;
    const jitterZ=(Math.sin(i*78.233+4.1)*.5)*.24;
    const x=wrap(gx+jitterX,NX);
    const z=wrap(gz+jitterZ,NZ);
    const y=100+(i%7)*7;
    const env=environment(y);
    const anomaly=smoothNoise(x*.5,z*.5)*.035;
    parcels.x[i]=x;
    parcels.y[i]=y;
    parcels.z[i]=z;
    parcels.u[i]=wind;
    parcels.v[i]=0;
    parcels.w[i]=0;
    parcels.temp[i]=env.T+anomaly;
    parcels.qv[i]=qsat(parcels.temp[i],env.p)*clamp(Number(settings.moist())/100,0,1.15);
    parcels.qc[i]=0;
    parcels.qi[i]=0;
    parcels.age[i]=0;
   }
  }
  diagnostics.updraft=0;
  diagnostics.downdraft=0;
  diagnostics.cloud=0;
  diagnostics.ice=0;
  diagnostics.temp=0;
  diagnostics.time=0;
  diagnostics.maxVorticity=0;
  diagnostics.cloudTop=0;
  diagnostics.maxDivergenceBefore=0;
  diagnostics.maxDivergenceAfter=0;
  diagnostics.pressureResidual=0;
  diagnostics.cloudyParcels=0;
  diagnostics.cloudFraction=0;
  depositCondensate();
 }

 function respawn(i){
  const x=parcels.x[i],z=parcels.z[i];
  const y=65+(i%5)*8;
  const env=environment(y);
  parcels.y[i]=y;
  parcels.w[i]=0;
  parcels.temp[i]=env.T+smoothNoise(x*.5,z*.5)*.025;
  parcels.qv[i]=qsat(parcels.temp[i],env.p)*clamp(Number(settings.moist())/100,0,1.15);
  parcels.qc[i]=0;
  parcels.qi[i]=0;
  parcels.age[i]=0;
 }

 function step(dt=.35){
  const heat=clamp(Number(settings.heat())/100,0,1.5);
  const humidity=clamp(Number(settings.moist())/100,0,1.15);
  const wind=Number(settings.wind());
  const shear=Number(settings.shear());
  const lapse=Number(settings.lapse?.()??8.5);
  let maxUp=0,minDown=0,maxCloud=0,maxIce=0,maxTemp=-100;
  let cloudy=0,cloudTop=0;

  for(let i=0;i<PARCEL_COUNT;i++){
   let x=parcels.x[i],y=parcels.y[i],z=parcels.z[i];
   let u=parcels.u[i],v=parcels.v[i],w=parcels.w[i];
   let T=parcels.temp[i],qv=parcels.qv[i],qc=parcels.qc[i],qi=parcels.qi[i];
   const h=Math.max(0,y);
   const envT=envTemp(h,lapse);
   const p=pressureAt(h);
   const envQ=qsat(envT,p)*humidity;
   const envVirtual=envT*(1+.61*envQ/1000);
   const virtual=T*(1+.61*qv/1000-(qc+qi)/1000);
   const buoyancy=G*(virtual-envVirtual)/Math.max(envVirtual,1);

   // Correlated surface-flux variability is a forcing field, not a cloud template.
   const surface=smoothNoise(x*.5,z*.5);
   const surfaceLayer=Math.exp(-Math.max(0,y)/450);
   const positiveFlux=Math.pow(Math.max(0,surface),3);
   const heatTendency=heat*(.00004+.020*positiveFlux)*surfaceLayer;
   T+=heatTendency*dt;

   // Entrainment relaxes parcel properties toward the surrounding environment.
   const entrainment=(.00050+.00035*Math.abs(w))*dt;
   T+=(envT-T)*entrainment;
   qv+=(envQ-qv)*entrainment;
   const targetU=wind+shear*h/(HEIGHT*1000);
   u+=(targetU-u)*Math.min(.08*dt,.12);
   v+=(0-v)*Math.min(.025*dt,.08);

   w+=buoyancy*dt;
   w*=Math.exp(-.0028*dt);
   w=clamp(w,-18,32);
   T-=.0098*w*dt;

   // Moisture exchange is confined to the lowest part of the boundary layer.
   if(y<650){
    qv+=humidity*.00055*positiveFlux*Math.exp(-y/260)*dt;
   }

   const saturation=qsat(T,p);
   const excess=qv-saturation;
   if(excess>0){
    const cond=Math.min(excess,excess*(1-Math.exp(-dt/5.5)));
    qv-=cond;
    qc+=cond;
    T+=cond*LV/(CP*1000);
   }else if(qc>0){
    const evap=Math.min(qc,Math.min(-excess,qc*(1-Math.exp(-dt/24))));
    qc-=evap;
    qv+=evap;
    T-=evap*LV/(CP*1000);
   }

   if(T<268.15&&qc>0){
    const freeze=Math.min(qc,qc*(1-Math.exp(-dt/18)));
    qc-=freeze;qi+=freeze;
    T+=freeze*LF/(CP*1000);
   }else if(T>273.15&&qi>0){
    const melt=Math.min(qi,qi*(1-Math.exp(-dt/45)));
    qi-=melt;qc+=melt;
    T-=melt*LF/(CP*1000);
   }

   // Condensate falls relative to the air; this is a simple bulk sedimentation term.
   const fall=Math.min(qc+qi,(qc+qi)*dt*.0007);
   if(qc+qi>0){
    const liquidShare=qc/(qc+qi);
    qc-=fall*liquidShare;
    qi-=fall*(1-liquidShare);
   }

   x=wrap(x+u*dt/(DX),NX);
   z=wrap(z+v*dt/(DZ),NZ);
   y+=w*dt;

   if(y<35){y=35;w=Math.max(0,w)*.25;}
   if(y>(NY-1.25)*DY||!Number.isFinite(y)||!Number.isFinite(T)||!Number.isFinite(qv)){
    parcels.x[i]=x;parcels.z[i]=z;
    respawn(i);
    continue;
   }

   parcels.x[i]=x;parcels.y[i]=y;parcels.z[i]=z;
   parcels.u[i]=u;parcels.v[i]=v;parcels.w[i]=w;
   parcels.temp[i]=clamp(T,180,330);
   parcels.qv[i]=clamp(qv,0,40);
   parcels.qc[i]=clamp(qc,0,20);
   parcels.qi[i]=clamp(qi,0,20);
   parcels.age[i]+=dt;

   maxUp=Math.max(maxUp,w);
   minDown=Math.min(minDown,w);
   maxCloud=Math.max(maxCloud,qc);
   maxIce=Math.max(maxIce,qi);
   maxTemp=Math.max(maxTemp,T-273.15);
   if(qc+qi>.035){
    cloudy++;
    cloudTop=Math.max(cloudTop,y);
   }
  }

  depositCondensate();
  diagnostics.updraft=maxUp;
  diagnostics.downdraft=minDown;
  diagnostics.cloud=maxCloud;
  diagnostics.ice=maxIce;
  diagnostics.temp=maxTemp;
  diagnostics.cloudTop=cloudTop;
  diagnostics.cloudyParcels=cloudy;
  diagnostics.cloudFraction=cloudy/PARCEL_COUNT;
  diagnostics.time+=dt;
 }

 function depositCondensate(){
  weights.fill(0);
  liquidMass.fill(0);
  iceMass.fill(0);
  fields.qc.fill(0);
  fields.qi.fill(0);

  for(let i=0;i<PARCEL_COUNT;i++){
   const total=parcels.qc[i]+parcels.qi[i];
   if(total<.008)continue;
   const gx=parcels.x[i];
   const gy=clamp(parcels.y[i]/DY,0,NY-1.001);
   const gz=parcels.z[i];
   const x0=Math.floor(gx),y0=Math.floor(gy),z0=Math.floor(gz);

   // A compact Gaussian deposition kernel spreads each parcel over
   // nearby cell centres. This removes the cubic one-parcel/one-voxel
   // appearance without inventing cloud geometry.
   for(let dz=-1;dz<=1;dz++){
    for(let dy=-1;dy<=1;dy++){
     for(let dx=-1;dx<=1;dx++){
      const rawX=x0+dx,rawY=y0+dy,rawZ=z0+dz;
      const y=clamp(rawY,0,NY-1);
      const x=wrap(rawX,NX),z=wrap(rawZ,NZ);
      const rx=rawX+.5-gx;
      const ry=rawY+.5-gy;
      const rz=rawZ+.5-gz;
      const r2=rx*rx+ry*ry+rz*rz;
      const weight=Math.exp(-r2/(.72*.72));
      const cell=GRID_INDEX(x,y,z);
      weights[cell]+=weight;
      liquidMass[cell]+=parcels.qc[i]*weight;
      iceMass[cell]+=parcels.qi[i]*weight;
     }
    }
   }
  }

  for(let i=0;i<N;i++){
   const inv=weights[i]>1e-8?1/weights[i]:0;
   fields.qc[i]=liquidMass[i]*inv;
   fields.qi[i]=iceMass[i]*inv;
  }
 }

 initialize();
 return {fields,diagnostics,initialize,step,index:GRID_INDEX,parcels};
}
