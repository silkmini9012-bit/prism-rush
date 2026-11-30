// Career sim (`npm run career`): a bot plays run after run, buying the cheapest affordable Lab
// upgrade after each one. Measures runs-to-first-upgrade, runs-to-max and shards per run.
import { Game, blockLeft, blockTop, BLOCK_SIZE } from '../src/core/game';
import { LAUNCH_X, LAUNCH_Y, COLS } from '../src/core/constants';
import { Phase } from '../src/core/types';
import { mulberry32 } from '../src/core/rng';
import { buy, emptyLevels, gameOptionsFrom, nextCost, shardsForRun, UPGRADES, UpgradeLevels } from '../src/core/meta';

const CAREERS = Number(process.argv[2] ?? 6);
const MAX_RUNS = 150;

function playRun(levels: UpgradeLevels, seed: string, rnd: () => number): { score: number; rows: number; level: number; secs: number; boss: number } {
  const g = new Game(gameOptionsFrom({ ...levels, revive: 0 }));
  g.reset(seed);
  let t = 0, turns = 0, revived = false;
  while (turns < 600) {
    if (g.phase === Phase.Over) {
      if (levels.revive > 0 && !revived && g.revive()) { revived = true; continue; }
      break;
    }
    const low = g.lowestRow();
    const cands: number[] = [];
    for (let r = Math.max(0, low - 1); r <= low; r++) for (let c = 0; c < COLS; c++) if (g.cell(r, c).alive) cands.push(r * COLS + c);
    const pick = cands[Math.floor(rnd() * cands.length)] ?? 3;
    const r = Math.floor(pick / COLS), c = pick % COLS;
    const a = Math.atan2(blockTop(r) + BLOCK_SIZE / 2 - LAUNCH_Y, blockLeft(c) + BLOCK_SIZE / 2 - LAUNCH_X) + (rnd() - 0.5) * 0.12;
    if (!g.fire(Math.cos(a), Math.sin(a))) { g.step(); t += 1 / 120; continue; }
    turns++;
    while (g.phase === Phase.Flying) { g.step(); t += 1 / 120; g.eventCount = 0; }
    while (g.descendT > 0) { g.step(); t += 1 / 120; }
    g.eventCount = 0;
    for (let k = 0; k < 2.2 * 120 && g.phase === Phase.Aim; k++) { g.step(); g.eventCount = 0; } // fever clock runs while aiming
    t += 2.2;
  }
  return { score: g.score, rows: g.rowsCleared, level: g.level, secs: t, boss: g.bossShards };
}

const firsts: number[] = [], maxes: number[] = [], early: number[] = [], all: number[] = [], durs: number[] = [];
for (let k = 0; k < CAREERS; k++) {
  let levels = emptyLevels();
  let shards = 0, first = -1, max = -1;
  const rnd = mulberry32(777 + k);
  for (let run = 1; run <= MAX_RUNS; run++) {
    const r = playRun(levels, `career${k}-${run}`, rnd);
    const s = shardsForRun(r.score, r.rows, r.level, levels.shardGain) + r.boss;
    shards += s;
    all.push(s);
    durs.push(r.secs);
    if (run <= 5) early.push(s);
    // greedy: buy cheapest affordable until nothing fits
    for (;;) {
      let best: (typeof UPGRADES)[number]['id'] | null = null, bestCost = Infinity;
      for (const u of UPGRADES) { const c = nextCost(levels, u.id); if (c !== null && c < bestCost) { bestCost = c; best = u.id; } }
      if (!best || bestCost > shards) break;
      const b = buy(levels, shards, best)!;
      levels = b.levels; shards = b.shards;
      if (first < 0) first = run;
    }
    if (UPGRADES.every((u) => nextCost(levels, u.id) === null)) { max = run; break; }
  }
  firsts.push(first); maxes.push(max < 0 ? MAX_RUNS : max);
}
const med = (a: number[]) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]!; };
const total = UPGRADES.reduce((n, u) => n + u.costs.reduce((a, b) => a + b, 0), 0);
console.log(`total Lab cost=${total}`);
console.log(`first upgrade at run: ${firsts.join(',')} (median ${med(firsts)})`);
console.log(`all maxed at run:     ${maxes.join(',')} (median ${med(maxes)})`);
console.log(`shards/run runs1-5: median ${med(early)} [${Math.min(...early)}..${Math.max(...early)}]; whole career median ${med(all)}`);
console.log(`run length across careers: median ${med(durs).toFixed(0)}s`);
