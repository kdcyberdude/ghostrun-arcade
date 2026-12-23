// 3D HUD and text screens: modern, crisp vector typography composited over the finished 3D frame at the current 3D resolution.
import * as THREE from 'three';
import {Simulation,TRANSITIONS,CASTLE_COMPLETION} from '../simulation.js';
import {NES_W,NES_H} from './coords.js';
import {nativeFlagSprites} from '../native-flag-picture.js';
import {nativeScreenPicture} from '../native-screen-picture.js';
import {floateyOwnSlot} from '../native-oam-picture.js';
import popupAssemblies from '../../data/popup-assemblies.json';
type Popup=Simulation['popups'][number];
const DISPLAY_FONT='"Fredoka","Nunito","Cabin","Avenir Next","Trebuchet MS","Segoe UI",ui-rounded,system-ui,-apple-system,sans-serif';
const UI_FONT='"Cabin","Avenir Next","Segoe UI",system-ui,-apple-system,sans-serif';
/** Whether the 2D picture draws this floatey number (renderer.ts popups): not on the frame a lower slot's floatey ran before the shell reached it,
 * and not when a later slot's number takes the same OAM entries. */
function floateyShown(s:Simulation,popup:Popup){
 if(!popupAssemblies.records.some(record=>record.value===popup.value)||popup.hiddenFrame===s.frame)return false;
 const offset=(q:Popup)=>q.victim?.enemySlot===undefined?undefined:s.spriteShuffle.offsets[floateyOwnSlot(q.victim)?q.victim.enemySlot+1:8+s.blockControl],mine=offset(popup);
 return mine===undefined||!s.popups.some(q=>q!==popup&&q.hiddenFrame!==s.frame&&q.victim?.enemySlot!==undefined&&q.victim.enemySlot>popup.victim!.enemySlot!&&offset(q)===mine);
}
const HUD_STRIP_H=40; // Top HUD bar + drop-shadow sits strictly within rows 0..38 (1/6 of screen height).
const POPUP_W=48,POPUP_H=20,POPUP_OX=16,POPUP_OY=6; // Tiny local quad around each floating score popup (avoids 20 MB full-screen HUD uploads mid-jump!).
export class Hud{
 private stripCanvas=document.createElement('canvas');private stripCtx:CanvasRenderingContext2D;private stripTex:THREE.CanvasTexture;private stripMat:THREE.MeshBasicMaterial;private stripMesh:THREE.Mesh;
 private fullCanvas?:HTMLCanvasElement;private fullCtx?:CanvasRenderingContext2D;private fullTex?:THREE.CanvasTexture;private fullMat?:THREE.MeshBasicMaterial;private fullMesh?:THREE.Mesh;
 private popupTextures=new Map<string,THREE.CanvasTexture>();
 private popupGeo=new THREE.PlaneGeometry(2*POPUP_W/NES_W,2*POPUP_H/NES_H);
 private popupPool:THREE.Mesh[]=[];
 private ctx:CanvasRenderingContext2D;
 readonly scene=new THREE.Scene();readonly camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);private last='';private lastBar='';
 /** Score popups drawn this frame (index into Simulation.popups), read by the placement check. */
 popups:{index:number;value:number|string;x:number;y:number}[]=[];
 constructor(private scale:number){
  this.stripCtx=this.stripCanvas.getContext('2d')!;
  this.ctx=this.stripCtx;
  this.stripTex=this.makeStripTexture();
  this.stripMat=new THREE.MeshBasicMaterial({map:this.stripTex,transparent:true,depthTest:false,depthWrite:false,toneMapped:false});
  const stripH=2*(HUD_STRIP_H/NES_H);
  const stripGeo=new THREE.PlaneGeometry(2,stripH);
  stripGeo.translate(0,1-stripH/2,0);
  this.stripMesh=new THREE.Mesh(stripGeo,this.stripMat);
  this.stripMesh.matrixAutoUpdate=false;this.stripMesh.updateMatrix();
  this.scene.add(this.stripMesh);
 }
 private makeStripTexture(){
  this.stripCanvas.width=Math.round(NES_W*this.scale);
  this.stripCanvas.height=Math.round(HUD_STRIP_H*this.scale);
  const t=new THREE.CanvasTexture(this.stripCanvas);t.colorSpace=THREE.SRGBColorSpace;t.minFilter=THREE.LinearFilter;t.generateMipmaps=false;return t;
 }
 private ensureFull(){
  if(this.fullCanvas)return;
  this.fullCanvas=document.createElement('canvas');
  this.fullCtx=this.fullCanvas.getContext('2d')!;
  this.fullTex=this.makeFullTexture();
  this.fullMat=new THREE.MeshBasicMaterial({map:this.fullTex,transparent:true,depthTest:false,depthWrite:false,toneMapped:false});
  this.fullMesh=new THREE.Mesh(new THREE.PlaneGeometry(2,2),this.fullMat);
  this.fullMesh.matrixAutoUpdate=false;this.fullMesh.updateMatrix();
  this.fullMesh.visible=false;
  this.scene.add(this.fullMesh);
 }
 private makeFullTexture(){
  this.fullCanvas!.width=Math.round(NES_W*this.scale);
  this.fullCanvas!.height=Math.round(NES_H*this.scale);
  const t=new THREE.CanvasTexture(this.fullCanvas!);t.colorSpace=THREE.SRGBColorSpace;t.minFilter=THREE.LinearFilter;t.generateMipmaps=false;return t;
 }
 /** New text resolution (texture storage is immutable in WebGL2, so textures are recreated). */
 resize(scale:number){
  this.scale=scale;
  this.stripTex.dispose();this.stripTex=this.makeStripTexture();this.stripMat.map=this.stripTex;
  if(this.fullTex&&this.fullMat){this.fullTex.dispose();this.fullTex=this.makeFullTexture();this.fullMat.map=this.fullTex;}
  for(const t of this.popupTextures.values())t.dispose();
  this.popupTextures.clear();
  for(const m of this.popupPool)m.visible=false;
  this.last='';this.lastBar='';
 }
 private getPopupTexture(raw:string):THREE.CanvasTexture{
  let tex=this.popupTextures.get(raw);
  if(tex)return tex;
  const c=document.createElement('canvas');
  c.width=Math.max(1,Math.round(POPUP_W*this.scale));
  c.height=Math.max(1,Math.round(POPUP_H*this.scale));
  const ctx=c.getContext('2d')!;
  const prevCtx=this.ctx;
  this.ctx=ctx;
  ctx.setTransform(this.scale,0,0,this.scale,0,0);
  this.drawPopup(raw,POPUP_OX,POPUP_OY);
  this.ctx=prevCtx;
  tex=new THREE.CanvasTexture(c);
  tex.colorSpace=THREE.SRGBColorSpace;
  tex.minFilter=THREE.LinearFilter;
  tex.generateMipmaps=false;
  this.popupTextures.set(raw,tex);
  return tex;
 }
 private hidePopups(){for(let i=0;i<this.popupPool.length;i++)this.popupPool[i].visible=false;}
 async load(){/* Vector system typography renders natively at every 3D resolution without waiting on a pixel-font download. */}
 private roundedRect(x:number,y:number,w:number,h:number,r:number){
  const c=this.ctx,rr=Math.min(r,w/2,h/2);
  c.beginPath();c.moveTo(x+rr,y);c.arcTo(x+w,y,x+w,y+h,rr);c.arcTo(x+w,y+h,x,y+h,rr);c.arcTo(x,y+h,x,y,rr);c.arcTo(x,y,x+w,y,rr);c.closePath();
 }
 private drawText(t:string,x:number,y:number,opts:{size?:number;weight?:number;font?:string;fill?:string|CanvasGradient;stroke?:string;strokeWidth?:number;align?:CanvasTextAlign;baseline?:CanvasTextBaseline;shadow?:boolean}={}){
  const c=this.ctx,{size=8,weight=800,font=UI_FONT,fill='#ffffff',stroke='rgba(8,12,22,0.82)',strokeWidth=1.5,align='left',baseline='top',shadow=true}=opts;
  c.save();c.font=`${weight} ${size}px ${font}`;c.textAlign=align;c.textBaseline=baseline;c.lineJoin='round';c.miterLimit=2;
  if(shadow){c.shadowColor='rgba(0,0,0,0.45)';c.shadowBlur=2.5;c.shadowOffsetY=1;}
  if(strokeWidth>0&&stroke){c.strokeStyle=stroke;c.lineWidth=strokeWidth;c.strokeText(t,x,y);}
  c.shadowColor='transparent';c.fillStyle=fill;c.fillText(t,x,y);c.restore();
 }
 private verticalGrad(y0:number,y1:number,stops:[number,string][]){
  const g=this.ctx.createLinearGradient(0,y0,0,y1);for(const [o,col] of stops)g.addColorStop(o,col);return g;
 }
 private coin(cx:number,cy:number){
  const c=this.ctx;c.save();
  c.shadowColor='rgba(0,0,0,0.4)';c.shadowBlur=2;c.shadowOffsetY=0.8;
  const g=c.createLinearGradient(cx-3.2,cy-4.6,cx+3.2,cy+4.6);
  g.addColorStop(0,'#fff6b5');g.addColorStop(0.35,'#ffd23f');g.addColorStop(0.8,'#e59200');g.addColorStop(1,'#a85a00');
  c.fillStyle=g;c.beginPath();c.ellipse(cx,cy,3.1,4.5,0,0,Math.PI*2);c.fill();
  c.shadowColor='transparent';c.strokeStyle='#7a3d00';c.lineWidth=0.7;c.stroke();
  c.strokeStyle='rgba(255,250,210,0.65)';c.lineWidth=0.6;c.beginPath();c.ellipse(cx,cy,1.7,2.9,0,0,Math.PI*2);c.stroke();
  c.fillStyle='rgba(255,255,255,0.65)';c.beginPath();c.ellipse(cx-0.9,cy-1.4,0.65,1.15,-0.25,0,Math.PI*2);c.fill();
  c.restore();
 }
 private drawHudBar(player:string,score:string,coins:string,worldId:string,time:string){
  const c=this.ctx;
  // Sleek translucent top HUD bar inside rows 7..29 so it stays completely clear of the playfield below row 32.
  c.save();
  const barBg=this.verticalGrad(7,29,[[0,'rgba(12,17,28,0.56)'],[1,'rgba(12,17,28,0.36)']]);
  c.shadowColor='rgba(0,0,0,0.28)';c.shadowBlur=5;c.shadowOffsetY=1.5;
  this.roundedRect(10,7,236,22,7);c.fillStyle=barBg;c.fill();
  c.shadowColor='transparent';
  c.strokeStyle='rgba(255,255,255,0.22)';c.lineWidth=0.7;c.stroke();
  // Subtle inner vertical separators between the four HUD groups.
  c.strokeStyle='rgba(255,255,255,0.12)';c.lineWidth=0.5;
  for(const sx of [78,134,190]){c.beginPath();c.moveTo(sx,11);c.lineTo(sx,25);c.stroke();}
  c.restore();
  const labelY=9.5,valY=16.2;
  const playerTint=player==='LUIGI'?'#8bf59b':'#ff9382';
  this.drawText(player,19,labelY,{size:5.2,weight:800,fill:playerTint,strokeWidth:0.9,shadow:false});
  this.drawText(score.trim()||'000000',19,valY,{size:9.2,weight:900,fill:this.verticalGrad(valY,valY+9,[[0,'#ffffff'],[1,'#e4ecfa']]),strokeWidth:1.3});
  this.coin(91,18.2);
  this.drawText('×',98.5,14.8,{size:7.2,weight:800,fill:'#ffd966',strokeWidth:1.1});
  this.drawText(coins.trim()||'00',106,13.6,{size:9.8,weight:900,fill:this.verticalGrad(14,23,[[0,'#fff8d6'],[1,'#ffd966']]),strokeWidth:1.3});
  this.drawText('WORLD',162,labelY,{size:5.2,weight:800,fill:'#b8d6ff',align:'center',strokeWidth:0.9,shadow:false});
  this.drawText(worldId.trim(),162,valY,{size:9.2,weight:900,fill:'#ffffff',align:'center',strokeWidth:1.3});
  this.drawText('TIME',218,labelY,{size:5.2,weight:800,fill:'#ffe099',align:'center',strokeWidth:0.9,shadow:false});
  const tTrim=time.trim();
  if(tTrim){
   const low=Number(tTrim)>0&&Number(tTrim)<100;
   const tFill=low?this.verticalGrad(valY,valY+9,[[0,'#ffe0a3'],[1,'#ff694a']]):'#ffffff';
   this.drawText(tTrim,218,valY,{size:9.2,weight:900,fill:tFill,align:'center',strokeWidth:1.3});
  }
 }
 private drawTitle(twoPlayer:boolean,topScore:string,shiftX:number){
  const c=this.ctx;c.save();c.translate(shiftX,0);
  // Stylized title plaque matching the classic Super Mario Bros. silhouette with modern 3D polish.
  const px=30,py=46,pw=196,ph=56;
  c.save();
  c.shadowColor='rgba(0,0,0,0.48)';c.shadowBlur=10;c.shadowOffsetY=4;
  this.roundedRect(px,py,pw,ph,9);
  c.fillStyle=this.verticalGrad(py,py+ph,[[0,'#cf2b22'],[0.52,'#ad1c18'],[1,'#7d1112']]);c.fill();
  c.restore();
  this.roundedRect(px,py,pw,ph,9);c.strokeStyle='#f5c94c';c.lineWidth=2;c.stroke();
  this.roundedRect(px+3,py+3,pw-6,ph-6,6.5);c.strokeStyle='rgba(255,234,160,0.45)';c.lineWidth=0.75;c.stroke();
  // Corner gold rivets.
  for(const [rx,ry] of [[px+7,py+7],[px+pw-7,py+7],[px+7,py+ph-7],[px+pw-7,py+ph-7]]){
   c.fillStyle='#ffe28a';c.beginPath();c.arc(rx,ry,2,0,Math.PI*2);c.fill();
   c.strokeStyle='#6d2b0a';c.lineWidth=0.5;c.stroke();
  }
  this.drawText('SUPER',128,55.5,{size:11.5,weight:900,font:DISPLAY_FONT,align:'center',fill:this.verticalGrad(55,67,[[0,'#ffffff'],[1,'#ffe8a6']]),stroke:'#3e1107',strokeWidth:2.6});
  this.drawText('MARIO BROS.',128,71.5,{size:20.5,weight:900,font:DISPLAY_FONT,align:'center',fill:this.verticalGrad(71,94,[[0,'#fff8d6'],[0.5,'#ffd54f'],[1,'#f29b18']]),stroke:'#3a0e06',strokeWidth:3.4});
  this.drawText('© 1985 NINTENDO',128,111,{size:6,weight:800,align:'center',fill:'#fff4d4',stroke:'rgba(10,14,24,0.85)',strokeWidth:1.6});
  // Menu card for 1P / 2P selection.
  const mx=54,my=132,mw=148,mh=42;
  c.save();c.shadowColor='rgba(0,0,0,0.38)';c.shadowBlur=6;c.shadowOffsetY=2;
  this.roundedRect(mx,my,mw,mh,8);c.fillStyle='rgba(10,15,26,0.62)';c.fill();c.restore();
  this.roundedRect(mx,my,mw,mh,8);c.strokeStyle='rgba(255,255,255,0.22)';c.lineWidth=0.8;c.stroke();
  const activeY=twoPlayer?154:136;
  this.roundedRect(mx+5,activeY,mw-10,15,5);c.fillStyle='rgba(255,216,74,0.16)';c.fill();
  c.strokeStyle='rgba(255,216,74,0.5)';c.lineWidth=0.6;c.stroke();
  this.drawText('▶',67,twoPlayer?157.5:139.5,{size:7.5,weight:900,fill:'#ffd84a',strokeWidth:1.4});
  this.drawText('1 PLAYER GAME',132,139,{size:8.4,weight:800,font:DISPLAY_FONT,align:'center',fill:twoPlayer?'rgba(240,245,255,0.78)':'#ffe478',strokeWidth:1.6});
  this.drawText('2 PLAYER GAME',132,157,{size:8.4,weight:800,font:DISPLAY_FONT,align:'center',fill:twoPlayer?'#ffe478':'rgba(240,245,255,0.78)',strokeWidth:1.6});
  // Top score badge.
  this.roundedRect(70,181,116,16,8);c.fillStyle='rgba(10,15,26,0.54)';c.fill();
  c.strokeStyle='rgba(255,220,115,0.32)';c.lineWidth=0.65;c.stroke();
  this.drawText(`TOP SCORE  ${topScore.trim()}`,128,185.2,{size:7,weight:800,align:'center',fill:'#ffdf80',strokeWidth:1.3});
  c.restore();
 }
 private drawIntro(worldId:string,lives:string){
  const c=this.ctx;
  this.drawText(`WORLD ${worldId}`,128,64,{size:12.5,weight:900,font:DISPLAY_FONT,align:'center',fill:this.verticalGrad(64,78,[[0,'#ffffff'],[1,'#cde0ff']]),stroke:'#0c1324',strokeWidth:2.2});
  c.save();
  const lineGrad=c.createLinearGradient(88,0,168,0);lineGrad.addColorStop(0,'rgba(255,216,74,0)');lineGrad.addColorStop(0.5,'rgba(255,216,74,0.85)');lineGrad.addColorStop(1,'rgba(255,216,74,0)');
  c.fillStyle=lineGrad;c.fillRect(88,81.5,80,1.4);c.restore();
  this.drawText('×',122,107.5,{size:9.5,weight:800,fill:'#ffd866',strokeWidth:1.6});
  this.drawText(lives.trim(),135,105.5,{size:12.5,weight:900,font:DISPLAY_FONT,fill:'#ffffff',strokeWidth:2});
 }
 private drawTimeUp(){
  const c=this.ctx;
  this.roundedRect(62,106,132,34,9);c.fillStyle='rgba(18,12,16,0.72)';c.fill();
  c.strokeStyle='rgba(255,165,92,0.45)';c.lineWidth=0.9;c.stroke();
  this.drawText('TIME UP',128,115.5,{size:14.5,weight:900,font:DISPLAY_FONT,align:'center',fill:this.verticalGrad(115,131,[[0,'#fff0a6'],[0.55,'#ffb24d'],[1,'#ff5e3a']]),stroke:'#2b0b08',strokeWidth:2.8});
 }
 private drawGameOver(player:string){
  const c=this.ctx;
  if(player){
   const tint=player==='LUIGI'?'#8bf59b':'#ff9382';
   this.drawText(player,128,94,{size:9,weight:800,font:DISPLAY_FONT,align:'center',fill:tint,strokeWidth:1.8});
  }
  this.roundedRect(48,110,160,36,9);c.fillStyle='rgba(16,10,14,0.76)';c.fill();
  c.strokeStyle='rgba(255,120,104,0.45)';c.lineWidth=0.9;c.stroke();
  this.drawText('GAME OVER',128,120,{size:15,weight:900,font:DISPLAY_FONT,align:'center',fill:this.verticalGrad(120,136,[[0,'#ffffff'],[0.55,'#ffc2b3'],[1,'#ff5a4a']]),stroke:'#2a0909',strokeWidth:3});
 }
 private drawWarpOverlay(text:string,x:number,y:number){
  const c=this.ctx,trimmed=text.trim();
  // Single-digit world numbers over warp pipes: crisp circular medallion badge centered squarely over the 2-tile (16 px) warp pipe!
  // NES places the 8px digit at pipeLeft + 8 (i.e. pipeCenter - 8), so x + 8 aligns dead-center over every warp pipe (4/3/2, 8/7/6, and 5).
  if(/^[1-8]$/.test(trimmed)){
   const cx=x+8,cy=y+4;
   c.save();c.shadowColor='rgba(0,0,0,0.45)';c.shadowBlur=4;c.shadowOffsetY=1.5;
   c.beginPath();c.arc(cx,cy,8.5,0,Math.PI*2);c.fillStyle='rgba(12,18,32,0.82)';c.fill();c.restore();
   c.beginPath();c.arc(cx,cy,8.5,0,Math.PI*2);c.strokeStyle='#f5c94c';c.lineWidth=1.4;c.stroke();
   this.drawText(trimmed,cx,cy+0.5,{size:10.5,weight:900,font:DISPLAY_FONT,align:'center',baseline:'middle',fill:this.verticalGrad(cy-5,cy+5,[[0,'#fff8d6'],[1,'#ffd24c']]),stroke:'#101422',strokeWidth:1.6,shadow:false});
   return;
  }
  // Warp Zone welcome banner: NES places the 21-char string at middlePipeCenter - 80, so x + 80 centers symmetrically over the warp pipes!
  const centerX=trimmed==='WELCOME TO WARP ZONE!'?x+80:x+text.length*4,padX=11;
  c.save();c.font=`900 8.2px ${DISPLAY_FONT}`;const w=c.measureText(trimmed).width+padX*2;c.restore();
  c.save();c.shadowColor='rgba(0,0,0,0.45)';c.shadowBlur=6;c.shadowOffsetY=2;
  this.roundedRect(centerX-w/2,y-4,w,17,6);c.fillStyle='rgba(12,17,30,0.78)';c.fill();c.restore();
  this.roundedRect(centerX-w/2,y-4,w,17,6);c.strokeStyle='#f5c94c';c.lineWidth=1.1;c.stroke();
  this.drawText(trimmed,centerX,y+4.6,{size:8.2,weight:900,font:DISPLAY_FONT,align:'center',baseline:'middle',fill:this.verticalGrad(y,y+9,[[0,'#fff9db'],[1,'#ffd54f']]),stroke:'#1b1408',strokeWidth:1.8,shadow:false});
 }
 private drawCastleDialogue(rows:{text:string;y:number}[]){
  if(!rows.length)return;
  const c=this.ctx,sorted=[...rows].sort((a,b)=>a.y-b.y);
  const topY=Math.max(46,sorted[0].y-12),botY=sorted[sorted.length-1].y+20;
  const cardX=24,cardW=NES_W-48,cardH=Math.max(36,botY-topY);
  c.save();c.shadowColor='rgba(0,0,0,0.55)';c.shadowBlur=10;c.shadowOffsetY=3;
  this.roundedRect(cardX,topY,cardW,cardH,9);
  c.fillStyle=this.verticalGrad(topY,topY+cardH,[[0,'rgba(16,18,30,0.84)'],[1,'rgba(10,12,22,0.78)']]);c.fill();c.restore();
  this.roundedRect(cardX,topY,cardW,cardH,9);c.strokeStyle='#e8b838';c.lineWidth=1.2;c.stroke();
  this.roundedRect(cardX+2.5,topY+2.5,cardW-5,cardH-5,7);c.strokeStyle='rgba(255,232,160,0.28)';c.lineWidth=0.6;c.stroke();
  for(let i=0;i<sorted.length;i++){
   const line=sorted[i].text.trim(),heading=i===0&&line.startsWith('THANK YOU');
   const size=heading?9.2:7.8;
   const fill=heading?this.verticalGrad(sorted[i].y,sorted[i].y+10,[[0,'#fff8d6'],[1,'#ffd54f']]):'#f6f4ec';
   this.drawText(line,NES_W/2,sorted[i].y,{size,weight:heading?900:700,font:DISPLAY_FONT,align:'center',fill,stroke:'rgba(8,10,18,0.9)',strokeWidth:1.8});
  }
 }
 private drawPopup(raw:string,x:number,y:number){
  const is1Up=raw==='1up'||raw==='1UP',label=is1Up?'1UP':raw,high=!is1Up&&Number(raw)>=1000;
  const fill=is1Up?this.verticalGrad(y,y+8,[[0,'#b8ff9e'],[1,'#34d058']]):high?this.verticalGrad(y,y+8,[[0,'#fff8c4'],[1,'#ffbc2e']]):this.verticalGrad(y,y+8,[[0,'#ffffff'],[1,'#dce8ff']]);
  const stroke=is1Up?'rgba(8,36,14,0.92)':'rgba(10,14,26,0.88)';
  this.drawText(label,x+8,y,{size:is1Up?7.6:high?7.4:6.8,weight:900,font:DISPLAY_FONT,align:'center',fill,stroke,strokeWidth:1.8});
 }
 /** Returns true when anything is drawn (so the caller can skip the overlay pass for an empty HUD). */
 draw(s:Simulation,showHud:boolean){
  const player=s.currentPlayer?'LUIGI':'MARIO',screen=s.nativeScreen?nativeScreenPicture(s.nativeScreen,s.area.theme==='water'):undefined;
  const introLoading=s.phase==='intro'&&(!s.introFromGameover&&s.introHiddenEarly||s.phaseFrame>=TRANSITIONS.introHiddenFromFrame);
  const lines:string[]=[];
  const over=s.gameOverScreen,hudOn=showHud&&(over?over.text:screen?screen.hud:!s.pipeLoading&&!s.pipeClearing&&!introLoading&&!s.gameoverClosing);
  const timeOn=!(screen&&s.nativeScreen!.engine<8)&&!s.onTitle&&s.phase!=='intro'&&s.phase!=='gameover'&&!s.vineEntryStage&&!s.area.autoWalk&&!s.entryTimerHidden&&!s.pipePreviewArea;
  if(hudOn)lines.push(`H|${player}|${s.hud.draw.score}|${s.hud.draw.coins}|${s.hudLevelId}|${timeOn?s.hud.draw.time:''}`);
  if(s.onTitle)lines.push(`T|${s.twoPlayer?1:0}|${s.topScoreText}|${-Math.floor(s.camera)}`); // the demo scrolls the title away with the world
  if(screen?screen.message==='lives':s.phase==='intro'&&!introLoading)lines.push(`I|${s.level.id}|${s.lives}`);
  if(screen?.message==='time-up')lines.push('U');
  if(over?over.text:!screen&&s.phase==='gameover'&&!s.gameoverClosing)lines.push(`G|${s.twoPlayer?player:''}`);
  const exit=s.area.exit;let rescue='';
  const inCastleDialogue=exit?.kind==='axe'&&exit.retainerX!==undefined&&!['intro','gameover','title'].includes(s.phase)&&(s.castleStage==='message'||s.phase==='ending');
  if(inCastleDialogue){
   const elapsed=s.phase==='ending'?s.phaseFrame:s.phaseFrame-s.castleArrivalFrame;
   if(s.castleText){for(const row of s.castleText)lines.push(`O|${row.text}|${row.x-s.camera}|${row.y}`);}
   else
   if(!(s.phase==='ending'&&elapsed===0)&&elapsed>=0)rescue=`R|${player}|${elapsed>=CASTLE_COMPLETION.secondMessageFrames?(s.level.id==='8-4'?2:1):0}`;
  }
  if(rescue)lines.push(rescue);
  // Level text that scrolls with the world (WELCOME TO WARP ZONE! and the world numbers over the warp pipes), as the 2D picture draws it.
  const world=screen?screen.world:!['title','intro','gameover'].includes(s.phase)&&!s.pipeLoading&&!s.pipeClearing,cam=Math.floor(s.camera);
  if(world){
   const ov1=s.area.overlays,ov2=s.warpZoneActive?s.area.warpZone?.overlays:undefined;
   if(ov1)for(let i=0;i<ov1.length;i++){const o=ov1[i];if(o.x-cam>-200&&o.x-cam<256)lines.push(`O|${o.text}|${o.x-cam}|${o.y}`);}
   if(ov2)for(let i=0;i<ov2.length;i++){const o=ov2[i];if(o.x-cam>-200&&o.x-cam<256)lines.push(`O|${o.text}|${o.x-cam}|${o.y}`);}
  }
  if(world&&s.phase==='flag'&&exit?.kind==='flag'&&s.flagBonus>0){const score=nativeFlagSprites(s.specialSlot5,{y:s.flagNumber.y,score:s.flagBonus},cam)[3];if(score)lines.push(`P|${s.flagBonus}|${score.x}|${score.y}`);}
  if(world&&s.spritePictureOwner==='engine')for(const item of s.items)if(item.kind==='coin'&&(item.nativeCoin?.state??0)>=2)lines.push(`P|200|${Math.floor(item.x-cam)&255}|${(Math.floor(item.y)&255)+1}`);
  this.popups.length=0;if((hudOn||s.phase==='flag')&&s.spritePictureOwner==='engine')s.popups.forEach((pu,index)=>{if(!floateyShown(s,pu))return;const x=Math.round(pu.x),y=Math.round(pu.y);lines.push(`P|${pu.value}|${x}|${y}`);this.popups.push({index,value:pu.value,x,y});});
  const key=lines.join('~');if(key===this.last)return key!=='';this.last=key;
  if(!key){this.stripMesh.visible=false;if(this.fullMesh)this.fullMesh.visible=false;this.hidePopups();return false;}
  // Fast zero-upload gameplay path: top HUD strip + cached tiny sprite quads for floating score popups ('H|' and 'P|' only).
  let barLine='',onlyBarAndPopups=true;
  for(let i=0;i<lines.length;i++){
   const c0=lines[i].charCodeAt(0);
   if(c0===72)barLine=lines[i]; // 'H'
   else if(c0!==80){onlyBarAndPopups=false;break;} // not 'P'
  }
  if(onlyBarAndPopups){
   if(barLine){
    if(barLine!==this.lastBar){
     this.lastBar=barLine;
     this.ctx=this.stripCtx;
     this.stripCtx.setTransform(1,0,0,1,0,0);this.stripCtx.clearRect(0,0,this.stripCanvas.width,this.stripCanvas.height);this.stripCtx.setTransform(this.scale,0,0,this.scale,0,0);
     const [,a0,a1,a2,a3,a4]=barLine.split('|');
     this.drawHudBar(a0,a1,a2,a3,a4??'');
     this.stripTex.needsUpdate=true;
    }
    this.stripMesh.visible=true;
   }else{
    this.stripMesh.visible=false;
   }
   let pi=0;
   for(let i=0;i<lines.length;i++){
    if(lines[i].charCodeAt(0)!==80)continue;
    const [,val,xs,ys]=lines[i].split('|');
    const x=Number(xs),y=Number(ys);
    let mesh=this.popupPool[pi];
    if(!mesh){
     const mat=new THREE.MeshBasicMaterial({transparent:true,depthTest:false,depthWrite:false,toneMapped:false});
     mesh=new THREE.Mesh(this.popupGeo,mat);
     mesh.renderOrder=1;
     this.scene.add(mesh);
     this.popupPool.push(mesh);
    }
    const mat=mesh.material as THREE.MeshBasicMaterial;
    const tex=this.getPopupTexture(val);
    if(mat.map!==tex){mat.map=tex;mat.needsUpdate=true;}
    // Center the POPUP_W x POPUP_H quad so (POPUP_OX, POPUP_OY) inside the texture lands at exact NES pixel (x, y).
    const cx=x-POPUP_OX+POPUP_W/2,cy=y-POPUP_OY+POPUP_H/2;
    mesh.position.set(cx/NES_W*2-1,1-cy/NES_H*2,0);
    mesh.visible=true;
    pi++;
   }
   for(let i=pi;i<this.popupPool.length;i++)this.popupPool[i].visible=false;
   if(this.fullMesh)this.fullMesh.visible=false;
   return true;
  }
  this.hidePopups();
  this.ensureFull();
  this.ctx=this.fullCtx!;
  const c=this.fullCtx!;c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,this.fullCanvas!.width,this.fullCanvas!.height);c.setTransform(this.scale,0,0,this.scale,0,0);
  const castleRows:{text:string;y:number}[]=[];
  for(const l of lines){const [t,...a]=l.split('|');
   if(t==='H')this.drawHudBar(a[0],a[1],a[2],a[3],a[4]??'');
   if(t==='T')this.drawTitle(a[0]==='1',a[1],Number(a[2]));
   if(t==='I')this.drawIntro(a[0],a[1]);
   if(t==='U')this.drawTimeUp();
   if(t==='G')this.drawGameOver(a[0]??'');
   if(t==='O'){
    if(inCastleDialogue&&s.castleText)castleRows.push({text:a[0],y:Number(a[2])});
    else this.drawWarpOverlay(a[0],Number(a[1]),Number(a[2]));
   }
   if(t==='P')this.drawPopup(a[0],Number(a[1]),Number(a[2]));
   if(t==='R'){
    castleRows.push({text:`THANK YOU ${a[0]}!`,y:80});
    if(a[1]==='1'){castleRows.push({text:'BUT OUR PRINCESS IS IN',y:106});castleRows.push({text:'ANOTHER CASTLE!',y:122});}
    if(a[1]==='2')castleRows.push({text:'YOUR QUEST IS OVER.',y:106});
   }
  }
  if(castleRows.length)this.drawCastleDialogue(castleRows);
  this.fullTex!.needsUpdate=true;
  this.stripMesh.visible=false;
  this.fullMesh!.visible=true;
  return true;
 }
}
