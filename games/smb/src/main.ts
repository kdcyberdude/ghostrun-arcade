import {Simulation,NATIVE_HZ} from './simulation.js';
import {GameRenderer} from './renderer.js';
import {observedLevels} from './levels.js';
import {AudioEngine} from './audio.js';
import type {Button} from './types.js';
import {GameShell} from './shell.js';
import {GamepadController,formatGamepadName} from './gamepad.js';
const canvas=document.querySelector<HTMLCanvasElement>('#game')!;
const status=document.querySelector<HTMLParagraphElement>('#status')!;
const viewParam=new URLSearchParams(location.search).get('view');
const is3D=viewParam!=='2d'&&viewParam!=='orig';
document.body.dataset.view=is3D?'3d':'2d';
const sim=new Simulation(observedLevels());const view=is3D?new (await import('./render3d/index.js')).Renderer3D(canvas):new GameRenderer(canvas);const audio=new AudioEngine();
const heldKeys=new Set<string>();const heldPointers=new Map<number,Button>();
// Presses since the last game frame, so a tap shorter than one drawn frame still reaches the game.
const tappedKeys=new Set<string>();const tappedPointers=new Set<Button>();
const gamepad=new GamepadController();let gamepadButtons:[Button[],Button[]]=[[],[]];const tappedGamepad:[Set<Button>,Set<Button>]=[new Set(),new Set()];let gamepadCount=0;
let controlled=false;let muted=false;let loaded=false;let menuStart:{players:number;release:boolean}|undefined;
const shell=new GameShell({pause:setPaused,isPaused:()=>sim.paused,clear:clearInput,restart:()=>{sim.reset();soundEvents();draw();},focus:()=>canvas.focus()});
const keyMaps=shell.maps;
const heights:Record<string,number>={'4K':2160,'2K':1440,'1K':960,'0.5K':480};
const LADDER=['4K','2K','1K','0.5K'],TIERS=['ultra','high','low'] as const;type Tier=typeof TIERS[number];type Level={res:string;tier:Tier};
const RES_OPTIONS='<option value="4K">4K · 2304 × 2160</option><option value="2K">2K · 1536 × 1440</option><option value="1K">1K · 1024 × 960</option><option value="0.5K">0.5K · 512 × 480</option>';
const TIER_OPTIONS='<option value="ultra">Ultra · for strong graphics chips</option><option value="high">High · shadows and glow</option><option value="low">Low · fastest</option>';
let current:Level={res:'1K',tier:'high'};
const PREFS_KEY='smb-3d-prefs';
/** The largest preset the screen can show in fullscreen, in physical pixels. */
function screenPreset(){const physical=Math.min(screen.width*240/256,screen.height)*(devicePixelRatio||1);return LADDER.find(p=>heights[p]<=physical*1.1)??'0.5K';}
/** Pick one static optimal default at startup targeting a locked 60 FPS (80+ FPS headroom) out of the box without Auto flickering.
 *  - Discrete GPUs & Apple Silicon Macs: 4K High on 4K/Retina displays, 2K High otherwise.
 *  - Modern fast integrated GPUs (Iris Xe / Radeon 680M/780M, 6+ threads, 8+ GB): 2K High or 1K High.
 *  - Older integrated GPUs (e.g. 5th-Gen Intel Core i5 / HD 5500, <=4 threads) & mobile: 1K Low (full colors/shadows/lighting, locked 60 FPS).
 *  - Pure CPU software fallback (SwiftShader): 1K Low (0.5K Low only on <=4-thread software-only CPUs). */
