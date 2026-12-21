// Camera rig, Toybox themed sky domes/fog, sun + shadows, image-based light, background tilt-shift bokeh and post chain.
import * as THREE from 'three';
import {EffectComposer} from 'three/examples/jsm/postprocessing/EffectComposer.js';
import {SpritePass,type SpriteDraw} from './sprite-pass.js';
import {RenderPass} from 'three/examples/jsm/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {OutputPass} from 'three/examples/jsm/postprocessing/OutputPass.js';
import {ShaderPass} from 'three/examples/jsm/postprocessing/ShaderPass.js';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import {RGBELoader} from 'three/examples/jsm/loaders/RGBELoader.js';
import {GTAOPass} from 'three/examples/jsm/postprocessing/GTAOPass.js';
import {FXAAShader} from 'three/examples/jsm/shaders/FXAAShader.js';
import {SKY_IDS} from './asset-policy.js';
import {NES_W,NES_H,FOV,PITCH,ASPECT,DIST,TARGET_Y} from './coords.js';
import {GOLD} from './proc.js';
import {toyUniforms} from './toy-uniforms.js';
export {FOV,PITCH,ASPECT,DIST,TARGET_Y} from './coords.js';

const PH=import.meta.env.BASE_URL+'assets3d/ph/hdri/';
export const SKIES:Record<string,string>=SKY_IDS;
interface SkyEnv{env:THREE.Texture;rotation:number;sunDir:THREE.Vector3}
export type Quality='ultra'|'high'|'low';
export interface Theme{
 skyTop:string;skyMid:string;skyBottom:string;
 fog:string;fogNear:number;fogFar:number;
 sun:number;sunI:number;sunDir:[number,number,number];
 hemiSky:number;hemiGround:number;hemiI:number;
 env:number;bloom:number;
 rimColor:number;rimStrength:number;
 dofBlur:number;
}

export const THEMES:Record<string,Theme>={
 ground:{
  skyTop:'#2888ee',skyMid:'#68bcf8',skyBottom:'#d4eeff',
  fog:'#bce4fd',fogNear:46,fogFar:260,
  sun:0xfff3dc,sunI:3.15,sunDir:[-0.58,0.68,0.30],
  hemiSky:0x9ad2ff,hemiGround:0x54743c,hemiI:0.65,
  env:0.62,bloom:0.18,
  rimColor:0xfff6dc,rimStrength:0.34,dofBlur:0.18,
 },
 dusk:{
  skyTop:'#1e2864',skyMid:'#8c4a78',skyBottom:'#ffc274',
  fog:'#e8a074',fogNear:40,fogFar:240,
  sun:0xffb86c,sunI:3.1,sunDir:[-0.65,0.42,0.55],
  hemiSky:0x9482cc,hemiGround:0x583328,hemiI:0.62,
  env:0.55,bloom:0.26,
  rimColor:0xffcf88,rimStrength:0.52,dofBlur:0.18,
 },
 snow:{
  skyTop:'#3a96ee',skyMid:'#86c8fa',skyBottom:'#eaf6ff',
  fog:'#d6ecfb',fogNear:50,fogFar:275,
  sun:0xfff9ee,sunI:2.95,sunDir:[-0.48,0.70,0.52],
  hemiSky:0xd2ecff,hemiGround:0x829eb8,hemiI:0.78,
  env:0.70,bloom:0.16,
  rimColor:0xeaf7ff,rimStrength:0.38,dofBlur:0.18,
 },
 snowTwilight:{
  skyTop:'#728ec0',skyMid:'#bab6d8',skyBottom:'#f8d8d0',
  fog:'#d8d0de',fogNear:42,fogFar:245,
  sun:0xffdfc4,sunI:2.60,sunDir:[-0.58,0.50,0.54],
  hemiSky:0xbccae8,hemiGround:0x726882,hemiI:0.76,
  env:0.64,bloom:0.22,
  rimColor:0xffe4dc,rimStrength:0.46,dofBlur:0.18,
 },
 sky:{
  skyTop:'#1e6ed8',skyMid:'#5aaaf4',skyBottom:'#dceeff',
  fog:'#cce8ff',fogNear:34,fogFar:235,
  sun:0xfff5e2,sunI:2.85,sunDir:[-0.48,0.74,0.50],
  hemiSky:0xaad6ff,hemiGround:0x728eb8,hemiI:0.75,
  env:0.66,bloom:0.20,
  rimColor:0xffffff,rimStrength:0.42,dofBlur:0.85,
 },
 night:{
  skyTop:'#060c26',skyMid:'#122458',skyBottom:'#2c4688',
  fog:'#1f346c',fogNear:42,fogFar:245,
  sun:0xd0e2ff,sunI:2.05,sunDir:[-0.48,0.68,0.54],
  hemiSky:0x708ce2,hemiGround:0x243050,hemiI:0.56,
  env:0.42,bloom:0.28,
  rimColor:0xb4d6ff,rimStrength:0.50,dofBlur:0.18,
 },
 underground:{
  skyTop:'#050811',skyMid:'#0b1222',skyBottom:'#131e34',
  fog:'#0c1424',fogNear:24,fogFar:100,
  sun:0xdce8ff,sunI:2.05,sunDir:[-0.35,0.74,0.60],
  hemiSky:0x7e94c0,hemiGround:0x22283c,hemiI:0.86,
  env:0.46,bloom:0.32,
  rimColor:0x9ad8ff,rimStrength:0.44,dofBlur:0.18,
 },
 water:{
  skyTop:'#28bce8',skyMid:'#0d7cc4',skyBottom:'#083a74',
  fog:'#106eb4',fogNear:18,fogFar:95,
  sun:0xfff6e6,sunI:2.15,sunDir:[-0.22,0.88,0.44],
  hemiSky:0xbceaf2,hemiGround:0x487a76,hemiI:0.98,
  env:0.65,bloom:0.20,
  rimColor:0x8cf4ff,rimStrength:0.42,dofBlur:0.18,
 },
 castle:{
  skyTop:'#08080c',skyMid:'#151216',skyBottom:'#261610',
  fog:'#181110',fogNear:26,fogFar:122,
  sun:0xffe4c6,sunI:2.15,sunDir:[-0.32,0.70,0.62],
  hemiSky:0x8c94aa,hemiGround:0x8c3010,hemiI:0.88,
  env:0.48,bloom:0.38,
  rimColor:0xffa448,rimStrength:0.54,dofBlur:0.18,
 },
};

