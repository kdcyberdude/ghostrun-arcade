import assert from 'node:assert/strict';
import test from 'node:test';
import {Simulation} from '../src/simulation.js';
import {observedLevels} from '../src/levels.js';
import type {Button} from '../src/types.js';

function load12WarpApproach(playerX:number,camera=2740):Simulation{
 const sim=new Simulation(observedLevels());
 sim.reset(true);
 sim.levelIndex=sim.levels.findIndex(l=>l.id==='1-2');
 sim.loadArea('area-2',[playerX,160],camera);
 sim.phase='play';
 sim.phaseFrame=0;
 return sim;
}

const phaseOf=(s:Simulation):string=>s.phase;
const hudOf=(s:Simulation):string=>s.hudLevelId;

test('unactivated 1-2 warp pipe 1 enters authentic Minus World (-1) and loops endlessly on exit',()=>{
 const sim=load12WarpApproach(2856,2740);
 assert.equal(sim.warpZoneActive,false);
 sim.player.size=1;

 sim.step(['down'],3);
 assert.equal(phaseOf(sim),'pipe');
 assert.equal(sim.minusWorld,true);
 // During the pipe sink, status bar still shows 1-2 until InitializeArea clears the screen.
 assert.equal(hudOf(sim),'1-2');

 // Advance through pipe sink + WORLD  -1 intro screen into active underwater gameplay.
 let sawIntroMinus1=false;
 for(let i=0;i<360;i++){
  sim.step([]);
  if(phaseOf(sim)==='intro'&&hudOf(sim)===' -1')sawIntroMinus1=true;
  if(phaseOf(sim)==='play'&&sim.area.id==='area-4')break;
 }
 assert.equal(sawIntroMinus1,true,'expected WORLD  -1 intermediate intro screen');
 assert.equal(phaseOf(sim),'play');
 assert.equal(sim.level.id,'7-2');
 assert.equal(sim.area.id,'area-4');
 assert.equal(sim.area.theme,'water');
 assert.equal(sim.minusWorld,true);
 assert.equal(hudOf(sim),' -1');
 assert.equal(sim.camera,0);
 assert.ok(sim.player.x>=24&&sim.player.x<=80,`unexpected spawn x=${sim.player.x}`);

 // Move Mario to the underwater exit pipe at x=3024, y=144 and walk right into it.
 sim.camera=2880;
 sim.player.x=3010;
 sim.player.y=144;
 sim.player.grounded=true;
 sim.player.facing=1;
 let enteredExitPipe=false;
 for(let i=0;i<24;i++){
  sim.step(['right']);
  if(phaseOf(sim)==='pipe'){enteredExitPipe=true;break;}
 }
 assert.equal(enteredExitPipe,true,'expected Mario to enter Minus World exit pipe');

 // Advance through pipe exit transition: must loop right back to 7-2 area-4 (NOT area-5)!
 for(let i=0;i<300;i++){
  sim.step([]);
  if(phaseOf(sim)==='play')break;
 }
 assert.equal(phaseOf(sim),'play');
 assert.equal(sim.level.id,'7-2');
 assert.equal(sim.area.id,'area-4');
 assert.equal(sim.area.theme,'water');
 assert.equal(sim.minusWorld,true);
 assert.equal(hudOf(sim),' -1');
 assert.equal(sim.camera,0);
 assert.ok(sim.player.x>=24&&sim.player.x<=80,`unexpected loop spawn x=${sim.player.x}`);

 // Reset clears Minus World flag cleanly.
 sim.reset(true);
 assert.equal(sim.minusWorld,false);
 assert.equal(hudOf(sim),'1-1');
});

test('unactivated 1-2 warp pipe 2 warps to World 5-1 and pipe 3 warps to Minus World (-1)',()=>{
 const sim2=load12WarpApproach(2920,2740);
 sim2.step(['down'],3);
 assert.equal(phaseOf(sim2),'pipe');
 assert.equal(sim2.minusWorld,false);
 for(let i=0;i<360;i++){
  sim2.step([]);
  if(phaseOf(sim2)==='play')break;
 }
 assert.equal(sim2.level.id,'5-1');
 assert.equal(hudOf(sim2),'5-1');
 assert.equal(sim2.minusWorld,false);

 const sim3=load12WarpApproach(2984,2760);
 assert.equal(sim3.warpZoneActive,false);
 sim3.step(['down'],3);
 assert.equal(phaseOf(sim3),'pipe');
 assert.equal(sim3.minusWorld,true);
 for(let i=0;i<360;i++){
  sim3.step([]);
  if(phaseOf(sim3)==='play'&&sim3.area.id==='area-4')break;
 }
 assert.equal(sim3.level.id,'7-2');
 assert.equal(sim3.area.id,'area-4');
 assert.equal(hudOf(sim3),' -1');
 assert.equal(sim3.minusWorld,true);
});

test('activated 1-2 Warp Zone keeps standard 4-1, 3-1, 2-1 destinations',()=>{
 for(const [pipeX,expected] of [[2864,'4-1'],[2928,'3-1'],[2992,'2-1']] as const){
  const sim=load12WarpApproach(pipeX-8,2818);
  sim.warpZoneActive=true;
  sim.step(['down'],3);
  assert.equal(phaseOf(sim),'pipe');
  assert.equal(sim.minusWorld,false);
  for(let i=0;i<360;i++){
   sim.step([]);
   if(phaseOf(sim)==='play')break;
  }
  assert.equal(sim.level.id,expected);
  assert.equal(sim.minusWorld,false);
 }
});

test('dying in Minus World respawns back inside Minus World (-1)',()=>{
 const sim=load12WarpApproach(2856,2740);
 sim.step(['down'],3);
 for(let i=0;i<360;i++){
  sim.step([]);
  if(phaseOf(sim)==='play'&&sim.area.id==='area-4')break;
 }
 assert.equal(sim.minusWorld,true);
 // Drop Mario into a pit to lose a life (lives 3 -> 2).
 sim.player.y=290;
 let sawRespawnIntro=false;
 for(let i=0;i<700;i++){
  sim.step([]);
  if(phaseOf(sim)==='intro'&&sim.lives===2&&hudOf(sim)===' -1')sawRespawnIntro=true;
  if(phaseOf(sim)==='play'&&sim.lives===2)break;
 }
 assert.equal(sawRespawnIntro,true,'expected WORLD  -1 respawn intro');
 assert.equal(phaseOf(sim),'play');
 assert.equal(sim.lives,2);
 assert.equal(sim.level.id,'7-2');
 assert.equal(sim.area.id,'area-4');
 assert.equal(sim.minusWorld,true);
 assert.equal(hudOf(sim),' -1');
});
