// Headless bot play for tuning (`npm run sim`). Bundled with esbuild; imports only src/core.
import { Game, blockLeft, blockTop, BLOCK_SIZE } from '../src/core/game';
import { LAUNCH_X, LAUNCH_Y, COLS, GRID_ROWS } from '../src/core/constants';
import { Phase, Ev, BlockType } from '../src/core/types';
import { mulberry32 } from '../src/core/rng';
import { gameOptionsFrom, emptyLevels, UPGRADES, shardsForRun } from '../src/core/meta';

// `npm run sim -- 40 max` → every Lab upgrade maxed (revive excluded: the bot never takes it)
// `npm run sim -- 40 damage` → only that upgrade maxed
const arg = process.argv[3];
const lv = emptyLevels();
for (const u of UPGRADES) if (u.id !== 'revive' && (arg === 'max' || arg === u.id)) lv[u.id] = u.costs.length;
const loadout = gameOptionsFrom(lv);
let totShards = 0;
let perfects = 0;

const runs = Number(process.argv[2] ?? 40);
const AIM_SECONDS = 2.2; // human think + drag time per turn
let totT = 0, totTurns = 0, totScore = 0, totLvl = 0, maxBalls = 0, prismSplits = 0, bombs = 0, combos = 0;
let lv10 = 0, bosses = 0, bossSpawns = 0, maxLv = 0;
let fevers = 0, feverPts = 0, refills = 0, mirrorBounces = 0, shieldBreaks = 0, mirrorShatters = 0;
const durations: number[] = [];
for (let i = 0; i < runs; i++) {
  const g = new Game(loadout);
  g.reset(`20261130-${i}`);
  const rnd = mulberry32(1234 + i);
  let simT = 0;
  let turns = 0;
  while (g.phase !== Phase.Over && turns < 400) {
    // pick a random target among the lowest 2 occupied rows (human-ish)
    const low = g.lowestRow();
    const cands: number[] = [];
    for (let r = Math.max(0, low - 1); r <= low; r++) for (let c = 0; c < COLS; c++) if (g.cell(r, c).alive) cands.push(r * COLS + c);
    const pick = cands[Math.floor(rnd() * cands.length)] ?? 3;
    const r = Math.floor(pick / COLS), c = pick % COLS;
    let tx = blockLeft(c) + BLOCK_SIZE / 2 - LAUNCH_X, ty = blockTop(r) + BLOCK_SIZE / 2 - LAUNCH_Y;
    const a = Math.atan2(ty, tx) + (rnd() - 0.5) * 0.12;
    if (!g.fire(Math.cos(a), Math.sin(a))) { g.step(); simT += 1 / 120; continue; }
    turns++;
    let guard = 0;
    while (g.phase === Phase.Flying && guard++ < 120 * 60) {
      g.step(); simT += 1 / 120;
      for (let k = 0; k < g.eventCount; k++) {
        const e = g.events[k]!;
        if (e.type === Ev.PrismSplit) prismSplits++;
        if (e.type === Ev.Explode) bombs++;
        if (e.type === Ev.Combo && e.v >= 5) combos++;
        if (e.type === Ev.Perfect) perfects++;
        if (e.type === Ev.Refill) refills++;
        if (e.type === Ev.MirrorBounce) mirrorBounces++;
        if (e.type === Ev.ShieldBreak) shieldBreaks++;
        if (e.type === Ev.MirrorShatter) mirrorShatters++;
        if (e.type === Ev.BossSpawn) bossSpawns++;
      }
      g.eventCount = 0;
    }
    while (g.descendT > 0) { g.step(); simT += 1 / 120; }
    // v1.4.0: the fever clock also runs while the player aims → step the sim through the think time
    for (let k = 0; k < AIM_SECONDS * 120 && g.phase === Phase.Aim; k++) { g.step(); g.eventCount = 0; }
    simT += AIM_SECONDS;
    maxBalls = Math.max(maxBalls, g.ownedBalls);
  }
  void GRID_ROWS; void BlockType;
  durations.push(simT);
  fevers += g.fevers; feverPts += g.feverPoints;
  if (g.level >= 10) lv10++;
  bosses += g.bossesDowned; maxLv = Math.max(maxLv, g.level);
  totShards += shardsForRun(g.score, g.rowsCleared, g.level);
  totT += simT; totTurns += turns; totScore += g.score; totLvl += g.level;
}
durations.sort((a, b) => a - b);
console.log(`runs=${runs} avgDur=${(totT / runs).toFixed(0)}s median=${durations[runs >> 1]!.toFixed(0)}s p10=${durations[Math.floor(runs * 0.1)]!.toFixed(0)} p90=${durations[Math.floor(runs * 0.9)]!.toFixed(0)}`);
console.log(`avgTurns=${(totTurns / runs).toFixed(1)} avgScore=${(totScore / runs).toFixed(0)} avgLevel=${(totLvl / runs).toFixed(1)} maxBalls=${maxBalls}`);
console.log(`perfects/run=${(perfects / runs).toFixed(1)}`);
console.log(`shards/run=${(totShards / runs).toFixed(0)}`);
console.log(`prismSplits/run=${(prismSplits / runs).toFixed(1)} explosions/run=${(bombs / runs).toFixed(1)} combo5+/run=${(combos / runs).toFixed(1)}`);
console.log(`fevers/run=${(fevers / runs).toFixed(1)} feverShare=${((feverPts / Math.max(1, totScore)) * 100).toFixed(0)}% refills/run=${(refills / runs).toFixed(1)} mirrorBounces/run=${(mirrorBounces / runs).toFixed(1)} shieldBreaks/run=${(shieldBreaks / runs).toFixed(1)} mirrorShatters/run=${(mirrorShatters / runs).toFixed(1)}`);
console.log(`LV10 reached: ${((lv10 / runs) * 100).toFixed(0)}% of runs · boss spawns/run=${(bossSpawns / runs).toFixed(2)} cores broken/run=${(bosses / runs).toFixed(2)} · max level ${maxLv}`);