/** Punchy Pixar/Nintendo diorama colour finish: vibrant sunlit warmth, rich midtone contrast, subtle lens vignette. */
const GRADE={
 uniforms:{tDiffuse:{value:null},vibrance:{value:0.22},contrast:{value:0.085},warmth:{value:0.012},vignette:{value:0.12}},
 vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
 fragmentShader:`uniform sampler2D tDiffuse;uniform float vibrance,contrast,warmth,vignette;varying vec2 vUv;
 void main(){
  vec4 c=texture2D(tDiffuse,vUv);vec3 x=c.rgb;
  float l=dot(x,vec3(0.2126,0.7152,0.0722));
  float mx=max(x.r,max(x.g,x.b)),mn=min(x.r,min(x.g,x.b));
  x=mix(vec3(l),x,1.0+vibrance*(1.0-(mx-mn)));
  x=mix(x,x*x*(3.0-2.0*x),contrast*3.2);
  x+=vec3(warmth,warmth*0.45,-warmth*0.8);
  vec2 d=vUv-0.5;
  x*=1.0-vignette*dot(d,d)*1.8;
  gl_FragColor=vec4(clamp(x,0.0,1.0),c.a);
 }`
};

/**
 * Lightweight background-only Tilt-Shift / Miniature Bokeh DoF pass.
 * Runs right after the world RenderPass and BEFORE SpritePass, reading the world depth buffer so:
 * - Playable foreground (z = 0, distance ~DIST) is 100% razor-sharp (coc = 0).
 * - Background diorama hills, trees, arches and islands behind z = -2.2 soften smoothly into creamy miniature bokeh.
 * - Sprites (Mario, enemies, items) drawn afterward never bleed or blur.
 */
