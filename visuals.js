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

 // Mobile GPUs use fewer samples; desktop GPUs get a denser ray integration.
 const isMobile=/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  Math.min(window.innerWidth,window.innerHeight)<700;
 const STEPS=isMobile?56:88;

 const material=new THREE.ShaderMaterial({
  glslVersion:THREE.GLSL3,
  uniforms:{
   densityTex:{value:texture},
   cameraLocal:{value:new THREE.Vector3()},
   boxSize:{value:new THREE.Vector3(WIDTH,HEIGHT,DEPTH)},
   lightDir:{value:new THREE.Vector3(-.5,.8,.4).normalize()},
   time:{value:0}
  },
  vertexShader:`
   out vec3 localPos;
   void main(){
    localPos=position;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
   }
  `,
  fragmentShader:`
   precision highp float;
   precision highp sampler3D;

   uniform sampler3D densityTex;
   uniform vec3 cameraLocal;
   uniform vec3 boxSize;
   uniform vec3 lightDir;
   uniform float time;

   in vec3 localPos;
   out vec4 outColor;

   float hash31(vec3 p){
    p=fract(p*.1031);
    p+=dot(p,p.yzx+33.33);
    return fract((p.x+p.y)*p.z);
   }

   float noise3(vec3 p){
    vec3 i=floor(p);
    vec3 f=fract(p);
    f=f*f*(3.-2.*f);

    float n000=hash31(i);
    float n100=hash31(i+vec3(1,0,0));
    float n010=hash31(i+vec3(0,1,0));
    float n110=hash31(i+vec3(1,1,0));
    float n001=hash31(i+vec3(0,0,1));
    float n101=hash31(i+vec3(1,0,1));
    float n011=hash31(i+vec3(0,1,1));
    float n111=hash31(i+vec3(1,1,1));

    float x00=mix(n000,n100,f.x);
    float x10=mix(n010,n110,f.x);
    float x01=mix(n001,n101,f.x);
    float x11=mix(n011,n111,f.x);
    return mix(mix(x00,x10,f.y),mix(x01,x11,f.y),f.z);
   }

   vec2 intersectBox(vec3 ro,vec3 rd){
    vec3 safeDir=sign(rd)*max(abs(rd),vec3(.00001));
    vec3 inv=1./safeDir;
    vec3 t0=(-boxSize*.5-ro)*inv;
    vec3 t1=(boxSize*.5-ro)*inv;
    vec3 lo=min(t0,t1);
    vec3 hi=max(t0,t1);
    return vec2(max(max(lo.x,lo.y),lo.z),min(min(hi.x,hi.y),hi.z));
   }

   float physicalDensity(vec3 p){
    vec3 uv=p/boxSize+.5;
    if(any(lessThan(uv,vec3(0.)))||any(greaterThan(uv,vec3(1.)))) return 0.;
    return texture(densityTex,uv).r;
   }

   // Detail only erodes and breaks up existing condensate.
   // It can never create cloud where the physical field is empty.
   float cloudDensity(vec3 p,float base){
    if(base<.012) return 0.;
    vec3 q=p*vec3(2.1,2.7,2.1);
    float broad=noise3(q*.72);
    float fine=noise3(q*2.35+13.7);
    float erosion=(1.-(broad*.72+fine*.28))*.055;
    float shaped=max(0.,base-erosion);
    return smoothstep(.018,.31,shaped);
   }

   float sunlight(vec3 p){
    vec3 l=normalize(lightDir);
    float opticalDepth=0.;
    opticalDepth+=physicalDensity(p+l*.18)*.12;
    opticalDepth+=physicalDensity(p+l*.38)*.17;
    opticalDepth+=physicalDensity(p+l*.62)*.21;
    return exp(-opticalDepth*1.35);
   }

   void main(){
    vec3 rd=normalize(localPos-cameraLocal);
    vec2 hit=intersectBox(cameraLocal,rd);
    float start=max(hit.x,0.);
    float finish=hit.y;
    if(finish<=start) discard;

    float distance=finish-start;
    float stepSize=distance/${STEPS}.0;
    // A tiny per-pixel offset hides regular ray-marching bands.
    float jitter=hash31(vec3(gl_FragCoord.xy,fract(time*.013)));
    float t=start+stepSize*jitter;

    vec3 color=vec3(0.);
    float alpha=0.;
    vec3 viewDir=-rd;
    vec3 sunDir=normalize(lightDir);
    float phase=0.82+0.18*pow(max(dot(viewDir,sunDir),0.),2.);

    for(int i=0;i<${STEPS};i++){
     if(t>=finish||alpha>.975) break;
     vec3 p=cameraLocal+rd*t;
     float base=physicalDensity(p);

     // Empty-space skipping is the main mobile performance win.
     if(base>.009){
      float d=cloudDensity(p,base);
      if(d>.012){
       float trans=sunlight(p);
       float height=clamp(p.y/boxSize.y+.5,0.,1.);
       float topLight=smoothstep(.18,.78,height);
       float underside=1.-smoothstep(.12,.48,height);

       vec3 coolShadow=vec3(.66,.75,.84);
       vec3 neutralWhite=vec3(.91,.94,.97);
       vec3 sunWhite=vec3(1.0,.985,.95);
       vec3 cloudColor=mix(coolShadow,neutralWhite,topLight);
       cloudColor=mix(cloudColor,sunWhite,clamp(trans*.48,0.,.48));
       cloudColor*=mix(.91,1.08,trans)*phase;
       cloudColor*=1.-underside*.10;

       float extinction=1.-exp(-d*stepSize*1.55);
       float a=clamp(extinction,0.,.94);
       color+=(1.-alpha)*cloudColor*a;
       alpha+=(1.-alpha)*a;
      }
     }
     t+=stepSize;
    }

    if(alpha<.006) discard;
    outColor=vec4(color,alpha);
   }
  `,
  transparent:true,
  depthWrite:false,
  side:THREE.BackSide
 });

 const volume=new THREE.Mesh(
  new THREE.BoxGeometry(WIDTH,HEIGHT,DEPTH),
  material
 );
 volume.position.y=HEIGHT/2;
 scene.add(volume);

 let updateTimer=0;
 function update(dt,now,camera){
  updateTimer+=dt;
  material.uniforms.time.value=now*.001;

  if(updateTimer>=.1){
   updateTimer=0;
   const qc=model.fields.qc;
   const qi=model.fields.qi;
   let ptr=0;

   for(let z=0;z<NZ;z++){
    for(let y=0;y<NY;y++){
     for(let x=0;x<NX;x++){
      const i=x+NX*(y+NY*z);
      const total=Math.max(0,qc[i])+Math.max(0,qi[i])*.9;
      // Preserve weak cloud edges without turning numerical traces into fog.
      const condensate=Math.max(0,total-.045);
      const density=1-Math.exp(-condensate*1.18);
      data[ptr++]=Math.round(Math.pow(clamp(density,0,1),.76)*255);
     }
    }
   }
   texture.needsUpdate=true;
  }

  volume.updateMatrixWorld(true);
  material.uniforms.cameraLocal.value.copy(
   volume.worldToLocal(camera.position.clone())
  );
 }

 function dispose(){
  scene.remove(volume);
  volume.geometry.dispose();
  material.dispose();
  texture.dispose();
 }

 return {update,dispose};
}
