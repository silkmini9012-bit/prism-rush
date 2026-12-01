// v1.5.0 unit tests: combo past 9, shield fortresses are always breakable (relay), fever clock
// pauses while nothing is hit, OVERCHARGE events, shard breakdown, late hp cap, determinism.
import { comboMult, Game } from '../src/core/game';
import { BOSS_COL, COLS, COMBO_MAX, COMBO_MULT_MAX, FEVER_IDLE, PHYS_DT, POINTS_PER_HP } from '../src/core/constants';
import { BlockType, Ev, Phase } from '../src/core/types';
import { hpCap, levelParams } from '../src/core/generator';
import { overchargeTiers, shardBreakdown, shardsForRun } from '../src/core/meta';
import { mulberry32 } from '../src/core/rng';
import { checkRun } from '../src/core/verify';

let passed = 0;
function check(name: string, cond: boolean, info = ''): void {
  if (!cond) { console.error(`✗ ${name} ${info}`); process.exit(1); }
  console.log(`✓ ${name}`);
  passed++;
}
type Internals = { destroy(r: number, c: number): void; damage(r: number, c: number, a: number, x: number, y: number): void; endTurn(): void; queueBoss(): void };
const I = (g: Game): Internals => g as unknown as Internals;
function fresh(level = 1): Game {
  const g = new Game(); g.reset('v150'); g.densityFloor = 0;
  for (const b of g.grid) { b.alive = false; b.fuse = -1; }
  g.level = level; g.eventCount = 0; g.phase = Phase.Flying;
  return g;
}
function put(g: Game, r: number, c: number, t: BlockType, hp = t === BlockType.Shield ? 2 : 1): void {
  const b = g.cell(r, c); b.alive = true; b.type = t; b.hp = hp; b.maxHp = hp; b.fuse = -1; b.flash = 0;
}
function count(g: Game, type: Ev): number { let n = 0; for (let i = 0; i < g.eventCount; i++) if (g.events[i]!.type === type) n++; return n; }

// ───── combo past 9 ─────
check('combo: multiplier ×1…×9, then +1 per 2 combos, capped at ×20', [1, 5, 9, 10, 11, 12, 15, 31, 60, 99].map(comboMult).join() === '1,5,9,9,10,10,12,20,20,20' && COMBO_MULT_MAX === 20 && COMBO_MAX === 99);
{
  const g = fresh();
  for (let i = 0; i < 21; i++) put(g, Math.floor(i / COLS), i % COLS, BlockType.Normal);
  for (let i = 0; i < 21; i++) I(g).destroy(Math.floor(i / COLS), i % COLS);
  let last = 0; for (let i = 0; i < g.eventCount; i++) if (g.events[i]!.type === Ev.Destroy) last = g.events[i]!.v;
  check('combo: keeps climbing past 9 (21 in a row → combo 21, best 21)', g.combo === 21 && g.maxCombo === 21);
  check('combo: combo 21 scores ×15 (×3 fever on top)', last === POINTS_PER_HP * comboMult(21) * 3, String(last));
  check('verify: combo 21 is a valid run shape, 100 is not', checkRun({ mode: 'casual', seed: 1, score: 10, level: 1, maxCombo: 21, durationMs: 30_000, clientVersion: 't' }, false) === null &&
    checkRun({ mode: 'casual', seed: 1, score: 10, level: 1, maxCombo: 100, durationMs: 30_000, clientVersion: 't' }, false) === 'bad-shape');
}

// ───── shield fortress (the reported deadlock): shield fully walled in by its own protected blocks ─────
{
  const g = fresh(11);
  // right-edge fortress from the report: shield at (6,6), protected ring (5,5)(5,6)(6,5)(7,5)(7,6)
  put(g, 6, 6, BlockType.Shield);
  for (const [r, c] of [[5, 5], [5, 6], [6, 5], [7, 5], [7, 6]] as const) put(g, r, c, BlockType.Tough, 4);
  put(g, 0, 0, BlockType.Normal, 50);
  const ring: [number, number][] = [[5, 5], [5, 6], [6, 5], [7, 5], [7, 6]];
  check('fortress: every ring block is protected, the shield is unreachable', ring.every(([r, c]) => g.isProtected(r, c)));
  // a ball can only ever touch the ring: hit ring blocks over and over
  let hits = 0;
  while (g.cell(6, 6).alive && hits < 200) { const [r, c] = ring[hits % ring.length]!; I(g).damage(r, c, 1, 0, 0); hits++; }
  check('fortress: hitting only the ring breaks the shield (0-hp blocks relay hits)', !g.cell(6, 6).alive && g.shieldsBroken === 1, `hits=${hits}`);
  check('fortress: the break wave then finishes the 0-hp ring', ring.every(([r, c]) => !g.cell(r, c).alive));
  check('fortress: relay is announced (ShieldRelay events → visuals)', count(g, Ev.ShieldRelay) === 2);
}
{
  // centre fortress (first screenshot): shield with all 8 neighbours, bombs included
  const g = fresh(11);
  put(g, 4, 3, BlockType.Shield);
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (dr || dc) put(g, 4 + dr, 3 + dc, dc === 1 && dr === 1 ? BlockType.Bomb : BlockType.Prism, 1);
  put(g, 0, 0, BlockType.Normal, 50);
  const rnd = mulberry32(7);
  let hits = 0;
  while (g.cell(4, 3).alive && hits < 500) { const dr = (rnd() * 3 | 0) - 1, dc = (rnd() * 3 | 0) - 1; if (dr || dc) { I(g).damage(4 + dr, 3 + dc, 1, 0, 0); hits++; } }
  check('fortress: random hits on an 8-cell ring always break the shield (no unwinnable board)', !g.cell(4, 3).alive && hits < 40, `hits=${hits}`);
}
{
  // two shields: the relay goes to the first one in scan order, deterministically
  const g = fresh(11);
  put(g, 3, 2, BlockType.Shield); put(g, 3, 4, BlockType.Shield); put(g, 3, 3, BlockType.Normal, 1);
  I(g).damage(3, 3, 1, 0, 0); I(g).damage(3, 3, 1, 0, 0);
  check('relay: first shield in scan order takes it, the other is untouched', g.cell(3, 2).hp === 1 && g.cell(3, 4).hp === 2);
  const h = fresh(11);
  put(h, 3, 3, BlockType.Normal, 3);
  put(h, 3, 4, BlockType.Shield);
  I(h).damage(3, 3, 2, 0, 0);
  check('relay: only once the block is at 0 (stored damage first)', h.cell(3, 4).hp === 2 && h.cell(3, 3).hp === 1 && count(h, Ev.ShieldRelay) === 0);
}
{
  // a shielded BOSS CORE at 0 relays too
  const g = fresh(1);
  g.phase = Phase.Flying;
  while (g.level < 10) { put(g, 8, 6, BlockType.Normal); I(g).destroy(8, 6); }
  g.pressure = 1;
  put(g, 4, 0, BlockType.Normal, 50);
  I(g).endTurn();
  for (const b of g.grid) if (b.alive && b.type !== BlockType.Core) { b.type = BlockType.Normal; b.hp = b.maxHp = 50; }
  put(g, g.bossRow + 2, BOSS_COL + 2, BlockType.Shield);
  g.phase = Phase.Flying;
  I(g).damage(g.bossRow, BOSS_COL, 99, 0, 0);
  check('relay: shielded core first stores down to 0', g.bossActive && g.bossHp === 0);
  I(g).damage(g.bossRow, BOSS_COL, 1, 0, 0);
  I(g).damage(g.bossRow + 1, BOSS_COL + 1, 1, 0, 0);
  check('relay: hits on a 0-hp shielded core break its shield → wave finishes the core', !g.bossActive && g.bossesDowned === 1);
}

