// Photographic Toybox Miniature Diorama v3 Depth Backdrops across all 32 levels:
// Matches all 8 reference photos:
//  - Photo 1 (Overworld): warm sunlit sage-meadow hills (grass_felt PBR), forked trees, striped eye-hills, cotton clouds
//  - Photo 2 (Underwater): animated underside ocean surface ceiling, god-rays, layered reef cliffs, multi-species coral gardens & 3D kelp
//  - Photo 3 (Snow Night): photorealistic cratered full moon, starry indigo sky, snow-capped striped eye-hills & 4-tier pines
//  - Photo 4 (Underground): organic sculpted limestone cavern arches (cavern_rock PBR), amethyst & cyan quartz clusters, golden sun shafts
//  - Photo 5 (Snow Day) & Photo 6 (Frosty Treetops): sparkling alpine valley, distant glowing treetop lanterns & misty rose-gold horizon
//  - Photo 7 (Ocean Bridge): dual-octave wind-rippled emerald-turquoise sea, brick-arch bridge piers, lighthouse islands & sailboats
//  - Photo 8 (Volcanic Castle): cool charcoal-slate Gothic cathedral hall, blazing white-hot molten lava river, basalt banks & clerestory shafts
import * as THREE from 'three';
import type {Kit} from './kit.js';
import {applyCloudShader,applyVelvetMicroShader,applyWindSway,toyHillGeometry} from './scenery.js';
import {toyUniforms,isOceanBridgeLevel,isHighAltitudeLevel} from './toy-uniforms.js';
import {getToyExtraTex,getToyPbrSet} from './toy-materials.js';
import {buildW1DioramaBackdrop,buildW2DioramaBackdrop} from './diorama-poc.js';

const rand=(seed:number)=>()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
const PH_TEX_BASE=import.meta.env.BASE_URL+'assets3d/ph/tex/';
const wallTexLoader=new THREE.TextureLoader();
const wallTexCache=new Map<string,THREE.Texture>();
function getWallTex(file:string,srgb:boolean,rx:number,ry:number):THREE.Texture{
 const key=`${file}@${rx}x${ry}`;
 let t=wallTexCache.get(key);
 if(t)return t;
 const baseKey=`${file}@1x1`;
 let src=wallTexCache.get(baseKey);
 if(!src){
  src=wallTexLoader.load(PH_TEX_BASE+file);
  src.wrapS=src.wrapT=THREE.RepeatWrapping;
  src.colorSpace=srgb?THREE.SRGBColorSpace:THREE.NoColorSpace;
  src.anisotropy=8;src.userData.sharedTex=true;
  wallTexCache.set(baseKey,src);
 }
 t=src.clone();t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(rx,ry);t.needsUpdate=true;t.userData.sharedTex=true;
 wallTexCache.set(key,t);
 return t;
}

function ridgeHeight(x:number,z:number,amp:number,seed:number){
 return amp*(0.52*Math.sin(x*0.095+seed)+0.31*Math.sin(x*0.23+seed*2.1+z*0.16)+0.17*Math.sin(x*0.49+seed*4.7-z*0.32))+amp*0.18*Math.sin(z*0.24+x*0.04);
}

/** Helper: create InstancedMeshes for all parts of a Blender Kit model (marks geometries shared so disposeGroup preserves them). */
function instanceKit(kit:Kit|undefined,name:string,mats:THREE.Matrix4[],onMat?:(m:THREE.MeshStandardMaterial)=>void,colors?:THREE.Color[],castShadow=true):THREE.Group{
 const g=new THREE.Group(),parts=kit?.parts(name);
 if(!parts?.length||!mats.length)return g;
 const tmp=new THREE.Matrix4();
 for(const p of parts){
  p.geometry.userData.sharedKit=true;
  const mat=(p.material as THREE.MeshStandardMaterial).clone();
  onMat?.(mat);
  const im=new THREE.InstancedMesh(p.geometry,mat,mats.length);
  for(let i=0;i<mats.length;i++){
   im.setMatrixAt(i,tmp.multiplyMatrices(mats[i],p.matrix));
   if(colors&&colors[i])im.setColorAt(i,colors[i]);
  }
  im.castShadow=castShadow;im.receiveShadow=true;im.computeBoundingSphere();
  g.add(im);
 }
 return g;
}

/** Smooth tactile PBR normal-mapped Toybox rolling hills (real grass_felt / snow_sparkle / reef_sand PBR maps!). */
function terrain(x0:number,x1:number,zFront:number,zBack:number,y0:number,amp:number,lo:number,hi:number,seed:number,step=1.5,flat=4,sheen=0xdef2b2,mode:'grass'|'snow'|'sand'='grass'){
 const nx=Math.ceil((x1-x0)/step),nz=Math.max(4,Math.ceil((zFront-zBack)/step));
 const geo=new THREE.PlaneGeometry(x1-x0,zFront-zBack,nx,nz);
 geo.rotateX(-Math.PI/2);geo.translate((x0+x1)/2,0,(zFront+zBack)/2);
 const pos=geo.attributes.position,col=new Float32Array(pos.count*3),cl=new THREE.Color(lo),ch=new THREE.Color(hi),c=new THREE.Color();
 for(let i=0;i<pos.count;i++){
  const x=pos.getX(i),z=pos.getZ(i),edge=Math.min(1,Math.max(0,(zFront-z-flat)/9));
  const h=Math.max(0,ridgeHeight(x,z,amp,seed)+amp*0.62)*edge;
  pos.setY(i,y0+h);
  c.copy(cl).lerp(ch,Math.min(1,h/(amp*1.55)));
  col.set([c.r,c.g,c.b],i*3);
 }
 geo.setAttribute('color',new THREE.BufferAttribute(col,3));geo.computeVertexNormals();
 const repX=Math.max(4,Math.round((x1-x0)/9)),repZ=Math.max(2,Math.round((zFront-zBack)/9));
 const pbr=getToyPbrSet(mode==='snow'?'snow_sparkle':mode==='sand'?'reef_sand':'grass_felt',repX,repZ);
 const norScale=mode==='snow'?0.46:mode==='sand'?0.65:0.72;
 const mat=new THREE.MeshStandardMaterial({
  vertexColors:true,
  roughness:mode==='snow'?0.68:0.90,
  metalness:0,
  normalMap:pbr?.normal,
  normalScale:new THREE.Vector2(norScale,norScale),
  roughnessMap:pbr?.rough,
 });
 if(mode==='sand')injectBackdropCaustics(mat);
 else applyVelvetMicroShader(mat,sheen,0.14,4.5);
 const m=new THREE.Mesh(geo,mat);m.receiveShadow=true;return m;
}

