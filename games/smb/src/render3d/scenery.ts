// Sculpted Blender Toybox Miniature Diorama foreground/midground scenery:
// velvety micro-sheen eye-hills, Metaball sculpted bushes, sculpted round & snow-pine trees, seamless sculpted fluffy 3D clouds, chrome flagpole.
import * as THREE from 'three';
import type {Layout,Cluster} from './layout.js';
import {DIST,TARGET_Y,PITCH} from './atmosphere.js';
import type {Kit} from './kit.js';
import {toyUniforms} from './toy-uniforms.js';
import {getToyPbrSet} from './toy-materials.js';
import {makeContactShadow,makeDioramaPropMesh} from './diorama-poc.js';

const std=(color:number,rough=0.85,extra:Partial<THREE.MeshStandardMaterialParameters>={})=>
 new THREE.MeshStandardMaterial({color,roughness:rough,...extra});

/** Procedural world-space micro-velvet grain + soft Fresnel fuzz sheen (eliminates flat plastic look on hills & terrain!). */
export function applyVelvetMicroShader(mat:THREE.Material,sheenColor=0xc8ff88,sheenAmt=0.22,scale=8.5){
 const m=mat as THREE.MeshStandardMaterial;
 const sc=new THREE.Color(sheenColor);
 const prev=m.onBeforeCompile;
 m.onBeforeCompile=(sh,r)=>{
  prev?.(sh,r);
  sh.vertexShader=sh.vertexShader
   .replace('#include <common>','#include <common>\nvarying vec3 vVelW;')
   .replace('#include <begin_vertex>',`#include <begin_vertex>
   {
    vec4 vw=vec4(transformed,1.0);
    #ifdef USE_INSTANCING
    vw=instanceMatrix*vw;
    #endif
    vVelW=(modelMatrix*vw).xyz;
   }`);
  sh.fragmentShader=sh.fragmentShader
   .replace('#include <common>',`#include <common>
   varying vec3 vVelW;
   float velHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
   float velNoise(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.0-2.0*f);return mix(mix(velHash(i),velHash(i+vec2(1,0)),u.x),mix(velHash(i+vec2(0,1)),velHash(i+vec2(1,1)),u.x),u.y);}`)
   .replace('#include <color_fragment>',`#include <color_fragment>
   float vn1=velNoise(vVelW.xz*${scale.toFixed(1)}+vVelW.y*3.0);
   float vn2=velNoise(vVelW.xz*${(scale*3.4).toFixed(1)}+vVelW.y*7.0);
   float micro=vn1*0.6+vn2*0.4;
   diffuseColor.rgb*=0.90+0.20*micro;`)
   .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
   roughnessFactor=clamp(roughnessFactor+(micro-0.5)*0.18,0.45,0.98);`)
   .replace('#include <dithering_fragment>',`
   {
    float fres=pow(1.0-clamp(abs(dot(normalize(normal),normalize(vViewPosition))),0.0,1.0),2.4);
    gl_FragColor.rgb+=vec3(${sc.r.toFixed(3)},${sc.g.toFixed(3)},${sc.b.toFixed(3)})*fres*${sheenAmt.toFixed(3)};
   }
   #include <dithering_fragment>`);
 };
 const prevKey=m.customProgramCacheKey?.bind(m);
 m.customProgramCacheKey=()=>(prevKey?prevKey()+'|':'')+`velvet-${sheenColor}-${sheenAmt}-${scale}`;
 return mat;
}

/** Inject gentle vertex-shader wind sway + soft backlit leaf translucency. */
export function applyWindSway(mat:THREE.Material,amp=0.055,speed=1.7,subsurface=false){
 const m=mat as THREE.MeshStandardMaterial;
 const prev=m.onBeforeCompile;
 m.onBeforeCompile=(sh,r)=>{
  prev?.(sh,r);
  sh.uniforms.uToyTime=toyUniforms.uToyTime;
  sh.vertexShader=sh.vertexShader
   .replace('#include <common>','#include <common>\nuniform float uToyTime;')
   .replace('#include <begin_vertex>',`#include <begin_vertex>
   {
    vec4 wp=vec4(transformed,1.0);
    #ifdef USE_INSTANCING
    wp=instanceMatrix*wp;
    #endif
    wp=modelMatrix*wp;
    float hFactor=clamp(position.y*0.45+0.15,0.0,1.6);
    float sway=sin(uToyTime*${speed.toFixed(2)}+wp.x*0.55+wp.z*0.35)*${amp.toFixed(4)}*hFactor;
    transformed.x+=sway;
    transformed.z+=sway*0.4;
   }`);
  if(subsurface){
   sh.fragmentShader=sh.fragmentShader.replace('#include <dithering_fragment>',`
   {
    float rim=pow(1.0-clamp(abs(dot(normalize(normal),normalize(vViewPosition))),0.0,1.0),2.6);
    gl_FragColor.rgb+=vec3(0.24,0.42,0.10)*rim*0.32;
   }
   #include <dithering_fragment>`);
  }
 };
 const prevKey=m.customProgramCacheKey?.bind(m);
 m.customProgramCacheKey=()=>(prevKey?prevKey()+'|':'')+`toy-wind-${amp}-${speed}-${subsurface}`;
 return mat;
}