const WORLD_BOKEH={
 uniforms:{
  tDiffuse:{value:null},
  tDepth:{value:null},
  uResolution:{value:new THREE.Vector2(1024,960)},
  uCameraNear:{value:1.0},
  uCameraFar:{value:600.0},
  uFocusDist:{value:DIST},
  uBlurScale:{value:1.0},
 },
 vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
 fragmentShader:`
 uniform sampler2D tDiffuse;
 uniform sampler2D tDepth;
 uniform vec2 uResolution;
 uniform float uCameraNear,uCameraFar,uFocusDist,uBlurScale;
 varying vec2 vUv;
 float linearDepth(float d){
  float z=d*2.0-1.0;
  return (2.0*uCameraNear*uCameraFar)/(uCameraFar+uCameraNear-z*(uCameraFar-uCameraNear));
 }
 void main(){
  vec4 center=texture2D(tDiffuse,vUv);
  float d0=texture2D(tDepth,vUv).r;
  gl_FragDepth=d0;
  if(uBlurScale<=0.01){gl_FragColor=center;return;}
  // Leave the painted sky crisp (no haloing against hills) and keep the foreground plane razor sharp.
  if(d0>=0.9995){gl_FragColor=center;return;}
  float z0=linearDepth(d0);
  float coc=smoothstep(uFocusDist+2.6,uFocusDist+24.0,z0)*uBlurScale;
  if(coc<=0.015){gl_FragColor=center;return;}
  // 8-tap golden-angle bokeh disk scaled cleanly to output height (33% faster than 12-tap with matching blur quality).
  float radius=coc*(uResolution.y*0.0044);
  vec2 px=radius/uResolution;
  vec3 acc=center.rgb;
  float wSum=1.0;
  const float GA=2.39996323;
  for(int i=1;i<=8;i++){
   float fi=float(i);
   float r=sqrt(fi/8.0);
   float a=fi*GA;
   vec2 uv=clamp(vUv+vec2(cos(a),sin(a))*r*px,vec2(0.001),vec2(0.999));
   float ds=texture2D(tDepth,uv).r;
   // Reject sharp foreground samples so foreground blocks/pipes never bleed into the soft background.
   float zs=ds>=0.9995?uCameraFar:linearDepth(ds);
   float w=smoothstep(uFocusDist+1.6,uFocusDist+4.5,zs);
   acc+=texture2D(tDiffuse,uv).rgb*w;
   wSum+=w;
  }
  gl_FragColor=vec4(acc/wSum,center.a);
 }`
};

/** Painted Toybox sky textures (clean, vibrant, deterministic, zero external HDRI background haziness). */
function paintedSky(kind:'ground'|'dusk'|'snow'|'snowTwilight'):THREE.Texture{
 const W=1024,H=1024,c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d')!;
 const grad=g.createLinearGradient(0,0,0,H);
 if(kind==='ground'){
  // Photo 1: crisp sunlit cerulean sky fading cleanly into misty horizon
  grad.addColorStop(0,'#2486ee');
  grad.addColorStop(0.35,'#5cb2f8');
  grad.addColorStop(0.66,'#a8dafc');
  grad.addColorStop(0.84,'#d4eeff');
  grad.addColorStop(1,'#e8f6ff');
 }else if(kind==='dusk'){
  grad.addColorStop(0,'#161d52');
  grad.addColorStop(0.28,'#4f3470');
  grad.addColorStop(0.52,'#b85866');
  grad.addColorStop(0.70,'#f29b5b');
  grad.addColorStop(0.84,'#ffd58a');
  grad.addColorStop(1,'#ffe4a8');
 }else if(kind==='snow'){
  // Photo 5: crisp winter sky blue with soft pale-gold sunlit top-right
  grad.addColorStop(0,'#328ee8');
  grad.addColorStop(0.36,'#74bef8');
  grad.addColorStop(0.68,'#bce2fe');
  grad.addColorStop(0.86,'#e8f5ff');
  grad.addColorStop(1,'#f5fbff');
 }else{
  // Photo 6 (6-3): dreamy rose-gold winter sunrise over alpine valley!
  grad.addColorStop(0,'#6e89be');
  grad.addColorStop(0.30,'#a2aed4');
  grad.addColorStop(0.56,'#dbc2d4');
  grad.addColorStop(0.76,'#f9d6c6');
  grad.addColorStop(0.90,'#ffe8d4');
  grad.addColorStop(1,'#fff4e6');
 }
 g.fillStyle=grad;g.fillRect(0,0,W,H);
 // Soft sunlit glow in upper-right (matching Photo 1, 5, 6!)
 const sx=kind==='dusk'||kind==='snowTwilight'||kind==='snow'?W*0.86:W*0.18,sy=kind==='dusk'?H*0.64:kind==='snowTwilight'?H*0.52:H*0.12,sr=W*0.68;
 const sun=g.createRadialGradient(sx,sy,0,sx,sy,sr);
 if(kind==='dusk'||kind==='snowTwilight'){
  sun.addColorStop(0,'rgba(255,238,192,0.72)');
  sun.addColorStop(0.38,'rgba(255,196,142,0.32)');
  sun.addColorStop(1,'rgba(255,160,110,0)');
 }else{
  sun.addColorStop(0,'rgba(255,253,238,0.52)');
  sun.addColorStop(0.42,'rgba(255,250,235,0.18)');
  sun.addColorStop(1,'rgba(255,255,255,0)');
 }
 g.fillStyle=sun;g.fillRect(0,0,W,H);
 // Soft distant horizon cloud bank (subtle painted volume behind the 3D toybox clouds)
 const r=((seed:number)=>()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;})(kind==='dusk'?19:13);
 const hz=H*0.62;
 for(let i=0;i<22;i++){
  const cx=r()*W,cy=hz+(r()-0.4)*H*0.12,rad=48+r()*95;
  const col=kind==='dusk'?'rgba(255,204,160,0.22)':kind==='snowTwilight'?'rgba(255,238,242,0.34)':'rgba(255,255,255,0.34)';
  const b=g.createRadialGradient(cx,cy-rad*0.2,rad*0.1,cx,cy,rad);
  b.addColorStop(0,col);b.addColorStop(1,'rgba(255,255,255,0)');
  g.fillStyle=b;g.beginPath();g.arc(cx,cy,rad,0,7);g.fill();
 }
 const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t;
}

