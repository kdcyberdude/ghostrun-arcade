// Toybox 3D VFX (purely render-only; reads Simulation without ever mutating gameplay state):
// 1. Projected drop-shadow blobs beneath Mario & airborne enemies for crisp platforming depth feel.
// 2. 3D gameplay particles: landing/skid dust puffs, coin pickup sparkles, stomp bursts, brick dust, fireball trails, swim bubbles.
// 3. Dynamic action PointLight following fireballs, Starman, or pulsing briefly on coin/block pops.
// 4. Camera-wrapping ambient biome particles: falling 3D snow, pulsing night fireflies, sunlit dust motes, cave dust.
import * as THREE from 'three';
import type {Simulation} from '../simulation.js';
import {playerVisible,playerCell} from '../player-cell.js';
import {kindIn} from './semantics.js';

const SOLID_SHADOW=new Set(['ground','wall','brick','question','used','hard','pipe','sidePipe','piece']);
const hash=(a:number,b:number)=>{const h=Math.sin(a*127.1+b*311.7)*43758.5453;return h-Math.floor(h);};

function radialShadowTex(){
 const N=64,c=document.createElement('canvas');c.width=c.height=N;const g=c.getContext('2d')!;
 const r=g.createRadialGradient(N/2,N/2,2,N/2,N/2,N/2);
 r.addColorStop(0,'rgba(8,14,18,0.52)');
 r.addColorStop(0.55,'rgba(8,14,18,0.26)');
 r.addColorStop(1,'rgba(8,14,18,0)');
 g.fillStyle=r;g.fillRect(0,0,N,N);
 return new THREE.CanvasTexture(c);
}

interface Puff{x:number;y:number;z:number;vx:number;vy:number;vz:number;age:number;life:number;size:number;r:number;g:number;b:number;gravity:number}

const MAX_SHADOWS=32,MAX_PUFFS=96,MAX_SPARKS=112,MAX_AMBIENT=110;

export class ToyVfx{
 readonly group=new THREE.Group();
 private shadows:THREE.InstancedMesh;
 private puffs:THREE.InstancedMesh;
 private sparks:THREE.InstancedMesh;
 private ambient:THREE.InstancedMesh;
 private actionLight=new THREE.PointLight(0xffb840,0,7.5,1.8);

 private dustList:Puff[]=[];
 private sparkList:Puff[]=[];

 private lastFrame=-1;
 private lastArea?:object;
 private wasOnGround=true;
 private lastCoins=0;
 private lastDeadIds=new WeakSet<object>();
 private lastFireballVy=new WeakMap<object,number>();
 private lastChunkCount=0;
 private flashTimer=0;
 private flashPos=new THREE.Vector3();
 private flashColor=new THREE.Color(0xffd040);

 private m=new THREE.Matrix4();
 private q=new THREE.Quaternion();
 private s=new THREE.Vector3();
 private p=new THREE.Vector3();
 private c=new THREE.Color();

