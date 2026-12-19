import {test} from 'node:test';
import assert from 'node:assert/strict';
import {observedLevels} from '../src/levels.js';
import {Simulation} from '../src/simulation.js';
import type {Level} from '../src/types.js';

const areaOf=(levelId:string,areaId:string)=>observedLevels().find(l=>l.id===levelId)!.areas.find(a=>a.id===areaId)!;
const hasTile=(levelId:string,areaId:string,col:number,row:number,id:number)=>areaOf(levelId,areaId).tiles.some(t=>t[0]===col&&t[1]===row&&t[2]===id);

test('capture-occlusion patternOverrides and hiddenFreeTiles artifacts are removed',()=>{
 assert.equal(areaOf('7-4','main').patternOverrides?.some(p=>p[2]===255)??false,false,'7-4/main has no stale lift tile-255 overrides');
 assert.equal(areaOf('6-3','main').patternOverrides?.some(p=>p[2]===162||p[2]===163)??false,false,'6-3/main has no static balance-lift rope overrides');
 assert.equal(areaOf('5-4','main').patternOverrides?.some(p=>p[0]===172&&p[1]===29&&p[2]===36)??false,false,'5-4/main has no blank cutout over col-86 rope');
 assert.equal(hasTile('5-4','main',86,12,64),true,'5-4/main restores missing col-86 rope tile');
 assert.equal(areaOf('5-3','main').patternOverrides?.some(p=>p[0]===62&&p[1]===29&&p[2]===163)??false,false,'5-3/main has no stray pit rope override');
 assert.equal(areaOf('5-3','main').hiddenFreeTiles,undefined,'5-3/main has no hiddenFreeTiles workaround');
 assert.equal(hasTile('5-3','main',68,14,76),true,'5-3/main keeps tree trunk tile at (68,14)');
 for(const c of [86,89])for(const r of [3,4,5])assert.equal(hasTile('2-4','main',c,r,64),true,`2-4/main restores rope tile (${c},${r})`);
});

test('8-3 fortress doorstops and 8-4 unseen room geometry holes are repaired',()=>{
 assert.equal(hasTile('8-3','main',223,12,82),true);
 assert.equal(hasTile('8-3','main',225,12,82),true);
 assert.equal(areaOf('8-3','main').solidRects,undefined);
 for(const c of [19,24,63])assert.equal(hasTile('8-4','area-3',c,2,98),true,`8-4/area-3 ceiling (${c},2)`);
 for(const c of [16,17,41,42])for(const r of [3,4,5])assert.equal(hasTile('8-4','area-4',c,r,98),true,`8-4/area-4 overhang (${c},${r})`);
 for(const c of [20,47])assert.equal(hasTile('8-4','area-4',c,2,98),true,`8-4/area-4 ceiling (${c},2)`);
 assert.equal(hasTile('8-4','area-4',21,7,10),true);
 assert.equal(hasTile('8-4','area-4',59,8,10),true);
 for(const c of [61,62,63])assert.equal(hasTile('8-4','area-5',c,2,98),true,`8-4/area-5 ceiling (${c},2)`);
 assert.equal(areaOf('8-4','area-5').solidRects,undefined);
});

test('platformHeadBump skips hidden above-HUD small lifts and tests the visible +128 wrapped surface',()=>{
 const level:Level=structuredClone(observedLevels().find(l=>l.id==='2-4')!);
 const main=level.areas.find(a=>a.id==='main')!;
 const lift=main.platforms!.find(p=>p.x===1372)!;
 const sim=new Simulation([level]) as any;
 sim.reset(true);
 sim.camera=1300;sim.player.x=1374;sim.player.size=0;sim.player.duck=false;
 sim.platformContactPosition=()=>({x:1372,y:16}); // primary surface hidden above HUD (y < 32); visible second surface is at y = 144
 // Rising near hidden primary surface (y = 16, box bottom = 22, small head = feet - 12 -> bump band feet 31..34): must NOT head-bump invisible above-HUD lift
 sim.player.y=33;sim.player.vy=-3;sim.headBumped=false;
 sim.platformHeadBump(0.125,0);
 assert.equal(sim.headBumped,false,'must not bump hidden above-HUD small lift surface');
 // Rising into visible wrapped +128 surface (y = 144, box bottom = 150, small head = feet - 12 -> bump band feet 159..162): MUST head-bump
 sim.player.y=161;sim.player.vy=-3;sim.headBumped=false;
 sim.platformHeadBump(0.125,0);
 assert.equal(sim.headBumped,true,'must bump visible +128 wrapped small lift surface');
});