/** Fantasy moonlit starry night sky with Milky Way & crisp full moon. */
function nightSky():THREE.Texture{
 const W=2048,H=1920,c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d')!,r=((seed:number)=>()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;})(42);
 const hz=0.40*H,grad=g.createLinearGradient(0,0,0,H);
 grad.addColorStop(0,'#050a24');grad.addColorStop(0.28,'#101d52');grad.addColorStop(0.55,'#25377c');grad.addColorStop(0.8,'#3a488c');grad.addColorStop(1,'#242c5c');
 g.fillStyle=grad;g.fillRect(0,0,W,H);
 // Soft Milky Way diagonal haze
 g.save();g.translate(W*0.55,hz*0.5);g.rotate(-0.34);
 for(let i=0;i<55;i++){const x=(r()-0.5)*W*1.4,y=(r()-0.5)*95,rad=65+r()*140,h=g.createRadialGradient(x,y,0,x,y,rad);h.addColorStop(0,`rgba(${155+r()*60|0},${145+r()*55|0},255,0.08)`);h.addColorStop(1,'rgba(120,110,220,0)');g.fillStyle=h;g.fillRect(x-rad,y-rad,rad*2,rad*2);}
 for(let i=0;i<2400;i++){const x=(r()-0.5)*W*1.4,y=(r()+r()+r()-1.5)*75;g.fillStyle=`rgba(232,238,255,${0.25+r()*0.55})`;g.fillRect(x,y,1.4,1.4);}g.restore();
 for(let i=0;i<1300;i++){const x=r()*W,y=Math.pow(r(),1.25)*hz*1.25,big=r()<0.07,s=big?2.4+r()*2.0:0.9+r()*1.3,hue=r();
  g.fillStyle=hue<0.15?'#ffe2b4':hue<0.3?'#b4d4ff':'#ffffff';g.globalAlpha=(0.35+r()*0.65)*Math.min(1,(hz*1.25-y)/(hz*0.25));g.beginPath();g.arc(x,y,s,0,7);g.fill();
  if(big){const h=g.createRadialGradient(x,y,0,x,y,s*6);h.addColorStop(0,'rgba(210,228,255,0.42)');h.addColorStop(1,'rgba(210,228,255,0)');g.fillStyle=h;g.fillRect(x-s*6,y-s*6,s*12,s*12);}}
 // The photorealistic full moon (moon_full.png) is rendered as a crisp 3D luminous sky disc in backdrop.ts!
 g.globalAlpha=1;
 const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t;
}