/** Inject gentle cloud drift & creamy backlit translucency (zero harsh gray cloud shadows!). */
export function applyCloudShader(mat:THREE.Material,theme:string){
 const m=mat as THREE.MeshStandardMaterial;
 const tint=theme==='dusk'?0xffe0c4:theme==='night'?0x8ba2d8:theme==='snowTwilight'?0xf8eaf0:0xffffff;
 const em=theme==='dusk'?0xd88864:theme==='night'?0x3c528e:0x9cc8f2;
 m.color.setHex(tint);
 m.emissive.setHex(em);
 m.emissiveIntensity=theme==='night'?0.26:0.22;
 m.roughness=0.92;
 m.onBeforeCompile=sh=>{
  sh.uniforms.uToyTime=toyUniforms.uToyTime;
  sh.vertexShader=sh.vertexShader
   .replace('#include <common>','#include <common>\nuniform float uToyTime;')
   .replace('#include <begin_vertex>',`#include <begin_vertex>
   {
    vec4 wp=vec4(0.0,0.0,0.0,1.0);
    #ifdef USE_INSTANCING
    wp=instanceMatrix*wp;
    #endif
    wp=modelMatrix*wp;
    transformed.x+=sin(uToyTime*0.20+wp.x*0.17+wp.z*0.09)*0.48;
    transformed.y+=sin(uToyTime*0.45+wp.x*0.29)*0.09;
   }`);
  sh.fragmentShader=sh.fragmentShader.replace('#include <dithering_fragment>',`
  {
   float rim=pow(1.0-clamp(abs(dot(normalize(normal),normalize(vViewPosition))),0.0,1.0),2.0);
   gl_FragColor.rgb+=vec3(0.20,0.22,0.25)*rim*0.55;
  }
  #include <dithering_fragment>`);
 };
 m.customProgramCacheKey=()=>`toy-cloud-sss-${theme}`;
 return mat;
}

/** Build a Group of meshes from a Blender-sculpted Kit template (with cloned materials for theme customisation). */
function buildFromKit(kit:Kit|undefined,name:string,onMat?:(m:THREE.MeshStandardMaterial)=>void):THREE.Group|undefined{
 const parts=kit?.parts(name);if(!parts?.length)return undefined;
 const g=new THREE.Group();
 for(const p of parts){
  const mat=(p.material as THREE.MeshStandardMaterial).clone();
  onMat?.(mat);
  const mesh=new THREE.Mesh(p.geometry,mat);
  mesh.applyMatrix4(p.matrix);
  mesh.castShadow=true;mesh.receiveShadow=true;
  g.add(mesh);
 }
 return g;
}

interface HillPalette{lo:number;hi:number;stripe:number;eye:number;sheen:number;snowCap:boolean}
function hillPalette(theme:string,snow:boolean):HillPalette{
 if(snow||theme==='snow'||theme==='snowTwilight'){
  const night=theme==='night';
  return {lo:night?0x4c6890:0x8eb4d4,hi:night?0x84a4cc:0xcce2f2,stripe:night?0x6886b2:0xb2d2ea,eye:0x1b2b44,sheen:0xe4f4ff,snowCap:true};
 }
 if(theme==='night')return {lo:0x1e4456,hi:0x3c7280,stripe:0x2d5d6b,eye:0x0a1c28,sheen:0x66b8d8,snowCap:false};
 if(theme==='dusk')return {lo:0x3c6236,hi:0x749848,stripe:0x5a7e3e,eye:0x152a16,sheen:0xffcc88,snowCap:false};
 // Photo 1 exact warm sage-celadon striped Toybox eye-hills!
 return {lo:0x528246,hi:0x8cb86a,stripe:0x72a256,eye:0x1f361c,sheen:0xdef2b2,snowCap:false};
}

