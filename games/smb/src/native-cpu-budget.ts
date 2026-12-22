import type {Enemy, Item} from './types.js';

/** NTSC NES 6502 CPU cycle budget for GameCoreRoutine after Sprite-0 hit.
 * An NTSC frame is 29,780.5 CPU cycles; Sprite-0 hit on scanline 31 (~cycle 5793) plus
 * scroll write (~113 cycles) leaves ~23,874 CPU cycles for GameCoreRoutine before the
 * next VBlank NMI. When GameCoreRoutine exceeds this budget, NMI is disabled until RTI
 * so the next VBlank NMI is missed completely (a hardware lag frame: RAM/timers/PRNG/OAM
 * stay frozen and the HUD scrolls with the playfield for one frame). */
export const GAME_CORE_CYCLE_BUDGET = 23874;

/** Per-subsystem 6502 cycle costs in SMB1 GameCoreRoutine (smbdis.asm):
 * - BASE: PlayerCtrlRoutine + PlayerBGCollision + PlayerGfxHandler + ScrollHandler + loop overhead
 * - Enemy slots 0..4 (EnemiesAndLoopsCore): movement, EnemyGfxHandler (on-screen),
 *   EnemyToBGCollisionDet (every other frame when ((slot ^ FrameCounter) & 1) === 0 and on-screen),
 *   EnemiesCollision (odd FrameCounter when >=2 active on-screen enemies)
 * - ProcFireball_Bubble (base + even-frame FireballEnemyCollision for non-exploding fireballs),
 *   PowerUpObjHandler (slot 5: moving Mushroom/1-Up/Star vs stationary Fire Flower),
 *   MiscObjectsCore (flying vs held hammers, jumping coins), BlockObjectsCore (BumpBlock on hit frame +
 *   active bouncing blocks/debris), FloateyNumbersRoutine, and AreaParserTaskHandler
 *   (AreaParserCore vs RenderAreaGraphics vs RenderAttributeTables vs IncrementColumnPos). */
const CYCLES = {
 base: 6148,
 walkIn: 2685,
 walkOff: 2335,
 paraIn: 1714,
 paraOff: 1200,
 hamBroIn: 2802,
 hamBroOff: 2502,
 deadIn: 1625,
 deadOff: 1325,
 pirIn: 2600,
 pirOff: 1105,
 bulIn: 1498,
 bulOff: 850,
 podIn: 1100,
 podOff: 700,
 waterIn: 1800,
 waterOff: 1100,
 shellIn: 1987,
 bgCheck: 506,
 enemyPairs: 23,
 fireball: 1686,
 fbEnemyCheck: 381,
 hammerFly: 831,
 hammerHeld: 581,
 movPowerup: 2784,
 statPowerup: 682,
 jcoin: 1441,
 headBumped: 1274,
 blockAct: 495,
 popup: 676,
 ptParse: 2345,
 ptRender: 1625,
 ptAttr: 675,
 ptInc: 119,
} as const;

export interface ItemCycleCounts {
 fireballs: number;
 fbLive: number;
 hammersFly: number;
 hammersHeld: number;
 movPow: number;
 statPow: number;
 jcoins: number;
 jcoinScores: number;
}

export function countItemsForCycleBudget(items: readonly Item[]): ItemCycleCounts {
 let fireballs = 0, fbLive = 0, hammersFly = 0, hammersHeld = 0, movPow = 0, statPow = 0, jcoins = 0, jcoinScores = 0;
 for (let i = 0; i < items.length; i++) {
  const it = items[i];
  const k = it.kind;
  if (k === 'fireball') {
   fireballs++;
   if (!it.exploding) fbLive++;
  } else if (k === 'hammer') {
   if (it.nativeHammer && (it.nativeHammer.state & 0x7f) >= 2) hammersHeld++;
   else hammersFly++;
  } else if (k === 'coin') {
   if (it.nativeCoin && it.nativeCoin.state >= 2) jcoinScores++;
   else jcoins++;
  } else if (k === 'flower') statPow++;
  else if (k === 'mushroom' || k === 'star' || k === '1up') movPow++;
 }
 return { fireballs, fbLive, hammersFly, hammersHeld, movPow, statPow, jcoins, jcoinScores };
}

export interface GameCoreCycleInput {
 camera: number;
 frameCounter: number;
 enemiesInCore: readonly Enemy[];
 prevItems: ItemCycleCounts;
 items: readonly Item[];
 headBumped: boolean;
 activeBlocks: number;
 popups: number;
 prevParserTask: number;
 parserTask: number;
}