 constructor(){
  // 1. Soft projected drop-shadow discs (XZ plane)
  const shGeo=new THREE.PlaneGeometry(1,1);shGeo.rotateX(-Math.PI/2);
  const shMat=new THREE.MeshBasicMaterial({map:typeof document==='undefined'?null:radialShadowTex(),transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2});
  this.shadows=new THREE.InstancedMesh(shGeo,shMat,MAX_SHADOWS);
  this.shadows.renderOrder=1;

  // 2. Soft sculpted dust / bubble spheres
  const puffMat=new THREE.MeshStandardMaterial({color:0xffffff,roughness:0.85,metalness:0});
  this.puffs=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1,1),puffMat,MAX_PUFFS);

  // 3. Self-lit HDR sparks (coin sparkles, stomp stars, fireball embers — caught by bloom)
  const sparkMat=new THREE.MeshBasicMaterial({color:0xffffff});
  this.sparks=new THREE.InstancedMesh(new THREE.OctahedronGeometry(1,0),sparkMat,MAX_SPARKS);

  // 4. Ambient biome particles (snowflakes, fireflies, sunlit pollen, cave dust)
  const ambMat=new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:0.88,depthWrite:false});
  this.ambient=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1,0),ambMat,MAX_AMBIENT);

  for(const im of [this.shadows,this.puffs,this.sparks,this.ambient]){
   im.frustumCulled=false;im.matrixAutoUpdate=false;im.updateMatrix();im.count=0;im.visible=false;im.setColorAt(0,this.c.setRGB(1,1,1));
  }
  // Keep actionLight always visible (intensity=0 when idle) so coin pickups / fireballs / Starman NEVER trigger a mid-jump GLSL shader recompile!
  this.group.add(this.shadows,this.puffs,this.sparks,this.ambient,this.actionLight);
 }

 private spawnDust(x:number,y:number,vx:number,vy:number,size:number,life:number,r:number,g:number,b:number,gravity=-0.002){
  if(this.dustList.length>=MAX_PUFFS)this.dustList.shift();
  this.dustList.push({x,y,z:(Math.random()-0.5)*0.25,vx,vy,vz:(Math.random()-0.5)*0.02,age:0,life,size,r,g,b,gravity});
 }

 private spawnSpark(x:number,y:number,vx:number,vy:number,size:number,life:number,r:number,g:number,b:number,gravity=-0.004){
  if(this.sparkList.length>=MAX_SPARKS)this.sparkList.shift();
  this.sparkList.push({x,y,z:0.15+(Math.random()-0.5)*0.3,vx,vy,vz:(Math.random()-0.5)*0.03,age:0,life,size,r,g,b,gravity});
 }

 /** Find world Y of the closest solid tile surface directly below (px, py). */
 private floorBelow(s:Simulation,px:number,py:number):number|undefined{
  const col=Math.floor(px/16),startRow=Math.max(2,Math.floor(py/16));
  const theme=s.area.theme;
  for(let row=startRow;row<15;row++){
   const id=s.tiles.get(`${col},${row}`);
   if(id===undefined)continue;
   const k=kindIn(id,theme);
   if(SOLID_SHADOW.has(k))return 15-row;
  }
  return undefined;
 }

 sync(s:Simulation,camPx:number,visualTheme:string,snowLook:boolean){
  if(this.lastArea!==s.area||s.frame<this.lastFrame){
   this.lastArea=s.area;this.dustList.length=0;this.sparkList.length=0;
   this.wasOnGround=s.player.grounded;this.lastCoins=s.coins;this.lastDeadIds=new WeakSet();this.lastChunkCount=0;this.flashTimer=0;
  }
  const dt=Math.max(0,Math.min(4,s.frame-this.lastFrame));
  this.lastFrame=s.frame;

  const p=s.player,px=(p.x+8)/16,pFeet=(239-p.y)/16;
  const vis=playerVisible(s)&&!p.dead;

  // --- A. Trigger gameplay VFX from read-only state transitions ---
  if(dt>0&&s.phase==='play'){
   // 1. Landing dust puff
   if(!this.wasOnGround&&p.grounded&&vis&&s.area.theme!=='water'){
    const isSnow=snowLook||visualTheme==='snow'||visualTheme==='snowTwilight';
    const [dr,dg,db]=isSnow?[0.95,0.98,1.0]:s.area.theme==='underground'?[0.55,0.68,0.82]:[0.92,0.84,0.72];
    for(let i=0;i<6;i++){
     const dir=i<3?-1:1,sp=0.025+Math.random()*0.045;
     this.spawnDust(px+dir*0.18,pFeet+0.08,dir*sp,0.015+Math.random()*0.03,0.11+Math.random()*0.07,18+Math.random()*10,dr,dg,db,-0.0012);
    }
   }
   this.wasOnGround=p.grounded;

   // 2. Skid dust puff
   const cell=playerCell(s).cell;
   if(vis&&p.grounded&&(cell===3||cell===15)&&(s.frame&3)===0){
    const isSnow=snowLook||visualTheme==='snow'||visualTheme==='snowTwilight';
    const [dr,dg,db]=isSnow?[0.95,0.98,1.0]:[0.92,0.84,0.72];
    this.spawnDust(px,pFeet+0.1,-Math.sign(p.vx||1)*0.03,0.02+Math.random()*0.02,0.12+Math.random()*0.06,16,dr,dg,db,-0.0008);
   }

   // 3. Swim kick bubbles
   if(vis&&s.area.theme==='water'&&p.vy<-0.8&&(s.frame%5)===0){
    this.spawnDust(px+(Math.random()-0.5)*0.4,pFeet+0.4,(Math.random()-0.5)*0.02,0.045+Math.random()*0.03,0.06+Math.random()*0.05,28,0.82,0.97,1.0,0.0012);
   }

   // 4. Coin sparkle burst + golden flash
   if(s.coins>this.lastCoins){
    const cx=px,cy=pFeet+(p.size>0?1.3:0.75);
    for(let i=0;i<9;i++){
     const a=(i/9)*Math.PI*2+Math.random()*0.4,sp=0.045+Math.random()*0.05;
     this.spawnSpark(cx,cy,Math.cos(a)*sp,Math.sin(a)*sp+0.03,0.055+Math.random()*0.04,20+Math.random()*10,3.2,2.4,0.45,-0.003);
    }
    this.flashPos.set(cx,cy,0.8);this.flashColor.setHex(0xffd440);this.flashTimer=14;
   }
   this.lastCoins=s.coins;

   // 5. Newly defeated enemy stomp burst
   for(const e of s.enemies){
    if(e.dead>0&&!this.lastDeadIds.has(e)){
     this.lastDeadIds.add(e);
     const ex=(e.x+8)/16,ey=(239-e.y)/16+0.45;
     for(let i=0;i<8;i++){
      const a=(i/8)*Math.PI*2,sp=0.05+Math.random()*0.04;
      this.spawnSpark(ex,ey,Math.cos(a)*sp,Math.sin(a)*sp+0.025,0.055+Math.random()*0.035,18,3.0,2.7,1.5,-0.0035);
     }
    }
   }

   // 6. Brick smash dust puffs
   const chunks=s.brickChunkPictures();
   if(chunks.length>this.lastChunkCount){
    const c0=chunks[chunks.length-1];
    if(c0){
     const bx=(c0.x+8)/16,by=(239-c0.y)/16;
     for(let i=0;i<7;i++){
      const a=Math.random()*Math.PI*2,sp=0.03+Math.random()*0.05;
      this.spawnDust(bx,by,Math.cos(a)*sp,Math.sin(a)*sp+0.02,0.14+Math.random()*0.08,22,0.84,0.52,0.34,-0.002);
     }
    }
   }
   this.lastChunkCount=chunks.length;

   // 7. Fireball ember trails + bounce sparks + dynamic light tracking
   let fbPos:THREE.Vector3|undefined;
   for(const item of s.pictureItems){
    if(item.kind==='fireball'){
     const fx=(item.x+4)/16,fy=(236-item.y)/16;
     if(!fbPos)fbPos=new THREE.Vector3(fx,fy,0.75);
     const dir=item.vx>=0?1:-1;
     // Rich trailing fiery embers streaming behind the plasma fireball
     const hot=Math.random()<0.45;
     this.spawnSpark(
      fx-dir*0.18+(Math.random()-0.5)*0.12,
      fy+(Math.random()-0.5)*0.12,
      -dir*(0.025+Math.random()*0.035),
      0.012+Math.random()*0.032,
      hot?0.052:0.038,
      12+Math.random()*8,
      hot?3.8:3.2,
      hot?2.4:1.15,
      hot?0.45:0.12,
      0.0006
     );
     // Crisp spark burst when the fireball bounces off the floor!
     const prevVy=this.lastFireballVy.get(item);
     if(prevVy!==undefined&&prevVy>0.5&&item.vy<-0.5){
      for(let k=0;k<6;k++){
       const a=0.25+Math.random()*(Math.PI-0.5),sp=0.04+Math.random()*0.05;
       this.spawnSpark(fx,fy-0.18,Math.cos(a)*sp,Math.sin(a)*sp+0.02,0.05+Math.random()*0.03,14+Math.random()*6,4.0,2.5,0.45,-0.003);
      }
     }
     this.lastFireballVy.set(item,item.vy);
    }
   }
   if(fbPos){
    this.actionLight.position.copy(fbPos);this.actionLight.color.setHex(0xff7418);this.actionLight.intensity=8.0;
   }else if(s.starDrawPalette!==undefined&&vis){
    this.actionLight.position.set(px,pFeet+0.9,0.9);
    this.actionLight.color.setHSL((s.frame*0.04)%1,0.85,0.62);this.actionLight.intensity=7.0;
   }else if(this.flashTimer>0){
    this.flashTimer=Math.max(0,this.flashTimer-dt);
    this.actionLight.position.copy(this.flashPos);this.actionLight.color.copy(this.flashColor);
    this.actionLight.intensity=5.5*(this.flashTimer/14);
   }else{
    this.actionLight.intensity=0;
   }
  }

  // Advance gameplay particles
  if(dt>0){
   for(let i=this.dustList.length-1;i>=0;i--){
    const d=this.dustList[i];d.age+=dt;if(d.age>=d.life){this.dustList.splice(i,1);continue;}
    d.x+=d.vx*dt;d.y+=d.vy*dt;d.z+=d.vz*dt;d.vy+=d.gravity*dt;d.vx*=0.94;
   }
   for(let i=this.sparkList.length-1;i>=0;i--){
    const sp=this.sparkList[i];sp.age+=dt;if(sp.age>=sp.life){this.sparkList.splice(i,1);continue;}
    sp.x+=sp.vx*dt;sp.y+=sp.vy*dt;sp.z+=sp.vz*dt;sp.vy+=sp.gravity*dt;
   }
  }

  // Write dust & spark instances
  let np=0;
  for(const d of this.dustList){
   if(np>=MAX_PUFFS)break;
   const f=1-d.age/d.life,sc=d.size*(0.55+0.75*Math.sin(f*Math.PI));
   this.puffs.setMatrixAt(np,this.m.makeScale(sc,sc,sc).setPosition(d.x,d.y,d.z));
   this.puffs.setColorAt(np++,this.c.setRGB(d.r,d.g,d.b));
  }
  this.puffs.count=np;this.puffs.visible=np>0;if(np>0){this.puffs.instanceMatrix.clearUpdateRanges();this.puffs.instanceMatrix.addUpdateRange(0,np*16);this.puffs.instanceMatrix.needsUpdate=true;if(this.puffs.instanceColor){this.puffs.instanceColor.clearUpdateRanges();this.puffs.instanceColor.addUpdateRange(0,np*3);this.puffs.instanceColor.needsUpdate=true;}}

  let ns=0;
  for(const sp of this.sparkList){
   if(ns>=MAX_SPARKS)break;
   const f=1-sp.age/sp.life,sc=sp.size*f;
   this.sparks.setMatrixAt(ns,this.m.makeScale(sc,sc,sc).setPosition(sp.x,sp.y,sp.z));
   this.sparks.setColorAt(ns++,this.c.setRGB(sp.r*f,sp.g*f,sp.b*f));
  }
  this.sparks.count=ns;this.sparks.visible=ns>0;if(ns>0){this.sparks.instanceMatrix.clearUpdateRanges();this.sparks.instanceMatrix.addUpdateRange(0,ns*16);this.sparks.instanceMatrix.needsUpdate=true;if(this.sparks.instanceColor){this.sparks.instanceColor.clearUpdateRanges();this.sparks.instanceColor.addUpdateRange(0,ns*3);this.sparks.instanceColor.needsUpdate=true;}}

  // --- B. Projected drop-shadow blobs under Mario & active enemies ---
  let shN=0;
  const addShadow=(actorX:number,feetPx:number,worldFeetY:number,radius:number)=>{
   if(shN>=MAX_SHADOWS)return;
   const floorY=this.floorBelow(s,actorX*16,feetPx);
   if(floorY===undefined)return;
   const dy=worldFeetY-floorY;
   if(dy<-0.35||dy>9.5)return;
   const sc=radius*Math.max(0.32,1-Math.max(0,dy)*0.085);
   this.shadows.setMatrixAt(shN++,this.m.makeScale(sc,1,sc*0.78).setPosition(actorX,floorY+0.025,0));
  };
  if(vis)addShadow(px,p.y,pFeet,p.size>0?0.92:0.78);
  for(const e of s.enemies){
   if(!e.active||e.dead>0||e.graphicsVisible===false||e.kind==='piranha'||e.kind==='podoboo')continue;
   const ex=(e.x+(e.kind==='bowser'?16:8))/16,ef=(239-e.y)/16;
   if(ex<camPx/16-2||ex>camPx/16+18)continue;
   addShadow(ex,e.y,ef,e.kind==='bowser'?1.65:0.76);
  }
  this.shadows.count=shN;this.shadows.visible=shN>0;if(shN>0){this.shadows.instanceMatrix.clearUpdateRanges();this.shadows.instanceMatrix.addUpdateRange(0,shN*16);this.shadows.instanceMatrix.needsUpdate=true;}

  // --- C. Camera-wrapping ambient biome particles (snowflakes, fireflies, sunlit pollen, cave dust) ---
  let na=0;
  const cx=(camPx+128)/16,t=s.frame/60;
  const isSnow=snowLook||visualTheme==='snow'||visualTheme==='snowTwilight';
  const isNight=visualTheme==='night';
  const isCave=visualTheme==='underground';
  const isDay=visualTheme==='dusk';
  if(isSnow||isNight||isCave||isDay){
   const count=isSnow?95:isNight?55:isCave?45:38;
   for(let i=0;i<count&&na<MAX_AMBIENT;i++){
    const h1=hash(i,1),h2=hash(i,2),h3=hash(i,3),h4=hash(i,4);
    let x=0,y=0,z=0,rad=0.04;
    if(isSnow){
     const spanX=22,spanY=16;
     const wx=((h1*spanX-t*(0.55+h2*0.45)+Math.sin(t*1.2+i)*0.35)%spanX+spanX)%spanX;
     const wy=((h2*spanY-t*(1.4+h3*1.2))%spanY+spanY)%spanY;
     x=cx-spanX/2+wx;y=1.2+wy;z=-11*h3+1.4;rad=0.032+h4*0.038;
     this.c.setRGB(1.0,1.0,1.05);
    }else if(isNight){
     const spanX=22;
     const wx=((h1*spanX+Math.sin(t*0.5+i*2.1)*0.9)%spanX+spanX)%spanX;
     x=cx-spanX/2+wx;y=2.0+h2*7.5+Math.sin(t*1.1+i*1.7)*0.45;z=-1.5-h3*11;
     const pulse=0.35+0.65*Math.pow(0.5+0.5*Math.sin(t*2.4+i*3.7),2);
     rad=(0.035+h4*0.04)*(0.7+0.4*pulse);
     this.c.setRGB(2.6*pulse,2.8*pulse,1.1*pulse);
    }else if(isCave){
     const spanX=20;
     const wx=((h1*spanX+t*0.12)%spanX+spanX)%spanX;
     x=cx-spanX/2+wx;y=2.2+h2*10+Math.sin(t*0.8+i)*0.25;z=-1.0-h3*5.5;
     const tw=0.55+0.45*(0.5+0.5*Math.sin(t*1.4+i*2.3));
     rad=0.025+h4*0.025;
     this.c.setRGB(1.3*tw,1.15*tw,0.82*tw);
    }else{
     // Sunlit golden pollen / dust motes drifting lazily in the breeze (strictly positive HDR colour)
     const spanX=22;
     const wx=((h1*spanX+t*(0.22+h2*0.18))%spanX+spanX)%spanX;
     x=cx-spanX/2+wx;y=2.5+h2*9.5+Math.sin(t*0.9+i*1.9)*0.3;z=-1.2-h3*9;
     const tw=0.6+0.4*(0.5+0.5*Math.sin(t*1.5+i*2.9));
     rad=0.024+h4*0.024;
     this.c.setRGB(2.0*tw,1.72*tw,1.05*tw);
    }
    this.ambient.setMatrixAt(na,this.m.makeScale(rad,rad,rad).setPosition(x,y,z));
    this.ambient.setColorAt(na++,this.c);
   }
  }
  this.ambient.count=na;this.ambient.visible=na>0;if(na>0){this.ambient.instanceMatrix.clearUpdateRanges();this.ambient.instanceMatrix.addUpdateRange(0,na*16);this.ambient.instanceMatrix.needsUpdate=true;if(this.ambient.instanceColor){this.ambient.instanceColor.clearUpdateRanges();this.ambient.instanceColor.addUpdateRange(0,na*3);this.ambient.instanceColor.needsUpdate=true;}}
 }
 /** Ensure all VFX InstancedMeshes compile behind the intro screen instead of on first jump/coin. */
 prewarm(){
  const hidden=this.m.makeScale(0,0,0).setPosition(0,-100,0);
  for(const im of [this.shadows,this.puffs,this.sparks,this.ambient]){
   if(im.count===0){im.setMatrixAt(0,hidden);im.count=1;im.visible=true;im.instanceMatrix.needsUpdate=true;}
  }
 }
}