export function toyHillGeometry(w:number,h:number,depth:number,pal:HillPalette){
 const p=2.7,pts:THREE.Vector2[]=[];
 for(let i=0;i<=36;i++){const t=i/36*Math.PI/2;pts.push(new THREE.Vector2(Math.pow(Math.cos(t),2/p)*w/2,Math.pow(Math.sin(t),2/p)*h));}
 const geo=new THREE.LatheGeometry(pts,48);geo.scale(1,1,depth/(w/2));
 const pos=geo.attributes.position,col=new Float32Array(pos.count*3);
 const cl=new THREE.Color(pal.lo),ch=new THREE.Color(pal.hi),cs=new THREE.Color(pal.stripe),snowCol=new THREE.Color(0xf4f9ff),c=new THREE.Color();
 for(let i=0;i<pos.count;i++){
  const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i);
  const ny=Math.min(1,Math.max(0,y/h));
  c.copy(cl).lerp(ch,Math.pow(ny,1.35));
  const stripe=0.5+0.5*Math.sin((x*1.8-y*1.45));
  c.lerp(cs,stripe*0.24*(1-ny*0.35));
  if(pal.snowCap){
   const capLine=0.65+0.045*Math.sin(x*3.1+z*2.2);
   const capMix=Math.min(1,Math.max(0,(ny-capLine)/0.075));
   c.lerp(snowCol,capMix);
  }
  col.set([c.r,c.g,c.b],i*3);
 }
 geo.computeVertexNormals();
 geo.setAttribute('color',new THREE.BufferAttribute(col,3));
 return geo;
}

export function toyHill(w:number,h:number,theme:string,snow:boolean):THREE.Group{
 const pal=hillPalette(theme,snow),g=new THREE.Group(),depth=Math.max(2.2,w*0.45);
 const pbr=getToyPbrSet(pal.snowCap?'snow_sparkle':'grass_felt',Math.max(2,Math.round(w*0.8)),Math.max(2,Math.round(h*0.8)));
 const mat=applyVelvetMicroShader(new THREE.MeshStandardMaterial({
  vertexColors:true,roughness:pal.snowCap?0.68:0.88,metalness:0,
  normalMap:pbr?.normal,normalScale:new THREE.Vector2(pal.snowCap?0.45:0.62,pal.snowCap?0.45:0.62),
  roughnessMap:pbr?.rough,
 }),pal.sheen,0.16,6.5);
 const body=new THREE.Mesh(toyHillGeometry(w,h,depth,pal),mat);
 body.castShadow=body.receiveShadow=true;g.add(body);
 // Glossy recessed-look classic oval Toybox eyes seated cleanly on the front surface (zRadius = depth)
 const eyeMat=new THREE.MeshPhysicalMaterial({color:pal.eye,roughness:0.22,metalness:0.05,clearcoat:0.9});
 const eyFrac=0.52,sinT=Math.pow(eyFrac,2.7/2),cosT=Math.sqrt(Math.max(0,1-sinT*sinT)),R=Math.pow(cosT,2/2.7);
 for(const dx of w>=4?[-0.155,0.155]:[-0.135,0.135]){
  const ex=dx*w,ey=h*eyFrac,nx=ex/(w/2);
  const ez=depth*Math.sqrt(Math.max(0.05,R*R-nx*nx))+0.03;
  const eye=new THREE.Mesh(new THREE.SphereGeometry(1,16,12),eyeMat);
  eye.scale.set(Math.max(0.10,w*0.042),Math.max(0.22,h*0.145),0.09);
  eye.position.set(ex,ey,ez);eye.rotation.x=-0.14;
  g.add(eye);
 }
 return g;
}

function toyBush(w:number,theme:string,snow:boolean,kit?:Kit):THREE.Group{
 const g=new THREE.Group();
 const parts=kit?.parts(snow?'tb_bush_snow':'tb_bush');
 if(parts?.length){
  // Multi-tile bushes use overlapping plump shrubs (never stretched into a flat sausage!)
  const count=w>=4?3:w>=2.5?2:1;
  for(let i=0;i<count;i++){
   const sub=buildFromKit(kit,snow?'tb_bush_snow':'tb_bush',m=>{
    if(!snow&&theme==='night')m.color.setHex(0x528894);
    else if(!snow&&theme==='dusk')m.color.setHex(0x96b86a);
    applyWindSway(m,0.032,2.0,!snow);
   })!;
   const frac=count===1?0:(i/(count-1)-0.5);
   const sc=count===1?Math.max(0.95,w*0.58):i===1&&count===3?1.18:0.96;
   sub.scale.set(sc,sc*0.95,sc);
   sub.position.set(frac*(w*0.55),0,(i%2)*0.12);
   sub.rotation.y=(i*1.9)%6.28;
   g.add(sub);
  }
  return g;
 }
 const mat=applyWindSway(std(snow?0x3a705a:0x4a8e34,0.84),0.035,2.0);
 const s=new THREE.Mesh(new THREE.SphereGeometry(0.6,18,14),mat);s.scale.set(w*0.5,0.65,0.7);s.position.y=0.35;g.add(s);return g;
}

