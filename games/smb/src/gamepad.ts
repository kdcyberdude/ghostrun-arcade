import type {Button} from './types.js';

export type GamepadLayout='standard'|'nintendo';
export const GAMEPAD_LAYOUT_STORAGE='mario.gamepad.layout.v1';

export interface GamepadButtonLike{
 readonly pressed:boolean;
 readonly value:number;
}

export interface GamepadLike{
 readonly id:string;
 readonly index:number;
 readonly connected:boolean;
 readonly mapping:string;
 readonly buttons:readonly GamepadButtonLike[];
 readonly axes:readonly number[];
}

export interface GamepadPollOptions{
 twoPlayer:boolean;
 activePlayer:number;
 layout:GamepadLayout;
}

export interface GamepadSnapshot{
 connected:GamepadLike[];
 players:[Button[],Button[]];
 anyStart:boolean;
 anyConfirm:boolean;
 anyCancel:boolean;
 anyInput:boolean;
}

export interface GamepadFrame{
 connected:GamepadLike[];
 players:[Button[],Button[]];
 confirmPressed:boolean;
 cancelPressed:boolean;
 startPressed:boolean;
 anyPressed:boolean;
 connectedChanged:boolean;
 newlyConnected:GamepadLike[];
 newlyDisconnected:string[];
}

export const AXIS_DEADZONE=0.35;
export const VERTICAL_DEADZONE=0.55;
export const DPAD_AXIS_THRESHOLD=0.5;
export const TRIGGER_THRESHOLD=0.35;
export const XPAD_TRIGGER_THRESHOLD=0.5;

export function readGamepadLayout(raw:string|null):GamepadLayout{
 return raw==='nintendo'?'nintendo':'standard';
}

export function formatGamepadName(id:string):string{
 const cleaned=id
  .replace(/\s*\((?:STANDARD GAMEPAD|XInput STANDARD GAMEPAD|Vendor:\s*[0-9a-f]+\s+Product:\s*[0-9a-f]+|STANDARD GAMEPAD\s+Vendor:\s*[0-9a-f]+\s+Product:\s*[0-9a-f]+)[^)]*\)/gi,'')
  .replace(/\s+/g,' ')
  .trim();
 return cleaned||'Game Controller';
}

export function gamepadLegend(layout:GamepadLayout):[string,string][]{
 if(layout==='nintendo'){
  return [
   ['Move / climb / pipe','D-Pad / Left Stick'],
   ['Jump / swim','East (A / ○)'],
   ['Run / fire','South · West · Shoulders'],
   ['Start / pause','Start / Plus'],
   ['Select players','Select / Minus'],
  ];
 }
 return [
  ['Move / climb / pipe','D-Pad / Left Stick'],
  ['Jump / swim','A / Cross'],
  ['Run / fire','X · B · Shoulders'],
  ['Start / pause','Start / Menu'],
  ['Select players','Back / Select'],
 ];
}

function buttonDown(pad:GamepadLike,index:number,threshold=TRIGGER_THRESHOLD):boolean{
 const btn=pad.buttons[index];
 return Boolean(btn&&(btn.pressed||btn.value>=threshold));
}

/** Linux xpad / ShanWan Xbox 360 raw layout when the browser does not remap to W3C standard (8 axes, 11 buttons). */
export function isRawXpad(pad:GamepadLike):boolean{
 if(pad.mapping==='standard')return false;
 if(pad.buttons.length<=12&&pad.axes.length>=8)return true;
 return pad.buttons.length<12&&/xbox|x-box|360|xinput|shanwan/i.test(pad.id);
}

function readCancelButton(pad:GamepadLike,layout:GamepadLayout):boolean{
 const cancelIndex=layout==='nintendo'?0:1;
 return buttonDown(pad,cancelIndex)||readStartButton(pad);
}

function readStartButton(pad:GamepadLike):boolean{
 if(isRawXpad(pad))return buttonDown(pad,7);
 if(pad.mapping==='standard'||pad.buttons.length>=10)return buttonDown(pad,9);
 if(pad.buttons.length>=8)return buttonDown(pad,7);
 return false;
}

function readSelectButton(pad:GamepadLike):boolean{
 if(isRawXpad(pad))return buttonDown(pad,6);
 if(pad.mapping==='standard'||pad.buttons.length>=10)return buttonDown(pad,8);
 if(pad.buttons.length>=8)return buttonDown(pad,6);
 return false;
}

