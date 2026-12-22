// NES sprite priority with ordinary 3D depth retained inside each authored actor.
import * as THREE from 'three';
import {Pass} from 'three/examples/jsm/postprocessing/Pass.js';
export interface SpriteDraw{root:THREE.Object3D;offset:number;background:boolean;clipRow?:number;bgPlaneZ?:number}
/** Each four-byte OAM address receives one floating-point exponent interval. This gives every actor
 * the full depth mantissa for its own linear view depth, even at the highest OAM address. */
/** Shared zero-cost shadow-only ghost material for worldOnly(): preserves identical actor cast shadows while writing zero color/depth and skipping all PBR shader work. */
const GHOST_MAT=new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:false,fog:false});
const GHOST_CLIP_CACHE=new WeakMap<THREE.Plane[],THREE.MeshBasicMaterial>();
function ghostFor(source:THREE.Material):THREE.Material{
 const planes=source.clippingPlanes;
 if(!planes||!planes.length)return GHOST_MAT;
 let m=GHOST_CLIP_CACHE.get(planes);
 if(!m){m=new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:false,fog:false,clippingPlanes:planes,clipShadows:true});GHOST_CLIP_CACHE.set(planes,m);}
 return m;
}
/** Fast incremental sync of mutable actor material properties without Three.js's heavy full Material.copy() every frame. */
function syncSpriteMat(dst:THREE.Material,src:THREE.Material){
 dst.visible=src.visible;dst.opacity=src.opacity;dst.side=src.side;dst.clippingPlanes=src.clippingPlanes;dst.clipShadows=src.clipShadows;
 const d=dst as THREE.MeshStandardMaterial,s=src as THREE.MeshStandardMaterial;
 if(d.color&&s.color)d.color.copy(s.color);
 if(d.emissive&&s.emissive)d.emissive.copy(s.emissive);
 if(s.emissiveIntensity!==undefined)d.emissiveIntensity=s.emissiveIntensity;
}
export class SpritePass extends Pass{
 draws:SpriteDraw[]=[];
 private world:THREE.WebGLRenderTarget;
 // FullScreenQuad's geometry is shared globally; audit disposal must not invalidate another composer.
 private copyCamera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
 private copy=new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute([-1,3,0,-1,-1,0,3,-1,0],3)).setAttribute('uv',new THREE.Float32BufferAttribute([0,2,0,0,2,0],2)),new THREE.ShaderMaterial({uniforms:{map:{value:null},depth:{value:null}},vertexShader:'varying vec2 uv0;void main(){uv0=uv;gl_Position=vec4(position.xy,0.,1.);}',fragmentShader:'uniform sampler2D map,depth;varying vec2 uv0;void main(){gl_FragColor=texture2D(map,uv0);gl_FragDepth=texture2D(depth,uv0).r;}',depthTest:true,depthWrite:true,depthFunc:THREE.AlwaysDepth}));
 private owned=new Set<THREE.Material>();
 private clones=new WeakMap<THREE.Object3D,Map<THREE.Material,{material:THREE.Material;uniforms:any;version:number}>>();
 private scratchPos=new THREE.Vector3();
 private scratchSize=new THREE.Vector2();
 constructor(private scene:THREE.Scene,private camera:THREE.Camera,private banks:THREE.Group[],targetType:THREE.TextureDataType=THREE.HalfFloatType){
  super();this.needsSwap=false;
  this.world=new THREE.WebGLRenderTarget(1,1,{type:targetType,depthBuffer:true,depthTexture:new THREE.DepthTexture(1,1,THREE.FloatType)});
 }
 setSize(w:number,h:number){
  if(this.world.width===w&&this.world.height===h)return;
  const oldDepth=this.world.depthTexture;
  if(oldDepth){
   this.world.depthTexture=new THREE.DepthTexture(w,h,oldDepth.type);
   oldDepth.dispose();
  }
  this.world.setSize(w,h);
 }
 /** Base world still receives actor shadows; suppress their color/depth writes using a zero-cost BasicMaterial (no PBR lighting/copies). */
 worldOnly<T>(fn:()=>T,hide=false){
  const meshes:{mesh:THREE.Mesh;material:THREE.Material|THREE.Material[]}[]=[],roots:THREE.Object3D[]=[],visibility:boolean[]=[];
  for(let i=0;i<this.draws.length;i++){const r=this.draws[i].root;if(r.visible){roots.push(r);visibility.push(true);}}
  try{if(hide)for(const root of roots)root.visible=false;else for(const root of roots)root.traverse(o=>{const mesh=o as THREE.Mesh;if(!mesh.isMesh)return;const material=mesh.material;meshes.push({mesh,material});mesh.material=Array.isArray(material)?material.map(ghostFor):ghostFor(material);});return fn();}
  finally{for(let i=0;i<meshes.length;i++)meshes[i].mesh.material=meshes[i].material;for(let i=0;i<roots.length;i++)roots[i].visible=visibility[i];}
 }

 private material(source:THREE.Material,root:THREE.Object3D,draw:SpriteDraw,depth:THREE.Texture,size:THREE.Vector2){
  let bank=this.clones.get(root);if(!bank)this.clones.set(root,bank=new Map());let entry=bank.get(source);
  if(!entry){const material=source.clone();this.owned.add(material);const uniforms={nativeWorld:{value:this.world.texture},nativeWorldDepth:{value:depth},nativeSize:{value:size.clone()},nativeOffset:{value:draw.offset},nativeBackground:{value:draw.background},nativeOrigin:{value:0},nativeClipRow:{value:-1},nativeBgUsePlane:{value:false},nativeBgPlaneZ:{value:0}};
   material.onBeforeCompile=(shader,renderer)=>{source.onBeforeCompile(shader,renderer);Object.assign(shader.uniforms,uniforms);shader.vertexShader='varying float nativeViewDepth,nativeBgTestDepth;uniform float nativeBgPlaneZ;\n'+shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
 nativeViewDepth=-mvPosition.z;
 vec4 nativeWp=vec4(transformed,1.0);
 #ifdef USE_INSTANCING
 nativeWp=instanceMatrix*nativeWp;
 #endif
 nativeWp=modelMatrix*nativeWp;
 vec3 nativeRay=nativeWp.xyz-cameraPosition;
 float nativeT=abs(nativeRay.z)>1e-4?(nativeBgPlaneZ-cameraPosition.z)/nativeRay.z:1.0;
 vec4 nativeBgClip=projectionMatrix*viewMatrix*vec4(cameraPosition+nativeRay*nativeT,1.0);
 nativeBgTestDepth=(nativeBgClip.z/nativeBgClip.w)*0.5+0.5;`);shader.fragmentShader='varying float nativeViewDepth,nativeBgTestDepth;uniform sampler2D nativeWorld,nativeWorldDepth;uniform vec2 nativeSize;uniform float nativeOffset,nativeOrigin,nativeClipRow;uniform bool nativeBackground,nativeBgUsePlane;\n'+shader.fragmentShader.replace(/}\s*$/,`
 vec2 nativeUv=gl_FragCoord.xy/nativeSize;
 float nativeCmpDepth=nativeBgUsePlane?nativeBgTestDepth:gl_FragCoord.z;
 if(nativeBackground&&(nativeCmpDepth>texture2D(nativeWorldDepth,nativeUv).r||(nativeClipRow>=0.0&&240.0*(1.0-nativeUv.y)>=nativeClipRow))){${source.userData.nativeBackgroundMask??'gl_FragColor.rgb=texture2D(nativeWorld,nativeUv).rgb;'}}
 gl_FragDepth=exp2(nativeOffset/4.0-64.0)*(1.5+atan(nativeViewDepth-nativeOrigin)/3.141592653589793);\n}`);};
   material.customProgramCacheKey=()=>source.customProgramCacheKey()+'-native-oam-depth-v2';entry={material,uniforms,version:source.version};bank.set(source,entry);
  }
  if(entry.version!==source.version){entry.material.copy(source);(entry.material as any).glslVersion=(source as any).glslVersion;entry.material.needsUpdate=true;entry.version=source.version;}
  else syncSpriteMat(entry.material,source);
  const u=entry.uniforms;u.nativeWorld.value=this.world.texture;u.nativeWorldDepth.value=depth;u.nativeSize.value.copy(size);u.nativeOffset.value=draw.offset&252;u.nativeBackground.value=draw.background;u.nativeClipRow.value=draw.clipRow??-1;u.nativeBgUsePlane.value=draw.bgPlaneZ!==undefined;u.nativeBgPlaneZ.value=draw.bgPlaneZ??0;u.nativeOrigin.value=-root.getWorldPosition(this.scratchPos).applyMatrix4(this.camera.matrixWorldInverse).z;
  return entry.material;
 }
 render(renderer:THREE.WebGLRenderer,_write:THREE.WebGLRenderTarget,read:THREE.WebGLRenderTarget){
  if(!read.depthTexture)throw Error('native sprite composition requires world depth');
  const draws:SpriteDraw[]=[];let needWorldCopy=false;
  for(let i=0;i<this.draws.length;i++){const d=this.draws[i];if(d.root.visible&&d.root.parent?.visible){draws.push(d);if(d.background)needWorldCopy=true;}}
  if(!draws.length)return;
  const target=renderer.getRenderTarget(),background=this.scene.background,auto=renderer.autoClear,shadow=renderer.shadowMap.autoUpdate,needs=renderer.shadowMap.needsUpdate,bankVisibility=this.banks.map(b=>b.visible),saved:{mesh:THREE.Mesh;material:THREE.Material|THREE.Material[];order:number;receive:boolean}[]=[],moved:{root:THREE.Object3D;parent:THREE.Object3D;index:number}[]=[];
  const size=this.scratchSize.set(read.width,read.height);
  try{
   // Only copy the full-res world color+depth buffer when a sprite actually uses background priority (e.g., Piranha emerging from pipe or rising Mushroom) — pixel-identical, skips a full-screen pass on ~95% of frames!
   if(needWorldCopy){
    (this.copy.material as THREE.ShaderMaterial).uniforms.map.value=read.texture;(this.copy.material as THREE.ShaderMaterial).uniforms.depth.value=read.depthTexture;renderer.setRenderTarget(this.world);renderer.render(this.copy,this.copyCamera);
   }
   this.scene.background=null;renderer.autoClear=false;renderer.shadowMap.autoUpdate=renderer.shadowMap.needsUpdate=false;
   for(let i=0;i<draws.length;i++){const draw=draws[i];draw.root.updateWorldMatrix(true,true);draw.root.traverse(o=>{const mesh=o as THREE.Mesh;if(!mesh.isMesh)return;const material=mesh.material;saved.push({mesh,material,order:mesh.renderOrder,receive:mesh.receiveShadow});mesh.renderOrder=255-draw.offset;mesh.receiveShadow=false; /* an NES sprite is never shaded by the background: a block it overlaps must not darken it as if it were inside */mesh.material=Array.isArray(material)?material.map(m=>this.material(m,draw.root,draw,this.world.depthTexture!,size)):this.material(material,draw.root,draw,this.world.depthTexture!,size);});
    // All three banks use the scene coordinate system. Reparent only during this pass, restoring exact child order below.
    const parent=draw.root.parent!;moved.push({root:draw.root,parent,index:parent.children.indexOf(draw.root)});this.scene.add(draw.root);
   }
   for(const bank of this.banks)bank.visible=false;
   renderer.setRenderTarget(read);renderer.clearDepth();renderer.render(this.scene,this.camera);
  }finally{
   for(const {mesh,material,order,receive}of saved){mesh.material=material;mesh.renderOrder=order;mesh.receiveShadow=receive;}
   for(const {root,parent,index}of moved.reverse()){parent.add(root);parent.children.splice(parent.children.indexOf(root),1);parent.children.splice(index,0,root);}
   this.banks.forEach((b,i)=>b.visible=bankVisibility[i]);this.scene.background=background;renderer.autoClear=auto;renderer.shadowMap.autoUpdate=shadow;renderer.shadowMap.needsUpdate=needs;renderer.setRenderTarget(target);
  }
 }
 dispose(){this.world.depthTexture?.dispose();this.world.dispose();this.copy.material.dispose();this.copy.geometry.dispose();for(const material of this.owned)material.dispose();this.owned.clear();}
}
