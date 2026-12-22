/** Native MiscObjectsCore, FindEmptyMiscSlot, Get{X,Y}OffscreenBits and PlayerHammerCollision helpers.
 * Source: https://github.com/MrWint/smb-dis/blob/master/smbdis.asm */
export type NativeBox=[number,number,number,number];
export type NativeMisc={slot:number;state:number;speed:number;force:number;fraction:number;collision?:boolean;box?:NativeBox;drawFrame?:number;drawTimersStopped?:boolean};
export const nativeCoinSlot=(busy:ReadonlySet<number>)=>[8,7,6].find(slot=>!busy.has(slot))??8;
export function nativeMiscGravity(n:NativeMisc,y:number,down:number,max:number){
 const f=n.fraction+n.force;n.fraction=f&255;y+=n.speed+(f>>8);
 const v=n.force+down;n.force=v&255;n.speed+=v>>8;
 if(n.speed>=max&&n.force>=128){n.speed=max;n.force=0;}return y;
}
const XB=[127,63,31,15,7,3,1,0,128,192,224,240,248,252,254,255],YB=[0,8,12,14,15,7,3,1,0];
/** Returned bits use the native object page and position, including wrapping above/below the vertical unit. */
export function nativeMiscOffscreen(x:number,y:number,camera:number){
 let xb=0,yb=0;
 for(const edge of [1,0]){const d=camera+edge*255-x,hi=Math.floor(d/256),lo=d&255;let index=hi<0?(edge?15:7):(edge?7:15);if(hi===0&&lo<56)index=(lo>>3)+(edge?0:8);xb=XB[index];if(xb)break;}
 for(const edge of [1,0]){const d=(edge?256:511)-(256+y),hi=Math.floor(d/256),lo=d&255;let index=hi<0?(edge?0:4):(edge?4:0);if(hi===0&&lo<32)index=(lo>>3)+(edge?0:4);yb=YB[index];if(yb)break;}
 return (xb>>4)|(yb<<4);
}
export function nativeHammerBox(x:number,y:number,camera:number,checkX=x):NativeBox{
 let l=(x-camera)&255,r=(l+8)&255;
 if(checkX>=camera+128){if(r<128){if(l<128)l=255;r=255;}}
 else if(l>=160){if(r>=128)r=0;l=0;}
 return [l,y&255,r,(y+8)&255];
}
/** BoundBoxCtrlData id 8 ($06, $04, $0A, $08): fireball tight 4x4 collision core. */
export function nativeFireballBox(x:number,y:number,camera:number):NativeBox{
 let l=(x-camera+6)&255,r=(x-camera+10)&255;
 if(x>=camera+128){if(r<128){if(l<128)l=255;r=255;}}
 else if(l>=160){if(r>=128)r=0;l=0;}
 return [l,(y+4)&255,r,(y+8)&255];
}
export function nativePlayerBox(x:number,feet:number,size:number,duck:boolean,camera:number):NativeBox{
 const small=size===0,left=small?3:2,top=small||duck?20:8,screen=Math.floor(x)-camera,y=Math.floor(feet)-32;
 return [(screen+left)&255,(y+top)&255,(screen+(small?13:14))&255,(y+32)&255];
}
/** SprObjectCollisionCore uses inclusive byte intervals and handles vertical wrap. */
export function nativeBoxesOverlap(a:NativeBox,b:NativeBox){
 const axis=(l:number,r:number,L:number,R:number)=>l>=L?(l===L||l<=R||l>r&&r>=L):l<R?(R<L||r>=L):(l===R||r<l||r>=L); // first left of a wrapped second and past its right edge: only its own wrap or its right reaching the second's left collides (08d3f28d 5-2 row 43069: hammer y 82..90 vs Mario below the screen 250..6, no hit)
 return axis(a[0],a[2],b[0],b[2])&&axis(a[1],a[3],b[1],b[3]);
}
export function nativeHammerContact(n:NativeMisc,player:NativeBox,frame:number,offscreen:number){
 if(!(frame&1)||offscreen||!n.box)return false;
 if(!nativeBoxesOverlap(n.box,player)){n.collision=false;return false;}
 if(n.collision)return false;n.collision=true;return true;
}

/** SetupJumpCoin retains the carry from ASL $06 four times: bit4 of the native block-buffer low address. */
export function nativeAboveCoinStart(bufferRow:number,bufferLow:number,blockPage:number){
 return {x:blockPage*256+((bufferLow<<4)&255)+5,y:(bufferRow+32+((bufferLow>>4)&1))&255};
}

/** CoinBlock's SBC $10 has no SEC. JumpEngine leaves carry0; FindEmptyMiscSlot's CPY sets carry1 only after busy slot8. */
export function nativeCoinBlockStartY(blockY:number,slot8Busy:boolean){return (blockY-16-(slot8Busy?0:1))&255;}

/** DrawHammer: TimerControl forces pose0; otherwise only the flying low-state1 animates. */
export const nativeHammerPhase=(state:number,counter:number,timersStopped:boolean)=>(state&127)===1&&!timersStopped?(counter>>2)&3:0;

export const nativeHammerPicturePhase=(n:NativeMisc,counter:number,frame:number,timersStopped:boolean)=>nativeHammerPhase(n.state,counter,n.drawFrame===frame?n.drawTimersStopped??timersStopped:timersStopped);