function injectBackdropCaustics(mat:THREE.MeshStandardMaterial){
 mat.onBeforeCompile=sh=>{
  sh.uniforms.uToyTime=toyUniforms.uToyTime;
  sh.vertexShader=sh.vertexShader
   .replace('#include <common>','#include <common>\nvarying vec3 vCaustW;')
   .replace('#include <begin_vertex>','#include <begin_vertex>\nvCaustW=(modelMatrix*vec4(transformed,1.0)).xyz;');
  sh.fragmentShader=sh.fragmentShader
   .replace('#include <common>',`#include <common>
   uniform float uToyTime;varying vec3 vCaustW;
   float toyCaust(vec2 p,float t){
    vec2 a=p*1.45+vec2(t*0.5,-t*0.3);
    vec2 b=p*2.25+vec2(-t*0.4,t*0.45);
    float w1=abs(sin(a.x+sin(a.y+t*0.65))*cos(a.y+cos(a.x-t*0.55)));
    float w2=abs(sin(b.x-cos(b.y-t*0.48))*cos(b.y+sin(b.x+t*0.72)));
    return clamp(pow(1.0-clamp(w1,0.0,1.0),5.0)*0.6+pow(1.0-clamp(w2,0.0,1.0),5.0)*0.5,0.0,1.0);
   }`)
   .replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
   float cw=toyCaust(vCaustW.xz*0.65+vec2(uToyTime*0.06,uToyTime*0.04),uToyTime*0.45);
   totalEmissiveRadiance+=vec3(0.32,0.88,1.0)*cw*0.66;`);
 };
 mat.customProgramCacheKey=()=>'toy-seabed-caustics-v3';
}

function toyBackdropTrees(kit:Kit|undefined,x0:number,x1:number,zFront:number,zBack:number,y0:number,amp:number,seed:number,count:number,theme:string,snow:boolean){
 const r=rand(seed),isSnow=snow||theme==='snow'||theme==='snowTwilight';
 const mats:THREE.Matrix4[]=[],q=new THREE.Quaternion(),e=new THREE.Euler(),s=new THREE.Vector3(),p=new THREE.Vector3();
 for(let i=0;i<count;i++){
  const x=x0+r()*(x1-x0),z=zBack+r()*(zFront-zBack-2);
  const edge=Math.min(1,Math.max(0,(-1-z-4)/9));
  const y=y0+Math.max(0,ridgeHeight(x,z,amp,1.3)+amp*0.62)*edge-0.18;
  const k=0.82+r()*0.82;
  mats.push(new THREE.Matrix4().compose(p.set(x,y,z),q.setFromEuler(e.set(0,r()*6.28,0)),s.set(k,k*(0.92+r()*0.18),k)));
 }
 return instanceKit(kit,isSnow?'tb_tree_pine_snow':'tb_tree_round',mats,m=>{
  if(m.name==='M_Foliage'){
   if(theme==='night')m.color.setHex(0x528896);
   else if(theme==='dusk')m.color.setHex(0xb4c884);
   applyWindSway(m,0.042,1.7,true);
  }else if(m.name==='M_PineNeedles'||m.name==='M_PineSnow'){
   if(theme==='night'&&m.name==='M_PineNeedles')m.color.setHex(0x62849a);
   applyWindSway(m,0.028,1.45,false);
  }
 });
}

function toyBackdropBushes(kit:Kit|undefined,x0:number,x1:number,y0:number,amp:number,seed:number,count:number,theme:string,snow:boolean){
 const r=rand(seed),isSnow=snow||theme==='snow'||theme==='snowTwilight';
 const mats:THREE.Matrix4[]=[],q=new THREE.Quaternion(),e=new THREE.Euler(),s=new THREE.Vector3(),p=new THREE.Vector3();
 for(let i=0;i<count;i++){
  const x=x0+r()*(x1-x0),z=-3.5-r()*18;
  const edge=Math.min(1,Math.max(0,(-1-z-4)/9));
  const y=y0+Math.max(0,ridgeHeight(x,z,amp,1.3)+amp*0.62)*edge-0.14;
  const k=0.62+r()*0.62;
  mats.push(new THREE.Matrix4().compose(p.set(x,y,z),q.setFromEuler(e.set(0,r()*6.28,0)),s.set(k*1.05,k,k)));
 }
 return instanceKit(kit,isSnow?'tb_bush_snow':'tb_bush',mats,m=>{
  if(!isSnow&&theme==='night')m.color.setHex(0x528894);
  else if(!isSnow&&theme==='dusk')m.color.setHex(0xa8be7a);
  applyWindSway(m,0.028,2.0,!isSnow);
 });
}

function distantEyeHills(x0:number,x1:number,y0:number,amp:number,theme:string,snow:boolean,seed:number){
 void amp;
 const g=new THREE.Group(),r=rand(seed);
 const isSnow=snow||theme==='snow'||theme==='snowTwilight';
 const pal=isSnow
  ?{lo:theme==='night'?0x4c6890:0x8eb4d4,hi:theme==='night'?0x84a4cc:0xcce2f2,stripe:theme==='night'?0x6886b2:0xb2d2ea,eye:0x1b2b44,sheen:0xe4f4ff,snowCap:true}
  :theme==='night'?{lo:0x1e4456,hi:0x3c7280,stripe:0x2d5d6b,eye:0x0a1c28,sheen:0x66b8d8,snowCap:false}
  :theme==='dusk'?{lo:0x3c6236,hi:0x749848,stripe:0x5a7e3e,eye:0x152a16,sheen:0xffcc88,snowCap:false}
  :{lo:0x528246,hi:0x8cb86a,stripe:0x72a256,eye:0x1f361c,sheen:0xdef2b2,snowCap:false};
 const unitGeo=toyHillGeometry(1,1,0.6,pal);
 const pbr=getToyPbrSet(isSnow?'snow_sparkle':'grass_felt',4,4);
 const hillMat=applyVelvetMicroShader(new THREE.MeshStandardMaterial({
  vertexColors:true,roughness:isSnow?0.70:0.88,
  normalMap:pbr?.normal,normalScale:new THREE.Vector2(isSnow?0.42:0.58,isSnow?0.42:0.58),
  roughnessMap:pbr?.rough,
 }),pal.sheen,0.14,5.0);
 const eyeMat=new THREE.MeshPhysicalMaterial({color:pal.eye,roughness:0.22,clearcoat:0.9});
 const eyeGeo=new THREE.SphereGeometry(1,12,10);

 const hills:{x:number;y:number;z:number;w:number;h:number}[]=[];
 for(let x=x0+4;x<x1-4;x+=12+r()*12){
  const z=-14-r()*24,w=5.5+r()*5.0,h=6.8+r()*6.5;
  hills.push({x,y:y0-2.6,z,w,h});
 }
 const hMesh=new THREE.InstancedMesh(unitGeo,hillMat,hills.length);
 const eMesh=new THREE.InstancedMesh(eyeGeo,eyeMat,hills.length*2);
 const m=new THREE.Matrix4(),q=new THREE.Quaternion(),s=new THREE.Vector3(),p=new THREE.Vector3();
 hills.forEach(({x,y,z,w,h},i)=>{
  hMesh.setMatrixAt(i,m.compose(p.set(x,y,z),q,s.set(w,h,w)));
  for(let k=0;k<2;k++){
   const dx=(k===0?-0.145:0.145)*w,ey=y+h*0.56,ez=z+w*0.54;
   eMesh.setMatrixAt(i*2+k,m.compose(p.set(x+dx,ey,ez),q,s.set(w*0.044,h*0.115,0.12)));
  }
 });
 hMesh.receiveShadow=true;hMesh.computeBoundingSphere();eMesh.computeBoundingSphere();
 g.add(hMesh,eMesh);
 return g;
}

function meadowFlowers(x0:number,x1:number,y0:number,amp:number,seed:number){
 const r=rand(seed),n=Math.min(680,Math.round((x1-x0)*2.5));
 const geo=new THREE.SphereGeometry(0.10,8,6);geo.scale(1,0.52,1);
 const mat=new THREE.MeshStandardMaterial({color:0xffffff,roughness:0.55,emissive:0xffffff,emissiveIntensity:0.08});
 const im=new THREE.InstancedMesh(geo,mat,n);
 const cols=[0xffeb68,0xff747e,0xffffff,0x82ceff,0xffb45a];
 const m=new THREE.Matrix4(),c=new THREE.Color();
 for(let i=0;i<n;i++){
  const x=x0+r()*(x1-x0),z=-2.2-r()*r()*16;
  const edge=Math.min(1,Math.max(0,(-1-z-4)/9));
  const y=y0+Math.max(0,ridgeHeight(x,z,amp,1.3)+amp*0.62)*edge+0.05;
  const sc=0.72+r()*0.80;
  im.setMatrixAt(i,m.makeScale(sc,sc,sc).setPosition(x,y,z));
  im.setColorAt(i,c.setHex(cols[Math.floor(r()*cols.length)]));
 }
 im.computeBoundingSphere();return im;
}

function skyPuffClouds(kit:Kit|undefined,x0:number,x1:number,theme:string,seed:number){
 const r=rand(seed),mats:THREE.Matrix4[]=[];
 const q=new THREE.Quaternion(),e=new THREE.Euler(),s=new THREE.Vector3(),p=new THREE.Vector3();
 for(let x=x0;x<x1;x+=15+r()*13){
  const z=-20-r()*44,cy=10.2+r()*7.0+(z<-38?2.5:0),k=1.6+r()*1.7;
  mats.push(new THREE.Matrix4().compose(p.set(x,cy,z),q.setFromEuler(e.set(0,(r()-0.5)*0.4,0)),s.set(k*1.08,k*1.02,k*0.92)));
 }
 return instanceKit(kit,'tb_cloud',mats,m=>applyCloudShader(m,theme),undefined,false);
}

/** Photorealistic cratered full moon disc + luminous moonlight halo across the starry night sky (Photo 3!). */
function nightFullMoons(x0:number,x1:number):THREE.Group{
 const g=new THREE.Group();
 const moonTex=getToyExtraTex('moon_full');
 const haloC=document.createElement('canvas');haloC.width=128;haloC.height=128;
 const hx=haloC.getContext('2d')!,hg=hx.createRadialGradient(64,64,14,64,64,64);
 hg.addColorStop(0,'rgba(220,235,255,0.60)');hg.addColorStop(0.45,'rgba(170,200,255,0.22)');hg.addColorStop(1,'rgba(120,160,255,0)');
 hx.fillStyle=hg;hx.fillRect(0,0,128,128);
 const haloMat=new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(haloC),transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,fog:false});
 const moonMat=new THREE.MeshBasicMaterial({map:moonTex,color:0xffffff,transparent:true,depthWrite:false,fog:false});
 // Repeat gently far back along long night levels so the full cratered moon sits cleanly below the HUD bar (Photo 3!)
 for(let x=x0+47;x<x1;x+=85){
  const halo=new THREE.Mesh(new THREE.PlaneGeometry(18,18),haloMat);
  halo.position.set(x,20.2,-118);g.add(halo);
  const disc=new THREE.Mesh(new THREE.PlaneGeometry(7.2,7.2),moonMat);
  disc.position.set(x,20.2,-117);g.add(disc);
 }
 return g;
}

function mountains(x0:number,x1:number,z:number,y0:number,height:number,color:number,seed:number){
 const r=rand(seed),shape=new THREE.Shape();shape.moveTo(x0,y0-6);let x=x0;
 while(x<x1){
  const w=26+r()*36,h=height*(0.45+r()*0.55);
  for(let k=1;k<=16;k++){
   const t=k/16;
   const profile=Math.pow(Math.sin(t*Math.PI),1.45)*(0.94+0.06*Math.sin(t*Math.PI*3+x*0.1));
   shape.lineTo(x+w*t,y0+h*profile);
  }
  x+=w;
 }
 shape.lineTo(x1,y0-6);shape.lineTo(x0,y0-6);
 const geo=new THREE.ExtrudeGeometry(shape,{depth:3.5,bevelEnabled:true,bevelThickness:2.2,bevelSize:2.2,bevelSegments:3,curveSegments:8});
 geo.translate(0,0,z);
 return new THREE.Mesh(geo,new THREE.MeshStandardMaterial({color,roughness:0.96}));
}

/** Photo 7 (2-3, 7-3): Photorealistic wind-rippled turquoise ocean, brick-arch bridge piers, lighthouse islands, sailboats & cumulus horizon! */
function oceanBridgeBackdrop(kit:Kit|undefined,x0:number,x1:number,theme:string){
 const g=new THREE.Group(),r=rand(73);
 const w=x1-x0+180,d=210;
 const geo=new THREE.PlaneGeometry(w,d,Math.min(180,Math.ceil(w/2.2)),52);
 geo.rotateX(-Math.PI/2);geo.translate((x0+x1)/2,0.55,-d/2+4);
 const waterNor=getToyExtraTex('ocean_water_normal',Math.round(w/10),Math.round(d/10));
 const seaMat=new THREE.MeshPhysicalMaterial({
  color:0x0f7c9e,roughness:0.14,metalness:0.06,clearcoat:1.0,clearcoatRoughness:0.06,envMapIntensity:1.75,
  normalMap:waterNor,normalScale:new THREE.Vector2(0.75,0.75),
 });
 seaMat.onBeforeCompile=sh=>{
  sh.uniforms.uToyTime=toyUniforms.uToyTime;
  sh.vertexShader=sh.vertexShader
   .replace('#include <common>','#include <common>\nuniform float uToyTime;varying vec3 vSeaW;')
   .replace('#include <begin_vertex>',`#include <begin_vertex>
   {
    vec4 wp=modelMatrix*vec4(transformed,1.0);
    float wv=0.14*sin(wp.x*0.58+uToyTime*1.65+wp.z*0.32)+0.09*cos(wp.z*0.90-uToyTime*1.3+wp.x*0.24);
    transformed.y+=wv;wp.y+=wv;vSeaW=wp.xyz;
   }`);
  sh.fragmentShader=sh.fragmentShader
   .replace('#include <common>',`#include <common>
   uniform float uToyTime;varying vec3 vSeaW;
   float seaWave(vec2 p,float t){
    float a=sin(p.x*1.1+t*1.45+cos(p.y*0.62)*1.25);
    float b=sin(p.y*1.4-t*1.15+sin(p.x*0.52)*1.15);
    float c=sin((p.x*2.3-p.y*1.9)+t*2.0)*0.55;
    float d=cos((p.x*3.7+p.y*3.1)-t*2.5)*0.30;
    return (a+b+c+d)*0.30;
   }`)
   .replace('#include <map_fragment>',`#include <map_fragment>
   float sw=seaWave(vSeaW.xz*0.68,uToyTime);
   float swFine=seaWave(vSeaW.xz*2.4+vec2(uToyTime*0.22,-uToyTime*0.16),uToyTime*1.35);
   // Photo 7 exact rich sunlit emerald-teal foreground -> vibrant turquoise mid -> bright horizon
   vec3 shallowCol=vec3(0.02,0.44,0.54);
   vec3 midCol=vec3(0.04,0.44,0.64);
   vec3 horizonCol=vec3(0.28,0.68,0.92);
   vec3 baseCol=mix(shallowCol,midCol,smoothstep(-2.0,-48.0,vSeaW.z));
   baseCol=mix(baseCol,horizonCol,smoothstep(-48.0,-155.0,vSeaW.z));
   float crest=smoothstep(0.36,0.70,sw+swFine*0.48)*smoothstep(-90.0,-1.5,vSeaW.z);
   float foam=smoothstep(0.62,0.80,sw+swFine*0.56)*smoothstep(-65.0,-1.5,vSeaW.z);
   float glint=pow(max(0.0,swFine*0.88+0.32),8.0)*0.72;
   diffuseColor.rgb=baseCol+vec3(0.06,0.24,0.26)*crest+vec3(0.90,0.98,1.0)*glint;
   diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.96,0.99,1.0),foam*0.66);`);
 };
 seaMat.customProgramCacheKey=()=>'toy-ocean-bridge-v6';
 const sea=new THREE.Mesh(geo,seaMat);sea.receiveShadow=true;g.add(sea);

 // Warm terracotta brick-arch masonry piers rising out of the ocean flush under the wooden bridge deck (Photo 7!)
 const pierMats:THREE.Matrix4[]=[],q=new THREE.Quaternion(),e=new THREE.Euler(),s=new THREE.Vector3(),p=new THREE.Vector3();
 for(let x=x0+18;x<x1;x+=20){
  pierMats.push(new THREE.Matrix4().compose(p.set(x,1.68,-1.25),q,s.set(1.0,1.0,1.0)));
 }
 g.add(instanceKit(kit,'tb_bridge_pier',pierMats,undefined,undefined,true));

 // Sculpted rocky tropical islands with palms & striped lighthouses!
 const iMats:THREE.Matrix4[]=[];
 for(let x=x0-10;x<x1+40;x+=30+r()*24){
  const z=-36-r()*54,sc=0.92+r()*0.72;
  iMats.push(new THREE.Matrix4().compose(p.set(x,0.38,z),q.setFromEuler(e.set(0,(r()-0.5)*0.9,0)),s.set(sc,sc,sc)));
 }
 g.add(instanceKit(kit,'tb_island',iMats,undefined,undefined,false));

 // Crisp miniature white sailboats dotting the sunlit sea!
 const bMats:THREE.Matrix4[]=[];
 for(let x=x0;x<x1+30;x+=20+r()*18){
  const z=-26-r()*54,sc=1.05+r()*0.65;
  bMats.push(new THREE.Matrix4().compose(p.set(x,0.68,z),q.setFromEuler(e.set(0,(r()<0.5?0.28:-0.28)+(r()-0.5)*0.45,0)),s.set(sc,sc,sc)));
 }
 g.add(instanceKit(kit,'tb_sailboat',bMats,undefined,undefined,false));

 // Horizon cumulus bank + sky clouds (Photo 7!)
 const hzMats:THREE.Matrix4[]=[];
 for(let x=x0-40;x<x1+60;x+=22+r()*18){
  const k=3.2+r()*2.6;
  hzMats.push(new THREE.Matrix4().compose(p.set(x,2.4+r()*2.8,-95-r()*35),q,s.set(k*1.3,k*1.1,k)));
 }
 g.add(instanceKit(kit,'tb_cloud',hzMats,m=>applyCloudShader(m,theme),undefined,false));
 g.add(skyPuffClouds(kit,x0-40,x1+40,theme,81));
 return g;
}

export interface LightSpot{x:number;y:number;z:number;color:number;power:number}
const noise=(x:number,y:number)=>0.5*Math.sin(x*1.7+y*0.9)+0.3*Math.sin(x*3.9-y*2.3+1.7)+0.2*Math.sin(x*7.1+y*5.3+0.4);

/** Photo 8 (Volcanic Gothic Cathedral Castle) & Photo 4 (Underground Crystal Cavern)! */
function caveOrCastleBackdrop(kit:Kit|undefined,theme:string,x0:number,x1:number,root:THREE.Group):THREE.Group{
 const g=new THREE.Group(),castle=theme==='castle',r=rand(castle?5:3),w=x1-x0,h=24,lights:LightSpot[]=[];

 const repX=Math.max(8,Math.ceil(w/4.5)),repY=5;
 const diffTex=getWallTex(castle?'castle_brick_01_diff.jpg':'dark_rock_02_diff.jpg',true,repX,repY);
 const norTex=getWallTex(castle?'castle_brick_01_nor.jpg':'dark_rock_02_nor.jpg',false,repX,repY);
 const geo=new THREE.PlaneGeometry(w,h,Math.ceil(w*1.5),Math.ceil(h*1.5)),p=geo.attributes.position;
 for(let i=0;i<p.count;i++){const x=p.getX(i),y=p.getY(i);p.setZ(i,(castle?0.16:1.25)*noise(x*(castle?0.45:0.28),y*0.28));}
 geo.computeVertexNormals();
 const wallMat=new THREE.MeshStandardMaterial({
  map:diffTex,normalMap:norTex,normalScale:new THREE.Vector2(castle?1.25:1.45,castle?1.25:1.45),
  color:castle?0x848288:0x58667e,roughness:castle?0.88:0.92,metalness:0.04,
 });
 const wall=new THREE.Mesh(geo,wallMat);wall.position.set((x0+x1)/2,h/2-2,-11.4);wall.receiveShadow=true;g.add(wall);

 if(castle){
  // Photo 8: Multi-layered vaulted Gothic cathedral stone bays in cool weathered charcoal-slate ashlar!
  const step=7.5,count=Math.ceil(w/step);
  const nearMats:THREE.Matrix4[]=[],farMats:THREE.Matrix4[]=[],torchMats:THREE.Matrix4[]=[];
  const flameMats:THREE.Matrix4[]=[],coreMats:THREE.Matrix4[]=[],rockMats:THREE.Matrix4[]=[];
  const m=new THREE.Matrix4(),q=new THREE.Quaternion(),e=new THREE.Euler(),s=new THREE.Vector3(),pos=new THREE.Vector3();
  for(let i=0;i<count;i++){
   const x=x0+i*step;
   nearMats.push(m.clone().makeTranslation(x+step*0.5,0.6,-3.4));
   farMats.push(m.clone().makeTranslation(x+step,1.1,-7.8));
   const ty=5.0+(i%2)*0.7,tz=-2.52;
   torchMats.push(m.clone().makeTranslation(x,ty,tz));
   flameMats.push(m.clone().makeTranslation(x,ty+0.60,tz-0.14));
   coreMats.push(m.clone().makeTranslation(x,ty+0.50,tz-0.12));
   lights.push({x,y:ty+0.72,z:tz+1.0,color:0xff9a3c,power:28});
   if(i%2===0){
    const sc=0.80+r()*0.55;
    rockMats.push(new THREE.Matrix4().compose(pos.set(x+1.5+r()*3.5,0.22,-4.6-r()*2.5),q.setFromEuler(e.set(0,r()*6.28,0)),s.set(sc,sc,sc)));
   }
  }
  g.add(instanceKit(kit,'tb_castle_arch',nearMats));
  g.add(instanceKit(kit,'tb_castle_arch',farMats,mat=>{mat.color.setHex(0x88868e);mat.roughness=0.92;},undefined,false));
  g.add(instanceKit(kit,'tb_basalt_rock',rockMats,mat=>{mat.color.setHex(0x645e66);},undefined,false));
  g.add(instanceKit(kit,'tb_torch',torchMats));

  const flame=new THREE.MeshBasicMaterial({color:new THREE.Color().setRGB(4.8,2.0,0.45,THREE.LinearSRGBColorSpace)});
  const core=new THREE.MeshBasicMaterial({color:new THREE.Color().setRGB(6.6,5.4,2.6,THREE.LinearSRGBColorSpace)});
  const fl=new THREE.InstancedMesh(new THREE.ConeGeometry(0.17,0.48,10),flame,flameMats.length);
  const co=new THREE.InstancedMesh(new THREE.ConeGeometry(0.08,0.25,8),core,coreMats.length);
  flameMats.forEach((mm,i)=>fl.setMatrixAt(i,mm));coreMats.forEach((mm,i)=>co.setMatrixAt(i,mm));
  fl.computeBoundingSphere();co.computeBoundingSphere();g.add(fl,co);

  // Photo 8: Vivid glowing volcanic orange-gold molten lava river flowing through the castle chasm floor!
  const lavaGeo=new THREE.PlaneGeometry(w,11.5,1,1);lavaGeo.rotateX(-Math.PI/2);
  const lavaMat=new THREE.ShaderMaterial({
   uniforms:{uToyTime:toyUniforms.uToyTime},
   vertexShader:'varying vec3 vW;void main(){vec4 wp=modelMatrix*vec4(position,1.0);vW=wp.xyz;gl_Position=projectionMatrix*viewMatrix*wp;}',
   fragmentShader:`uniform float uToyTime;varying vec3 vW;
   float lHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
   float lNoise(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.0-2.0*f);return mix(mix(lHash(i),lHash(i+vec2(1,0)),u.x),mix(lHash(i+vec2(0,1)),lHash(i+vec2(1,1)),u.x),u.y);}
   void main(){
    vec2 uv=vW.xz*0.46+vec2(uToyTime*0.18,sin(vW.x*0.3+uToyTime*0.4)*0.15);
    float n1=lNoise(uv*1.9);
    float n2=lNoise(uv*4.4-vec2(uToyTime*0.25,uToyTime*0.12));
    float vein=smoothstep(0.32,0.80,n1*0.60+n2*0.40);
    float hot=pow(vein,2.8);
    vec3 crust=vec3(0.24,0.03,0.005);
    vec3 magma=vec3(2.2,0.42,0.015);
    vec3 goldHot=vec3(3.8,1.85,0.22);
    vec3 col=mix(crust,magma,vein);
    col=mix(col,goldHot,hot);
    gl_FragColor=vec4(col,1.0);
   }`,
  });
  const lavaRiver=new THREE.Mesh(lavaGeo,lavaMat);
  lavaRiver.position.set((x0+x1)/2,0.85,-6.2);
  g.add(lavaRiver);

  // Subtle warm molten mist rising just above the lava river (never washing out the cool grey stonework!)
  const gc=document.createElement('canvas');gc.width=8;gc.height=128;
  const gctx=gc.getContext('2d')!,gr=gctx.createLinearGradient(0,0,0,128);
  gr.addColorStop(0,'rgba(255,115,30,0)');gr.addColorStop(0.65,'rgba(255,95,20,0.16)');gr.addColorStop(1,'rgba(255,145,40,0.48)');
  gctx.fillStyle=gr;gctx.fillRect(0,0,8,128);
  const haze=new THREE.Mesh(new THREE.PlaneGeometry(w,6.5),new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(gc),transparent:true,depthWrite:false,blending:THREE.AdditiveBlending}));
  haze.position.set((x0+x1)/2,2.6,-5.8);g.add(haze);

  // Dramatic dusty golden cathedral clerestory light shafts slanting through upper bays (Photo 8!)
  const sc=document.createElement('canvas');sc.width=64;sc.height=256;
  const sx=sc.getContext('2d')!,sgr=sx.createLinearGradient(0,0,0,256);
  sgr.addColorStop(0,'rgba(255,224,172,0.34)');sgr.addColorStop(0.55,'rgba(255,180,108,0.12)');sgr.addColorStop(1,'rgba(255,140,60,0)');
  sx.fillStyle=sgr;sx.fillRect(0,0,64,256);
  const sfade=sx.createLinearGradient(0,0,64,0);sfade.addColorStop(0,'rgba(0,0,0,1)');sfade.addColorStop(0.5,'rgba(0,0,0,0)');sfade.addColorStop(1,'rgba(0,0,0,1)');
  sx.globalCompositeOperation='destination-out';sx.fillStyle=sfade;sx.fillRect(0,0,64,256);
  const shaftMat=new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(sc),transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,fog:false,opacity:0.46});
  for(let x=x0+4;x<x1;x+=15){
   const bm=new THREE.Mesh(new THREE.PlaneGeometry(3.4,13),shaftMat);
   bm.position.set(x,7.6,-5.6);bm.rotation.z=0.32;g.add(bm);
  }
 }else{
  // Photo 4: Smooth-sculpted organic photographic limestone cavern arches (cavern_rock PBR + BVH AO!)
  const step=8.2,count=Math.ceil(w/step);
  const nearMats:THREE.Matrix4[]=[],farMats:THREE.Matrix4[]=[];
  for(let i=0;i<count;i++){
   const x=x0+i*step;
   nearMats.push(new THREE.Matrix4().makeTranslation(x+step*0.5,0.2,-4.6));
   farMats.push(new THREE.Matrix4().makeTranslation(x+step,0.6,-8.6));
  }
  g.add(instanceKit(kit,'tb_cave_arch',nearMats));
  g.add(instanceKit(kit,'tb_cave_arch',farMats,mat=>{mat.color.setHex(0x6e7c94);},undefined,false));

  // Chunky Blender-sculpted hexagonal quartz crystal clusters (amethyst purple & icy cyan) firmly seated on cavern floor!
  const COLS=[0x4ee6ff,0xc46eff,0x5cf2ff,0xa870ff];
  const byCol=COLS.map(()=>[] as THREE.Matrix4[]),q=new THREE.Quaternion(),e=new THREE.Euler(),scV=new THREE.Vector3(),posV=new THREE.Vector3();
  let cIdx=0;
  for(let x=x0+2;x<x1;x+=4.2+r()*3.6){
   const k=(cIdx++)%COLS.length,y=1.74,z=-2.4-r()*3.0,sc=0.88+r()*0.72;
   byCol[k].push(new THREE.Matrix4().compose(posV.set(x,y,z),q.setFromEuler(e.set(0,r()*6.28,0)),scV.set(sc,sc*(0.9+r()*0.30),sc)));
   lights.push({x,y:y+1.2,z:z+1.3,color:COLS[k],power:18});
  }
  COLS.forEach((c,k)=>{
   if(!byCol[k].length)return;
   const col=new THREE.Color(c);
   g.add(instanceKit(kit,'tb_crystal_cluster',byCol[k],mat=>{
    if(mat.name==='M_Crystal'){
     mat.color.copy(col);mat.emissive.copy(col);mat.emissiveIntensity=1.45;
     mat.roughness=0.10;mat.metalness=0.05;mat.transparent=true;mat.opacity=0.92;
    }
   },undefined,false));
  });

  // Volumetric dusty golden sunlight beams pouring cleanly FROM under the ceiling masonry (never above HUD!)
  const sc=document.createElement('canvas');sc.width=64;sc.height=256;
  const sx=sc.getContext('2d')!,sgr=sx.createLinearGradient(0,0,0,256);
  sgr.addColorStop(0,'rgba(255,236,184,0.58)');sgr.addColorStop(0.55,'rgba(255,214,150,0.20)');sgr.addColorStop(1,'rgba(255,200,130,0)');
  sx.fillStyle=sgr;sx.fillRect(0,0,64,256);
  const sfade=sx.createLinearGradient(0,0,64,0);sfade.addColorStop(0,'rgba(0,0,0,1)');sfade.addColorStop(0.5,'rgba(0,0,0,0)');sfade.addColorStop(1,'rgba(0,0,0,1)');
  sx.globalCompositeOperation='destination-out';sx.fillStyle=sfade;sx.fillRect(0,0,64,256);
  const beamMat=new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(sc),transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,fog:false,opacity:0.56});
  for(let x=x0+5;x<x1;x+=9.5+r()*7.5){
   const bm=new THREE.Mesh(new THREE.PlaneGeometry(2.5+r()*1.7,10.5),beamMat);
   bm.position.set(x,6.6,-2.8-r()*2.0);bm.rotation.z=0.22+r()*0.10;g.add(bm);
  }
 }
 root.userData.lights=lights;
 return g;
}

/** Photo 2 (2-2, 7-2): Animated underside ocean surface ceiling, radiant god-rays, layered reef cliffs, multi-species coral gardens & 3D kelp! */
function underwaterToybox(kit:Kit|undefined,x0:number,x1:number):THREE.Group{
 const g=new THREE.Group(),r=rand(23);

 // Photo 2 signature: Undulating photorealistic ocean surface CEILING seen from below!
 const surfW=x1-x0+80;
 const surfGeo=new THREE.PlaneGeometry(surfW,46,Math.min(140,Math.ceil(surfW/2.5)),20);
 surfGeo.rotateX(Math.PI/2+0.14);
 const surfMat=new THREE.ShaderMaterial({
  uniforms:{uToyTime:toyUniforms.uToyTime},
  transparent:true,depthWrite:false,side:THREE.DoubleSide,
  vertexShader:`uniform float uToyTime;varying vec3 vW;
  void main(){
   vec4 wp=modelMatrix*vec4(position,1.0);
   float wv=0.22*sin(wp.x*0.55+uToyTime*1.8+wp.z*0.35)+0.14*cos(wp.z*0.75-uToyTime*1.4);
   wp.y+=wv;vW=wp.xyz;gl_Position=projectionMatrix*viewMatrix*wp;
  }`,
  fragmentShader:`uniform float uToyTime;varying vec3 vW;
  void main(){
   float r1=sin(vW.x*1.1+uToyTime*1.7+cos(vW.z*0.8)*1.5);
   float r2=cos(vW.z*1.3-uToyTime*1.4+sin(vW.x*0.7)*1.4);
   float r3=sin((vW.x*2.1-vW.z*1.9)+uToyTime*2.3);
   float shimmer=0.5+0.25*r1*r2+0.25*r3;
   float bright=smoothstep(0.55,0.92,shimmer);
   float snell=smoothstep(-38.0,-2.0,vW.z);
   vec3 col=mix(vec3(0.08,0.56,0.78),vec3(0.55,0.92,0.98),shimmer*0.75);
   col=mix(col,vec3(0.95,1.0,1.0),bright*0.78);
   gl_FragColor=vec4(col,(0.62+0.34*bright)*snell);
  }`,
 });
 const ceiling=new THREE.Mesh(surfGeo,surfMat);
 ceiling.position.set((x0+x1)/2,14.6,-16);
 g.add(ceiling);

 // Radiant fan-shaped sunlit volumetric god-rays piercing down from the water ceiling
 const c=document.createElement('canvas');c.width=64;c.height=256;const cx=c.getContext('2d')!,gr=cx.createLinearGradient(0,0,0,256);
 gr.addColorStop(0,'rgba(225,255,255,0.72)');gr.addColorStop(0.55,'rgba(145,238,255,0.28)');gr.addColorStop(1,'rgba(100,210,255,0)');
 cx.fillStyle=gr;cx.fillRect(0,0,64,256);
 const side=cx.createLinearGradient(0,0,64,0);side.addColorStop(0,'rgba(0,0,0,1)');side.addColorStop(0.5,'rgba(0,0,0,0)');side.addColorStop(1,'rgba(0,0,0,1)');
 cx.globalCompositeOperation='destination-out';cx.fillStyle=side;cx.fillRect(0,0,64,256);
 const ray=new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(c),transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,fog:false,opacity:0.60});
 for(let x=x0;x<x1;x+=2.6+r()*3.4){const m=new THREE.Mesh(new THREE.PlaneGeometry(1.7+r()*2.8,17),ray);m.position.set(x,7.6,-3-r()*14);m.rotation.z=0.22+r()*0.14;g.add(m);}

 const seaY=(x:number,z:number)=>{const edge=Math.min(1,Math.max(0,(-4-z-2)/9));return -0.5+Math.max(0,ridgeHeight(x,z,3.0,5.5)+3.0*0.62)*edge;};
 const m=new THREE.Matrix4(),q=new THREE.Quaternion(),s=new THREE.Vector3(),p=new THREE.Vector3(),e=new THREE.Euler();

 // Layered flat-topped underwater sandstone reef cliffs (Photo 2!)
 const rockMats:THREE.Matrix4[]=[];
 for(let x=x0+3;x<x1;x+=7.5+r()*6.5){
  const z=-7.2-r()*12,sc=0.90+r()*0.95;
  rockMats.push(new THREE.Matrix4().compose(p.set(x,seaY(x,z)-0.8,z),q.setFromEuler(e.set(0,r()*6.28,0)),s.set(sc*1.25,sc,sc)));
 }
 g.add(instanceKit(kit,'tb_reef_rock',rockMats,undefined,undefined,false));

 // Lush 3D wavy swaying kelp clusters
 const kelpMats:THREE.Matrix4[]=[];
 for(let x=x0+1;x<x1;x+=2.4+r()*2.4){
  const z=-2.4-r()*11,sc=0.78+r()*0.95;
  const by=z>-4.4?1.65:seaY(x,z)-0.32;
  kelpMats.push(new THREE.Matrix4().compose(p.set(x,by,z),q.setFromEuler(e.set(0,r()*6.28,0)),s.set(sc,sc,sc)));
 }
 g.add(instanceKit(kit,'tb_kelp_cluster',kelpMats,mat=>applyWindSway(mat,0.14,1.9,true),undefined,false));

 // Vibrant multi-species coral gardens firmly grounded onto the floor & reef seabed!
 const branchMats:THREE.Matrix4[]=[],branchCols:THREE.Color[]=[];
 const tubeMats:THREE.Matrix4[]=[],tubeCols:THREE.Color[]=[];
 const brainMats:THREE.Matrix4[]=[],brainCols:THREE.Color[]=[];
 const bPalette=[0xff6c88,0xff9258,0xc874f6,0x42dce8];
 const tPalette=[0xffd444,0xff7492,0x58e2c8,0xff9a4e];
 const brPalette=[0xf05c96,0x40c4dc,0xff8664,0xb670f0];
 for(let x=x0+1.0;x<x1;x+=1.5+r()*1.6){
  const z=-1.5-r()*11.5,by=z>-2.4?1.88:seaY(x,z)-0.25,sc=0.85+r()*1.02;
  const mat4=new THREE.Matrix4().compose(p.set(x,by,z),q.setFromEuler(e.set(0,r()*6.28,0)),s.set(sc,sc,sc));
  const pick=r();
  if(pick<0.42){branchMats.push(mat4);branchCols.push(new THREE.Color(bPalette[Math.floor(r()*bPalette.length)]));}
  else if(pick<0.74){tubeMats.push(mat4);tubeCols.push(new THREE.Color(tPalette[Math.floor(r()*tPalette.length)]));}
  else{brainMats.push(mat4);brainCols.push(new THREE.Color(brPalette[Math.floor(r()*brPalette.length)]));}
 }
 g.add(instanceKit(kit,'tb_coral_branch',branchMats,undefined,branchCols,false));
 g.add(instanceKit(kit,'tb_coral_tubes',tubeMats,undefined,tubeCols,false));
 g.add(instanceKit(kit,'tb_coral_brain',brainMats,undefined,brainCols,false));

 // Rising translucent pearl-like bubbles
 const n=Math.min(360,Math.round((x1-x0)*2.4));
 const bMat=new THREE.MeshPhysicalMaterial({color:0xe8fbff,roughness:0.05,transparent:true,opacity:0.44,emissive:0x78d8ff,emissiveIntensity:0.35,depthWrite:false});
 bMat.onBeforeCompile=sh=>{
  sh.uniforms.uToyTime=toyUniforms.uToyTime;
  sh.vertexShader=sh.vertexShader
   .replace('#include <common>','#include <common>\nuniform float uToyTime;')
   .replace('#include <begin_vertex>',`#include <begin_vertex>
   #ifdef USE_INSTANCING
    float seed=instanceMatrix[3].x*1.3+instanceMatrix[3].z*2.7;
    float rise=mod(uToyTime*(0.75+0.4*fract(sin(seed)*43758.5))+seed,13.0);
    transformed.y+=rise/max(0.02,instanceMatrix[1].y);
    transformed.x+=sin(uToyTime*2.4+seed)*0.12/max(0.02,instanceMatrix[0].x);
   #endif`);
 };
 bMat.customProgramCacheKey=()=>'toy-bubbles-rise';
 const b=new THREE.InstancedMesh(new THREE.SphereGeometry(1,10,8),bMat,n);
 for(let i=0;i<n;i++){const sc=0.04+r()*r()*0.10;b.setMatrixAt(i,m.makeScale(sc,sc,sc).setPosition(x0+r()*(x1-x0),0.6,-1.4-r()*10));}
 b.computeBoundingSphere();g.add(b);
 return g;
}

