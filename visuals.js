import * as THREE from "three";
import {NX,NY,NZ,N,WIDTH,HEIGHT,DEPTH} from "./physics.js";

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));

export function createVisuals(scene,model){
 const data=new Uint8Array(N);
 const texture=new THREE.Data3DTexture(data,NX,NY,NZ);
 texture.format=THREE.RedFormat;
 texture.type=THREE.UnsignedByteType;
 texture.minFilter=THREE.LinearFilter;
 texture.magFilter=THREE.LinearFilter;
 texture.wrapS=THREE.ClampToEdgeWrapping;
 texture.wrapT=THREE.ClampToEdgeWrapping;
 texture.wrapR=THREE.ClampToEdgeWrapping;
 texture.unpackAlignment=1;
 texture.generateMipmaps=false;
 texture.needsUpdate=true;

 const mobile=/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)||
  Math.min(window.innerWidth,window.innerHeight)<700;
 const STEPS=mobile?64:112;

 const material=new THREE.ShaderMaterial({
  glslVersion:THREE.GLSL3,
  uniforms:{
   densityTex:{value:texture},
   cameraLocal:{value:new THREE.Vector3()},
   boxSize:{value:new THREE.Vector3(WIDTH,HEIGHT,DEPTH)},
   lightDir:{value:new THREE.Vector3(-.55,.78,.42).normalize()}
  },
  vertexShader:`
   out vec3 localPos;
   void main(){
    localPos=position;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
   }
  `,
  fragmentShader:`
   precision highp float;
   precision highp sampler3D;
   uniform sampler3D densityTex;
   uniform vec3 cameraLocal;
   uniform vec3 boxSize;
   uniform vec3 lightDir;
   in vec3 localPos;
   out vec4 outColor;

   vec2 boxHit(vec3 ro,vec3 rd){
    vec3 inv=1.0/sign(rd)*1.0/max(abs(rd),vec3(0.00001));
    vec3 a=(-boxSize*.5-ro)*inv;
    vec3 b=( boxSize*.5-ro)*inv;
    vec3 lo=min(a,b),hi=max(a,b);
    return vec2(max(max(lo.x,lo.y),lo.z),min(min(hi.x,hi.y),hi.z));
   }

   float densityAt(vec3 p){
    vec3 uv=p/boxSize+.5;
    if(any(lessThan(uv,vec3(0.0)))||any(greaterThan(uv,vec3(1.0))))return 0.0;
    return texture(densityTex,uv).r;
   }

   float lightTransmittance(vec3 p,vec3 l){
    float optical=0.0;
    optical+=densityAt(p+l*.16)*.22;
    optical+=densityAt(p+l*.32)*.19;
    optical+=densityAt(p+l*.48)*.16;
    optical+=densityAt(p+l*.64)*.13;
    return exp(-optical*1.7);
   }

   void main(){
    vec3 rd=normalize(localPos-cameraLocal);
    vec2 hit=boxHit(cameraLocal,rd);
    float t=max(hit.x,0.0);
    float endT=hit.y;
    if(endT<=t)discard;

    float stepLen=(endT-t)/${STEPS}.0;
    vec3 light=normalize(lightDir);
    vec3 view=-rd;
    float phase=.88+.12*pow(max(dot(view,light),0.0),2.0);
    float alpha=0.0;
    vec3 accum=vec3(0.0);

    for(int i=0;i<${STEPS};i++){
     if(t>=endT||alpha>.985)break;
     vec3 p=cameraLocal+rd*t;
     float raw=densityAt(p);

     // The density field is the sole source of cloud shape.
     // No procedural noise is allowed to create additional cloud.
     if(raw>.012){
      float d=smoothstep(.012,.42,raw);
      if(d>.004){
       float sunT=lightTransmittance(p,light);
       float h=clamp(p.y/boxSize.y+.5,0.0,1.0);
       float top= smoothstep(.22,.82,h);
       float bottom=1.0-smoothstep(.08,.42,h);

       vec3 shadow=vec3(.69,.77,.84);
       vec3 cloudWhite=vec3(.94,.965,.985);
       vec3 litWhite=vec3(1.0,.995,.975);
       vec3 c=mix(shadow,cloudWhite,top*.88+.12);
       c=mix(c,litWhite,clamp(sunT*.72,0.0,.72));
       c*=phase*(.92+.08*sunT);
       c*=1.0-.08*bottom;

       float extinction=1.0-exp(-d*stepLen*2.35);
       float a=clamp(extinction,0.0,.88);
       accum+=(1.0-alpha)*c*a;
       alpha+=(1.0-alpha)*a;
      }
     }
     t+=stepLen;
    }

    if(alpha<.004)discard;
    outColor=vec4(accum,alpha);
   }
  `,
  transparent:true,
  depthWrite:false,
  side:THREE.BackSide
 });

 const volume=new THREE.Mesh(new THREE.BoxGeometry(WIDTH,HEIGHT,DEPTH),material);
 volume.position.y=HEIGHT*.5;
 scene.add(volume);

 let updateTimer=0;
 function update(dt,now,camera){
  updateTimer+=dt;
  if(updateTimer>=.08){
   updateTimer=0;
   const qc=model.fields.qc,qi=model.fields.qi;
   let ptr=0;
   for(let z=0;z<NZ;z++){
    for(let y=0;y<NY;y++){
     for(let x=0;x<NX;x++){
      const i=x+NX*(y+NY*z);
      const condensate=Math.max(0,qc[i])+Math.max(0,qi[i])*.92;
      // Map realistic small mixing ratios into the visible 8-bit volume range.
      const normalized=clamp((condensate-.008)/.20,0,1);
      data[ptr++]=Math.round(Math.pow(normalized,.72)*255);
     }
    }
   }
   texture.needsUpdate=true;
  }
  volume.updateMatrixWorld(true);
  material.uniforms.cameraLocal.value.copy(volume.worldToLocal(camera.position.clone()));
 }

 function dispose(){
  scene.remove(volume);
  volume.geometry.dispose();
  material.dispose();
  texture.dispose();
 }
 return {update,dispose};
}