/** Above-the-clouds sky (bonus areas). */
function cloudSky():THREE.Texture{
 const W=1024,H=1024,c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d')!,r=((seed:number)=>()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;})(7);
 const hz=0.52*H,grad=g.createLinearGradient(0,0,0,H);grad.addColorStop(0,'#1452c4');grad.addColorStop(0.35,'#3285e8');grad.addColorStop(0.65,'#92cbf8');grad.addColorStop(1,'#e2f2ff');
 g.fillStyle=grad;g.fillRect(0,0,W,H);
 const sun=g.createRadialGradient(-W*0.05,-H*0.05,0,-W*0.05,-H*0.05,W*0.7);sun.addColorStop(0,'rgba(255,248,220,0.55)');sun.addColorStop(1,'rgba(255,248,220,0)');g.fillStyle=sun;g.fillRect(0,0,W,H);
 for(let i=0;i<26;i++){const cx=r()*W,base=hz*(0.98+r()*0.06),h=24+r()*90,w=60+r()*130;
  for(let k=0;k<10;k++){const x=cx+(r()-0.5)*w,y=base-r()*h,rad=16+r()*38,b=g.createRadialGradient(x-rad*0.35,y-rad*0.35,rad*0.1,x,y,rad);
   b.addColorStop(0,'rgba(255,253,246,0.95)');b.addColorStop(0.7,'rgba(226,238,252,0.85)');b.addColorStop(1,'rgba(190,214,244,0)');g.fillStyle=b;g.beginPath();g.arc(x,y,rad,0,7);g.fill();}}
 const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t;
}

export class Atmosphere{
 readonly scene=new THREE.Scene();readonly camera=new THREE.PerspectiveCamera(FOV,ASPECT,1,600);
 readonly sun=new THREE.DirectionalLight(0xffffff,3);readonly hemi=new THREE.HemisphereLight(0xffffff,0x444444,1);
 private sprites?:SpritePass;private banks:THREE.Group[]=[];private composer!:EffectComposer;
 private bloomStrength=0.20;private bloom?:UnrealBloomPass;private bokeh?:ShaderPass;
 private theme='';private sky:THREE.Texture|null=null;private black=false;private fog:THREE.Fog|null=null;
 private skies=new Map<string,SkyEnv>();private skyLoads=new Map<string,Promise<void>>();
 private paintedSkies=new Map<string,THREE.Texture>();private gradient?:THREE.Texture;
 private sunDir=new THREE.Vector3(-0.42,0.78,0.52).normalize();
 private fallbackEnv:THREE.Texture|null=null;private pmrem?:THREE.PMREMGenerator;private canHalfFloatRT=false;private builtUltra=false;
 private gtao?:GTAOPass;private fxaa?:ShaderPass;private dofBlur=1.0;

 constructor(readonly renderer:THREE.WebGLRenderer,width:number,height:number,private quality:Quality,private shadowCap=2048){
  renderer.setPixelRatio(1);renderer.setSize(width,height,false);
  renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.02;
  renderer.shadowMap.enabled=shadowCap>0;renderer.shadowMap.type=shadowCap>=1024?THREE.PCFSoftShadowMap:THREE.BasicShadowMap;
  this.canHalfFloatRT=renderer.extensions.has('EXT_color_buffer_half_float')||renderer.extensions.has('EXT_color_buffer_float');
  if(this.canHalfFloatRT){
   try{
    this.pmrem=new THREE.PMREMGenerator(renderer);
    this.fallbackEnv=this.pmrem.fromScene(new RoomEnvironment(),0.04).texture;
    this.scene.environment=this.fallbackEnv;
    GOLD.envMap=this.fallbackEnv;
   }catch(e){
    console.warn('3d: PMREM unavailable, using direct lighting',e);
    this.pmrem=undefined;this.fallbackEnv=null;this.scene.environment=null;
   }
  }
  this.sun.castShadow=shadowCap>0;const sc=this.sun.shadow.camera;sc.left=-14;sc.right=14;sc.top=13;sc.bottom=-8;sc.near=1;sc.far=95;
  this.sun.shadow.bias=-0.0004;this.sun.shadow.normalBias=0.03;this.sun.shadow.radius=3;
  this.scene.add(this.sun,this.sun.target,this.hemi);
  this.build(width,height);
 }

 setQuality(quality:Quality){
  if(quality===this.quality)return;
  const needRebuild=(quality==='ultra')!==this.builtUltra;
  this.quality=quality;
  if(needRebuild){
   const size=this.renderer.getSize(new THREE.Vector2());
   this.build(size.x,size.y);
  }else{
   // Fast zero-hang toggle between low & high: keep EffectComposer, shadow map, and compiled SpritePass shaders intact!
   this.syncPassFlags();
  }
 }

