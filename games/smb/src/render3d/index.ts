// Experimental 3D presentation of the unchanged Simulation. Selected with ?view=3d (see main.ts); never mutates the simulation.
import * as THREE from 'three';
import type {Simulation} from '../simulation.js';
import {Atmosphere,type Quality} from './atmosphere.js';
import {Kit} from './kit.js';
import {World,TILE_MODELS,areaLook} from './world.js';
import {Entities,ACTOR_MODELS} from './entities.js';
import {Hud} from './hud.js';
import {Props,fireballGroup,airBubbleMaterial} from './props.js';
import {Actor} from './actors.js';
import {dressHammerBro} from './hammer-bro.js';
import {LavaFx} from './lava-fx.js';
import {ToyVfx} from './vfx.js';
import {toyUniforms,resolveVisualTheme} from './toy-uniforms.js';
import {NES_W,NES_H} from './coords.js';
import {IntroAvatar} from './avatar.js';
import {coinGeometry,GOLD} from './proc.js';
import {createFireballRig} from './fireball-fx.js';
import {getDioramaUsedParts} from './diorama-poc.js';
import {TRANSITIONS} from '../simulation.js';
import {nativeScreenPicture} from '../native-screen-picture.js';
import {nativeStartupTitleShown} from '../native-startup-picture.js';
import nesPalette from '../../assets/nes-rgb-palette.json';
const query=new URLSearchParams(location.search);
/** Output heights (16:15 game frame): 0.5K (480p), 1K (960p), 2K (1440p), 4K (2160p). `?res=` picks one at load (older 960p/1080p links still work), `?scale=` too. */
export const RESOLUTIONS:Record<string,number>={'0.5K':480,'1K':960,'960p':960,'1080p':1080,'2K':1440,'4K':2160};
export type GpuTier='high'|'mid'|'legacy'|'low'|'software';
function detectGpuTier(gl:WebGLRenderingContext|WebGL2RenderingContext):{tier:GpuTier;discrete:boolean;renderer:string;maxTextureSize:number}{
 const dbg=gl.getExtension('WEBGL_debug_renderer_info');
 const raw=String((dbg?gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL):null)??gl.getParameter(gl.RENDERER)??'');
 const maxTextureSize=Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)??4096);
 const mobile=typeof matchMedia==='function'&&matchMedia('(pointer: coarse)').matches;
 const cores=navigator.hardwareConcurrency||4;
 const mem=(navigator as Navigator&{deviceMemory?:number}).deviceMemory??8;
 if(/swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(raw))return {tier:'software',discrete:false,renderer:raw,maxTextureSize};
 const discrete=!mobile&&/nvidia|geforce|\brtx\b|\bgtx\b|quadro|titan|radeon\s*(rx|pro|vii|vega\s*(56|64)|r9)|rdna|navi|intel.*arc/i.test(raw);
 const appleSilicon=!mobile&&(/apple\s*m\d/i.test(raw)||(/apple gpu/i.test(raw)&&/mac/i.test(navigator.platform||navigator.userAgent)));
 if(discrete||appleSilicon)return {tier:'high',discrete,renderer:raw,maxTextureSize};
 if(mobile||maxTextureSize<4096||/mali|adreno|powervr|immortalis|tegra|xclipse/i.test(raw))return {tier:'low',discrete:false,renderer:raw,maxTextureSize};
 // Older integrated GPUs (e.g. 2nd-10th gen Intel HD 2000-6300 / UHD 600-630 / Iris 540-655, AMD R2-R7, or any <=4-thread iGPU laptop like 5th-gen i5).
 const legacyIgpu=/intel.*\b(hd|uhd)\s*graphics(\s*\d{3,4})?\b|intel.*iris\s*(plus\s*)?graphics\s*(5\d\d|6\d\d|6100|6200)|\bradeon\s*(r[2-7]|vega\s*[3-8])\b/i.test(raw)&&!/iris\s*xe|arc/i.test(raw);
 if(legacyIgpu||cores<=4||mem<=4)return {tier:'legacy',discrete:false,renderer:raw,maxTextureSize};
 return {tier:'mid',discrete:false,renderer:raw,maxTextureSize};
}
export class Renderer3D{
 private gl:THREE.WebGLRenderer;private atmosphere:Atmosphere;private kit=new Kit();private world!:World;private entities!:Entities;private hud:Hud;private props=new Props(this.kit);private lava=new LavaFx();private vfx=new ToyVfx();private avatar?:IntroAvatar;scale:number;private castleHeld=false;private hudShown=false;private warmedArea='';
 private spriteBanks:THREE.Group[]=[];private spritesBuf:import('./sprite-pass.js').SpriteDraw[]=[];private lastSim?:Simulation;
 private loopScrollPx=0;private prevLoopKey='';private prevLoopCam=0;private prevLoopFrame=-1;
 readonly gpuTier:GpuTier;readonly gpuDiscrete:boolean;readonly gpuRenderer:string;readonly maxTextureSize:number;
 /** True while the held castle picture is shown (read by tools/visual3d). */
 held=false;
 constructor(private canvas:HTMLCanvasElement){
  const res=RESOLUTIONS[query.get('res')??''];this.scale=res?res/NES_H:Number(query.get('scale')??4);
  this.gl=new THREE.WebGLRenderer({canvas,antialias:false,alpha:false,preserveDrawingBuffer:false,powerPreference:'high-performance'});
  canvas.addEventListener('webglcontextlost',e=>e.preventDefault(),false);
  const gpu=detectGpuTier(this.gl.getContext());this.gpuTier=gpu.tier;this.gpuDiscrete=gpu.discrete;this.gpuRenderer=gpu.renderer;this.maxTextureSize=gpu.maxTextureSize;
  this.gl.info.autoReset=false;this.gl.localClippingEnabled=true;
  const shadowCap=this.gpuTier==='software'?512:(this.gpuTier==='low'||this.gpuTier==='legacy')?1024:2048;
  const askedQ=query.get('quality')??'';
  const initQ:Quality=(['ultra','high','low'].includes(askedQ)?askedQ:(this.gpuTier==='software'||this.gpuTier==='low'||this.gpuTier==='legacy')?'low':'high') as Quality;
  this.atmosphere=new Atmosphere(this.gl,NES_W*this.scale,NES_H*this.scale,initQ,shadowCap);
  this.hud=new Hud(this.scale);
  if(import.meta.env.DEV)(window as unknown as {render3d:Renderer3D}).render3d=this;
 }
 /** Internal render resolution by output height; gameplay and timing are unaffected (the simulation never sees the renderer). */
 setQuality(quality:Quality){this.atmosphere.setQuality(quality);}
 setResolution(height:number){
  const nextScale=height/NES_H;
  if(Math.abs(nextScale-this.scale)<1e-6)return;
  this.scale=nextScale;
  this.atmosphere.resize(NES_W*this.scale,height);
  this.hud.resize(this.scale);
 }
 async load(){
  await Promise.all([this.kit.load([...TILE_MODELS,...ACTOR_MODELS]),this.hud.load(),this.atmosphere.loadSkies('ground'),this.atmosphere.loadSkies('night')]);
  this.world=new World(this.kit);this.entities=new Entities(this.kit,query.has('debug'));
  this.spriteBanks=[this.world.group,this.entities.group,this.props.group];
  this.atmosphere.scene.add(this.world.group,this.entities.group,this.props.group,this.lava.group,this.vfx.group);
  this.avatar=new IntroAvatar(this.kit);
  this.prewarmActors();
 }
 /** Compile all actor & clipped bump-block SpritePass shaders upfront during loading so first enemy/mushroom/block spawns never hitch gameplay. */
 private prewarmActors(){
  const g=new THREE.Group();
  let idx=0;
  const place=(o:THREE.Object3D)=>{
   // Keep EVERY prewarmed actor/prop strictly inside the center of the camera & shadow frustum (x in [4..12], y in [3..9]) so Three.js never frustum-culls them during prewarm!
   const col=idx%9,row=Math.floor(idx/9);idx++;
   o.position.set(4+col*0.95,3.5+row*1.8,0);
   g.add(o);
  };
  const marioPrewarmClip=[new THREE.Plane(new THREE.Vector3(0,1,0),1000)];
  for(const name of ACTOR_MODELS){
   const inst=this.kit.instance(name);if(!inst)continue;
   if(name==='hammer_bro')dressHammerBro(new Actor(inst.root,inst.clips));
   if(name==='piranha')inst.root.traverse(o=>{const m=o as THREE.Mesh;if(m.isMesh){const ms=Array.isArray(m.material)?m.material:[m.material];ms.forEach(mat=>{mat.side=THREE.DoubleSide;});}});
   if(name==='mario')inst.root.traverse(o=>{const m=o as THREE.Mesh;if(m.isMesh){const ms=Array.isArray(m.material)?m.material:[m.material];ms.forEach(mat=>{mat.clippingPlanes=marioPrewarmClip;mat.clipShadows=true;});}});
   place(inst.root);
  }
  const debrisMesh=new THREE.Mesh(new THREE.BoxGeometry(0.42,0.42,0.42),new THREE.MeshStandardMaterial({color:0xb8521e,roughness:0.55}));
  debrisMesh.castShadow=debrisMesh.receiveShadow=true;debrisMesh.userData._prewarmMat=true;place(debrisMesh);
  const popCoin=new THREE.Mesh(coinGeometry(),GOLD);
  popCoin.castShadow=true;place(popCoin);
  place(createFireballRig().root);
  place(fireballGroup());
  const bubbleMesh=new THREE.Mesh(new THREE.SphereGeometry(0.16,12,8),airBubbleMaterial());
  bubbleMesh.castShadow=bubbleMesh.receiveShadow=false;place(bubbleMesh);
  const planes=[new THREE.Plane(new THREE.Vector3(1,0,0),100),new THREE.Plane(new THREE.Vector3(-1,0,0),100),new THREE.Plane(new THREE.Vector3(0,1,0),100),new THREE.Plane(new THREE.Vector3(0,-1,0),100)];
  for(const parts of [getDioramaUsedParts(),this.kit.parts('block_used'),this.kit.parts('block_brick'),this.kit.parts('block_brick_ug'),this.kit.parts('block_brick_castle'),this.kit.parts('block_brick_snow'),this.kit.parts('block_brick_water')]){
   if(!parts)continue;
   const bg=new THREE.Group();
   for(const part of parts){const m=part.material.clone();m.clippingPlanes=planes;m.clipShadows=true;m.polygonOffset=true;m.polygonOffsetFactor=m.polygonOffsetUnits=-1;const mesh=new THREE.Mesh(part.geometry,m);mesh.castShadow=mesh.receiveShadow=true;mesh.userData._prewarmMat=true;mesh.matrix.copy(part.matrix);mesh.matrixAutoUpdate=false;bg.add(mesh);}
   place(bg);
  }
  if(g.children.length){
   // Prewarm ALL actors, dressed Hammer Bro, firebars, bubbles, and bump-blocks in BOTH light permutations:
   // 1) Outdoor/Water (NUM_POINT_LIGHTS = 1) and 2) Castle/Underground (NUM_POINT_LIGHTS = 7) — zero mid-level shader compile freezes!
   this.world.setPrewarmLights(false);this.lava.setPrewarmLights(false);
   this.atmosphere.setTheme('ground');
   this.atmosphere.prewarm(g);
   this.world.setPrewarmLights(true);this.lava.setPrewarmLights(true);
   this.atmosphere.setTheme('castle');
   this.atmosphere.prewarm(g);
   this.world.setPrewarmLights(false);this.lava.setPrewarmLights(false);
   this.atmosphere.setTheme('ground');
   g.traverse(o=>{const m=o as THREE.Mesh;if(m.isMesh&&m.userData._prewarmMat)(m.material as THREE.Material).dispose();});
  }
 }
 render(s:Simulation){
  this.lastSim=s;
  this.gl.info.reset();
  // The title's unlit rows show the PPU backdrop, as the 2D view (renderer.ts startup): power-on grey/black/sky, and the rows after a game over or a demo.
  const startup=nativeStartupTitleShown(s.nativeStartupPicture,s.onTitle?'title':s.phase,s.nativeScreen)?s.nativeStartupPicture:undefined;
  const boot=startup&&!startup.rendering?'#'+nesPalette.colors[startup.backdrop].map(c=>c.toString(16).padStart(2,'0')).join(''):undefined;
  if(boot){this.world.group.visible=this.entities.group.visible=this.props.group.visible=this.lava.group.visible=this.vfx.group.visible=false;this.gl.setRenderTarget(null);this.gl.setClearColor(boot);this.gl.clear();return;}
  // After a castle victory the first InitializeArea frames keep the castle picture, as the 2D view does: the scene is not re-synced (the new area's
  // map and camera would show); the retainer leaves on the first frame, the status bar on the second (renderer.ts victoryHold).
  const held=s.phase==='intro'&&s.levelLoad?.engine===8&&s.levelLoad.task===0&&this.castleHeld;this.castleHeld=s.phase==='castle'||held;this.held=held;
  if(held){this.entities.hideRetainer();this.props.hideRetainer();this.atmosphere.render();
   if(this.hudShown&&s.levelLoad!.screen!==0){this.gl.autoClear=false;this.gl.clearDepth();this.gl.render(this.hud.scene,this.hud.camera);this.gl.autoClear=true;}return;}
  const screen=s.nativeScreen?nativeScreenPicture(s.nativeScreen,s.area.theme==='water'):undefined;
  const camPx=Math.floor(s.camera),over=s.gameOverScreen;const black=over?true:screen?!screen.world:['intro','gameover'].includes(s.phase)||s.pipeLoading||s.pipeClearing;
  const loopKey=`${s.level.id}/${s.area.id}/${s.area.theme}/${s.area.palette}`;
  if(loopKey!==this.prevLoopKey||s.frame<this.prevLoopFrame||s.phase==='intro'||s.phase==='title'||s.pipeLoading||s.pipeClearing){
   this.loopScrollPx=0;
  }else if(camPx<this.prevLoopCam-128){
   // Native castle maze loop-back (4-4, 7-4, 8-4) rewinds camera by a multiple of 256px (typically 1024px = 64 tiles).
   // Accumulate the exact rewind delta so panoramas, ambient embers, lava shaders, and torch lights stay 100% continuous across the loop!
   this.loopScrollPx+=Math.round((this.prevLoopCam-camPx)/256)*256;
  }
  this.prevLoopKey=loopKey;this.prevLoopCam=camPx;this.prevLoopFrame=s.frame;
  toyUniforms.uLoopScrollTiles.value=this.loopScrollPx/16;
  toyUniforms.uCamX.value=(camPx+128)/16;
  const look=areaLook(s.area),visualTheme=resolveVisualTheme(s.level.id,s.area.id,s.area.theme,look.night,look.snow);
  toyUniforms.uToyTime.value=s.frame/60;
  this.atmosphere.setTheme(visualTheme,s.area.id);
  // The intro screen hides the level, so the first play frame would compile all its shaders at once (a 150-200 ms freeze as play starts).
  // Once per area the level is also drawn during the intro, and the intro picture over it in the same frame: never seen, only compiled.
  const area=s.level.id+'/'+s.area.id,warm=black&&(s.phase==='intro'||s.pipeLoading||s.pipeClearing)&&this.warmedArea!==area;if(warm)this.warmedArea=area;
  for(const hide of warm?[false,true]:[black]){
   this.world.group.visible=this.entities.group.visible=this.props.group.visible=this.lava.group.visible=this.vfx.group.visible=!hide;
   this.atmosphere.setBlackout(hide);
   this.atmosphere.place(camPx);
   if(!hide){this.world.sync(s,camPx,warm);this.entities.sync(s,camPx);this.props.sync(s);this.lava.sync(s,camPx);this.vfx.sync(s,camPx,visualTheme,look.snow);if(warm){this.vfx.prewarm();this.lava.prewarm();this.atmosphere.compile();}}
   const sprites=this.spritesBuf;sprites.length=0;
   for(let bi=0;bi<this.spriteBanks.length;bi++){
    const bank=this.spriteBanks[bi],children=bank.children,isWorld=bank===this.world.group;
    for(let ci=0;ci<children.length;ci++){
     const root=children[ci];
     if(!root.visible)continue;
     const ns=root.userData.nativeSprite;
     if(isWorld&&!ns)continue;
     sprites.push({root,offset:ns?.offset??255,background:ns?.background??false,clipRow:ns?.clipRow,bgPlaneZ:ns?.bgPlaneZ});
    }
   }
   this.atmosphere.spritesFor(sprites,this.spriteBanks);
   if(screen&&hide){this.gl.setRenderTarget(null);this.gl.setClearColor(0x000000);this.gl.clear();}else this.atmosphere.render();
  }
  // Same visibility rule as the HUD's lives screen.
  if(screen?screen.avatar:s.phase==='intro'&&!(!s.introFromGameover&&s.introHiddenEarly||s.phaseFrame>=TRANSITIONS.introHiddenFromFrame))this.avatar?.render(this.gl,s.frame,Boolean(s.currentPlayer));
  if(this.hudShown=this.hud.draw(s,true)){this.gl.autoClear=false;this.gl.clearDepth();this.gl.render(this.hud.scene,this.hud.camera);this.gl.autoClear=true;}
 }
 /** What is still drawn by stand-ins (honest coverage reporting; read by tools/visual3d). */
 coverage(){return {missingModels:[...this.kit.missing].sort(),unmappedTiles:[...this.world.unmapped].sort((a,b)=>a-b),standIns:[...this.entities.standIns].sort()};}
 /** Renderer statistics of the last frame (for tools/visual3d/perf.ts). */
 stats(){const i=this.gl.info;return {calls:i.render.calls,triangles:i.render.triangles,geometries:i.memory.geometries,textures:i.memory.textures};}
 screenshot(){if(this.lastSim)this.render(this.lastSim);return this.canvas.toDataURL('image/png');}
}
