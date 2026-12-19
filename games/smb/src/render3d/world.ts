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
import {photoBackdrop} from './nature.js';
import {nativeFlagSprites} from '../native-flag-picture.js';
import {makeFlag,waveFlag} from './flag.js';
import {liftRopeColumns,rotatedPalette} from '../view-rules.js';
import {nativePlatformObject,platformMotionModel} from '../platform-motion.js';
import graphics from '../../assets/graphics/graphics-manifest.json';
import nesPalette from '../../assets/nes-rgb-palette.json';
const nativePalettes=graphics.palette_observations.map(o=>o.palette);
class Pool{
 private meshes:THREE.InstancedMesh[]=[];private n=0;private tmp=new THREE.Matrix4();
 constructor(private parts:Part[],private cap:number,group:THREE.Group,varied=false){
  for(const p of parts){if(varied)vary(p.material);const m=new THREE.InstancedMesh(p.geometry,p.material,cap);m.castShadow=m.receiveShadow=true;m.frustumCulled=false;m.count=0;group.add(m);this.meshes.push(m);}
 }
 begin(){this.n=0;}
 add(m:THREE.Matrix4){if(this.n>=this.cap)return;for(let i=0;i<this.parts.length;i++)this.meshes[i].setMatrixAt(this.n,this.tmp.multiplyMatrices(m,this.parts[i].matrix));this.n++;}
 end(){for(const m of this.meshes){m.count=this.n;m.instanceMatrix.needsUpdate=true;}}
}
/** Per-block variety for stone/soil/brick pieces, so walls of identical blocks stop looking copy-pasted: from the block's TILE cell (stable while a brick
 * bumps) each instance gets a mirror of its texture in u and/or v; the colour stays the same, as every block of one kind is one colour in 2D. UV mirroring is safe for the normal map: without
 * a tangent attribute three.js derives the tangent frame from the UV derivatives. Render-only; one shader variant per material. */