 private syncPassFlags(){
  const glow=this.quality!=='low';
  if(this.bokeh)this.bokeh.enabled=glow&&!this.black&&this.dofBlur>0.01;
  if(this.bloom)this.bloom.enabled=glow;
  if(this.fxaa)this.fxaa.enabled=this.quality==='high';
  // On Low, keep soft shadows enabled only if already cheap; disabling shadow updates on Low would darken contrast, so keep 2048 map intact with zero stall.
 }

 private build(width:number,height:number){
  const ultra=this.quality==='ultra';
  this.builtUltra=ultra;
  this.gtao?.dispose();this.bloom?.dispose();this.fxaa?.dispose();this.bokeh?.dispose();
  this.gtao=this.bloom=this.fxaa=this.bokeh=undefined;this.composer?.dispose();
  const shadowRes=this.shadowCap<=0?0:ultra?Math.min(4096,Math.max(2048,this.shadowCap*2)):this.shadowCap;
  if(shadowRes>0&&(this.sun.shadow.mapSize.x!==shadowRes||!this.sun.shadow.map)){
   this.sun.shadow.mapSize.set(shadowRes,shadowRes);this.sun.shadow.map?.dispose();this.sun.shadow.map=null;
  }
  const rtType=this.canHalfFloatRT?THREE.HalfFloatType:THREE.UnsignedByteType;
  const target=new THREE.WebGLRenderTarget(width,height,{type:rtType,samples:ultra?4:0});
  this.composer=new EffectComposer(this.renderer,target);this.composer.setPixelRatio(1);this.composer.setSize(width,height);
  for(const rt of [this.composer.renderTarget1,this.composer.renderTarget2])rt.depthTexture=new THREE.DepthTexture(width,height,THREE.UnsignedIntType);
  // Keep SpritePass alive across quality changes so cloned actor materials never recompile mid-game!
  if(!this.sprites)this.sprites=new SpritePass(this.scene,this.camera,this.banks,rtType);
  this.sprites.setSize(width,height);
  const world=new RenderPass(this.scene,this.camera),renderWorld=world.render.bind(world);
  world.render=(...args)=>this.sprites!.worldOnly(()=>renderWorld(...args));
  this.composer.addPass(world);
  if(ultra){
   this.gtao=new GTAOPass(this.scene,this.camera,width,height);
   this.gtao.updateGtaoMaterial({radius:0.55,distanceExponent:1.5,thickness:1,scale:1.15,samples:16});
   this.gtao.blendIntensity=0.72;
   const renderAO=this.gtao.render.bind(this.gtao);
   this.gtao.render=(...args)=>this.sprites!.worldOnly(()=>renderAO(...args),true);
   this.composer.addPass(this.gtao);
  }
  // Keep bokeh, bloom, and fxaa mounted so switching between low and high is an instant flag flip (0ms, zero stutter).
  this.bokeh=new ShaderPass(WORLD_BOKEH);
  this.bokeh.material.depthTest=true;
  this.bokeh.material.depthWrite=true;
  this.bokeh.material.depthFunc=THREE.AlwaysDepth;
  this.bokeh.material.uniforms.uResolution.value.set(width,height);
  this.bokeh.material.uniforms.uBlurScale.value=this.dofBlur;
  const origBokeh=this.bokeh.render.bind(this.bokeh);
  this.bokeh.render=(renderer,writeBuffer,readBuffer,deltaTime,maskActive)=>{
   this.bokeh!.material.uniforms.tDepth.value=readBuffer.depthTexture;
   origBokeh(renderer,writeBuffer,readBuffer,deltaTime,maskActive);
  };
  this.composer.addPass(this.bokeh);
  this.composer.addPass(this.sprites);
  this.bloom=new UnrealBloomPass(new THREE.Vector2(width/2,height/2),this.bloomStrength,0.55,0.92);
  this.composer.addPass(this.bloom);
  this.composer.addPass(new OutputPass());
  this.composer.addPass(new ShaderPass(GRADE));
  this.fxaa=new ShaderPass(FXAAShader);
  this.fxaa.material.uniforms.resolution.value.set(1/width,1/height);
  this.composer.addPass(this.fxaa);
  this.syncPassFlags();
 }