/** Estimate 6502 CPU cycles consumed by GameCoreRoutine on a normal gameplay frame. */
export function estimateGameCoreCycles(input: GameCoreCycleInput): number {
 const cam = Math.floor(input.camera);
 const fc = input.frameCounter & 255;
 let cyc = CYCLES.base;
 let activeIn = 0;

 for (let i = 0; i < input.enemiesInCore.length; i++) {
  const e = input.enemiesInCore[i];
  const rx = Math.floor(e.x) - cam;
  const isIn = rx >= -4 && rx < 256 && Math.floor(e.y) < 264;
  if (e.dead) {
   cyc += isIn ? CYCLES.deadIn : CYCLES.deadOff;
   continue;
  }
  const kind = e.kind;
  if (kind === 'piranha') {
   // EnemyGfxHandler returns early without drawing sprites when a Piranha Plant is hidden inside its pipe (speed >= 0 && timer !== 0).
   const pirHidden = Boolean(e.pir && e.pir.speed >= 0 && e.pir.timer !== 0);
   cyc += (isIn && !pirHidden) ? CYCLES.pirIn : CYCLES.pirOff;
  } else if (kind === 'bullet') {
   cyc += isIn ? CYCLES.bulIn : CYCLES.bulOff;
  } else if (kind === 'podoboo') {
   cyc += isIn ? CYCLES.podIn : CYCLES.podOff;
  } else if (kind === 'blooper' || kind === 'cheep') {
   // MoveBloober / MoveSwimmingCheepCheep / MoveFlyingCheepCheep skip EnemyToBGCollisionDet and EnemiesCollision.
   cyc += isIn ? CYCLES.waterIn : CYCLES.waterOff;
  } else if (e.shell && !e.movingShell) {
   // Stationary shells (state 3/4) skip horizontal motion and enemy-enemy collisions in MoveNormalEnemy.
   cyc += isIn ? CYCLES.shellIn : CYCLES.walkOff;
  } else if (kind === 'paratroopa') {
   if (isIn) { cyc += CYCLES.paraIn; activeIn++; } else cyc += CYCLES.paraOff;
  } else if (kind === 'hammerBro') {
   if (isIn) { cyc += CYCLES.hamBroIn; activeIn++; } else cyc += CYCLES.hamBroOff;
   if (isIn && (((e.enemySlot! ^ fc) & 1) === 0)) cyc += CYCLES.bgCheck;
  } else {
   if (isIn) { cyc += CYCLES.walkIn; activeIn++; } else cyc += CYCLES.walkOff;
   if (isIn && (((e.enemySlot! ^ fc) & 1) === 0) &&
       kind !== 'lakitu' && kind !== 'bowser') {
    cyc += CYCLES.bgCheck;
   }
  }
 }
 if ((fc & 1) === 1 && activeIn >= 2) cyc += activeIn * CYCLES.enemyPairs;

 const pre = input.prevItems;
 const post = countItemsForCycleBudget(input.items);
 const fireballs = Math.max(pre.fireballs, post.fireballs);
 const fbLive = Math.max(pre.fbLive, post.fbLive);
 const hammersFly = Math.max(pre.hammersFly, post.hammersFly);
 const hammersHeld = post.hammersHeld;
 const movPow = Math.max(pre.movPow, post.movPow);
 const statPow = Math.max(pre.statPow, post.statPow);
 const jcoins = Math.max(pre.jcoins, post.jcoins);
 const popups = input.popups + pre.jcoinScores;

 cyc += fireballs * CYCLES.fireball;
 if ((fc & 1) === 0) cyc += fbLive * CYCLES.fbEnemyCheck;
 cyc += hammersFly * CYCLES.hammerFly + hammersHeld * CYCLES.hammerHeld;
 cyc += movPow * CYCLES.movPowerup + statPow * CYCLES.statPowerup + jcoins * CYCLES.jcoin;

 if (input.headBumped) cyc += CYCLES.headBumped;
 if (input.activeBlocks > 0) cyc += input.activeBlocks * CYCLES.blockAct;
 if (popups > 0) cyc += popups * CYCLES.popup;

 const pt = input.parserTask;
 const ptRan = (pt !== input.prevParserTask || pt !== 0) ? pt : -1;
 if (ptRan === 7 || ptRan === 3) cyc += CYCLES.ptParse;
 else if (ptRan === 6 || ptRan === 5 || ptRan === 2 || ptRan === 1) cyc += CYCLES.ptRender;
 else if (ptRan === 0) cyc += CYCLES.ptAttr;
 else if (ptRan === 4) cyc += CYCLES.ptInc;

 return cyc;
}