// ───── fever clock pauses when nothing is being hit ─────
{
  const g = fresh();
  for (let i = 0; i < 7; i++) put(g, 0, i, BlockType.Normal);
  for (let i = 0; i < 5; i++) I(g).destroy(0, i);
  check('fever: starts with sinceContact 0 (clock live)', g.fever && g.feverRunning);
  const l0 = g.feverLeft;
  for (const b of g.balls) b.active = false;
  const ball = g.balls[0]!;
  Object.assign(ball, { active: true, x: 350, y: 1100, px: 350, py: 1100, vx: 0, vy: -1500, temp: false, trailLen: 0, trailHead: 0, chain: 0, dmgAcc: 0 });
  let t = 0;
  for (let i = 0; i < 120 * 1.2; i++) { g.step(); t += PHYS_DT; g.eventCount = 0; if (!g.balls[0]!.active) break; }
  const spent = l0 - g.feverLeft;
  check('fever: with no block contact the clock stops after FEVER_IDLE (0.5 s)', g.fever && spent <= FEVER_IDLE + 2 * PHYS_DT && spent >= FEVER_IDLE - 2 * PHYS_DT && !g.feverRunning, spent.toFixed(3));
  g.phase = Phase.Aim;
  const l1 = g.feverLeft;
  for (let i = 0; i < 1200; i++) g.step();
  check('fever: aiming (10 s) spends nothing', g.feverLeft === l1);
}

// ───── OVERCHARGE ─────
{
  const g = new Game({ startBalls: 1, damageTiers: 4, comboWindowBonus: 0, specialBonus: 0, revives: 0 });
  g.reset('oc'); g.densityFloor = 0; g.level = 14;
  for (const b of g.grid) b.alive = false;
  put(g, 4, 3, BlockType.Normal, 200);
  g.fire(0, -1);
  let oc = 0, guard = 0;
  while (g.phase === Phase.Flying && guard++ < 120 * 30) { g.step(); oc += count(g, Ev.Overcharge); g.eventCount = 0; }
  check('overcharge: maxed damage at LV14 emits Overcharge events on bonus hits', oc >= 1, String(oc));
  check('overcharge: live tiers by owned level × reached thresholds', overchargeTiers(4, 1) === 0 && overchargeTiers(4, 6) === 2 && overchargeTiers(2, 20) === 2 && overchargeTiers(4, 14) === 4);
}

// ───── shard breakdown ─────
{
  const rnd = mulberry32(3);
  let ok = true;
  for (let i = 0; i < 2000; i++) {
    const s = Math.floor(rnd() * 3e6), r = Math.floor(rnd() * 80), l = 1 + Math.floor(rnd() * 30), gl = Math.floor(rnd() * 5);
    const b = shardBreakdown(s, r, l, gl);
    if (b.total !== shardsForRun(s, r, l, gl) || b.score + b.rows + b.level + b.bonus !== b.total || b.bonus < 0) ok = false;
  }
  check('shards: breakdown parts always add up to the run total, bonus never negative', ok);
}

// ───── late difficulty ─────
check('hp cap: 12 through LV10, then +6 / level', hpCap(1) === 12 && hpCap(10) === 12 && hpCap(11) === 18 && hpCap(20) === 72);
check('split: ball growth tapers (45 % → 18 % floor)', Math.abs(levelParams(1).split - 0.45) < 1e-9 && Math.abs(levelParams(9).split - 0.17999999999999997) < 0.02 && levelParams(30).split === 0.18);

console.log(`\n${passed} v1.5.0 checks passed`);
