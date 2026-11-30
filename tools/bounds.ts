// Data for the anti-cheat score cap: score vs (level, seconds) across loadouts and aim noise.
import { Game, blockLeft, blockTop, BLOCK_SIZE } from '../src/core/game';
import { LAUNCH_X, LAUNCH_Y, COLS } from '../src/core/constants';
import { Phase } from '../src/core/types';
import { mulberry32 } from '../src/core/rng';
import { emptyLevels, gameOptionsFrom, UPGRADES } from '../src/core/meta';
const maxLv = emptyLevels(); for (const u of UPGRADES) maxLv[u.id] = u.costs.length;
const rows: { score: number; level: number; secs: number }[] = [];
for (const [name, opts] of [['base', {}], ['max', gameOptionsFrom({ ...maxLv, revive: 0 })]] as const) {
  for (let i = 0; i < 300; i++) {
    const g = new Game(opts); g.reset(`b-${name}-${i}`);
    const rnd = mulberry32(i * 7 + 1); const noise = 0.02 + (i % 5) * 0.05;
    let turns = 0;
    while (g.phase !== Phase.Over && turns < 500) {
      const low = g.lowestRow(); const cands: number[] = [];
      for (let r = Math.max(0, low - 1); r <= low; r++) for (let c = 0; c < COLS; c++) if (g.cell(r, c).alive) cands.push(r * COLS + c);
      const pick = cands[Math.floor(rnd() * cands.length)] ?? 3; const r = Math.floor(pick / COLS), c = pick % COLS;
      const a = Math.atan2(blockTop(r) + BLOCK_SIZE / 2 - LAUNCH_Y, blockLeft(c) + BLOCK_SIZE / 2 - LAUNCH_X) + (rnd() - 0.5) * noise;
      if (!g.fire(Math.cos(a), Math.sin(a))) { g.step(); continue; }
      turns++;
      while (g.phase === Phase.Flying) { g.step(); g.eventCount = 0; }
      while (g.descendT > 0) g.step();
      g.eventCount = 0;
    }
    rows.push({ score: g.score, level: g.level, secs: g.elapsed }); // NB: elapsed excludes human aim time → worst case for the cap
  }
}
const byLv = new Map<number, number>();
let worstPerSec = 0;
for (const r of rows) { byLv.set(r.level, Math.max(byLv.get(r.level) ?? 0, r.score)); worstPerSec = Math.max(worstPerSec, r.score / Math.max(1, r.secs)); }
console.log('max score per level:', [...byLv.entries()].sort((a, b) => a[0] - b[0]).map(([l, s]) => `${l}:${s}`).join(' '));
console.log('max score/sim-second:', worstPerSec.toFixed(0));
const { maxScoreFor } = await import('../src/core/verify');
const viol = rows.filter((r) => r.score > maxScoreFor(r.level, r.secs * 1000));
console.log(`cap violations: ${viol.length}/${rows.length}`, viol.slice(0, 5));
const ratios = rows.map((r) => r.score / maxScoreFor(r.level, r.secs * 1000)).sort((a, b) => b - a);
console.log('highest score/cap ratios:', ratios.slice(0, 5).map((x) => x.toFixed(2)).join(' '));
// fit: for each (P, T) on a grid, the smallest K (×1.25 headroom, rounded up to 100) covering every
// run; report the tightest few (lowest mean cap/score) — copy the winner into verify.ts + schema.sql
const fits: { k: number; p: number; t: number; mean: number }[] = [];
for (let p = 1.6; p <= 2.61; p += 0.1) {
  for (let t = 0.2; t <= 0.81; t += 0.1) {
    let need = 0;
    for (const r of rows) need = Math.max(need, r.score / (Math.pow(Math.max(1, r.level), p) * Math.pow(Math.max(1, r.secs / 60), t)));
    const k = Math.ceil((need * 1.25) / 100) * 100;
    let mean = 0;
    for (const r of rows) mean += (k * Math.pow(Math.max(1, r.level), p) * Math.pow(Math.max(1, r.secs / 60), t)) / Math.max(1, r.score);
    fits.push({ k, p: Math.round(p * 10) / 10, t: Math.round(t * 10) / 10, mean: mean / rows.length });
  }
}
fits.sort((a, b) => a.mean - b.mean);
console.log('tightest fits (K, P, T, mean cap/score):', fits.slice(0, 4).map((f) => `${f.k},${f.p},${f.t},${f.mean.toFixed(1)}`).join(' | '));