export function readGamepadButtons(pad:GamepadLike|null|undefined,layout:GamepadLayout='standard'):Button[]{
 if(!pad||!pad.connected)return [];
 const out:Button[]=[];
 const add=(button:Button)=>{if(!out.includes(button))out.push(button);};

 // Directions: D-pad (buttons 12-15 on standard/16+ button pads, HID hat switch on axes[9] on macOS/generic pads,
 // or axes 6-7 on raw Linux xpad) + Left Stick (axes 0-1).
 let dUp=false,dDown=false,dLeft=false,dRight=false;
 if(pad.mapping==='standard'||pad.buttons.length>=16){
  dUp=buttonDown(pad,12);
  dDown=buttonDown(pad,13);
  dLeft=buttonDown(pad,14);
  dRight=buttonDown(pad,15);
 }else if(pad.axes.length>=10&&Math.abs(pad.axes[9]??9)<=1.05&&Math.abs(pad.axes[9]??0)>0.05){
  // Chromium macOS/HID 8-way hat switch encodes -1..+1 in steps of 2/7; idle is ~3.2857 (or 0.0 if unused).
  const hat=pad.axes[9]!;
  const near=(v:number)=>Math.abs(hat-v)<=0.11;
  if(near(-1)||near(-5/7)||near(1))dUp=true;
  if(near(-5/7)||near(-3/7)||near(-1/7))dRight=true;
  if(near(-1/7)||near(1/7)||near(3/7))dDown=true;
  if(near(3/7)||near(5/7)||near(1))dLeft=true;
 }else if(pad.axes.length>=8){
  const dx=pad.axes[6]??0,dy=pad.axes[7]??0;
  dLeft=dx<=-DPAD_AXIS_THRESHOLD;
  dRight=dx>=DPAD_AXIS_THRESHOLD;
  dUp=dy<=-DPAD_AXIS_THRESHOLD;
  dDown=dy>=DPAD_AXIS_THRESHOLD;
 }

 const sx=pad.axes[0]??0,sy=pad.axes[1]??0;
 const sLeft=sx<=-AXIS_DEADZONE;
 const sRight=sx>=AXIS_DEADZONE;
 // Require an intentional vertical tilt so running diagonally right/left on an analog stick does not accidentally duck.
 const sUp=sy<=-VERTICAL_DEADZONE&&(Math.abs(sx)<VERTICAL_DEADZONE||-sy>=Math.abs(sx)*0.9);
 const sDown=sy>=VERTICAL_DEADZONE&&(Math.abs(sx)<VERTICAL_DEADZONE||sy>=Math.abs(sx)*0.9);

 if(dLeft&&!dRight)add('left');
 else if(dRight&&!dLeft)add('right');
 else if(!dLeft&&!dRight){
  if(sLeft&&!sRight)add('left');
  else if(sRight&&!sLeft)add('right');
 }

 if(dUp&&!dDown)add('up');
 else if(dDown&&!dUp)add('down');
 else if(!dUp&&!dDown){
  if(sUp&&!sDown)add('up');
  else if(sDown&&!sUp)add('down');
 }

 // Action buttons: Jump ('a') and Run / Fire ('b').
 if(layout==='nintendo'){
  if(buttonDown(pad,1))add('a');
  if(buttonDown(pad,0)||buttonDown(pad,2)||buttonDown(pad,3))add('b');
 }else{
  if(buttonDown(pad,0))add('a');
  if(buttonDown(pad,1)||buttonDown(pad,2)||buttonDown(pad,3))add('b');
 }

 // Bumpers and triggers always act as Run / Fire so players can hold a shoulder button while jumping with thumb.
 if(buttonDown(pad,4)||buttonDown(pad,5))add('b');
 if(pad.mapping==='standard'){
  if(buttonDown(pad,6)||buttonDown(pad,7))add('b');
 }else if(isRawXpad(pad)){
  if((pad.axes[2]??0)>=XPAD_TRIGGER_THRESHOLD||(pad.axes[5]??0)>=XPAD_TRIGGER_THRESHOLD)add('b');
 }

 if(readSelectButton(pad))add('select');
 if(readStartButton(pad))add('start');
 return out;
}

