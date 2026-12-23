import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
 GamepadController,
 formatGamepadName,
 isRawXpad,
 readGamepadButtons,
 readGamepadLayout,
 readGamepadSnapshot,
 type GamepadButtonLike,
 type GamepadLike,
} from '../src/gamepad.js';

function makeButtons(count:number,pressed:Record<number,boolean|number>={}):GamepadButtonLike[]{
 return Array.from({length:count},(_,i)=>{
  const spec=pressed[i];
  if(typeof spec==='number')return {pressed:spec>=1,value:spec};
  return {pressed:Boolean(spec),value:spec?1:0};
 });
}

function standardPad(overrides:Partial<GamepadLike>&{pressed?:Record<number,boolean|number>}={}):GamepadLike{
 const {pressed,...rest}=overrides;
 return {
  id:'Microsoft X-Box 360 pad (STANDARD GAMEPAD Vendor: 045e Product: 028e)',
  index:0,
  connected:true,
  mapping:'standard',
  buttons:makeButtons(17,pressed),
  axes:[0,0,0,0],
  ...rest,
 };
}

function rawXpad(overrides:Partial<GamepadLike>&{pressed?:Record<number,boolean|number>}={}):GamepadLike{
 const {pressed,...rest}=overrides;
 return {
  id:'Microsoft X-Box 360 pad',
  index:0,
  connected:true,
  mapping:'',
  buttons:makeButtons(11,pressed),
  axes:[0,0,-1,0,0,-1,0,0],
  ...rest,
 };
}

test('standard gamepad maps D-pad, face buttons, shoulders, triggers, start, and select',()=>{
 assert.deepEqual(readGamepadButtons(standardPad({pressed:{14:true,0:true}})),['left','a']);
 assert.deepEqual(readGamepadButtons(standardPad({pressed:{15:true,2:true}})),['right','b']);
 assert.deepEqual(readGamepadButtons(standardPad({pressed:{12:true,1:true}})),['up','b']);
 assert.deepEqual(readGamepadButtons(standardPad({pressed:{13:true,5:true}})),['down','b']);
 assert.deepEqual(readGamepadButtons(standardPad({pressed:{7:0.6}})),['b']);
 assert.deepEqual(readGamepadButtons(standardPad({pressed:{8:true,9:true}})),['select','start']);
 assert.deepEqual(readGamepadButtons(standardPad({connected:false,pressed:{0:true,15:true}})),[]);
});

test('analog stick applies deadzone and prevents accidental crouch while running diagonally',()=>{
 assert.deepEqual(readGamepadButtons(standardPad({axes:[0.2,0.2,0,0]})),[]);
 assert.deepEqual(readGamepadButtons(standardPad({axes:[0.6,0,0,0]})),['right']);
 assert.deepEqual(readGamepadButtons(standardPad({axes:[-0.6,0,0,0]})),['left']);
 // Slight down-right while running right must NOT make Mario crouch.
 assert.deepEqual(readGamepadButtons(standardPad({axes:[0.95,0.45,0,0]})),['right']);
 assert.deepEqual(readGamepadButtons(standardPad({axes:[0.9,0.65,0,0]})),['right']);
 // Intentional straight down triggers crouch / pipe entry.
 assert.deepEqual(readGamepadButtons(standardPad({axes:[0.1,0.85,0,0]})),['down']);
 assert.deepEqual(readGamepadButtons(standardPad({axes:[0,-0.85,0,0]})),['up']);
});

test('nintendo layout swaps East to Jump (a) and South to Run (b)',()=>{
 assert.equal(readGamepadLayout('nintendo'),'nintendo');
 assert.equal(readGamepadLayout('anything-else'),'standard');
 assert.deepEqual(readGamepadButtons(standardPad({pressed:{1:true}}),'nintendo'),['a']);
 assert.deepEqual(readGamepadButtons(standardPad({pressed:{0:true}}),'nintendo'),['b']);
 assert.deepEqual(readGamepadButtons(standardPad({pressed:{2:true}}),'nintendo'),['b']);
});

test('raw Linux xpad (8 axes, 11 buttons, non-standard mapping) works out of the box',()=>{
 const idle=rawXpad();
 assert.equal(isRawXpad(idle),true);
 assert.deepEqual(readGamepadButtons(idle),[]);

 // D-pad on axes[6]/axes[7], Jump=0, Run=1/2/3/4/5, Select=6, Start=7, Triggers=axes[2]/axes[5]
 assert.deepEqual(readGamepadButtons(rawXpad({axes:[0,0,-1,0,0,-1,1,0],pressed:{0:true}})),['right','a']);
 assert.deepEqual(readGamepadButtons(rawXpad({axes:[0,0,-1,0,0,-1,-1,-1],pressed:{2:true}})),['left','up','b']);
 assert.deepEqual(readGamepadButtons(rawXpad({axes:[0,0,-1,0,0,0.9,0,1]})),['down','b']);
 assert.deepEqual(readGamepadButtons(rawXpad({pressed:{6:true,7:true}})),['select','start']);
});