export function buildBackdrop(theme:string,areaWidthPx:number,wallMaterial?:THREE.MeshStandardMaterial,areaId='',levelId='',snow=false,kit?:Kit):THREE.Group{
 void wallMaterial;
 const g=new THREE.Group(),x0=-40,x1=areaWidthPx/16+60;

 if(areaId.includes('sky')&&theme!=='night'){
  const r=rand(11),mats:THREE.Matrix4[]=[],q=new THREE.Quaternion(),s=new THREE.Vector3(),p=new THREE.Vector3();
  const n=Math.min(180,Math.round((x1-x0)*1.2));
  for(let i=0;i<n;i++){const z=-6-r()*65,k=2.2+r()*3.4;mats.push(new THREE.Matrix4().compose(p.set(x0+r()*(x1-x0),-2.4+r()*2.4-(-z)*0.03,z),q,s.set(k*1.15,k*0.95,k)));}
  g.add(instanceKit(kit,'tb_cloud',mats,m=>applyCloudShader(m,'sky'),undefined,false));
  return g;
 }

 if(isOceanBridgeLevel(levelId,areaId)){
  g.add(oceanBridgeBackdrop(kit,x0,x1,theme));
  return g;
 }

 if(theme==='ground'||theme==='dusk'||theme==='night'||theme==='snow'||theme==='snowTwilight'){
  const isSnow=snow||theme==='snow'||theme==='snowTwilight';
  const high=isHighAltitudeLevel(levelId,areaId);
  if(theme==='ground'&&!isSnow){
   g.add(buildW1DioramaBackdrop(x0,x1,high));
   return g;
  }
  const baseY=high?-3.6:1.05;

  if(!high){
   const soil=new THREE.Mesh(
    new THREE.BoxGeometry(x1-x0,6.2,3.4),
    new THREE.MeshStandardMaterial({color:isSnow?0x506278:theme==='night'?0x1c283a:0x4a2e1a,roughness:0.96}),
   );
   soil.position.set((x0+x1)/2,-2.1,-2.7);soil.receiveShadow=true;g.add(soil);
  }

  // Exact Photo 1 warm golden-sage meadow, Photo 3 moonlit snow, Photo 5 crisp snow day, Photo 6 misty sunrise!
  const nearLo=isSnow?(theme==='night'?0x6e88b2:0xd8eaf8):theme==='night'?0x1e4252:theme==='dusk'?0x3d6434:0x54823c;
  const nearHi=isSnow?(theme==='night'?0xbcd4f0:0xffffff):theme==='night'?0x3c7280:theme==='dusk'?0x84a450:0x92be5e;
  const farLo=isSnow?(theme==='night'?0x4a648e:0xb4d4ec):theme==='night'?0x163448:theme==='dusk'?0x4c5e4a:0x608e54;
  const farHi=isSnow?(theme==='night'?0x8caad4:0xf2f8ff):theme==='night'?0x305a72:theme==='dusk'?0x9c8062:0x96be78;
  const sheen=isSnow?0xe4f4ff:theme==='night'?0x66b8d8:theme==='dusk'?0xffcc88:0xe2f4b2;
  const mtn1=isSnow?(theme==='night'?0x364a78:theme==='snowTwilight'?0xb8c0da:0xa8cce8):theme==='night'?0x203464:theme==='dusk'?0x7a5068:0x8ac0e8;
  const mtn2=isSnow?(theme==='night'?0x485e8c:theme==='snowTwilight'?0xd0cfe0:0xc4dff4):theme==='night'?0x2d4276:theme==='dusk'?0xa86c74:0xadd4f0;

  const amp=high?3.2:2.1;
  g.add(terrain(x0,x1,-1.4,-32,baseY,amp,nearLo,nearHi,1.3,1.8,4,sheen,isSnow?'snow':'grass'));
  g.add(terrain(x0-60,x1+60,-30,-95,baseY-0.2,5.6,farLo,farHi,4.1,3.5,2,sheen,isSnow?'snow':'grass'));
  g.add(toyBackdropTrees(kit,x0,x1,-6,-36,baseY,amp,7,Math.min(220,Math.round((x1-x0)*0.60)),theme,isSnow));
  g.add(toyBackdropBushes(kit,x0,x1,baseY,amp,23,Math.min(140,Math.round((x1-x0)*0.38)),theme,isSnow));
  g.add(distantEyeHills(x0,x1,baseY,amp,theme,isSnow,31));
  if(!isSnow&&!high&&theme!=='night')g.add(meadowFlowers(x0,x1,baseY,amp,53));
  if(theme==='night')g.add(nightFullMoons(x0,x1));
  // Photo 6 (6-3 Frosty Treetops): warm amber glowing lanterns tucked into the snowy alpine canopy valley!
  if(theme==='snowTwilight'){
   const r=rand(63),lGeo=new THREE.SphereGeometry(0.18,10,8);
   const lMat=new THREE.MeshBasicMaterial({color:new THREE.Color().setRGB(3.8,2.4,0.85,THREE.LinearSRGBColorSpace)});
   const lCount=Math.min(80,Math.round((x1-x0)*0.45));
   const lm=new THREE.InstancedMesh(lGeo,lMat,lCount),mat4=new THREE.Matrix4();
   for(let i=0;i<lCount;i++){
    const lx=x0+r()*(x1-x0),lz=-6-r()*22,ly=0.5+r()*5.5;
    lm.setMatrixAt(i,mat4.makeTranslation(lx,ly,lz));
   }
   lm.computeBoundingSphere();g.add(lm);
  }
  g.add(skyPuffClouds(kit,x0-30,x1+30,theme,67));
  g.add(mountains(x0*2.5,x1*1.4,-145,baseY-7,15,mtn1,9));
  g.add(mountains(x0*3.2,x1*1.6,-220,baseY-9,23,mtn2,17));
  return g;
 }

 if(theme==='underground'||theme==='castle'){
  g.add(caveOrCastleBackdrop(kit,theme,x0,x1,g));
  return g;
 }

 if(theme==='water'){
  g.add(buildW2DioramaBackdrop(x0,x1));
  return g;
 }

 return g;
}