 /** Load the studio/sky HDRI purely for crisp PBR environment reflections (gold blocks, glossy pipes, water). */
 async loadSkies(key='ground'){
  if(!this.pmrem)return;
  const id=SKIES[key];if(!id)return;
  const existing=this.skyLoads.get(id);if(existing)return existing;
  const load=async()=>{
   // HalfFloatType is required for linear filtering across mobile WebGL2 GPUs (FloatType lacks OES_texture_float_linear on many Android devices and causes black PBR meshes).
   const hdr=await new RGBELoader().setDataType(THREE.HalfFloatType).loadAsync(PH+id+'_2k.hdr');
   const img=hdr.image as unknown as {data:Uint16Array;width:number;height:number};
   const maxHalf=THREE.DataUtils.toHalfFloat(64);
   let best=0,bi=0;
   for(let i=0;i<img.width*img.height;i++){
    const o=i*4;
    const r=THREE.DataUtils.fromHalfFloat(img.data[o]),g=THREE.DataUtils.fromHalfFloat(img.data[o+1]),b=THREE.DataUtils.fromHalfFloat(img.data[o+2]);
    // Clamp ultra-bright sun pixels so FP16 PMREM Gaussian blur never overflows to Infinity/NaN on mediump mobile GPUs.
    if(!Number.isFinite(r)||r>64)img.data[o]=maxHalf;
    if(!Number.isFinite(g)||g>64)img.data[o+1]=maxHalf;
    if(!Number.isFinite(b)||b>64)img.data[o+2]=maxHalf;
    const l=(Number.isFinite(r)?r:0)+(Number.isFinite(g)?g:0)+(Number.isFinite(b)?b:0);
    if(l>best){best=l;bi=i;}
   }
   const u=(bi%img.width+0.5)/img.width,v=(Math.floor(bi/img.width)+0.5)/img.height,lat=Math.max(0.35,Math.abs((0.5-v)*Math.PI)),lon=(u-0.5)*2*Math.PI;
   const rotation=Math.atan2(0.75,-0.55)-lon;
   const sunDir=new THREE.Vector3(Math.cos(lat)*Math.cos(lon+rotation),Math.sin(lat),Math.cos(lat)*Math.sin(lon+rotation)).normalize();
   hdr.mapping=THREE.EquirectangularReflectionMapping;hdr.needsUpdate=true;
   const env=this.pmrem!.fromEquirectangular(hdr).texture;hdr.dispose();
   const sky={env,rotation,sunDir};
   for(const [theme,photo] of Object.entries(SKIES))if(photo===id)this.skies.set(theme,sky);
   if(this.theme){const cur=this.theme;this.theme='';this.setTheme(cur);}
  };
  const pending=load().catch(e=>{console.warn('3d: env',id,'unavailable, using fallback room env',e);});
  this.skyLoads.set(id,pending);return pending;
 }

 private getPaintedSky(key:string):THREE.Texture|undefined{
  let t=this.paintedSkies.get(key);
  if(t)return t;
  if(key==='ground'||key==='dusk'||key==='snow'||key==='snowTwilight')t=paintedSky(key);
  else if(key==='night')t=nightSky();
  else if(key==='sky')t=cloudSky();
  if(t)this.paintedSkies.set(key,t);
  return t;
 }

 setTheme(name:string,areaId=''){
  const key=areaId.includes('sky')&&name!=='night'?'sky':name;
  if(key===this.theme)return;
  this.theme=key;
  const t=THEMES[key]??THEMES.ground;
  if(SKIES[key]&&!this.skies.has(key))void this.loadSkies(key);

  const painted=this.getPaintedSky(key);
  if(painted){
   this.sky=painted;
  }else{
   const c=document.createElement('canvas');c.width=4;c.height=256;const g=c.getContext('2d')!,grad=g.createLinearGradient(0,0,0,256);
   grad.addColorStop(0,t.skyTop);grad.addColorStop(0.55,t.skyMid);grad.addColorStop(1,t.skyBottom);g.fillStyle=grad;g.fillRect(0,0,4,256);
   this.gradient?.dispose();const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;this.sky=this.gradient=tex;
  }

  this.fog=new THREE.Fog(t.fog,t.fogNear,t.fogFar);
  this.sun.color.setHex(t.sun);this.sun.intensity=t.sunI;
  this.sunDir.set(...t.sunDir).normalize();
  this.hemi.color.setHex(t.hemiSky);this.hemi.groundColor.setHex(t.hemiGround);this.hemi.intensity=t.hemiI;
  this.scene.environmentIntensity=t.env;
  this.bloomStrength=t.bloom;if(this.bloom)this.bloom.strength=t.bloom;
  this.dofBlur=t.dofBlur;if(this.bokeh)this.bokeh.material.uniforms.uBlurScale.value=t.dofBlur;

  const lightSky=this.skies.get(key)??this.skies.get('ground');
  const envTex=lightSky?.env??this.fallbackEnv;
  this.scene.environment=envTex;
  if(!envTex)this.hemi.intensity=t.hemiI+0.45;
  this.scene.environmentRotation.set(0,lightSky?.rotation??0,0);
  this.scene.backgroundRotation.set(0,0,0);
  this.scene.backgroundIntensity=1.0;

  // Sync shared Toybox shader uniforms (rim-lighting & underwater caustic switch)
  toyUniforms.uRimColor.value.setHex(t.rimColor);
  toyUniforms.uRimStrength.value=t.rimStrength;
  toyUniforms.uWaterMode.value=key==='water'?1.0:0.0;

  this.applyBlackout();
 }