function defaultHardwareLevel():Level{
 const gpuTier='gpuTier' in view?view.gpuTier:'mid';
 const cores=navigator.hardwareConcurrency||4;
 const sp=screenPreset();
 if(gpuTier==='software')return {res:cores<=4?'0.5K':'1K',tier:'low'};
 if(gpuTier==='low'||gpuTier==='legacy')return {res:'1K',tier:'low'};
 if(gpuTier==='high'){
  const tablet='gpuTablet' in view&&view.gpuTablet;
  return {res:!tablet&&sp==='4K'?'4K':'2K',tier:'high'};
 }
 // Modern fast integrated GPU ('mid': 6+ threads, 8+ GB, modern Iris Xe / Vega / RDNA iGPU):
 return {res:cores>=8&&heights[sp]>=heights['2K']?'2K':'1K',tier:'high'};
}
function loadSavedPrefs():Partial<Level>{try{return JSON.parse(localStorage.getItem(PREFS_KEY)??'{}');}catch{return {};}}
function savePrefs(level:Level){try{localStorage.setItem(PREFS_KEY,JSON.stringify(level));}catch{}}
if('setResolution' in view){
 document.querySelector('.edition')!.textContent='3D VERSION';
 document.querySelector('#launch-resolution')!.removeAttribute('hidden');
 const qToggle=document.querySelector<HTMLButtonElement>('#quality-toggle'),qPop=document.querySelector<HTMLElement>('#quality-popover');
 const closeQuality=()=>{if(!qPop||!qToggle)return;qPop.hidden=true;qToggle.setAttribute('aria-expanded','false');};
 qToggle?.addEventListener('click',e=>{e.stopPropagation();if(!qPop)return;const open=qPop.hidden;qPop.hidden=!open;qToggle.setAttribute('aria-expanded',String(open));});
 qPop?.addEventListener('click',e=>e.stopPropagation());
 document.addEventListener('click',closeQuality);
 document.addEventListener('keydown',e=>{if(e.code==='Escape')closeQuality();});
 document.querySelector('#graphics-settings')!.innerHTML=`<div class="setting-row"><div><h3>3D resolution</h3><p>Chosen automatically for your hardware at startup.<br>Stays fixed during gameplay — change anytime.</p></div><select id="res" aria-label="3D resolution">${RES_OPTIONS}</select></div><div class="setting-row"><div><h3>Graphics</h3><p>High keeps full shadows, lighting, and glow.<br>Ultra adds soft ambient shading; Low is fastest.</p></div><select id="quality" aria-label="3D graphics quality">${TIER_OPTIONS}</select></div>`;
 document.querySelector('#launch-res')!.innerHTML=RES_OPTIONS;document.querySelector('#launch-quality')!.innerHTML=TIER_OPTIONS;
 const params=new URLSearchParams(location.search),legacy:Record<string,string>={'960p':'1K','1080p':'1K'};
 const askedRes=legacy[params.get('res')??'']??params.get('res')??'',askedTier=params.get('quality')??'';
 const hasAskedRes=askedRes in heights,hasAskedTier=TIERS.includes(askedTier as Tier);
 // An explicit ?scale= (tools, old links) keeps its exact size.
 const fixedScale=params.has('scale')&&!params.has('res');
 const hw=defaultHardwareLevel(),saved=loadSavedPrefs();
 const savedRes=saved.res&&saved.res in heights?saved.res:undefined;
 const savedTier=saved.tier&&TIERS.includes(saved.tier)?saved.tier:undefined;
 current={
  res:fixedScale?(LADDER.find(p=>heights[p]<=view.scale*240)??'0.5K'):hasAskedRes?askedRes:(savedRes??hw.res),
  tier:hasAskedTier?(askedTier as Tier):(savedTier??hw.tier),
 };
 for(const picker of document.querySelectorAll<HTMLSelectElement>('#launch-res,#res'))picker.addEventListener('change',()=>setResolution(picker.value));
 for(const picker of document.querySelectorAll<HTMLSelectElement>('#launch-quality,#quality'))picker.addEventListener('change',()=>setQuality(picker.value as Tier));
 if(!fixedScale)apply(current,true,true);else view.setQuality(current.tier);
 syncPickers();
}
function remember(key:string,value:string|null){const url=new URL(location.href);if(value===null)url.searchParams.delete(key);else url.searchParams.set(key,value);history.replaceState(null,'',url);}
function syncPickers(){
 for(const p of document.querySelectorAll<HTMLSelectElement>('#launch-res,#res'))p.value=current.res;
 for(const p of document.querySelectorAll<HTMLSelectElement>('#launch-quality,#quality'))p.value=current.tier;
 const label=document.querySelector('#quality-label');
 if(label){const tName=current.tier[0].toUpperCase()+current.tier.slice(1);label.textContent=`Quality: ${current.res} · ${tName}`;}
}
function apply(level:Level,redraw=true,force=false){
 if(!('setResolution' in view))return;
 const resChanged=force||level.res!==current.res,tierChanged=force||level.tier!==current.tier;
 current=level;
 if(resChanged)view.setResolution(heights[level.res]);
 if(tierChanged)view.setQuality(level.tier);
 if(loaded&&redraw)draw();
}
function setResolution(choice:string,save=true){
 if(!('setResolution' in view)||!(choice in heights))return;
 apply({...current,res:choice});syncPickers();
 if(save){savePrefs(current);remember('res',choice);}
}
function setQuality(choice:Tier){
 if(!('setQuality' in view)||!TIERS.includes(choice))return;
 apply({...current,tier:choice});syncPickers();
 savePrefs(current);remember('quality',choice);
}
function clearInput(){heldKeys.clear();heldPointers.clear();tappedKeys.clear();tappedPointers.clear();gamepadButtons=[[],[]];tappedGamepad[0].clear();tappedGamepad[1].clear();gamepad.resetEdges();menuStart=undefined;}
function setPaused(paused:boolean){sim.paused=paused;audio.setPaused(paused);if(loaded)draw();}
function heldButtons(player:number){
 const keys=Array.from(new Set([...heldKeys,...tappedKeys]),key=>keyMaps[player][key]).filter((button):button is Button=>button!==undefined);
 const active=sim.onTitle||!sim.twoPlayer?0:sim.currentPlayer;
 return [...new Set([...keys,...gamepadButtons[player],...tappedGamepad[player],...(player===active?[...heldPointers.values(),...tappedPointers]:[])])];
}
const eventAliases:Record<string,string>={silence:'command_silence',sfx_jump_small:'sfx_small_jump',sfx_jump_big:'sfx_big_jump',sfx_swim:'sfx_swim_stomp',sfx_stomp:'sfx_swim_stomp',sfx_pipe:'sfx_pipe_down_injury',sfx_powerup:'sfx_powerup_collected',sfx_kick:'sfx_enemy_smack',sfx_1up:'sfx_extra_life'};
function soundEvents(){for(const raw of sim.events.splice(0)){const id=eventAliases[raw]??raw;if(id==='command_silence')audio.stopMusic();else if(id.startsWith('music_'))audio.playMusic(id);else if(id!=='pause'&&id!=='unpause')audio.effect(id);}audio.setPaused(sim.paused);}
const pauseButton=document.querySelector('#pause')!;
let lastStatusText='',lastPausedState:boolean|null=null;
function draw(){
 if(!sim.onTitle&&!shell.playing)shell.enterGame();
 view.render(sim);
 const nextStatus=sim.paused?(gamepadCount>0?'Paused · P, Enter, or Start to resume':'Paused · P or Enter to resume'):sim.onTitle?(gamepadCount>0?'Enter or Start · Tab or Select for 1P/2P':'Enter to start · Tab selects 1 or 2 players'):sim.phase==='intro'?`World ${sim.level.id} · Get ready`:sim.phase==='gameover'?'Game over · Enter to return to title':`${sim.currentPlayer?'Luigi':'Mario'} · ${sim.lives} lives · World ${sim.level.id}`;
 if(nextStatus!==lastStatusText){status.textContent=nextStatus;lastStatusText=nextStatus;}
 if(sim.paused!==lastPausedState){pauseButton.textContent=sim.paused?'Resume · P':'Pause · P';pauseButton.setAttribute('aria-pressed',String(sim.paused));lastPausedState=sim.paused;}
}
function resize(){const scale=Math.min(innerWidth/256,innerHeight/240);canvas.style.width=256*scale+'px';canvas.style.height=240*scale+'px';}
function pause(){if((sim.phase==='play'||sim.phase==='flag')&&!sim.titleDemo){setPaused(!sim.paused);shell.wake();}}
function mute(){muted=!muted;audio.setMuted(muted);document.querySelector('#mute')!.textContent=muted?'Muted · M':'Sound on · M';document.querySelector('#mute')!.setAttribute('aria-pressed',String(muted));}
async function activate(silent=false){try{await audio.unlock();}catch{if(!silent)shell.notify('Sound couldn’t start. You can keep playing and try sound again.');}if(!shell.blocking)canvas.focus();}
function start(fromGamepad=false){
 if(document.body.classList.contains('loading'))return;
 shell.requestFullscreen(fromGamepad);shell.enterGame();
 if(sim.onTitle&&sim.nativeStartup){
  if(sim.nativeStartup.unsupported)sim.reset();
  menuStart={players:document.querySelector<HTMLSelectElement>('#players')!.value==='2'?1:0,release:false};sim.paused=false;controlled=false;
 }else{
  if(sim.onTitle){sim.twoPlayer=document.querySelector<HTMLSelectElement>('#players')!.value==='2';sim.paused=false;}
  if(sim.phase==='title'||sim.phase==='play'||sim.phase==='flag'||sim.phase==='gameover'||sim.phase==='ending'){sim.step(['start']);sim.step([]);}
 }
 void activate(fromGamepad);soundEvents();draw();
}
addEventListener('keydown',event=>{
 if(shell.blocking||document.body.classList.contains('loading'))return;
 const target=event.target as HTMLElement;
 if(target.matches('button,select,input,a')&&['Enter','Space','Tab'].includes(event.code))return;
 const mapped=keyMaps.some(map=>event.code in map);
 if(mapped||['KeyP','KeyM','KeyF'].includes(event.code))event.preventDefault();
 if(event.repeat)return;
 if(event.code==='KeyF'){void shell.fullscreen();return;}
 if(event.code==='KeyP'){pause();return;}
 if(event.code==='KeyM'){mute();void activate();return;}
 if(!mapped)return;
 if(!shell.playing){if(keyMaps[0][event.code]==='start'||keyMaps[1][event.code]==='start')start();return;}
 void activate();heldKeys.add(event.code);tappedKeys.add(event.code);
});
addEventListener('keyup',event=>heldKeys.delete(event.code));
addEventListener('blur',()=>{clearInput();if(sim.phase==='play'&&!controlled){setPaused(true);shell.wake();}});
document.addEventListener('visibilitychange',()=>{if(document.hidden){clearInput();if(shell.playing&&!controlled)setPaused(true);}});
document.querySelector('#start')!.addEventListener('click',()=>start());
// Level select: scrollable strip of all 32 playable levels + full 8-world modal selector.
{const STAGE_NAMES:Record<string,string>={
  '1-1':'Overworld','1-2':'Underground','1-3':'Treetops','1-4':'Castle',
  '2-1':'Overworld','2-2':'Underwater','2-3':'Cheep Bridge','2-4':'Castle',
  '3-1':'Snow Night','3-2':'Night Run','3-3':'Night Treetops','3-4':'Castle',
  '4-1':'Lakitu Hills','4-2':'Underground','4-3':'Giant Shrooms','4-4':'Maze Castle',
  '5-1':'Snow Day','5-2':'Snow Hills','5-3':'Sky Bridges','5-4':'Castle',
  '6-1':'Spiny Night','6-2':'Pipe Night','6-3':'Snowy Treetops','6-4':'Castle',
  '7-1':'Bullet Snow','7-2':'Underwater','7-3':'Cheep Bridge','7-4':'Maze Castle',
  '8-1':'Gauntlet','8-2':'Cannon Run','8-3':'Fortress Road','8-4':'Final Castle',
 };
 const levelsDialog=document.querySelector<HTMLDialogElement>('#levels-dialog');
 const launchLevel=(id:string)=>{if(document.body.classList.contains('loading'))return;if(levelsDialog?.open)levelsDialog.close();if(!sim.onTitle){sim.reset();soundEvents();draw();}sim.startLevel=id;start();};
 const thumbUrl=(id:string)=>`${import.meta.env.BASE_URL}assets3d/thumbs/${id}.jpg?v=2`;
 const strip=document.querySelector<HTMLDivElement>('#level-strip');
 const grid=document.querySelector<HTMLDivElement>('#level-grid')!;
 let cardIdx=0;
 for(let w=1;w<=8;w++){
  const row=document.createElement('div');row.className='world-row';
  const heading=document.createElement('div');heading.className='world-row-label';heading.textContent=`WORLD ${w}`;row.append(heading);
  const cells=document.createElement('div');cells.className='world-row-cards';
  for(let l=1;l<=4;l++){
   const id=`${w}-${l}`,name=STAGE_NAMES[id]??`Stage ${l}`;
   if(strip){
    const card=document.createElement('button');card.type='button';card.className='level-card';card.setAttribute('role','listitem');card.setAttribute('aria-label',`Play World ${id} — ${name}`);
    card.innerHTML=`<img src="${thumbUrl(id)}" alt="" width="384" height="216"${cardIdx>=6?' loading="lazy"':''}><span class="level-card-scrim" aria-hidden="true"></span><span class="level-card-play" aria-hidden="true">▶</span><span class="level-card-meta"><b>${id}</b><span>${name}</span></span>`;
    card.addEventListener('click',()=>launchLevel(id));
    strip.append(card);
   }
   const cell=document.createElement('button');cell.type='button';cell.className='modal-level-card';cell.setAttribute('aria-label',`Play World ${id} — ${name}`);
   cell.innerHTML=`<img src="${thumbUrl(id)}" alt="" width="384" height="216" loading="lazy"><span class="modal-level-scrim" aria-hidden="true"></span><span class="modal-level-meta"><b>${id}</b><span>${name}</span></span>`;
   cell.addEventListener('click',()=>launchLevel(id));
   cells.append(cell);
   cardIdx++;
  }
  row.append(cells);grid.append(row);
 }
 if(strip){
  const step=()=>Math.max(240,Math.round(strip.clientWidth*0.72));
  document.querySelector('#strip-prev')?.addEventListener('click',()=>strip.scrollBy({left:-step(),behavior:'smooth'}));
  document.querySelector('#strip-next')?.addEventListener('click',()=>strip.scrollBy({left:step(),behavior:'smooth'}));
  strip.addEventListener('wheel',e=>{if(Math.abs(e.deltaY)>Math.abs(e.deltaX)&&strip.scrollWidth>strip.clientWidth){e.preventDefault();strip.scrollLeft+=e.deltaY;}},{passive:false});
 }
 document.querySelector('#all-levels-open')?.addEventListener('click',()=>levelsDialog?.showModal());
 document.querySelector('#levels-close')?.addEventListener('click',()=>levelsDialog?.close());
 levelsDialog?.addEventListener('click',e=>{if(e.target===levelsDialog){const r=levelsDialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)levelsDialog.close();}});
 // Subtle ambient pointer parallax on the lobby hero backdrop (respects reduced-motion).
 const heroBackdrop=document.querySelector<HTMLElement>('.hero-backdrop');
 const lobbyEl=document.querySelector<HTMLElement>('#lobby');
 if(heroBackdrop&&lobbyEl&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
  let rafId=0,tx=0,ty=0;
  const applyParallax=()=>{rafId=0;heroBackdrop.style.setProperty('--hero-px',`${tx.toFixed(1)}px`);heroBackdrop.style.setProperty('--hero-py',`${ty.toFixed(1)}px`);};
  lobbyEl.addEventListener('pointermove',e=>{if(shell.playing||e.pointerType!=='mouse')return;tx=((e.clientX/Math.max(1,innerWidth))-0.5)*-18;ty=((e.clientY/Math.max(1,innerHeight))-0.5)*-10;if(!rafId)rafId=requestAnimationFrame(applyParallax);},{passive:true});
  lobbyEl.addEventListener('pointerleave',()=>{tx=0;ty=0;if(!rafId)rafId=requestAnimationFrame(applyParallax);});
 }
}
document.querySelector('#pause')!.addEventListener('click',pause);document.querySelector('#mute')!.addEventListener('click',()=>{mute();void activate();});
for(const button of document.querySelectorAll<HTMLButtonElement>('[data-button]')){
 button.addEventListener('pointerdown',event=>{event.preventDefault();if(shell.blocking)return;button.setPointerCapture(event.pointerId);heldPointers.set(event.pointerId,button.dataset.button as Button);tappedPointers.add(button.dataset.button as Button);void activate();});
 for(const event of['pointerup','pointercancel','lostpointercapture'])button.addEventListener(event,event=>heldPointers.delete((event as PointerEvent).pointerId));
}
await view.load();loaded=true;resize();addEventListener('resize',resize);draw();
// Development controllers receive rendered pixels and exact advancement accounting.
// Privileged state is deliberately on a separate object, unavailable in production builds.
if(import.meta.env.DEV){
 const bridge={reset(options:{playing?:boolean;twoPlayer?:boolean}={}){controlled=true;if(options.playing===false)shell.home();else shell.enterGame();clearInput();sim.twoPlayer=options.twoPlayer??false;sim.reset(options.playing??true);soundEvents();draw();return {frame:sim.frame,framesAdvanced:0,image:view.screenshot()};},
  step(buttons:Button[],frames:number,buttons2:Button[]=[]){controlled=true;const before=sim.frame;sim.step(buttons,frames,buttons2);soundEvents();draw();return {frame:sim.frame,framesRequested:frames,framesAdvanced:sim.frame-before,image:view.screenshot()};},
  observe(){draw();return {frame:sim.frame,framesAdvanced:0,image:view.screenshot()};},
  resume(){controlled=false;last=performance.now();accumulator=0;},pause(){controlled=true;},ready:true};
 Object.assign(window,{mario:bridge,marioDebug:{snapshot:()=>({frame:sim.frame,phase:sim.phase,level:sim.level.id,area:sim.area.id,player:{...sim.player},camera:sim.camera,lives:sim.lives,score:sim.score,time:sim.time,coins:sim.coins,enemies:sim.enemies.map(e=>({...e})),audioErrors:audio.errors}),simulation:sim,view}});
}
// Slow-device notice. The game skips unrenderable visual frames to preserve full gameplay speed down to ~15 fps.
const perf=document.querySelector<HTMLElement>('#perf')!,perfText=document.querySelector<HTMLElement>('#perf-text')!,perfLower=document.querySelector<HTMLButtonElement>('#perf-lower')!;
let perfSlow=0,perfDismissed=false,uiFrames=0,uiStart=0;
// Frame-rate counter: on by default, saved per browser. When the game runs below full speed it turns amber and offers the next lighter setting.
const fpsBox=document.querySelector<HTMLElement>('#fps')!,fpsText=document.querySelector<HTMLElement>('#fps-text')!,fpsLower=document.querySelector<HTMLButtonElement>('#fps-lower')!,fpsToggle=document.querySelector<HTMLSelectElement>('#fps-toggle')!;
let showFps=true;try{showFps=localStorage.getItem('smb-show-fps')!=='off';}catch{}
fpsToggle.value=showFps?'on':'off';
fpsToggle.addEventListener('change',()=>{showFps=fpsToggle.value==='on';try{localStorage.setItem('smb-show-fps',fpsToggle.value);}catch{}if(!showFps)fpsBox.hidden=true;});
/** 3D can draw once for up to four simulation steps; 2D up to two. */
const gameSpeed=(fps:number)=>Math.round(Math.min(fps*(is3D?4:2),NATIVE_HZ)/NATIVE_HZ*100);
function showRate(fps:number){
 if(!showFps)return;const slow=fps<(is3D?25:45),lighter=slow?lighterSetting():undefined;
 const tName=current.tier[0].toUpperCase()+current.tier.slice(1);
 const detail='setResolution' in view?` · ${current.res} ${tName}`:'';
 fpsText.textContent=slow?`${Math.round(fps)} FPS · ${gameSpeed(fps)}% speed`:`${Math.round(fps)} FPS${detail}`;fpsBox.classList.toggle('slow',slow);
 fpsLower.hidden=!lighter;if(lighter){fpsLower.textContent=lighter.label;fpsLower.onclick=()=>{lighter.apply();perf.hidden=true;perfSlow=0;canvas.focus();};}
 fpsBox.hidden=false;
}
const playTwoD={label:'Switch to 2D',apply:()=>{const url=new URL(location.href);url.searchParams.set('view','2d');location.assign(url);}};
/** Next lighter manual setting to offer if the player wants more FPS (never applied automatically). */
function lighterSetting():{label:string;apply:()=>void}|undefined{
 if(!('setResolution' in view))return undefined;
 if(current.tier!=='low')return {label:'Lower graphics',apply:()=>setQuality(TIERS[TIERS.indexOf(current.tier)+1])};
 const i=LADDER.indexOf(current.res);if(i<LADDER.length-1)return {label:'Lower resolution',apply:()=>setResolution(LADDER[i+1])};
 return playTwoD;
}
function watchSpeed(now:number,drew:boolean){
 if(!shell.playing||sim.paused||shell.blocking||controlled||document.hidden){uiStart=0;return;}
 if(!uiStart){uiStart=now;uiFrames=0;}
 if(drew)uiFrames++;
 const uiSpan=now-uiStart;
 if(uiSpan<1000)return;
 const uiFps=uiFrames*1000/uiSpan;uiStart=now;uiFrames=0;
 perfSlow=uiFps<(is3D?25:45)?perfSlow+1:0;
 showRate(uiFps);
 const lighter=perfSlow>=3?lighterSetting():undefined;
 if(perfSlow<3||(is3D&&!lighter)||!perf.hidden||perfDismissed)return;
 perfText.innerHTML=`<b>The game is running at ${gameSpeed(uiFps)}% speed.</b> Your device is drawing ${Math.round(uiFps)} frames a second. ${lighter?'A lighter setting should help.':'Closing other tabs or apps may help.'}`;
 perfLower.hidden=!lighter;if(lighter){perfLower.textContent=lighter.label;perfLower.onclick=()=>{lighter.apply();perf.hidden=true;perfSlow=0;canvas.focus();};}
 perf.hidden=false;
}
document.querySelector('#perf-dismiss')!.addEventListener('click',()=>{perf.hidden=true;perfDismissed=true;canvas.focus();});
document.querySelector('#home-button')!.addEventListener('click',()=>{clearInput();sim.reset();soundEvents();draw();perf.hidden=true;fpsBox.hidden=true;shell.home();});
// The lobby Play action waits for the native menu and uses its Select/Start inputs.
function frameButtons():Button[]{
 if(!menuStart)return heldButtons(0);
 if(!sim.onTitle){menuStart=undefined;return heldButtons(0);}
 if(sim.titleDemo){menuStart.release=true;return ['start'];} // Start ends the demo (ResetTitle); the menu then starts the game
 const n=sim.nativeStartup;if(!n||n.mode!==0||n.task!==3||n.initializing)return [];
 if(menuStart.release){menuStart.release=false;return [];}
 if(n.players!==menuStart.players){menuStart.release=true;return ['select'];}
 menuStart=undefined;return ['start'];
}
function pollGamepads(){
 if(controlled){gamepadButtons=[[],[]];tappedGamepad[0].clear();tappedGamepad[1].clear();return;}
 const active=sim.onTitle||!sim.twoPlayer?0:sim.currentPlayer;
 const gp=gamepad.poll({twoPlayer:sim.twoPlayer,activePlayer:active,layout:shell.gamepadLayout});
 if(gp.connectedChanged){
  gamepadCount=gp.connected.length;
  shell.setGamepads(gp.connected);
  if(loaded){
   if(gp.newlyConnected.length>0)shell.notify(`Controller connected: ${formatGamepadName(gp.newlyConnected[0].id)}`);
   else if(gp.newlyDisconnected.length>0)shell.notify(`Controller disconnected: ${gp.newlyDisconnected[0]}`);
   draw();
  }
 }
 if(document.hidden){gamepadButtons=[[],[]];tappedGamepad[0].clear();tappedGamepad[1].clear();return;}
 if(gp.anyPressed)void activate(true);
 if(shell.blocking){
  gamepadButtons=[[],[]];tappedGamepad[0].clear();tappedGamepad[1].clear();
  if(gp.cancelPressed&&!shell.listening){
   const levelsDlg=document.querySelector<HTMLDialogElement>('#levels-dialog');
   gamepad.suppress(['a','b','start']);
   if(levelsDlg?.open)levelsDlg.close();else shell.close();
  }
  return;
 }
 if(!shell.playing){
  gamepadButtons=[[],[]];tappedGamepad[0].clear();tappedGamepad[1].clear();
  if(gp.confirmPressed&&!document.body.classList.contains('loading')){
   gamepad.suppress(['a','start']);
   start(true);
  }
  return;
 }
 gamepadButtons=gp.players;
 for(const button of gp.players[0])tappedGamepad[0].add(button);
 for(const button of gp.players[1])tappedGamepad[1].add(button);
 if(gp.startPressed)shell.wake();
}
addEventListener('gamepadconnected',()=>pollGamepads());
addEventListener('gamepaddisconnected',()=>pollGamepads());
pollGamepads();
let last=performance.now(),accumulator=0,consecutiveSkips=0;
// Frame skipping: advance up to 4 simulation steps per drawn frame in 3D (2 in 2D) so gameplay never hangs or slows during brief GPU spikes.
const MAX_STEPS_PER_DRAW=is3D?4:2;
// Only a new game frame is drawn: a 120 or 144 Hz screen would otherwise draw every game frame twice or more for the same picture.
function animate(now:number){
 let steps=0,drew=false;
 const frameGapMs=now-last;
 pollGamepads();
 if(!controlled&&!shell.blocking){
  const dt=1000/NATIVE_HZ;
  // Snap standard 60 Hz display vsync jitter (~13.5..19.5 ms, including Safari's 1 ms timer coarsening) cleanly to one step so 60 Hz monitors never skip or double-step.
  const clampedGap=Math.min(250,Math.max(0,frameGapMs));
  const nextAcc=accumulator+clampedGap;
  if(clampedGap>=13.5&&clampedGap<=19.5&&accumulator<dt){
   accumulator=dt;
  }else if(nextAcc>=dt-1.2&&nextAcc<=dt+2.5&&accumulator<dt){
   // 120 Hz ProMotion 2-tick pair (~8ms + 8ms = 16ms quantized on Safari) snaps cleanly to 1 step instead of waiting a 3rd tick!
   accumulator=dt;
  }else{
   accumulator=nextAcc;
  }
  for(;accumulator>=dt&&steps<MAX_STEPS_PER_DRAW;steps++){
   sim.step(frameButtons(),1,heldButtons(1));
   tappedKeys.clear();tappedPointers.clear();tappedGamepad[0].clear();tappedGamepad[1].clear();
   accumulator-=dt;
  }
  accumulator=Math.min(accumulator,dt);
  soundEvents();
  if(shell.playing&&steps>0){
   // If we're behind by >2 frames and haven't skipped yet, skip a single visual frame so input & physics stay instant instead of hanging.
   if(steps>=3&&consecutiveSkips<1&&is3D){
    consecutiveSkips++;
   }else{
    consecutiveSkips=0;
    draw();
    drew=true;
   }
  }
 }
 watchSpeed(now,drew);
 last=now;
 requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
