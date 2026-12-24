// Tile layer: every frame the visible tiles of the live simulation map are written into instanced pools (blocks, pipes, castle), so broken bricks, bumps and
// used blocks follow the simulation exactly. Static scenery/pole come from the area layout and are rebuilt when the area changes.
import * as THREE from 'three';
import type {Simulation} from '../simulation.js';
import {Kit,type Part} from './kit.js';
import {DIST,PITCH,TARGET_Y} from './coords.js';
import {procBlock,procPipe,procCoin,procDeco,cannonPedestal,LIQUIDS,lavaTime} from './proc.js';
import {kindOf,kindIn,isPipeTop,isPipeBody,PIECES} from './semantics.js';
import {analyseArea} from './layout.js';
import {buildStatics,disposeGroup} from './scenery.js';
import {buildBackdrop,type LightSpot} from './backdrop.js';
import {resolveVisualTheme,toyUniforms} from './toy-uniforms.js';
import {dioramaBlockParts,batchStaticDioramaGroup} from './diorama-poc.js';
import {nativeFlagSprites} from '../native-flag-picture.js';
import {makeFlag,waveFlag} from './flag.js';
import {liftRopeColumns,rotatedPalette} from '../view-rules.js';
import {nativePlatformObject,platformMotionModel} from '../platform-motion.js';
import graphics from '../../assets/graphics/graphics-manifest.json';
import nesPalette from '../../assets/nes-rgb-palette.json';
const nativePalettes=graphics.palette_observations.map(o=>o.palette);
const CELL_KEY_COLS=512,CELL_KEY_ROWS=16;
const CELL_KEYS:string[]=Array.from({length:CELL_KEY_COLS*CELL_KEY_ROWS},(_,idx)=>`${idx>>4},${idx&15}`);
function cellKey(col:number,row:number):string{
 return (col>=0&&col<CELL_KEY_COLS&&row>=0&&row<CELL_KEY_ROWS)?CELL_KEYS[(col<<4)|row]:`${col},${row}`;
}
const ID_MAT_EPS=1e-6;
function isIdentityMat(m:THREE.Matrix4):boolean{
 const e=m.elements;
 return Math.abs(e[0]-1)<ID_MAT_EPS&&Math.abs(e[5]-1)<ID_MAT_EPS&&Math.abs(e[10]-1)<ID_MAT_EPS&&Math.abs(e[15]-1)<ID_MAT_EPS
  &&Math.abs(e[1])<ID_MAT_EPS&&Math.abs(e[2])<ID_MAT_EPS&&Math.abs(e[3])<ID_MAT_EPS&&Math.abs(e[4])<ID_MAT_EPS
  &&Math.abs(e[6])<ID_MAT_EPS&&Math.abs(e[7])<ID_MAT_EPS&&Math.abs(e[8])<ID_MAT_EPS&&Math.abs(e[9])<ID_MAT_EPS
  &&Math.abs(e[11])<ID_MAT_EPS&&Math.abs(e[12])<ID_MAT_EPS&&Math.abs(e[13])<ID_MAT_EPS&&Math.abs(e[14])<ID_MAT_EPS;
}
class Pool{
 private meshes:THREE.InstancedMesh[]=[];private isId:boolean[]=[];private n=0;private prevN=-1;private dirty=false;private tmp=new THREE.Matrix4();
 constructor(private parts:Part[],private cap:number,group:THREE.Group,varied=false,castShadow=true){
  for(const p of parts){if(varied)vary(p.material);const m=new THREE.InstancedMesh(p.geometry,p.material,cap);m.castShadow=castShadow&&!p.geometry.userData.noShadow&&!p.material.userData.noShadow;m.receiveShadow=true;m.frustumCulled=false;m.matrixAutoUpdate=false;m.updateMatrix();m.count=0;m.visible=false;group.add(m);this.meshes.push(m);this.isId.push(isIdentityMat(p.matrix));}
 }
 begin(){this.n=0;this.dirty=false;}
 addPos(x:number,y:number,z:number){
  if(this.n>=this.cap)return;
  const idx=this.n*16;
  for(let i=0;i<this.parts.length;i++){
   const arr=this.meshes[i].instanceMatrix.array as Float32Array;
   if(this.isId[i]){
    if(!this.dirty){
     if(arr[idx+12]!==x||arr[idx+13]!==y||arr[idx+14]!==z||arr[idx]!==1||arr[idx+5]!==1||arr[idx+10]!==1||arr[idx+1]!==0||arr[idx+4]!==0||arr[idx+8]!==0||arr[idx+2]!==0)this.dirty=true;
    }
    if(this.dirty){
     arr[idx]=1;arr[idx+1]=0;arr[idx+2]=0;arr[idx+3]=0;
     arr[idx+4]=0;arr[idx+5]=1;arr[idx+6]=0;arr[idx+7]=0;
     arr[idx+8]=0;arr[idx+9]=0;arr[idx+10]=1;arr[idx+11]=0;
     arr[idx+12]=x;arr[idx+13]=y;arr[idx+14]=z;arr[idx+15]=1;
    }
   }else{
    const pe=this.parts[i].matrix.elements;
    const tx=pe[12]+x,ty=pe[13]+y,tz=pe[14]+z;
    if(!this.dirty){
     if(arr[idx+12]!==tx||arr[idx+13]!==ty||arr[idx+14]!==tz||arr[idx]!==pe[0]||arr[idx+5]!==pe[5]||arr[idx+10]!==pe[10])this.dirty=true;
    }
    if(this.dirty){
     arr.set(pe,idx);
     arr[idx+12]=tx;arr[idx+13]=ty;arr[idx+14]=tz;
    }
   }
  }
  this.n++;
 }
 add(m:THREE.Matrix4){
  if(this.n>=this.cap)return;
  const idx=this.n*16;
  for(let i=0;i<this.parts.length;i++){
   const te=this.isId[i]?m.elements:this.tmp.multiplyMatrices(m,this.parts[i].matrix).elements;
   const arr=this.meshes[i].instanceMatrix.array as Float32Array;
   if(!this.dirty){
    for(let k=0;k<16;k++){if(arr[idx+k]!==te[k]){this.dirty=true;break;}}
   }
   if(this.dirty)arr.set(te,idx);
  }
  this.n++;
 }
 end(){
  const changed=this.dirty||this.n!==this.prevN;
  this.prevN=this.n;
  for(let i=0;i<this.meshes.length;i++){
   const m=this.meshes[i];
   m.count=this.n;
   m.visible=this.n>0;
   if(changed&&this.n>0){
    m.instanceMatrix.clearUpdateRanges();
    m.instanceMatrix.addUpdateRange(0,this.n*16);
    m.instanceMatrix.needsUpdate=true;
   }
  }
 }
}
/** Per-block variety for stone/soil/brick pieces, so walls of identical blocks stop looking copy-pasted: from the block's TILE cell (stable while a brick
 * bumps) each instance gets a mirror of its texture in u and/or v; the colour stays the same, as every block of one kind is one colour in 2D. UV mirroring is safe for the normal map: without
 * a tangent attribute three.js derives the tangent frame from the UV derivatives. Render-only; one shader variant per material. */