 setBlackout(on:boolean){if(on===this.black)return;this.black=on;this.applyBlackout();}
 private applyBlackout(){
  this.scene.background=this.black?new THREE.Color(0x000000):this.sky;
  this.scene.fog=this.black?null:this.fog;
  if(this.bokeh)this.bokeh.material.uniforms.uBlurScale.value=this.black?0:this.dofBlur;
  this.syncPassFlags();
 }

 place(camPx:number){
  const cx=(camPx+128)/16;this.camera.position.set(cx,TARGET_Y+DIST*Math.sin(PITCH),DIST*Math.cos(PITCH));this.camera.lookAt(cx,TARGET_Y,0);
  const texel=28/this.sun.shadow.mapSize.x,sx=Math.round(cx/texel)*texel;
  this.sun.target.position.set(sx,4,0);this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir,40);this.sun.target.updateMatrixWorld();
 }

 resize(width:number,height:number){
  this.renderer.setSize(width,height,false);this.composer.setSize(width,height);
  this.bloom?.resolution.set(width/2,height/2);
  this.fxaa?.material.uniforms.resolution.value.set(1/width,1/height);
  this.bokeh?.material.uniforms.uResolution.value.set(width,height);
 }
 spritesFor(draws:SpriteDraw[],banks:THREE.Group[]){this.banks.splice(0,this.banks.length,...banks);this.sprites!.draws=draws;}
 /** Compile shaders for a temporary group of actors/props through main scene, SpritePass (normal & background-priority), and direct Low path before gameplay starts. */
 prewarm(group:THREE.Group){
  this.scene.add(group);
  this.place(0);
  const draws:SpriteDraw[]=[];
  for(let i=0;i<group.children.length;i++)draws.push({root:group.children[i],offset:128,background:i===0});
  this.spritesFor(draws,[group]);
  this.composer.render();
  // Also prewarm direct single-pass render (Low quality fast path) so dropping to Low never triggers a mid-game shader compile.
  this.renderer.setRenderTarget(null);
  this.renderer.render(this.scene,this.camera);
  this.spritesFor([],[]);
  this.scene.remove(group);
 }
 /** Compile every material currently in the scene for BOTH EffectComposer HDR (High) and direct-to-screen (Low) targets behind the intro screen so scrolling or Auto quality switches NEVER stall! */
 compile(){
  const prev=this.renderer.getRenderTarget();
  // 1) EffectComposer linear-HDR target programs (High/Ultra + SpritePass background-priority)
  this.renderer.setRenderTarget(this.composer.renderTarget1);
  this.renderer.compile(this.scene,this.camera);
  // 2) Direct-to-screen tone-mapped sRGB programs (Low fast-path)
  this.renderer.setRenderTarget(null);
  this.renderer.compile(this.scene,this.camera);
  this.renderer.setRenderTarget(prev);
 }
 render(){
  // On Low quality (when no background-priority sprite needs OAM pipe/block masking), render directly to screen in ONE pass:
  // skips EffectComposer offscreen FBOs, SpritePass reparenting/copy, OutputPass, and GRADE — 3x faster on weak laptops, Safari, mobile, and software WebGL!
  if(this.quality==='low'&&!this.black&&!this.sprites?.hasBackgroundDraw()){
   this.renderer.setRenderTarget(null);
   this.renderer.render(this.scene,this.camera);
   return;
  }
  this.composer.render();
 }
}
