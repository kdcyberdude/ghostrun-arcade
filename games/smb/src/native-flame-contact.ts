/** PlayerEnemyCollision and BoundBoxCtrlData control 8: a Bowser flame's contact box is x+6..10,y+4..8,
 * independent of its 24x8 artwork. Checks run on even FrameCounter rows after CheckPlayerVertical.
 * Native 2-4 v2 rows 668..670: no contact, odd-row skip, then death. */
import {nativeBoxesOverlap,nativeMiscOffscreen,type NativeBox} from './native-misc.js';
export function nativeFlameHit(flame:{x:number;y:number},player:{x:number;y:number;size:number;duck:boolean},counter:number,playerBox?:NativeBox,camera?:number){
 const y=Math.floor(player.y)-32;
 if(counter&1||y<0||y>=0xd0)return false;
 const fx=Math.floor(flame.x),fy=Math.floor(flame.y);
 if(playerBox&&camera!==undefined){
  const cam=Math.floor(camera),dx=fx-cam;
  if(nativeMiscOffscreen(fx,fy,cam)&(dx>0?0x48:0x44))return false;
  let l=(dx+6)&255,r=(dx+10)&255;
  if(dx>=128){if(r<128){if(l<128)l=255;r=255;}}
  else if(l>=160){if(r>=128)r=0;l=0;}
  return nativeBoxesOverlap([l,(fy+4)&255,r,(fy+8)&255],playerBox);
 }
 const x=Math.floor(player.x),small=player.size===0;
 return x+(small?3:2)<=fx+10&&fx+6<=x+(small?13:14)&&y+(small||player.duck?20:8)<=fy+8&&fy+4<=y+32;
}