/** Diameter of the trunk model in tiles (assets3d/models/trunk.glb). */
export const TRUNK_WIDTH=0.72;
/** How far castle walls stand behind the play plane (their 1-tile blocks then clear Mario and the ground's front half). */
const CASTLE_BACK=-1.1;
/** Inject animated world-space underwater caustic light shimmer onto submerged Toybox tiles/pipes. */
function injectTileCaustics(material:THREE.Material){
 const m=material as THREE.MeshStandardMaterial;if(!m.isMeshStandardMaterial||m.userData.toyCaust)return;m.userData.toyCaust=true;
 const prev=m.onBeforeCompile;
 m.onBeforeCompile=(sh,renderer)=>{
  prev?.(sh,renderer);
  sh.uniforms.uToyTime=toyUniforms.uToyTime;
  sh.vertexShader=sh.vertexShader
   .replace('#include <common>','#include <common>\nvarying vec3 vTileW;\nvarying vec3 vTileN;')
   .replace('#include <begin_vertex>',`#include <begin_vertex>
   {
    vec4 tw=vec4(transformed,1.0);
    #ifdef USE_INSTANCING
    tw=instanceMatrix*tw;
    #endif
    vTileW=(modelMatrix*tw).xyz;
    vTileN=normal;
   }`);
  sh.fragmentShader=sh.fragmentShader
   .replace('#include <common>',`#include <common>
   uniform float uToyTime;varying vec3 vTileW;varying vec3 vTileN;
   float tileCaust(vec2 p,float t){
    // Razor-clean sinuous fine-filament underwater caustic ribbons (zero muddy blotches, zero NaN!)
    vec2 a=p*1.85+vec2(t*0.48,-t*0.28);
    vec2 b=p*2.95+vec2(-t*0.36,t*0.42);
    float w1=abs(sin(a.x+sin(a.y+t*0.60))*cos(a.y+cos(a.x-t*0.54)));
    float w2=abs(sin(b.x-cos(b.y-t*0.44))*cos(b.y+sin(b.x+t*0.68)));
    float f1=pow(1.0-clamp(w1,0.0,1.0),15.0);
    float f2=pow(1.0-clamp(w2,0.0,1.0),15.0);
    return clamp(f1*0.75+f2*0.60,0.0,1.0);
   }`)
   .replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
   // Crisp luminous sinuous caustic filaments concentrated STRICTLY on top stone ledges & fading cleanly across the top 1.2 front brick rows (Photo 2!)
   float isTop=smoothstep(0.45,0.85,vTileN.y);
   float upperFront=smoothstep(1.05,2.05,vTileW.y);
   float caustMask=mix(0.28*upperFront,0.82,isTop);
   vec2 cUv=vTileN.y>0.5?vTileW.xz:(vTileW.xy+vec2(vTileW.z*0.25,0.0));
   float wc=tileCaust(cUv*1.22,uToyTime*0.70);
   totalEmissiveRadiance+=vec3(0.48,0.94,0.96)*wc*0.32*caustMask;`);
 };
 const prevKey=m.customProgramCacheKey?.bind(m);
 m.customProgramCacheKey=()=>(prevKey?prevKey()+'|':'')+'toy-tile-caust-v1';
 m.needsUpdate=true;
}
const VARY=/^(block_(ground|brick|hard|wall)|castle_(brick|crenel|dark))/;
/** Map gameplay tile names to our Blender-sculpted Toybox PBR .glb blocks! */
const TOYBOX_TILE_MAP:Record<string,string>={
 block_brick:'tb_brick',
 block_brick_ug:'tb_brick_ug',
 block_brick_castle:'tb_brick_castle',
 block_ground:'tb_ground',
 block_ground_top:'tb_ground_top',
 block_ground_top_snow:'tb_ground_top_snow',
 block_ground_snow:'tb_ground_snow',
 block_ground_ug:'tb_ground_ug',
 block_ground_castle:'tb_ground_castle',
 block_seabed_water:'tb_ground_water',
 block_seabed:'tb_ground_water',
 block_wall:'tb_brick',
 block_wall_ug:'tb_brick_ug',
 block_wall_castle:'tb_brick_castle',
 block_hard:'tb_hard',
 block_hard_ug:'tb_hard_ug',
 block_hard_castle:'tb_hard_castle',
 block_hard_snow:'tb_hard_snow',
 block_question:'tb_question',
 block_used:'tb_used',
 pipe_top:'tb_pipe_top',
 pipe_body:'tb_pipe_body',
 coin_tile:'tb_coin',
 axe:'tb_axe',
 pulley:'tb_pulley',
 pulley_r:'tb_pulley',
 block_bridge:'tb_bridge',
 deco_rail:'tb_rail',
 block_bowser_bridge:'tb_bowser_bridge',
 deco_fence:'tb_fence',
 deco_fence_snow:'tb_fence_snow',
 deco_coral:'tb_coral_tile',
 plat_mush_l:'tb_mush_l',
 plat_mush_m:'tb_mush_m',
 plat_mush_r:'tb_mush_r',
 mush_stem:'tb_mush_stem',
 plat_tree_l:'tb_tree_plat_l',
 plat_tree_m:'tb_tree_plat_m',
 plat_tree_r:'tb_tree_plat_r',
 plat_tree_l_snow:'tb_tree_plat_l_snow',
 plat_tree_m_snow:'tb_tree_plat_m_snow',
 plat_tree_r_snow:'tb_tree_plat_r_snow',
 trunk:'tb_trunk',
};
/** Subtle procedural micro-grain roughness & colour variation on sculpted Toybox blocks. */
function enhanceToyBlockMaterial(material:THREE.Material){
 const m=material as THREE.MeshStandardMaterial;if(!m.isMeshStandardMaterial||m.userData.tbGrain)return;m.userData.tbGrain=true;
 const prev=m.onBeforeCompile;
 m.onBeforeCompile=(sh,r)=>{
  prev?.(sh,r);
  sh.vertexShader=sh.vertexShader
   .replace('#include <common>','#include <common>\nvarying vec3 vTbPos;')
   .replace('#include <begin_vertex>',`#include <begin_vertex>
   {
    vec4 wp=vec4(transformed,1.0);
    #ifdef USE_INSTANCING
    wp=instanceMatrix*wp;
    #endif
    vTbPos=(modelMatrix*wp).xyz;
   }`);
  sh.fragmentShader=sh.fragmentShader
   .replace('#include <common>',`#include <common>
   varying vec3 vTbPos;
   float tbHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
   float tbNoise(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.0-2.0*f);return mix(mix(tbHash(i),tbHash(i+vec2(1,0)),u.x),mix(tbHash(i+vec2(0,1)),tbHash(i+vec2(1,1)),u.x),u.y);}`)
   .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
   float micro=tbNoise(vTbPos.xy*8.5+vTbPos.z*5.0);
   roughnessFactor=clamp(roughnessFactor+(micro-0.5)*0.08,0.12,0.98);`)
   .replace('#include <color_fragment>',`#include <color_fragment>
   float gVar=tbNoise(vTbPos.xy*4.2+vTbPos.z*3.0);
   diffuseColor.rgb*=0.95+0.10*gVar;`);
 };
 const prevKey=m.customProgramCacheKey?.bind(m);
 m.customProgramCacheKey=()=>(prevKey?prevKey()+'|':'')+'tb-block-grain-v1';
 m.needsUpdate=true;
}
function vary(material:THREE.Material){
 const m=material as THREE.MeshStandardMaterial;if(m.userData.varied)return;m.userData.varied=true;
 m.onBeforeCompile=sh=>{
  sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vVary;').replace('#include <uv_vertex>',`#include <uv_vertex>
#ifdef USE_INSTANCING
 vec2 cell=floor(instanceMatrix[3].xy);
 vVary=fract(sin(vec3(dot(cell,vec2(127.1,311.7)),dot(cell,vec2(269.5,183.3)),dot(cell,vec2(419.2,371.9))))*43758.5453);
 vec2 fl=step(0.5,vVary.xy);
 #ifdef USE_MAP
 vMapUv=mix(vMapUv,1.0-vMapUv,fl);
 #endif
 #ifdef USE_NORMALMAP
 vNormalMapUv=mix(vNormalMapUv,1.0-vNormalMapUv,fl);
 #endif
 #ifdef USE_ROUGHNESSMAP
 vRoughnessMapUv=mix(vRoughnessMapUv,1.0-vRoughnessMapUv,fl);
 #endif
 #ifdef USE_METALNESSMAP
 vMetalnessMapUv=mix(vMetalnessMapUv,1.0-vMetalnessMapUv,fl);
 #endif
 #ifdef USE_AOMAP
 vAoMapUv=mix(vAoMapUv,1.0-vAoMapUv,fl);
 #endif
#else
 vVary=vec3(0.5);
#endif`);
 };
 m.customProgramCacheKey=()=>'vary';m.needsUpdate=true;
}
export const TILE_MODELS=['block_ground','block_ground_top','block_brick','block_question','block_used','block_hard','block_wall','pipe_top','pipe_body','castle_brick','castle_crenel','castle_dark'];
const SCENERY=new Set(['hill','bush','cloud','tree','empty','void']);const PHOTO_THEMES=new Set(['ground','snow','night']);const GRASS_THEMES=new Set(['ground','night','snow']);const SOLIDISH=new Set(['ground','wall','hard','brick','question','used','pipe']);  // castle walls stand back (CASTLE_BACK): the ground in front of them keeps its grass walkway
/** Palette recolour, as the 2D picture's palette group colours a metatile: the albedo's luminance times an NES colour, the model's texture and shading
 * kept (castle / night / snow pipes are light grey, write-back blocks keep their cell's original group). */