test('snapshot merges pads in 1P mode and routes two pads cleanly in 2P mode',()=>{
 const p0=standardPad({index:0,pressed:{}}); // e.g. idle virtual slot 0
 const p1=standardPad({index:1,pressed:{15:true,0:true}});
 const single=readGamepadSnapshot([p0,p1],{twoPlayer:false,activePlayer:0,layout:'standard'});
 assert.deepEqual(single.players,[['right','a'],[]]);

 // 2P mode with 1 controller passes control to activePlayer
 const passTurn=readGamepadSnapshot([p1],{twoPlayer:true,activePlayer:1,layout:'standard'});
 assert.deepEqual(passTurn.players,[[],['right','a']]);

 // 2P mode with 2 controllers maps pad 0 -> P1 and pad 1 -> P2
 const p0Active=standardPad({index:0,pressed:{14:true,2:true}});
 const twoPads=readGamepadSnapshot([p0Active,p1],{twoPlayer:true,activePlayer:0,layout:'standard'});
 assert.deepEqual(twoPads.players,[['left','b'],['right','a']]);
});

test('GamepadController emits rising edges, suppresses buttons until release, and reports connections',()=>{
 let pads:(GamepadLike|null)[]=[];
 const ctrl=new GamepadController(()=>pads);
 const opts={twoPlayer:false,activePlayer:0,layout:'standard' as const};

 const f0=ctrl.poll(opts);
 assert.equal(f0.connected.length,0);
 assert.equal(f0.connectedChanged,false);

 // Controller connects while Start is pressed
 pads=[standardPad({pressed:{9:true}})];
 const f1=ctrl.poll(opts);
 assert.equal(f1.connectedChanged,true);
 assert.equal(f1.newlyConnected.length,1);
 assert.equal(f1.confirmPressed,true);
 assert.equal(f1.startPressed,true);

 // Suppress Start on lobby -> game transition; holding Start does not leak into gameplay
 ctrl.suppress(['a','start']);
 const f2=ctrl.poll(opts);
 assert.equal(f2.confirmPressed,false);
 assert.deepEqual(f2.players[0],[]);

 // Release Start, then press Start again -> now reaches gameplay
 pads=[standardPad({pressed:{}})];
 ctrl.poll(opts);
 pads=[standardPad({pressed:{9:true}})];
 const f4=ctrl.poll(opts);
 assert.equal(f4.startPressed,true);
 assert.deepEqual(f4.players[0],['start']);
});

test('macOS / HID non-standard axes[9] hat-switch D-pad maps cleanly without false positives at idle',()=>{
 const hidPad=(hat:number,pressed:Record<number,boolean|number>={}):GamepadLike=>({
  id:'USB Gamepad (Vendor: 2563 Product: 0575)',
  index:0,
  connected:true,
  mapping:'',
  buttons:makeButtons(12,pressed),
  axes:[0,0,0,0,0,0,0,0,0,hat],
 });
 assert.deepEqual(readGamepadButtons(hidPad(3.285714)),[]);
 assert.deepEqual(readGamepadButtons(hidPad(0)),[]);
 assert.deepEqual(readGamepadButtons(hidPad(-1)),['up']);
 assert.deepEqual(readGamepadButtons(hidPad(-3/7,{0:true})),['right','a']);
 assert.deepEqual(readGamepadButtons(hidPad(1/7)),['down']);
 assert.deepEqual(readGamepadButtons(hidPad(5/7,{2:true})),['left','b']);
 assert.deepEqual(readGamepadButtons(hidPad(-5/7)),['right','up']);
});

test('formatGamepadName strips verbose browser vendor/standard suffixes',()=>{
 assert.equal(formatGamepadName('Microsoft X-Box 360 pad (STANDARD GAMEPAD Vendor: 045e Product: 028e)'),'Microsoft X-Box 360 pad');
 assert.equal(formatGamepadName('Xbox 360 Controller (XInput STANDARD GAMEPAD)'),'Xbox 360 Controller');
 assert.equal(formatGamepadName(''),'Game Controller');
});