function mergeInto(target:Button[],buttons:readonly Button[]){
 for(const button of buttons)if(!target.includes(button))target.push(button);
}

export function readGamepadSnapshot(pads:readonly (GamepadLike|null|undefined)[],options:GamepadPollOptions):GamepadSnapshot{
 const connected=pads
  .filter((pad):pad is GamepadLike=>Boolean(pad&&pad.connected))
  .sort((a,b)=>a.index-b.index);
 const players:[Button[],Button[]]=[[],[]];
 const active=options.activePlayer===1?1:0;
 let anyStart=false,anyConfirm=false,anyCancel=false,anyInput=false;

 for(let i=0;i<connected.length;i++){
  const pad=connected[i];
  const buttons=readGamepadButtons(pad,options.layout);
  if(buttons.length>0)anyInput=true;
  if(buttons.includes('start'))anyStart=true;
  if(buttons.includes('start')||buttons.includes('a'))anyConfirm=true;
  if(readCancelButton(pad,options.layout))anyCancel=true;

  if(!options.twoPlayer||connected.length===1){
   mergeInto(players[active],buttons);
  }else if(i===0){
   mergeInto(players[0],buttons);
  }else if(i===1){
   mergeInto(players[1],buttons);
  }else{
   mergeInto(players[active],buttons);
  }
 }

 return {connected,players,anyStart,anyConfirm,anyCancel,anyInput};
}

export function getBrowserGamepads():(Gamepad|null)[]{
 if(typeof navigator==='undefined'||typeof navigator.getGamepads!=='function')return [];
 try{
  const list=navigator.getGamepads();
  return list?Array.from(list):[];
 }catch{
  return [];
 }
}

/** Tracks rising edges and post-UI button suppression so controller transitions between menus and gameplay stay crisp. */
export class GamepadController{
 private prevConfirm=false;
 private prevCancel=false;
 private prevStart=false;
 private prevAny=false;
 private connectedMap=new Map<number,string>();
 private suppressed=new Set<Button>();

 constructor(private readPads:()=>readonly (GamepadLike|null|undefined)[]=getBrowserGamepads){}

 suppress(buttons:readonly Button[]){
  for(const button of buttons)this.suppressed.add(button);
 }

 resetEdges(){
  this.prevConfirm=true;
  this.prevCancel=true;
  this.prevStart=true;
  this.prevAny=true;
 }

 poll(options:GamepadPollOptions):GamepadFrame{
  const snapshot=readGamepadSnapshot(this.readPads(),options);

  // Release any suppressed buttons once no controller holds them.
  if(this.suppressed.size>0){
   for(const button of [...this.suppressed]){
    if(!snapshot.players[0].includes(button)&&!snapshot.players[1].includes(button)){
     this.suppressed.delete(button);
    }
   }
  }

  const players:[Button[],Button[]]=[
   snapshot.players[0].filter(b=>!this.suppressed.has(b)),
   snapshot.players[1].filter(b=>!this.suppressed.has(b)),
  ];

  const confirmPressed=snapshot.anyConfirm&&!this.prevConfirm;
  const cancelPressed=snapshot.anyCancel&&!this.prevCancel;
  const startPressed=snapshot.anyStart&&!this.prevStart;
  const anyPressed=snapshot.anyInput&&!this.prevAny;

  this.prevConfirm=snapshot.anyConfirm;
  this.prevCancel=snapshot.anyCancel;
  this.prevStart=snapshot.anyStart;
  this.prevAny=snapshot.anyInput;

  const nextMap=new Map<number,string>();
  const newlyConnected:GamepadLike[]=[];
  const newlyDisconnected:string[]=[];
  for(const pad of snapshot.connected){
   const label=formatGamepadName(pad.id);
   nextMap.set(pad.index,label);
   if(!this.connectedMap.has(pad.index))newlyConnected.push(pad);
  }
  for(const [index,label] of this.connectedMap){
   if(!nextMap.has(index))newlyDisconnected.push(label);
  }
  const connectedChanged=newlyConnected.length>0||newlyDisconnected.length>0;
  this.connectedMap=nextMap;

  return {
   connected:snapshot.connected,
   players,
   confirmPressed,
   cancelPressed,
   startPressed,
   anyPressed,
   connectedChanged,
   newlyConnected,
   newlyDisconnected,
  };
 }
}