function paletteTint(m:THREE.Material,rgb:readonly number[]){const c=m.clone() as THREE.MeshStandardMaterial,v=rgb.map(x=>(x*3.4).toFixed(3)).join(',');
 c.onBeforeCompile=sh=>{sh.fragmentShader=sh.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>\n diffuseColor.rgb=vec3(dot(diffuseColor.rgb,vec3(0.299,0.587,0.114)))*vec3(${v});`);};
 c.customProgramCacheKey=()=>'tint-'+v;return c;}
/** Night areas: the tint is warmed and lifted against the blue moon and fill light (atmosphere night), so light-grey pipes still read light grey (3-1 / 3-2 / 6-3). */
const MOON_BALANCE=[3.1,2.45,1.65];
/** Light steel grey (NES white 0x30 in a scenery group). */
const STEEL=[1,1.015,1.059];
const nesLinear=(index:number)=>new THREE.Color().setRGB(...(nesPalette.colors[index].map(c=>c/255) as [number,number,number]),THREE.SRGBColorSpace).toArray();
/** The 2D picture's scenery group (pipes, tree tops; group 0) and stone group (group 1) are white in castle, 3-1/3-2 night, snow and 6-3 night-snow palettes. */
export const whiteGroup=(palette:number,group:number)=>nativePalettes[palette]?.[group*4+1]===0x30;
/** Pipe colour of the 2D picture: the light colour of the tile's palette group (green models keep their own colour; NES white is light steel grey). */
function pipeTint(palette:number,id:number){const c=nativePalettes[palette]?.[(id>>6)*4+1];return c===undefined||[9,10,11].includes(c&15)?undefined:c===0x30?STEEL:nesLinear(c);}
/** Outdoor look of an area as its palette shows it: night = black backdrop, snow = white scenery (3-1/3-2 are snowy nights, 6-3 too). */
export function areaLook(area:{theme:string;palette:number}){const outdoor=PHOTO_THEMES.has(area.theme);
 return {night:outdoor&&nativePalettes[area.palette]?.[0]===0x0f,snow:outdoor&&whiteGroup(area.palette,0)};}
const VARIANT:Record<string,string>={underground:'_ug',castle:'_castle',water:'_water',snow:'_snow'};
export class World{
 readonly group=new THREE.Group();private pools=new Map<string,Pool>();private fastPools=new Map<string,Pool>();private area?:object;private statics?:THREE.Group;
 readonly unmapped=new Set<number>();private m=new THREE.Matrix4();
 private paletteMaterials:{palette:number;materials:THREE.MeshStandardMaterial[];coin:boolean}[]=[];
 private whiteScenery=false;private snowLook=false;private nightLook=false;private visualTheme='ground';private whiteStone=false;private stone:number[]=STEEL;private originalTiles=new Map<string,number>();
 private flag=makeFlag();private spots:LightSpot[]=[];private ropeArea?:object;private ropes:number[]=[];
 /** Four point lights re-aimed every frame at the torches / crystals nearest the camera (fixed count 4 in cave & castle areas so NUM_POINT_LIGHTS never triggers mid-level shader recompiles!). */
 private lamps=Array.from({length:4},()=>{const l=new THREE.PointLight(0xffffff,0,14,2);l.visible=false;return l;});
 private nearSpots:LightSpot[]=[];private nearDists:number[]=[];
 constructor(private kit:Kit){this.group.add(this.flag,...this.lamps);}
 /** Toggle the fixed cave/castle lamp rig during upfront shader prewarming (count = 0 outdoor, 3 underground, 4 castle). */
 setPrewarmLights(count:number|boolean){const n=typeof count==='number'?count:(count?this.lamps.length:0);for(let i=0;i<this.lamps.length;i++){this.lamps[i].visible=i<n;this.lamps[i].intensity=0;}}
 /** Populate 1 visible instance of every core tile pool for a given visual theme inside the camera frustum so shaders compile upfront at boot (never on first level entry!). */
 prewarmThemePools(visualTheme:string,theme:string,snow=false,night=false){
  this.visualTheme=visualTheme;this.snowLook=snow;this.nightLook=night;this.fastPools.clear();
  for(const p of this.pools.values())p.begin();
  const names=['block_ground','block_ground_top','block_brick','block_brick_interior','block_used','block_question','block_hard','pipe_top','pipe_body','coin_tile'];
  if(theme==='water')names.push('block_seabed_water','block_seabed_interior','liquid_top','liquid_body');
  if(theme==='castle')names.push('liquid_top','liquid_body','castle_brick','bridge','rope_v','axe','bowser_bridge','chain');
  if(theme==='ground')names.push('castle_brick','castle_crenel','castle_dark','bridge','rope_v','cannon_top','trunk','trunk_top','mush_stem','mush_stem_top');
  for(let i=0;i<names.length;i++){
   const col=4+(i%8),row=3+Math.floor(i/8)*2;
   this.pool(names[i],theme,0).addPos(col,row,0);
  }
  for(const p of this.pools.values())p.end();
 }
 /** Hide all tile pools after upfront boot prewarming. */
 clearPrewarmPools(){for(const p of this.pools.values()){p.begin();p.end();}}
 private fallback(name:string,theme:string):Part[]{
  const deco=procDeco(name,theme);if(deco)return deco;
  if(name==='coin_tile')return procCoin();
  if(name==='pipe_top')return procPipe(true);if(name==='pipe_body')return procPipe(false);
  const base=name.replace(/^block_/,'').replace(/^castle_/,'');
  return procBlock(name.startsWith('castle_')?(name==='castle_dark'?'used':'castle'):base)??procBlock('hard')!;
 }
 private trunkRuns=new Set<string>();
 private mushStemCells=new Set<string>();
 private overrides=new Map<string,number|null>();
 private covered=new Set<string>();
 private ropesBuf:{col:number;top:number;bottom:number}[]=[];
 private piecesBuf:(Simulation['freeTiles'][number]|NonNullable<Simulation['area']['decorations']>[number])[]=[];
 /** `repeatX` > 1: the model's textures repeat that often around it (a trunk widened over several columns keeps its bark proportions).
  * `shape`: a drawn shape other than the model's own, keeping the tile's pool name ('cannon' / 'cannon-plain': a blaster pedestal; else another model). */
 private pool(name:string,theme:string,palette=0,tint?:readonly number[],repeatX=1,shape?:string){
  const fastKey=!tint&&repeatX===1&&!shape?`${name}|${theme}|${palette}`:undefined;
  if(fastKey){const hit=this.fastPools.get(fastKey);if(hit)return hit;}
  const v=VARIANT[this.snowLook?'snow':theme]??'',want=v&&this.kit.has(name+v)?name+v:name;
  const tbKey=(v&&TOYBOX_TILE_MAP[name+v])?name+v:name;
  const model=shape&&!shape.startsWith('cannon')?(v&&this.kit.has(shape+v)?shape+v:shape):want;
  const shapeKey=shape&&!shape.startsWith('cannon')?((v&&TOYBOX_TILE_MAP[shape+v])?shape+v:shape):undefined;
  let tbMapped=shape?.startsWith('cannon')?undefined:(TOYBOX_TILE_MAP[shapeKey??'']??TOYBOX_TILE_MAP[tbKey]??TOYBOX_TILE_MAP[model]??(theme==='water'&&model==='block_ground'?'tb_ground_water':undefined));
  // Photo-matched snow-night (Photo 3), snow-day (Photo 5) & frost-treetop (Photo 6) material variants!
  if(this.snowLook&&this.nightLook){
   if(tbMapped==='tb_ground_top_snow')tbMapped='tb_ground_top_snow_night';
   else if(tbMapped==='tb_ground_snow')tbMapped='tb_ground_snow_night';
   else if(tbMapped==='tb_pipe_top')tbMapped='tb_pipe_top_snow_night';
  }else if(this.visualTheme==='snowTwilight'){
   if(tbMapped==='tb_pipe_top')tbMapped='tb_pipe_top_ice';
   else if(tbMapped==='tb_pipe_body')tbMapped='tb_pipe_body_ice';
  }else if(this.snowLook){
   if(tbMapped==='tb_fence_snow')tbMapped='tb_fence_white';
   else if(tbMapped==='tb_pipe_top')tbMapped='tb_pipe_top_snow';
   else if(tbMapped==='tb_pipe_body')tbMapped='tb_pipe_body_snow';
  }
  const dioParts=shape?.startsWith('cannon')?undefined:dioramaBlockParts(shape??name,this.visualTheme);
  const useDiorama=Boolean(dioParts);
  const useToybox=!useDiorama&&Boolean(tbMapped&&this.kit.has(tbMapped));
  // Keep our sculpted photo-matched snow/ice/green pipes clean without NES grey paletteTint!
  if((useToybox||useDiorama)&&(tbMapped==='tb_pipe_top_snow_night'||tbMapped==='tb_pipe_top_snow'||tbMapped==='tb_pipe_body_snow'||tbMapped==='tb_pipe_top_ice'||tbMapped==='tb_pipe_body_ice'||tbMapped==='tb_pipe_top'||tbMapped==='tb_pipe_body'))tint=undefined;
  tint??=(!useToybox&&!useDiorama&&this.whiteScenery&&name.startsWith('plat_tree_'))?STEEL:(!useToybox&&!useDiorama&&this.whiteStone&&name==='trunk')?this.stone:undefined;
  const cycles=name==='block_question'||name==='coin_tile',key=(name.startsWith('liquid')?want+'@'+(theme==='castle'?'lava':theme==='water'?'sea':'water'):useDiorama?`dio:${this.visualTheme}:${shape??name}`:(useToybox?tbMapped!:want))+(tint?'@tint'+tint.join()+(this.nightLook?'@moon':''):'')+(cycles?'@palette'+palette:'')+(repeatX>1?'@x'+repeatX:'')+(shape?'@'+shape:'');let p=this.pools.get(key);
  if(!p){let parts=shape?.startsWith('cannon')?cannonPedestal(this.kit.parts('cannon_top'),shape==='cannon'):useDiorama?dioParts!:useToybox?this.kit.parts(tbMapped!)!:this.kit.parts(model)??this.fallback(shape??name,theme);
   // The barrel model leaves 0.08 tile open above and below: stretched to the full tile so it meets the pedestal under it (its mouth keeps its shape).
   if(name==='cannon_top')parts=parts.map(q=>/Skull/.test(q.material.name)?q:{...q,matrix:new THREE.Matrix4().makeScale(1,1/0.84,1).multiply(q.matrix)});
   // Castle bricks and battlements are the same brick picture as brick blocks in 2D: draw them with the brick block's colour texture (both share its normal/roughness maps).
   const brick=!useToybox&&(want==='castle_brick'||want==='castle_crenel')?this.kit.parts('block_brick')?.[0]?.material as THREE.MeshStandardMaterial|undefined:undefined;
   if(repeatX>1)parts=parts.map(q=>{const m=(q.material as THREE.MeshStandardMaterial).clone();
    for(const k of ['map','normalMap','roughnessMap','metalnessMap','aoMap'] as const){const t=m[k];if(t){const c=t.clone();c.wrapS=THREE.RepeatWrapping;c.repeat.x=repeatX;c.needsUpdate=true;m[k]=c;}}
    return {...q,material:m};});
   if(brick?.map)parts=parts.map(q=>{const m=(q.material as THREE.MeshStandardMaterial).clone();m.map=brick.map;m.color.copy(brick.color);return {...q,material:m};});
   if(tint){const rgb=this.nightLook?tint.map((val,i)=>val*MOON_BALANCE[i]):tint;parts=parts.map(q=>({...q,material:paletteTint(q.material,rgb)}));}
   if(useToybox&&name!=='block_question'&&name!=='coin_tile'&&name!=='pipe_top'&&name!=='pipe_body'){parts=parts.map(q=>{const m=q.material.clone();enhanceToyBlockMaterial(m);return {...q,material:m};});}
   if(cycles){const materials:THREE.MeshStandardMaterial[]=[];parts=parts.map(part=>{
    if(name==='block_question'&&parts.length>1&&!part.material.name.startsWith('M_Question')&&part.material.name!=='M_DioQGold')return part;
    if(name==='coin_tile'&&part.material.name!=='M_DioramaGoldCoin'&&parts.length>1&&!(part.material as THREE.MeshStandardMaterial).isMeshStandardMaterial)return part;
    if(name==='coin_tile'&&(part.material.name==='M_DioramaGoldSlot'||part.material.name==='M_DioramaGoldBar'))return part;
    const material=part.material.clone() as THREE.MeshStandardMaterial;
    if(name==='block_question'){
     if(material.name==='M_DioramaQuestion'||material.name==='M_DioQGold'){
      material.emissive=new THREE.Color(0xffa814);material.emissiveIntensity=0.14;
     }else{
      material.metalness=0.58;material.roughness=0.22;material.envMapIntensity=1.55;
      material.emissive=new THREE.Color(0xffb418);material.emissiveIntensity=theme==='night'||theme==='underground'||theme==='castle'?0.38:0.18;
     }
    }else if(name==='coin_tile'){
     if(material.name!=='M_DioramaGoldCoin'){
      material.metalness=theme==='water'?0.46:0.86;material.roughness=theme==='water'?0.24:0.18;material.envMapIntensity=theme==='water'?1.05:1.65;
      material.emissive=new THREE.Color(theme==='water'?0xffa612:0xffb824);material.emissiveIntensity=theme==='water'?0.34:0.20;
     }
    }
    materials.push(material);return {...part,material};});this.paletteMaterials.push({palette,materials,coin:name==='coin_tile'});}
   if(name==='pipe_top'||name==='pipe_body'){parts=parts.map(part=>{const m=(part.material as THREE.MeshStandardMaterial).clone();if(m.name!=='M_PipeBore'){m.roughness=0.36;m.metalness=0.04;m.envMapIntensity=0.45;
    // Soft satin-clay Nintendo enamel highlight shifted gently left + clean right shadow edge (zero 1px right-edge halo!)
    const prev=m.onBeforeCompile;
    m.onBeforeCompile=(sh,r)=>{
     prev?.(sh,r);
     sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vPipeN;').replace('#include <begin_vertex>','#include <begin_vertex>\nvPipeN=normalize(normal);');
     sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 vPipeN;').replace('#include <dithering_fragment>',`{
      vec3 pn=normalize(vPipeN);
      float cylMask=1.0-smoothstep(0.55,0.85,abs(pn.y));
      float strip=exp(-pow((pn.x+0.44)*3.6,2.0))*smoothstep(0.05,0.65,pn.z)*cylMask;
      // Softly darken far-right grazing silhouette so no 1px bright HDRI edge fringe appears!
      float rightEdge=1.0-smoothstep(0.72,0.98,pn.x)*cylMask*0.32;
      gl_FragColor.rgb=gl_FragColor.rgb*rightEdge+vec3(0.84,0.96,0.72)*strip*0.13;
     }
     #include <dithering_fragment>`);
    };
    const pk=m.customProgramCacheKey?.bind(m);
    m.customProgramCacheKey=()=>(pk?pk()+'|':'')+'pipe-satin-v6';
   }return {...part,material:m};});}
   if(theme==='water'&&!name.startsWith('liquid')&&!name.startsWith('deco_coral')&&name!=='coin_tile'&&name!=='block_question'&&name!=='reef_shadow'){parts=parts.map(part=>{const m=part.material.clone();injectTileCaustics(m);return {...part,material:m};});}
   const casts=!(name==='pipe_shadow'||name==='stair_shadow'||name==='reef_shadow'||name==='block_seabed_interior'||(theme==='water'&&(name.startsWith('deco_coral')||name.startsWith('liquid'))));
   p=new Pool(parts,want.startsWith('pipe_body')?600:900,this.group,!useToybox&&!useDiorama&&!shape?.startsWith('cannon')&&VARY.test(model),casts);this.pools.set(key,p);}
  if(fastKey)this.fastPools.set(fastKey,p);
  return p;
 }
 private light(camPx:number,frame:number){
  const cx=(camPx+128)/16,spots=this.spots,hasSpots=spots.length>0;
  const near=this.nearSpots,dists=this.nearDists;
  near.length=0;dists.length=0;
  let maxLamps=0;
  for(let i=0;i<this.lamps.length;i++)if(this.lamps[i].visible)maxLamps++;
  if(hasSpots){
   for(let i=0;i<spots.length;i++){
    const p=spots[i],d=Math.abs(p.x-cx);
    if(d>=14)continue;
    let ins=near.length;
    if(ins===maxLamps&&d>=dists[maxLamps-1])continue;
    if(ins<maxLamps){near.push(p);dists.push(d);}
    else{ins=maxLamps-1;near[ins]=p;dists[ins]=d;}
    while(ins>0&&dists[ins]<dists[ins-1]){
     const td=dists[ins-1];dists[ins-1]=dists[ins];dists[ins]=td;
     const tp=near[ins-1];near[ins-1]=near[ins];near[ins]=tp;
     ins--;
    }
   }
  }
  for(let i=0;i<maxLamps;i++){
   const l=this.lamps[i],p=near[i];
   if(!p){l.intensity=0;continue;}
   const contPx=p.x+toyUniforms.uLoopScrollTiles.value;
   const torch=p.color===0xff9a40,f=torch?0.82+0.1*Math.sin(frame*0.31+contPx*3.1)+0.08*Math.sin(frame*0.83+contPx):0.85+0.15*Math.sin(frame*0.05+contPx);
   l.position.set(p.x,p.y,p.z);l.color.setHex(p.color);l.intensity=p.power*f;
  }
 }
 /** One map tile (grid or free piece) at (col,row); `key` is the bump cell ('' for none). */
 private tile(s:Simulation,id:number,col:number,row:number,key:string,palette=s.area.palette){
  const theme=s.area.theme,kind=kindIn(id,theme),age=key?s.bump.get(key):undefined,bump=age!==undefined&&!s.blockGraphics.some(b=>b.key===key)&&!s.usedBlockRehits.has(key)?Math.sin(age/16*Math.PI)*0.25:0;
  const pipe=kind==='pipe'||kind==='sidePipe'?pipeTint(palette,id):undefined,put=(name:string,x:number,y:number,dz=0)=>this.pool(name,theme,palette,pipe).addPos(x,y,dz);
  switch(kind){
   case 'ground':{const above=kindOf(s.tiles.get(cellKey(col,row-1))??0);
    const outdoorCarpet=this.visualTheme==='ground'||this.visualTheme==='dusk'||this.visualTheme==='night'||this.visualTheme==='snow'||this.visualTheme==='snowTwilight';
    // Keep the plush sculpted grass/snow carpet continuous UNDER pipes & stair bases (zero 90° notches!)
    const exposed=GRASS_THEMES.has(theme)&&(outdoorCarpet?(above==='pipe'||above==='hard'||!SOLIDISH.has(above)):!SOLIDISH.has(above));
    const modelName=this.visualTheme==='water'&&row<13?'block_seabed_float':exposed?'block_ground_top':'block_ground';
    this.pool(modelName,theme,palette,pipe).addPos(col+0.5,14.5-row,0);
    break;}
   // Item bricks (85-89) are the brick picture in 2D (nothing gives their contents away): drawn with the brick model, bumping like a brick.
   case 'wall':if(id>=85&&id<=89){this.pool('block_wall',theme,palette,undefined,1,'block_brick').addPos(col+0.5,14.5-row+bump,0);break;}put('block_wall',col+0.5,14.5-row);break;
   case 'brick':{
    // The solid brick right beside an end-of-level castle doorway (row 12, under castle wall 71, right of doorway arch 74) is part of the recessed castle facade.
    if(id===82&&s.tiles.get(cellKey(col,row-1))===71&&s.tiles.get(cellKey(col-1,row-1))===74){
     const c=this.camera,k=(c.z-CASTLE_BACK)/c.z,x=c.x+(col+0.5-c.x)*k,y=c.y+(14.5-row-c.y)*k;
     this.pool('castle_brick',theme,palette).add(this.m.makeScale(k,k,k).setPosition(x,y,CASTLE_BACK));break;
    }
    if(this.visualTheme==='underground'&&bump===0&&key&&s.blockGraphics.length===0){
     const isSolid=(c2:number,r2:number)=>{const k2=cellKey(c2,r2);if(this.overrides.has(k2)||s.bump.has(k2))return false;const tid=s.tiles.get(k2);if(tid===undefined)return false;const tk=kindOf(tid);return tk==='brick'||tk==='ground'||tk==='hard'||tk==='wall';};
     if(isSolid(col-1,row)&&isSolid(col+1,row)&&isSolid(col,row-1)&&isSolid(col,row+1)){
      put('block_brick_interior',col+0.5,14.5-row);break;
     }
    }
    put('block_brick',col+0.5,14.5-row+bump);break;}
   case 'question':put('block_question',col+0.5,14.5-row+bump);break;
   case 'used':{
    // A block write-back keeps its cell's original palette group (grey in 1-4 / 6-4, teal in the 6-2 bonus room), as in the 2D picture.
    const original=key&&s.blockBackground.get(key)===id?this.originalTiles.get(key):undefined,group=original!==undefined&&original>>6!==id>>6?original>>6:undefined;
    this.pool('block_used',theme,palette,group===undefined?undefined:nesLinear(nativePalettes[palette][group*4+2])).add(this.m.makeTranslation(col+0.5,14.5-row+bump,0));break;}
   // A hard block carrying a cannon barrel is drawn as the blaster's skull pedestal (8-2's brick row), so the column is one piece as in the 2D picture.
   case 'hard':if(s.tiles.get(`${col},${row-1}`)===100){this.pool('block_hard',theme,palette,undefined,1,'cannon').add(this.m.makeTranslation(col+0.5,14.5-row,0));break;}
    put('block_hard',col+0.5,14.5-row);
    if((this.visualTheme==='ground'||this.visualTheme==='dusk'||this.visualTheme==='night'||this.visualTheme==='snow'||this.visualTheme==='snowTwilight')&&kindOf(s.tiles.get(`${col},${row+1}`)??0)==='ground'&&kindOf(s.tiles.get(`${col+1},${row+1}`)??0)==='ground'){
     this.pool('stair_shadow',theme,palette).add(this.m.makeTranslation(col+0.5,14.0-row,0));
    }
    break;
   // Tiles 70 / 72 are the castle's dark doorway / window; in an underground area (4-2) the 2D picture shows the open black cave there, so nothing is drawn.
   case 'castle':{if((id===70||id===72)&&theme==='underground')break;
    // Castle walls are background in the NES (Mario walks in front of them): set back behind the play plane, moved along the camera ray and scaled
    // so they still project exactly where the 2D picture draws them.
    const c=this.camera,k=(c.z-CASTLE_BACK)/c.z,x=c.x+(col+0.5-c.x)*k,y=c.y+(14.5-row-c.y)*k;
    this.pool(id===71?'castle_brick':id===69||id===73?'castle_crenel':'castle_dark',theme,palette).add(this.m.makeScale(k,k,k).setPosition(x,y,CASTLE_BACK));break;}
   case 'pipe':{
    const outdoorPipe=this.visualTheme==='ground'||this.visualTheme==='dusk'||this.visualTheme==='night'||this.visualTheme==='snow'||this.visualTheme==='snowTwilight';
    const putPipe=(kind:'pipe_top'|'pipe_body',x:number,y:number)=>{
     if(outdoorPipe)this.pool(kind,theme,palette,pipe).add(this.m.makeScale(1,1,0.56).setPosition(x,y,-0.04));
     else put(kind,x,y);
    };
    if(isPipeTop(id)){
     putPipe('pipe_top',col+1,14.5-row);
    }else if(isPipeBody(id)){
     putPipe('pipe_body',col+1,14.5-row);
     if(row>=14)putPipe('pipe_body',col+1,14.5-15);
     if(outdoorPipe&&kindOf(s.tiles.get(`${col-1},${row+1}`)??0)==='ground'&&kindOf(s.tiles.get(`${col},${row+1}`)??0)==='ground'&&kindOf(s.tiles.get(`${col+1},${row+1}`)??0)==='ground'&&kindOf(s.tiles.get(`${col+2},${row+1}`)??0)==='ground'){
      this.pool('pipe_shadow',theme,palette).add(this.m.makeTranslation(col+1,14.0-row,0));
     }
    }
    else{
     const left=s.tiles.get(`${col-1},${row}`);
     if(id===21&&left!==20&&left!==21){
      putPipe('pipe_body',col,14.5-row);
      if(row>=14)putPipe('pipe_body',col,14.5-15);
      if(outdoorPipe&&kindOf(s.tiles.get(`${col-2},${row+1}`)??0)==='ground'&&kindOf(s.tiles.get(`${col-1},${row+1}`)??0)==='ground'&&kindOf(s.tiles.get(`${col},${row+1}`)??0)==='ground'&&kindOf(s.tiles.get(`${col+1},${row+1}`)??0)==='ground'){
       this.pool('pipe_shadow',theme,palette).add(this.m.makeTranslation(col,14.0-row,0));
      }
     }else if((id===17||id===19)&&left!==16&&left!==18){
      putPipe('pipe_top',col,14.5-row);
     }
    }
    break;}
   case 'sidePipe':{
    // Upper-row tiles carry the 2-tall horizontal piece; rotated so the lip faces left (-X).
    // Match outdoorPipe's z-flattening (scaleZ=0.56, z=-0.04) so L-pipe T-junctions meet flush with zero gap or overhang.
    if(id===28||id===29||id===30||id===107){
     const outdoorPipe=this.visualTheme==='ground'||this.visualTheme==='dusk'||this.visualTheme==='night'||this.visualTheme==='snow'||this.visualTheme==='snowTwilight';
     const m=this.m.makeRotationZ(Math.PI/2);
     if(outdoorPipe){m.elements[10]=0.56;m.setPosition(col+0.5,14-row,-0.04);}
     else m.setPosition(col+0.5,14-row,0);
     this.pool(id===28||id===107?'pipe_top':'pipe_body',theme,palette,pipe).add(m);
    }
    break;}
   case 'coin':this.pool('coin_tile',theme,palette).add(this.m.makeRotationY(0.38+s.frame*0.06).setPosition(col+0.5,14.5-row,0));break;
   case 'piece':{const pc=PIECES[id];
    // In our Hybrid 2.5D Underwater Diorama (2-2), the seamless Pixar panorama renders the photorealistic sunlit underside ocean surface ceiling,
    // so skip the legacy flat white zigzag liquid_top mesh (which otherwise slices across the ocean ceiling and casts wavy shadows onto seabed bricks!).
    if(this.visualTheme==='water'&&pc.model==='liquid_top')break;
    // Route W2 underwater coral obstacles to 4 coral-encrusted sculpted Pixar reef-rock pillar modules (seated flush on ledge, dz=-0.14!)
    if(this.visualTheme==='water'&&pc.model==='deco_coral'){
     const coralAbove=s.tiles.get(`${col},${row-1}`)===34;
     const coralBelow=s.tiles.get(`${col},${row+1}`)===34;
     const variant=!coralAbove?'deco_coral_top':!coralBelow?'deco_coral_base':((col+row)&1)?'deco_coral_mid1':'deco_coral_mid0';
     put(variant,col+0.5,14.5-row,-0.14);
     if(!coralBelow){
      this.pool('reef_shadow',theme,palette).add(this.m.makeTranslation(col+0.5,14.0-row,0));
     }
     break;
    }
    if(this.visualTheme==='water'&&pc.model==='block_seabed_water'){
     if(row<13){put('block_seabed_float',col+0.5,14.5-row,pc.dz??0);break;}
     if(row===14&&s.tiles.get(cellKey(col,13))===105&&s.tiles.get(cellKey(col-1,14))===105&&s.tiles.get(cellKey(col+1,14))===105){
      put('block_seabed_interior',col+0.5,14.5-row,pc.dz??0);break;
     }
    }
    // A tree platform's trunk is one solid trunk across its trunk columns, as in 2D (not one log per 16-px column): one log per row run, as wide as the run.
    if(id===76){const grid=s.tiles.get(`${col},${row}`)===76;let start=col;if(grid){while(s.tiles.get(`${start-1},${row}`)===76)start--;if(this.trunkRuns.has(`${start},${row}`))break;this.trunkRuns.add(`${start},${row}`);}  // a free trunk piece is its own log
     let n=1;if(grid)while(s.tiles.get(`${start+n},${row}`)===76)n++;
     // Check across the entire trunk span (both grid tiles and freeTiles) for a treetop canopy directly above!
     let hasTop=false;
     for(let c=start;c<start+n&&!hasTop;c++){if([22,23,24].includes(s.tiles.get(`${c},${row-1}`)??-1))hasTop=true;}
     if(!hasTop){const ty=(row-1)*16;hasTop=s.freeTiles.some(ft=>[22,23,24].includes(ft.id)&&ft.y===ty&&ft.x>=start*16-8&&ft.x<(start+n)*16+8);}
     // Stretch the top trunk run seamlessly up into the canopy's wooden bough cradle (top = 0.64 -> reaches +0.14 inside canopy cell, safely below +0.50 walking deck) so there is NEVER a sky gap!
     const top=hasTop?0.64:0;
     // Overlap stacked trunk rows slightly vertically (+0.02) for zero subpixel hairlines, and use flared crown trunk_top under canopies.
     // Position trunk slightly recessed behind the z=0 play plane (front face <= -0.14) so coins/actors standing on a lower treetop NEVER clip into a taller tree's trunk behind them!
     const sy=1+top+0.02;
     const py=14.5-row+top/2;
     const trunkZ=this.visualTheme==='snow'||this.visualTheme==='snowTwilight'?-0.22:-0.42;
     const trunkDepth=this.visualTheme==='snow'||this.visualTheme==='snowTwilight'?Math.min(n,1.2)*0.74/TRUNK_WIDTH:Math.min(n,1.35)*0.76/TRUNK_WIDTH;
     this.pool(hasTop?'trunk_top':'trunk',theme,palette).add(this.m.makeScale(n*0.96/TRUNK_WIDTH,sy,trunkDepth).setPosition(start+n/2,py,trunkZ));
     // Recessed trunks sit behind z=0, so the pitched 3D camera sees below y=0 at the bottom of the screen: extend row-14 trunks past the bottom frustum.
     if(row>=14)this.pool('trunk',theme,palette).add(this.m.makeScale(n*0.96/TRUNK_WIDTH,1.6,trunkDepth).setPosition(start+n/2,-0.78,trunkZ));
     break;}
    if(id===101||id===102){this.pool('cannon_base',theme,palette,undefined,1,id===101?'cannon':'cannon-plain').add(this.m.makeTranslation(col+0.5,14.5-row,0));break;}
    // Giant mushroom stalks: recessed slightly behind the z=0 play plane (z=-0.36) so Mario & coins never clip into a taller stem behind them,
    // with flared collar plugging cleanly into the cap's pleated gills and continuous fill straight through lower overlapping caps (ZERO gaps!).
    if(id===79||id===80){
     const stemZ=-0.36;
     const isGround=(t:number|undefined)=>{if(t===undefined)return false;const k=kindOf(t);return k==='ground'||k==='hard';};
     if(id===79){
      this.mushStemCells.add(`${col},${row}`);
      const groundBelow=isGround(s.tiles.get(`${col},${row+1}`));
      this.pool('mush_stem_top',theme,palette).add(this.m.makeScale(1,1.50,1).setPosition(col+0.5,14.5-row+0.24,stemZ));
      if(groundBelow)this.pool('mush_stem_base',theme,palette).add(this.m.makeScale(1,0.55,1).setPosition(col+0.5,14.5-row-0.23,stemZ));
      if(row>=14)this.pool('mush_stem',theme,palette).add(this.m.makeScale(1,1.6,1).setPosition(col+0.5,-0.78,stemZ));
      for(let r=row+1;r<15;r++){
       const below=s.tiles.get(`${col},${r}`);
       if(isGround(below))break;
       this.mushStemCells.add(`${col},${r}`);
       const isBase=isGround(s.tiles.get(`${col},${r+1}`));
       this.pool(isBase?'mush_stem_base':'mush_stem',theme,palette).add(this.m.makeScale(1,1.04,1).setPosition(col+0.5,14.5-r,stemZ));
       if(r===14)this.pool('mush_stem',theme,palette).add(this.m.makeScale(1,1.6,1).setPosition(col+0.5,-0.78,stemZ));
      }
     }else if(!this.mushStemCells.has(`${col},${row}`)){
      this.mushStemCells.add(`${col},${row}`);
      const isBase=isGround(s.tiles.get(`${col},${row+1}`));
      this.pool(isBase?'mush_stem_base':'mush_stem',theme,palette).add(this.m.makeScale(1,1.04,1).setPosition(col+0.5,14.5-row,stemZ));
      if(row>=14)this.pool('mush_stem',theme,palette).add(this.m.makeScale(1,1.6,1).setPosition(col+0.5,-0.78,stemZ));
     }
     break;
    }
    put(pc.model,col+0.5,14.5-row,pc.dz??0);
    if(id===64&&row>=14)put('rope_v',col+0.5,14.5-15,pc.dz??0);
    break;}
   // Tile 37 is also the pulley-lift rope: only a column topped by a flag ball is the flagpole (drawn by the flag prop).
   case 'flagPole':{let ball=false;for(let r=0;r<15&&!ball;r++)ball=s.tiles.get(`${col},${r}`)===36;if(!ball)put('rope_v',col+0.5,14.5-row,-0.3);break;}
   // Tile 104: the lower half of a brick (the base a jumpspring stands on in 3-1).
   case 'other':if(id===104){this.pool('block_brick',theme).add(this.m.makeScale(1,0.5,1).setPosition(col+0.5,14.25-row,0));break;}this.unmapped.add(id);break;
   default:break;
  }
 }
 /** Camera position for this frame (as Atmosphere.place puts it). */
 private camera=new THREE.Vector3();private areaKey='';private areaWidth=0;
 sync(s:Simulation,camPx:number,prewarmAll=false){
  this.camera.set((camPx+128)/16,TARGET_Y+DIST*Math.sin(PITCH),DIST*Math.cos(PITCH));
  if(this.area!==s.area){
   this.area=s.area;
   const nextKey=`${s.level.id}/${s.area.id}/${s.area.theme}/${s.area.palette}`;
   const sameAreaLoop=nextKey===this.areaKey&&s.area.width===this.areaWidth&&toyUniforms.uLoopScrollTiles.value>0;
   if(!sameAreaLoop){
    this.areaKey=nextKey;this.areaWidth=s.area.width;
    this.originalTiles=new Map(s.area.tiles.map(([x,y,id])=>[`${x},${y}`,id]));
    this.whiteScenery=whiteGroup(s.area.palette,0);this.whiteStone=whiteGroup(s.area.palette,1);this.stone=nesLinear(nativePalettes[s.area.palette][6]);
    if(this.statics){this.group.remove(this.statics);disposeGroup(this.statics);}
    const look=areaLook(s.area),visualTheme=resolveVisualTheme(s.level.id,s.area.id,s.area.theme,look.night,look.snow);
    this.snowLook=look.snow;this.nightLook=look.night;this.visualTheme=visualTheme;this.fastPools.clear();
    const layout=analyseArea(s.area);
    this.statics=buildStatics(layout,visualTheme,this.kit,look.snow);
    const bd=buildBackdrop(visualTheme,s.area.width,undefined,s.area.id,s.level.id,look.snow,this.kit,layout.floor);
    this.statics.add(bd);batchStaticDioramaGroup(this.statics);this.group.add(this.statics);
    this.spots=(bd.userData.lights as LightSpot[]|undefined)??[];
    // Fixed lamp count per indoor biome (3 for ALL underground areas including bonus rooms, 4 for castle torches, 0 for outdoor/water) — zero mid-level shader recompiles!
    const lampCount=s.area.theme==='castle'?4:s.area.theme==='underground'?3:0;
    for(let i=0;i<this.lamps.length;i++){this.lamps[i].visible=i<lampCount;if(i>=lampCount)this.lamps[i].intensity=0;}
   }
  }
  const theme=s.area.theme;for(const p of this.pools.values())p.begin();this.trunkRuns.clear();this.mushStemCells.clear();
  // Keep 6 columns left of viewport active so tall platforms/mushroom caps keep casting smooth upper-left sun shadows onto visible stalks & ground;
  // right side never casts shadows leftward (sunDir.x < 0 across all 9 biomes), so +17 covers 100% of visible tiles.
  const camCol=Math.floor(camPx/16),c0=camCol-6,c1=camCol+17,minPx=(c0-1)*16,maxPx=(c1+1)*16;
  // Off-grid pieces (castle stone in 4-4 / 8-4, seabed, trunks, mushroom stems, ...) are drawn over the grid like the 2D picture: a piece covers the
  // grid tile of its cell. Interactive pieces bump with their cell.
  // Reuse per-frame collections instead of cloning the full ~3,000-entry s.tiles Map every frame (eliminates ~20 MB/s GC churn & GC freezes!).
  this.overrides.clear();this.covered.clear();this.ropesBuf.length=0;
  const pieces=this.piecesBuf;pieces.length=0;
  const decos=s.area.decorations;
  if(decos)for(let i=0;i<decos.length;i++){const d=decos[i];if(d.x>=minPx&&d.x<maxPx&&!SCENERY.has(kindIn(d.id,theme))){pieces.push(d);if((d.x&15)===0&&(d.y&15)===0)this.covered.add(`${d.x>>4},${d.y>>4}`);}}
  const hidden=s.area.hiddenFreeTiles;
  for(let i=0;i<s.freeTiles.length;i++){
   const p=s.freeTiles[i];
   if(p.x<minPx||p.x>=maxPx)continue;
   if(hidden&&hidden.some(h=>h.x===p.x&&h.y===p.y&&h.id===p.id&&h.palette===p.palette))continue;
   pieces.push(p);
   if((p.x&15)===0&&(p.y&15)===0)this.covered.add(`${p.x>>4},${p.y>>4}`);
  }
  // As the 2D picture: a jumpspring writes blank (0x67) / half brick (0x68) into its two rows.
  const springs=s.area.springs;
  if(springs)for(let i=0;i<springs.length;i++){const spring=springs[i],col=Math.floor(spring.x/16),row=Math.floor((spring.y-8)/16);this.overrides.set(`${col},${row-1}`,0x67);this.overrides.set(`${col},${row}`,0x68);}
  for(const [key,id]of s.blockBackground)this.overrides.set(key,id);
  // Balance lift ropes follow their lift as in the 2D picture: the rope column's map rope tiles are replaced by a rope from its top row down to the
  // 8-pixel row above the lift (column of lift X + 24, X + 8 for 32-pixel lifts).
  const platforms=s.area.platforms;
  if(platforms&&platforms.length){
   const context={levelId:s.level.id,areaId:s.area.id};
   for(let i=0;i<platforms.length;i++){const platform=platforms[i];if(nativePlatformObject(platform,context)?.kind!=='balance'||platformMotionModel(platform,context)!=='native-balance')continue;
    const at={x:s.platformPosition(platform).x,y:s.ropeShown.get(platform)??s.platformPosition(platform).y},col=Math.floor((at.x+(s.platformWidth(platform)===32?8:24))/16);
    let minRow=99;
    for(let row=2;row<15;row++){const k=`${col},${row}`;const cur=this.overrides.has(k)?this.overrides.get(k):s.tiles.get(k);if(cur===64){this.overrides.set(k,null);if(row<minRow)minRow=row;}}
    if(minRow<99)this.ropesBuf.push({col,top:minRow*2,bottom:Math.floor((Math.floor(at.y)-1)/8)});
   }
  }
  const hasOverrides=this.overrides.size>0,hasCovered=this.covered.size>0;
  for(let col=c0;col<=c1;col++)for(let row=2;row<15;row++){
   const key=cellKey(col,row);
   if(hasCovered&&this.covered.has(key))continue;
   const id=hasOverrides&&this.overrides.has(key)?this.overrides.get(key):s.tiles.get(key);
   if(id===undefined||id===null)continue;
   this.tile(s,id,col,row,key);
  }
  for(let i=0;i<pieces.length;i++){const p=pieces[i];if(p.y>=32)this.tile(s,p.id,p.x/16,p.y/16,'interactive' in p&&p.interactive?`${p.x/16},${p.y/16}`:'',p.palette??s.area.palette);}
  for(let i=0;i<this.ropesBuf.length;i++){const rope=this.ropesBuf[i];if(rope.col>=c0&&rope.col<=c1)for(let row=Math.max(rope.top,4);row<=Math.min(rope.bottom,29);row++)this.pool('rope_v',theme).add(this.m.makeScale(1,0.5,1).setPosition(rope.col+0.5,15-(row+0.5)/2,PIECES[64].dz??0));}
  // Castle lift ropes run the full column height (as in the 2D picture), not only where the map has rope tiles.
  if(this.ropeArea!==s.area){this.ropeArea=s.area;this.ropes=liftRopeColumns(s.area);}
  for(const col of this.ropes)if(col>=c0&&col<=c1)for(let row=2;row<16;row++)if(!s.tiles.has(`${col},${row}`))this.pool('rope_v',theme).add(this.m.makeTranslation(col+0.5,14.5-row,PIECES[64].dz??0));
  if(prewarmAll){
   // Touch one instance of every unique tile type anywhere in this area so shaders compile behind the intro screen, never mid-scroll!
   const seen=new Set<string>();
   for(const [k,id] of s.tiles){
    const [cs,rs]=k.split(',');const col=+cs,row=+rs;
    const sig=`${id}:${kindOf(s.tiles.get(`${col},${row-1}`)??0)}:${kindOf(s.tiles.get(`${col},${row+1}`)??0)}`;
    if(seen.has(sig))continue;seen.add(sig);
    this.tile(s,id,col,row,'');
   }
   for(const p of s.freeTiles){const sig=`f:${p.id}:${p.palette??''}`;if(seen.has(sig))continue;seen.add(sig);if(p.y>=32)this.tile(s,p.id,p.x/16,p.y/16,'',p.palette??s.area.palette);}
   for(const d of s.area.decorations??[]){if(SCENERY.has(kindIn(d.id,theme)))continue;const sig=`d:${d.id}`;if(seen.has(sig))continue;seen.add(sig);if(d.y>=32)this.tile(s,d.id,d.x/16,d.y/16,'',s.area.palette);}
   // Always pre-create block_used pool so bumping the first '?' block never compiles a shader mid-jump.
   this.pool('block_used',theme,s.area.palette).add(this.m.makeTranslation(camPx/16+8,-40,0));
  }
  for(const p of this.pools.values())p.end();
  for(const entry of this.paletteMaterials){const index=rotatedPalette(nativePalettes,entry.palette,s.colorDrawRotations),[r,g,b]=nesPalette.colors[nativePalettes[index][13]];for(const material of entry.materials){
   const lum=(r*0.299+g*0.587+b*0.114)/255;const pulse=0.86+0.22*lum;
   if(entry.coin){
    if(material.name==='M_DioramaGoldCoin'){
     material.emissiveIntensity=0.20+0.16*lum;
    }else{
     material.color.setRGB(Math.min(1,1.0*pulse),Math.min(1,0.82*pulse),Math.min(1,0.18*pulse),THREE.SRGBColorSpace);
     material.emissiveIntensity=0.16+0.18*lum;
    }
   }else if(material.name==='M_DioramaQuestion'||material.name==='M_DioQGold'){
    if(material.name==='M_DioramaQuestion')material.color.setRGB(1,1,1);
    material.emissiveIntensity=0.10+0.16*lum;
   }else{
    material.color.setRGB(Math.min(1,1.0*pulse),Math.min(1,0.77*pulse),Math.min(1,0.16*pulse),THREE.SRGBColorSpace);
   }
  }}
  this.light(camPx,s.frame);
  lavaTime.value=s.frame/60;LIQUIDS.water.opacity=0.62+0.05*Math.sin(s.frame*0.05);
  const flag=s.area.exit?.kind==='flag'?nativeFlagSprites(s.specialSlot5,undefined,camPx):[];this.flag.visible=flag.length>0;
  this.flag.userData.nativeSprite={offset:s.spriteShuffle.offsets[6],background:false};
  if(flag.length){this.flag.position.set((camPx+flag[0].x+8)/16,(232-flag[0].y)/16,0.05);waveFlag(this.flag,s.random.frame);}
 }
}