/** Diameter of the trunk model in tiles (assets3d/models/trunk.glb). */
export const TRUNK_WIDTH=0.72;
/** How far castle walls stand behind the play plane (their 1-tile blocks then clear Mario and the ground's front half). */
const CASTLE_BACK=-1.1;
const VARY=/^(block_(ground|brick|hard|wall)|castle_(brick|crenel|dark))/;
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
 readonly group=new THREE.Group();private pools=new Map<string,Pool>();private area?:object;private statics?:THREE.Group;
 readonly unmapped=new Set<number>();private m=new THREE.Matrix4();
 private paletteMaterials:{palette:number;materials:THREE.MeshStandardMaterial[];coin:boolean}[]=[];
 private whiteScenery=false;private snowLook=false;private nightLook=false;private whiteStone=false;private stone:number[]=STEEL;private originalTiles=new Map<string,number>();
 private flag=makeFlag();private spots:LightSpot[]=[];private ropeArea?:object;private ropes:number[]=[];
 /** A few point lights re-aimed every frame at the torches / crystals nearest the camera (only visible in cave and castle areas). */
 private lamps=Array.from({length:6},()=>{const l=new THREE.PointLight(0xffffff,0,14,2);l.visible=false;return l;});
 constructor(private kit:Kit){this.group.add(this.flag,...this.lamps);}
 private fallback(name:string,theme:string):Part[]{
  const deco=procDeco(name,theme);if(deco)return deco;
  if(name==='coin_tile')return procCoin();
  if(name==='pipe_top')return procPipe(true);if(name==='pipe_body')return procPipe(false);
  const base=name.replace(/^block_/,'').replace(/^castle_/,'');
  return procBlock(name.startsWith('castle_')?(name==='castle_dark'?'used':'castle'):base)??procBlock('hard')!;
 }
 private trunkRuns=new Set<string>();
 /** `repeatX` > 1: the model's textures repeat that often around it (a trunk widened over several columns keeps its bark proportions).
  * `shape`: a drawn shape other than the model's own, keeping the tile's pool name ('cannon' / 'cannon-plain': a blaster pedestal; else another model). */
 private pool(name:string,theme:string,palette=0,tint?:readonly number[],repeatX=1,shape?:string){
  const v=VARIANT[this.snowLook?'snow':theme]??'',want=v&&this.kit.has(name+v)?name+v:name;
  tint??=this.whiteScenery&&name.startsWith('plat_tree_')?STEEL:this.whiteStone&&name==='trunk'?this.stone:undefined;
  const cycles=name==='block_question'||name==='coin_tile',key=(name.startsWith('liquid')?want+'@'+(theme==='castle'?'lava':theme==='water'?'sea':'water'):want)+(tint?'@tint'+tint.join()+(this.nightLook?'@moon':''):'')+(cycles?'@palette'+palette:'')+(repeatX>1?'@x'+repeatX:'')+(shape?'@'+shape:'');let p=this.pools.get(key);
  const model=shape&&!shape.startsWith('cannon')?(v&&this.kit.has(shape+v)?shape+v:shape):want;
  if(!p){let parts=shape?.startsWith('cannon')?cannonPedestal(this.kit.parts('cannon_top'),shape==='cannon'):this.kit.parts(model)??this.fallback(shape??name,theme);
   // The barrel model leaves 0.08 tile open above and below: stretched to the full tile so it meets the pedestal under it (its mouth keeps its shape).
   if(name==='cannon_top')parts=parts.map(q=>/Skull/.test(q.material.name)?q:{...q,matrix:new THREE.Matrix4().makeScale(1,1/0.84,1).multiply(q.matrix)});
   // Castle bricks and battlements are the same brick picture as brick blocks in 2D: draw them with the brick block's colour texture (both share its normal/roughness maps).
   const brick=(want==='castle_brick'||want==='castle_crenel')?this.kit.parts('block_brick')?.[0]?.material as THREE.MeshStandardMaterial|undefined:undefined;
   if(repeatX>1)parts=parts.map(q=>{const m=(q.material as THREE.MeshStandardMaterial).clone();
    for(const k of ['map','normalMap','roughnessMap','metalnessMap','aoMap'] as const){const t=m[k];if(t){const c=t.clone();c.wrapS=THREE.RepeatWrapping;c.repeat.x=repeatX;c.needsUpdate=true;m[k]=c;}}
    return {...q,material:m};});
   if(brick?.map)parts=parts.map(q=>{const m=(q.material as THREE.MeshStandardMaterial).clone();m.map=brick.map;m.color.copy(brick.color);return {...q,material:m};});if(tint){const rgb=this.nightLook?tint.map((v,i)=>v*MOON_BALANCE[i]):tint;parts=parts.map(q=>({...q,material:paletteTint(q.material,rgb)}));}
   if(cycles){const materials:THREE.MeshStandardMaterial[]=[];parts=parts.map(part=>{if(name==='block_question'&&parts.length>1&&!part.material.name.startsWith('M_Question'))return part;const material=part.material.clone() as THREE.MeshStandardMaterial;materials.push(material);return {...part,material};});this.paletteMaterials.push({palette,materials,coin:name==='coin_tile'});}
   p=new Pool(parts,want.startsWith('pipe_body')?600:900,this.group,!shape?.startsWith('cannon')&&VARY.test(model));this.pools.set(key,p);}
  return p;
 }
 private light(camPx:number,frame:number){
  const cx=(camPx+128)/16,near=this.spots.filter(p=>Math.abs(p.x-cx)<14).sort((a,b)=>Math.abs(a.x-cx)-Math.abs(b.x-cx));
  this.lamps.forEach((l,i)=>{const p=near[i];l.visible=this.spots.length>0;if(!p){l.intensity=0;return;}
   const torch=p.color===0xff9a40,f=torch?0.82+0.1*Math.sin(frame*0.31+p.x*3.1)+0.08*Math.sin(frame*0.83+p.x):0.85+0.15*Math.sin(frame*0.05+p.x);
   l.position.set(p.x,p.y,p.z);l.color.setHex(p.color);l.intensity=p.power*f;});
 }
 /** One map tile (grid or free piece) at (col,row); `key` is the bump cell ('' for none). */
 private tile(s:Simulation,id:number,col:number,row:number,key:string,palette=s.area.palette){
  const theme=s.area.theme,kind=kindIn(id,theme),age=key?s.bump.get(key):undefined,bump=age!==undefined&&!s.blockGraphics.some(b=>b.key===key)&&!s.usedBlockRehits.has(key)?Math.sin(age/16*Math.PI)*0.25:0;
  const pipe=kind==='pipe'||kind==='sidePipe'?pipeTint(palette,id):undefined,put=(name:string,x:number,y:number,dz=0)=>this.pool(name,theme,palette,pipe).add(this.m.makeTranslation(x,y,dz));
  switch(kind){
   case 'ground':{const above=kindOf(s.tiles.get(`${col},${row-1}`)??0);put(GRASS_THEMES.has(theme)&&!SOLIDISH.has(above)?'block_ground_top':'block_ground',col+0.5,14.5-row);break;}
   // Item bricks (85-89) are the brick picture in 2D (nothing gives their contents away): drawn with the brick model, bumping like a brick.
   case 'wall':if(id>=85&&id<=89){this.pool('block_wall',theme,palette,undefined,1,'block_brick').add(this.m.makeTranslation(col+0.5,14.5-row+bump,0));break;}put('block_wall',col+0.5,14.5-row);break;
   case 'brick':{
    // The solid brick right beside an end-of-level castle doorway (row 12, under castle wall 71, right of doorway arch 74) is part of the recessed castle facade.
    if(id===82&&s.tiles.get(`${col},${row-1}`)===71&&s.tiles.get(`${col-1},${row-1}`)===74){
     const c=this.camera,k=(c.z-CASTLE_BACK)/c.z,x=c.x+(col+0.5-c.x)*k,y=c.y+(14.5-row-c.y)*k;
     this.pool('castle_brick',theme,palette).add(this.m.makeScale(k,k,k).setPosition(x,y,CASTLE_BACK));break;
    }
    put('block_brick',col+0.5,14.5-row+bump);break;}
   case 'question':put('block_question',col+0.5,14.5-row+bump);break;
   case 'used':{
    // A block write-back keeps its cell's original palette group (grey in 1-4 / 6-4, teal in the 6-2 bonus room), as in the 2D picture.
    const original=key&&s.blockBackground.get(key)===id?this.originalTiles.get(key):undefined,group=original!==undefined&&original>>6!==id>>6?original>>6:undefined;
    this.pool('block_used',theme,palette,group===undefined?undefined:nesLinear(nativePalettes[palette][group*4+2])).add(this.m.makeTranslation(col+0.5,14.5-row+bump,0));break;}
   // A hard block carrying a cannon barrel is drawn as the blaster's skull pedestal (8-2's brick row), so the column is one piece as in the 2D picture.
   case 'hard':if(s.tiles.get(`${col},${row-1}`)===100){this.pool('block_hard',theme,palette,undefined,1,'cannon').add(this.m.makeTranslation(col+0.5,14.5-row,0));break;}put('block_hard',col+0.5,14.5-row);break;
   // Tiles 70 / 72 are the castle's dark doorway / window; in an underground area (4-2) the 2D picture shows the open black cave there, so nothing is drawn.
   case 'castle':{if((id===70||id===72)&&theme==='underground')break;
    // Castle walls are background in the NES (Mario walks in front of them): set back behind the play plane, moved along the camera ray and scaled
    // so they still project exactly where the 2D picture draws them.
    const c=this.camera,k=(c.z-CASTLE_BACK)/c.z,x=c.x+(col+0.5-c.x)*k,y=c.y+(14.5-row-c.y)*k;
    this.pool(id===71?'castle_brick':id===69||id===73?'castle_crenel':'castle_dark',theme,palette).add(this.m.makeScale(k,k,k).setPosition(x,y,CASTLE_BACK));break;}
   case 'pipe':
    // Per tile, so shafts without a cap (pipes reaching the ceiling) are drawn too.
    if(isPipeTop(id))put('pipe_top',col+1,14.5-row);else if(isPipeBody(id))put('pipe_body',col+1,14.5-row);
    // A right-column tile whose left column is not this pipe (a side pipe joins there, as at the 1-2 entry) still carries the
    // vertical pipe down to the ground, so the two pipes meet instead of the shaft stopping above the joint.
    else{const left=s.tiles.get(`${col-1},${row}`);if(id===21&&left!==20&&left!==21)put('pipe_body',col,14.5-row);else if((id===17||id===19)&&left!==16&&left!==18)put('pipe_top',col,14.5-row);}
    break;
   case 'sidePipe':
    // Upper-row tiles carry the 2-tall horizontal piece; rotated so the lip faces left (-X).
    if(id===28||id===29||id===30||id===107)this.pool(id===28||id===107?'pipe_top':'pipe_body',theme,palette,pipe).add(this.m.makeRotationZ(Math.PI/2).setPosition(col+0.5,14-row,0));
    break;
   case 'coin':this.pool('coin_tile',theme,palette).add(this.m.makeRotationY(s.frame*0.06).setPosition(col+0.5,14.5-row,0));break;
   case 'piece':{const pc=PIECES[id];
    // A tree platform's trunk is one solid trunk across its trunk columns, as in 2D (not one log per 16-px column): one log per row run, as wide as the run.
    if(id===76){const grid=s.tiles.get(`${col},${row}`)===76;let start=col;if(grid){while(s.tiles.get(`${start-1},${row}`)===76)start--;if(this.trunkRuns.has(`${start},${row}`))break;this.trunkRuns.add(`${start},${row}`);}  // a free trunk piece is its own log
     let n=1;if(grid)while(s.tiles.get(`${start+n},${row}`)===76)n++;
     // The top run sits under a treetop whose underside is 0.3 tile above the cell (plat_tree_*): stretched up to meet it, centre kept in its cell.
     const top=[22,23,24].includes(s.tiles.get(`${start},${row-1}`)??-1)?0.3:0;
     this.pool('trunk',theme,palette,undefined,Math.max(1,Math.round(n*0.94/TRUNK_WIDTH))).add(this.m.makeScale(n*0.94/TRUNK_WIDTH,1+top,Math.min(n,1.5)*0.9/TRUNK_WIDTH).setPosition(start+n/2,14.5-row+top/2,pc.dz??0));break;}
    if(id===101||id===102){this.pool('cannon_base',theme,palette,undefined,1,id===101?'cannon':'cannon-plain').add(this.m.makeTranslation(col+0.5,14.5-row,0));break;}
    // The stem's top piece sits under a mushroom cap whose underside is 0.38 tile above the cell (plat_mush_*): stretched up to meet it, centre kept in its cell.
    if(id===79){this.pool('mush_stem',theme,palette).add(this.m.makeScale(1,1.4,1).setPosition(col+0.5,14.5-row+0.2,pc.dz??0));}else
    put(pc.model,col+0.5,14.5-row,pc.dz??0);
    // Mushroom stems run from their top piece (79) to the ground; the observed tile data skips some stem rows (4-3), so fill empty rows below.
    if(id===79)for(let r=row+1;r<15;r++){const below=s.tiles.get(`${col},${r}`);if(below===undefined)put('mush_stem',col+0.5,14.5-r,pc.dz??0);else if(below!==80)break;}
    break;}
   // Tile 37 is also the pulley-lift rope: only a column topped by a flag ball is the flagpole (drawn by the flag prop).
   case 'flagPole':{let ball=false;for(let r=0;r<15&&!ball;r++)ball=s.tiles.get(`${col},${r}`)===36;if(!ball)put('rope_v',col+0.5,14.5-row,-0.3);break;}
   // Tile 104: the lower half of a brick (the base a jumpspring stands on in 3-1).
   case 'other':if(id===104){this.pool('block_brick',theme).add(this.m.makeScale(1,0.5,1).setPosition(col+0.5,14.25-row,0));break;}this.unmapped.add(id);break;
   default:break;
  }
 }
 /** Camera position for this frame (as Atmosphere.place puts it). */
 private camera=new THREE.Vector3();
 sync(s:Simulation,camPx:number){
  this.camera.set((camPx+128)/16,TARGET_Y+DIST*Math.sin(PITCH),DIST*Math.cos(PITCH));
  if(this.area!==s.area){
   this.area=s.area;this.originalTiles=new Map(s.area.tiles.map(([x,y,id])=>[`${x},${y}`,id]));
   this.whiteScenery=whiteGroup(s.area.palette,0);this.whiteStone=whiteGroup(s.area.palette,1);this.stone=nesLinear(nativePalettes[s.area.palette][6]);
   if(this.statics){this.group.remove(this.statics);disposeGroup(this.statics);}
   const photo=PHOTO_THEMES.has(s.area.theme)&&!s.area.id.includes('sky')&&this.kit.has('veg_shrub_02'),look=areaLook(s.area),scenery=look.snow?'snow':s.area.theme;this.snowLook=look.snow;this.nightLook=look.night;
   this.statics=buildStatics(analyseArea(s.area),scenery,photo?this.kit:undefined);const wallPart=this.kit.parts(s.area.theme==='castle'?'block_wall_castle':'block_ground_ug')?.[0];const bd=photo?photoBackdrop(this.kit,scenery,-40,s.area.width/16+60,look.night):buildBackdrop(s.area.theme,s.area.width,wallPart?.material as THREE.MeshStandardMaterial|undefined,s.area.id);this.statics.add(bd);this.group.add(this.statics);
   this.spots=(bd.userData.lights as LightSpot[]|undefined)??[];
  }
  const theme=s.area.theme;for(const p of this.pools.values())p.begin();this.trunkRuns.clear();
  const c0=Math.floor(camPx/16)-2,c1=c0+21;
  // Off-grid pieces (castle stone in 4-4 / 8-4, seabed, trunks, mushroom stems, ...) are drawn over the grid like the 2D picture: a piece covers the
  // grid tile of its cell. Interactive pieces bump with their cell.
  const free=s.freeTiles.filter(p=>p.x>=(c0-1)*16&&p.x<(c1+1)*16&&!s.area.hiddenFreeTiles?.some(h=>h.x===p.x&&h.y===p.y&&h.id===p.id&&h.palette===p.palette));
  const pieces=[...(s.area.decorations??[]).filter(d=>d.x>=(c0-1)*16&&d.x<(c1+1)*16&&!SCENERY.has(kindIn(d.id,theme))),...free];
  const pictureTiles=new Map(s.tiles);
  // As the 2D picture: a jumpspring writes blank (0x67) / half brick (0x68) into its two rows.
  for(const spring of s.area.springs??[]){const col=Math.floor(spring.x/16),row=Math.floor((spring.y-8)/16);pictureTiles.set(`${col},${row-1}`,0x67);pictureTiles.set(`${col},${row}`,0x68);}
  for(const [key,id]of s.blockBackground){if(id===null)pictureTiles.delete(key);else pictureTiles.set(key,id);}
  // Balance lift ropes follow their lift as in the 2D picture: the rope column's map rope tiles are replaced by a rope from its top row down to the
  // 8-pixel row above the lift (column of lift X + 24, X + 8 for 32-pixel lifts).
  const ropes:{col:number;top:number;bottom:number}[]=[],context={levelId:s.level.id,areaId:s.area.id};
  for(const platform of s.area.platforms??[]){if(nativePlatformObject(platform,context)?.kind!=='balance'||platformMotionModel(platform,context)!=='native-balance')continue;
   const at={x:s.platformPosition(platform).x,y:s.ropeShown.get(platform)??s.platformPosition(platform).y},col=Math.floor((at.x+(s.platformWidth(platform)===32?8:24))/16),rows=[...pictureTiles].filter(([key,id])=>id===64&&key.startsWith(col+',')).map(([key])=>Number(key.split(',')[1]));if(!rows.length)continue;
   for(const row of rows)pictureTiles.delete(`${col},${row}`);ropes.push({col,top:Math.min(...rows)*2,bottom:Math.floor((Math.floor(at.y)-1)/8)});}
  const covered=new Set(pieces.filter(p=>p.x%16===0&&p.y%16===0).map(p=>`${p.x/16},${p.y/16}`));
  for(let col=c0;col<=c1;col++)for(let row=2;row<15;row++){
   const key=`${col},${row}`,id=pictureTiles.get(key);if(id===undefined||covered.has(key))continue;
   this.tile(s,id,col,row,key);
  }
  for(const p of pieces)if(p.y>=32)this.tile(s,p.id,p.x/16,p.y/16,'interactive' in p&&p.interactive?`${p.x/16},${p.y/16}`:'',p.palette??s.area.palette);
  for(const rope of ropes)if(rope.col>=c0&&rope.col<=c1)for(let row=Math.max(rope.top,4);row<=Math.min(rope.bottom,29);row++)this.pool('rope_v',theme).add(this.m.makeScale(1,0.5,1).setPosition(rope.col+0.5,15-(row+0.5)/2,PIECES[64].dz??0));
  // Castle lift ropes run the full column height (as in the 2D picture), not only where the map has rope tiles.
  if(this.ropeArea!==s.area){this.ropeArea=s.area;this.ropes=liftRopeColumns(s.area);}
  for(const col of this.ropes)if(col>=c0&&col<=c1)for(let row=2;row<15;row++)if(!s.tiles.has(`${col},${row}`))this.pool('rope_v',theme).add(this.m.makeTranslation(col+0.5,14.5-row,PIECES[64].dz??0));
  for(const p of this.pools.values())p.end();
  for(const entry of this.paletteMaterials){const index=rotatedPalette(nativePalettes,entry.palette,s.colorDrawRotations),[r,g,b]=nesPalette.colors[nativePalettes[index][13]];for(const material of entry.materials){material.color.setRGB(r/255,g/255,b/255,THREE.SRGBColorSpace);if(entry.coin)material.emissive.copy(material.color);}}
  this.light(camPx,s.frame);
  lavaTime.value=s.frame/60;LIQUIDS.water.opacity=0.62+0.05*Math.sin(s.frame*0.05);
  const flag=s.area.exit?.kind==='flag'?nativeFlagSprites(s.specialSlot5,undefined,camPx):[];this.flag.visible=flag.length>0;
  this.flag.userData.nativeSprite={offset:s.spriteShuffle.offsets[6],background:false};
  if(flag.length){this.flag.position.set((camPx+flag[0].x+8)/16,(232-flag[0].y)/16,0.05);waveFlag(this.flag,s.random.frame);}
 }
}