function toyCloud(w:number,h:number,theme:string,kit?:Kit):THREE.Group{
 const sculpted=buildFromKit(kit,'tb_cloud',m=>{
  applyCloudShader(m,theme);
 });
 if(sculpted){
  sculpted.traverse(o=>{(o as THREE.Mesh).castShadow=false;});
  // Keep iconic tall puffy cloud proportions (never squashed pancakes!)
  const s=Math.max(0.95,Math.min(1.65,w*0.36));
  sculpted.scale.set(s*1.05,Math.max(0.92,h*0.72),s*0.9);
  return sculpted;
 }
 const g=new THREE.Group(),m=applyCloudShader(std(0xffffff,0.92),theme);
 const s=new THREE.Mesh(new THREE.SphereGeometry(0.65,18,14),m);s.scale.set(w*0.5,0.6,0.7);s.position.y=0.4;g.add(s);return g;
}

export function toyTree(w:number,h:number,theme:string,snow:boolean,kit?:Kit):THREE.Group{
 const isSnow=snow||theme==='snow'||theme==='snowTwilight';
 const sculpted=buildFromKit(kit,isSnow?'tb_tree_pine_snow':'tb_tree_round',m=>{
  if(m.name==='M_Foliage'){
   if(theme==='night')m.color.setHex(0x4c8896);
   else if(theme==='dusk')m.color.setHex(0x92bc64);
   applyWindSway(m,0.045,1.8,true);
  }else if(m.name==='M_PineNeedles'||m.name==='M_PineSnow'){
   if(theme==='night'&&m.name==='M_PineNeedles')m.color.setHex(0x5a7e92);
   applyWindSway(m,0.028,1.5,false);
  }
 });
 if(sculpted){
  const s=Math.max(0.75,h/2.85);
  sculpted.scale.set(s*Math.min(1.2,Math.max(0.85,w*0.55)),s,s);
  return sculpted;
 }
 const g=new THREE.Group();
 const trunk=new THREE.Mesh(new THREE.CylinderGeometry(0.11,0.18,h*0.55,10),std(0x7c4e2c,0.88));trunk.position.y=h*0.275;g.add(trunk);
 const crown=new THREE.Mesh(new THREE.SphereGeometry(0.7,16,12),std(0x4cc438,0.8));crown.position.y=h*0.72;g.add(crown);
 return g;
}

const DEPTH:Record<Cluster['kind'],number>={hill:5.2,bush:1.7,cloud:11.5,tree:1.8};

export function buildStatics(layout:Layout,theme:string,kit?:Kit,snow=false):THREE.Group{
 const root=new THREE.Group();
 const isSnowBiome=snow||theme==='snow'||theme==='snowTwilight'||theme==='night';
 const isDioramaOutdoor=theme==='ground'||theme==='dusk'||theme==='night'||theme==='snow'||theme==='snowTwilight';
 for(const c of layout.clusters){
  const w=c.col1-c.col0+1,h=c.row1-c.row0+1,x=c.col0+w/2,yBase=14-c.row1,d=DEPTH[c.kind];
  if(isDioramaOutdoor){
   // Across all Hybrid 2.5D Diorama outdoor themes, the seamless Pixar panorama renders iconic eye-hills, moons & clouds;
   // foreground SMB bushes & trees render as crisp edge-decontaminated Pixar diorama props with soft contact shadows!
   if(c.kind==='hill'||c.kind==='cloud')continue;
   const grp=new THREE.Group();
   const z=c.kind==='bush'?-0.76:-1.02;
   const onGroundRow=c.row1===12;
   if(c.kind==='bush'){
    const count=isSnowBiome?1:(w>=4?3:w>=2.5?2:1);
    const tints=theme==='dusk'?[0xffe0b2,0xf0cca0,0xe6be94]:isSnowBiome?(theme==='night'?[0xb6d0f4]:[0xffffff]):[0xffffff,0xeef6e0,0xdcecd0];
    for(let i=0;i<count;i++){
     const seed=(Math.abs(Math.round(x*13)+i*37))%97;
     const hVar=count===3?(i===1?1.24:i===0?0.94:0.86):(count===2?(i===0?1.12:0.90):1.02);
     const bh=isSnowBiome?(1.15+(seed%9)*0.025):hVar*(0.94+(seed%13)*0.012);
     const bw=isSnowBiome?(bh*1.58):bh*(1.22+(seed%7)*0.032);
     const bx=(count===1?0:(i/(count-1)-0.5)*(w*0.52)+(i===1?0.06:-0.04));
     const wx=x+bx;
     if(onGroundRow&&!layout.floor.hasGround(wx,0.32))continue;
     const flip=((seed+i)&1)===1;
     const file=isSnowBiome?'prop_snow_bush_fence.png':'prop_w1_bush.png';
     const prop=makeDioramaPropMesh(file,bw,bh,isSnowBiome?0.014:0.028,1.8+(seed%5)*0.12,false,flip,tints[(seed+i)%tints.length]);
     prop.position.set(bx,-0.02,(i%2)*0.16);
     grp.add(prop);
     if(!onGroundRow||layout.floor.hasGround(wx+0.14,bw*0.45)){
      const sh=makeContactShadow(bw*0.90,0.70,isSnowBiome?0.62:0.82);
      sh.position.set(bx+0.14,0.085,(i%2)*0.14);
      grp.add(sh);
     }
    }
   }else{
    if(onGroundRow&&!layout.floor.hasGround(x,0.35))continue;
    const th=Math.max(2.6,h*1.12);
    const tw=th*(isSnowBiome?0.84:0.78);
    const flip=(Math.abs(Math.round(x))&1)===1;
    const file=isSnowBiome?'prop_snow_pine.png':'prop_w1_tree.png';
    const tint=theme==='dusk'?0xf5cfa0:theme==='night'?0xbad2f2:0xffffff;
    const prop=makeDioramaPropMesh(file,tw,th,isSnowBiome?0.026:0.042,1.6,false,flip,tint);
    grp.add(prop);
    if(!onGroundRow||layout.floor.hasGround(x+0.18,tw*0.46)){
     const sh=makeContactShadow(tw*0.95,1.05,isSnowBiome?0.64:0.84);
     sh.position.set(0.18,0.085,0);
     grp.add(sh);
    }
   }
   grp.position.set(x,yBase-0.04,z);
   root.add(grp);
   continue;
  }
  const camY=TARGET_Y+DIST*Math.sin(PITCH),camZ=DIST*Math.cos(PITCH),k=(camZ+d)/camZ;
  const obj=c.kind==='hill'?toyHill(w,h,theme,snow):c.kind==='bush'?toyBush(w,theme,snow,kit):c.kind==='tree'?toyTree(w,h,theme,snow,kit):toyCloud(w,h,theme,kit);
  obj.scale.multiplyScalar(k);
  obj.position.set(x,camY+(yBase-camY)*k,-d);
  root.add(obj);
 }
 const p=layout.pole;
 if(p){
  const top=14.5-p.rowTop,bottom=14-p.rowBottom;
  const metal=new THREE.MeshPhysicalMaterial({color:0xe2eaf0,roughness:0.16,metalness:0.94,clearcoat:0.7});
  const pole=new THREE.Mesh(new THREE.CylinderGeometry(0.075,0.075,top-bottom,20),metal);
  pole.position.set(p.col+0.5,(top+bottom)/2,0);pole.castShadow=true;root.add(pole);
  const ball=new THREE.Mesh(new THREE.SphereGeometry(0.27,28,20),new THREE.MeshPhysicalMaterial({color:0x2ee06a,roughness:0.14,metalness:0.35,clearcoat:1,clearcoatRoughness:0.06}));
  ball.position.set(p.col+0.5,top+0.06,0);ball.castShadow=true;root.add(ball);
 }
 return root;
}

export function disposeGroup(g:THREE.Object3D){
 g.traverse(o=>{
  const m=o as THREE.Mesh;
  if(m.isMesh){
   // Never dispose shared Kit/prop geometries or cached materials.
   if(!m.geometry.userData.sharedKit&&!m.userData.sharedGeo)m.geometry.dispose();
   const mm=m.material;(Array.isArray(mm)?mm:[mm]).forEach(x=>{if(!x.userData.sharedMat)x.dispose();});
  }
 });
}
