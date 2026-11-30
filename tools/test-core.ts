// Deterministic rule tests for src/core (`npm test`). No framework: throws on the first failure.
import { Game } from '../src/core/game';
import { COLS, GRID_ROWS, LAUNCH_X, LAUNCH_Y, BOARD_Y, CELL } from '../src/core/constants';
import { BlockType, Ev, Phase } from '../src/core/types';
import {
  buy, canBuy, damageBonus, emptyLevels, gameOptionsFrom, isThemeUnlocked, nextCost, shardsForRun, totalPurchases,
} from '../src/core/meta';
import {
  buildShareCard, dailyReward, formatCountdown, liveProgress, missionsFor, msUntilNextUtcDay, newStreak,
  shieldAvailable, utcDateKey, utcDay, visit, weekIndex,
} from '../src/core/daily';
import { defaultSave, migrate } from '../src/core/save';

let passed = 0;
function check(name: string, cond: boolean, info = ''): void {
  if (!cond) { console.error(`✗ ${name} ${info}`); process.exit(1); }
  console.log(`✓ ${name}`);
  passed++;
}
function fresh(): Game {
  const g = new Game();
  g.reset('test-0');
  for (const b of g.grid) b.alive = false;
  return g;
}
function put(g: Game, r: number, c: number, t: BlockType, hp = t === BlockType.Tough ? 2 : 1): void {
  const b = g.cell(r, c);
  b.alive = true; b.type = t; b.hp = hp; b.maxHp = hp; b.fuse = -1;
}
function aimAt(r: number, c: number): [number, number] {
  return [c * CELL + CELL / 2 - LAUNCH_X, BOARD_Y + r * CELL + CELL / 2 - LAUNCH_Y];
}
/** run until the turn ends; collect event counts */
function runTurn(g: Game, onTick?: (g: Game) => void): Map<Ev, number> {
  const ev = new Map<Ev, number>();
  let guard = 0;
  while (g.phase === Phase.Flying && guard++ < 120 * 40) {
    g.step();
    onTick?.(g);
    for (let i = 0; i < g.eventCount; i++) ev.set(g.events[i]!.type, (ev.get(g.events[i]!.type) ?? 0) + 1);
    g.eventCount = 0;
  }
  while (g.descendT > 0) g.step();
  g.eventCount = 0;
  return ev;
}
const alive = (g: Game) => g.grid.filter((b) => b.alive).length;

// 1. prism split: ball hitting a prism becomes two
{
  const g = fresh();
  put(g, 4, 3, BlockType.Prism);
  put(g, 0, 0, BlockType.Normal); // keep board non-empty
  g.fire(0, -1);
  let maxBalls = 0;
  const ev = runTurn(g, (gg) => { maxBalls = Math.max(maxBalls, gg.activeBallCount()); });
  check('prism splits the ball (2 active)', maxBalls === 2, `max=${maxBalls}`);
  check('prism split event fired', (ev.get(Ev.PrismSplit) ?? 0) === 1);
  check('prism destroyed (hp1)', !g.cell(4, 3).alive);
  check('temp split ball not added to owned', g.ownedBalls === 1);
}
// 2. bomb chain: bomb → adjacent bomb → its neighbours
{
  const g = fresh();
  put(g, 5, 3, BlockType.Bomb);
  put(g, 5, 4, BlockType.Bomb);
  put(g, 5, 5, BlockType.Tough);
  put(g, 4, 5, BlockType.Normal);
  put(g, 0, 0, BlockType.Normal);
  g.fire(...aimAt(5, 3));
  const ev = runTurn(g);
  check('bomb chain destroys chained bomb + its neighbours', !g.cell(5, 4).alive && !g.cell(5, 5).alive && !g.cell(4, 5).alive);
  check('two explosions', (ev.get(Ev.Explode) ?? 0) === 2, `got ${ev.get(Ev.Explode)}`);
}
// 3. whiff → descend + new row
{
  const g = fresh();
  put(g, 2, 0, BlockType.Normal);
  g.pressure = 3;
  check('fire accepted', g.fire(0.05, -1)); // straight up the middle: never touches column 0
  runTurn(g);
  const moved = g.cell(3, 0).alive && !g.cell(2, 0).alive;
  const destroyedAny = g.destroyed > 0;
  check('no-destroy turn drops the board one row', !destroyedAny && moved, `destroyed=${g.destroyed}`);
  check('new row spawned on top', [...Array(COLS).keys()].some((c) => g.cell(0, c).alive));
}
// 4. tough needs two hits; split gives +1 ball after the turn
{
  const g = fresh();
  put(g, 6, 3, BlockType.Tough);
  g.fire(0, -1);
  let sawHit = false;
  runTurn(g, (gg) => { if (gg.cell(6, 3).alive && gg.cell(6, 3).hp === 1) sawHit = true; });
  check('tough cracks at hp1 before breaking', sawHit);
  const g2 = fresh();
  put(g2, 6, 3, BlockType.Split);
  put(g2, 0, 0, BlockType.Normal);
  g2.fire(0, -1);
  runTurn(g2);
  check('split block grants a permanent ball', g2.ownedBalls === 2);
}
// 5. game over when a block crosses the danger line
{
  const g = fresh();
  put(g, GRID_ROWS - 2, 0, BlockType.Tough, 99);
  g.fire(0.05, -1); // straight up the middle: never touches column 0
  const ev = runTurn(g);
  check('block crossing danger line → game over', g.phase === Phase.Over && (ev.get(Ev.GameOver) ?? 0) === 1, `phase=${g.phase}`);
}
// 6. combo: chained destroys within 0.45s raise the multiplier
{
  const g = fresh();
  for (let c = 0; c < COLS; c++) put(g, 3, c, BlockType.Bomb);
  put(g, 0, 0, BlockType.Normal);
  g.fire(0, -1);
  runTurn(g);
  check('combo climbs during a chain', g.maxCombo >= 5, `max=${g.maxCombo}`);
  check('row clear counted', g.rowsCleared >= 1);
}
// 7. seeded generator determinism
{
  const a = new Game(); a.reset('20261130-7');
  const b = new Game(); b.reset('20261130-7');
  const same = a.grid.every((x, i) => x.alive === b.grid[i]!.alive && x.type === b.grid[i]!.type && x.hp === b.grid[i]!.hp);
  check('same seed → same board', same);
}
// ───────────── stage 2: meta ─────────────
{
  const L = emptyLevels();
  check('meta: first startBalls costs 120', nextCost(L, 'startBalls') === 120);
  check('meta: cannot buy without shards', !canBuy(L, 119, 'startBalls') && buy(L, 119, 'startBalls') === null);
  const b = buy(L, 500, 'startBalls')!;
  check('meta: buy deducts cost and raises level (pure)', b.shards === 380 && b.levels.startBalls === 1 && L.startBalls === 0);
  const maxed = { ...L, revive: 1 };
  check('meta: maxed upgrade has no next cost', nextCost(maxed, 'revive') === null && buy(maxed, 1e9, 'revive') === null);
  check('meta: damage cost ladder 250/700/1800/4000', [0, 1, 2, 3].map((i) => nextCost({ ...L, damage: i }, 'damage')).join() === '250,700,1800,4000');
  check('meta: shard formula floor(s/40)+rows*3+lv*5', shardsForRun(1000, 4, 3) === 25 + 12 + 15);
  check('meta: shardGain +8% per level (floored)', shardsForRun(1000, 4, 3, 4) === Math.floor(52 * 1.32));
  const o = gameOptionsFrom({ ...L, startBalls: 3, comboWindow: 2, revive: 1, damage: 2, specialRate: 1 });
  check('meta: options map from levels', o.startBalls === 4 && Math.abs(o.comboWindowBonus - 0.16) < 1e-9 && o.revives === 1 && o.damageTiers === 2);
  check('meta: damage bonus only after thresholds (lv2, lv6)', damageBonus(2, 1) === 0 && damageBonus(2, 2) === 0.25 && damageBonus(2, 9) === 0.5 && damageBonus(1, 9) === 0.25);
  check('meta: purchases counted for theme unlock', totalPurchases({ ...L, damage: 3, shardGain: 2 }) === 5);
  const st = { bestStreak: 3, totalDestroyed: 499, labPurchases: 10, dailyRecords: 0 };
  check('meta: theme unlocks (free, streak3, lab10) vs locked (500 blocks, 7 dailies)',
    isThemeUnlocked('neon', st) && isThemeUnlocked('sunset', st) && isThemeUnlocked('royal', st) && !isThemeUnlocked('toxic', st) && !isThemeUnlocked('gold', st));
}
// Game options are applied
{
  const g = new Game({ startBalls: 3, revives: 1 });
  g.reset('opt');
  check('game: startBalls option → owned balls', g.ownedBalls === 3);
  for (const b of g.grid) b.alive = false;
  put(g, GRID_ROWS - 2, 0, BlockType.Tough, 99);
  g.ownedBalls = 1;
  g.fire(0.05, -1);
  runTurn(g);
  check('game: over before revive', g.phase === Phase.Over);
  check('game: revive clears bottom rows and resumes once', g.revive() && g.phase === Phase.Aim && g.lowestRow() < GRID_ROWS - 4 && !g.revive());
  const g2 = new Game({ comboWindowBonus: 0.24 });
  g2.reset('opt');
  for (const b of g2.grid) b.alive = false;
  put(g2, 6, 3, BlockType.Normal);
  put(g2, 0, 0, BlockType.Normal);
  g2.fire(0, -1);
  let maxTimer = 0;
  runTurn(g2, (gg) => { maxTimer = Math.max(maxTimer, gg.comboTimer); });
  check('game: comboWindow option lengthens the combo timer', maxTimer > 0.6 && maxTimer <= 0.69 + 1e-6, `t=${maxTimer}`);
  const g3 = new Game({ damageTiers: 4 });
  g3.reset('opt');
  for (const b of g3.grid) b.alive = false;
  g3.level = 14;
  put(g3, 6, 3, BlockType.Tough, 2);
  g3.fire(0, -1);
  let hits = 0;
  runTurn(g3, (gg) => { if (!gg.cell(6, 3).alive && hits === 0) hits = 1; });
  check('game: damage tiers at lv14 → 2 dmg breaks hp2 in one hit', g3.cell(6, 3).alive === false && g3.destroyed === 1);
  const h = g3.rowHistory(12);
  check('game: row history logs broken cells', h.length > 0 && h.every((r) => r.length === COLS));
}
// ───────────── stage 2: daily / streak / missions ─────────────
{
  const t = Date.UTC(2026, 10, 30, 23, 59, 30);
  check('daily: UTC date key', utcDateKey(t) === '20261130' && utcDateKey(t + 60_000) === '20261201');
  check('daily: countdown to next UTC day', msUntilNextUtcDay(t) === 30_000 && formatCountdown(3_723_000) === '01:02:03');
  const d0 = utcDay(t);
  let s = newStreak();
  let r = visit(s, d0); s = r.state;
  check('streak: first visit = 1', r.result === 'first' && s.current === 1);
  check('streak: same day is idempotent', visit(s, d0).result === 'same-day' && visit(s, d0).state.current === 1);
  r = visit(s, d0 + 1); s = r.state;
  check('streak: next day continues', r.result === 'continued' && s.current === 2 && s.best === 2);
  r = visit(s, d0 + 3); s = r.state;
  check('streak: one missed day uses the weekly shield', r.result === 'shielded' && s.current === 3 && !shieldAvailable(s, d0 + 3));
  const sameWeek = weekIndex(d0 + 5) === weekIndex(d0 + 3);
  r = visit(s, d0 + 5);
  check('streak: second gap in the same week resets (shield spent)', sameWeek ? r.result === 'reset' && r.state.current === 1 : r.result === 'shielded');
  r = visit(s, d0 + 10);
  check('streak: long gap resets but keeps best', r.result === 'reset' && r.state.current === 1 && r.state.best === 3);
  check('daily reward: 7-day cycle 10..100 then wraps', dailyReward(1) === 10 && dailyReward(5) === 60 && dailyReward(7) === 100 && dailyReward(8) === 10);
  const m1 = missionsFor('20261130'), m2 = missionsFor('20261130'), m3 = missionsFor('20261201');
  check('missions: 3 per day, deterministic, distinct kinds', m1.length === 3 && JSON.stringify(m1) === JSON.stringify(m2) && new Set(m1.map((m) => m.kind)).size === 3);
  check('missions: change with the date', JSON.stringify(m1) !== JSON.stringify(m3) || JSON.stringify(missionsFor('20261202')) !== JSON.stringify(m1));
  const run = { maxCombo: 6, prisms: 4, rows: 5, maxBalls: 12, blocks: 40, level: 4, bombs: 2, score: 3000 };
  check('missions: total accumulates, run takes best', liveProgress({ kind: 'prismTotal', target: 10, reward: 1 }, 7, run) === 10 && liveProgress({ kind: 'comboRun', target: 9, reward: 1 }, 3, run) === 6);
  const card = buildShareCard({ dateKey: '20261130', score: 12480, level: 7, maxCombo: 9, rows: Array.from({ length: 15 }, () => [0, 1, 2, 3, 2, 2, 0]), url: 'https://x/' });
  const lines = card.split('\n');
  check('share: header + score line format', lines[0] === 'PRISM RUSH #20261130' && lines[1] === 'SCORE 12,480 · LV 7 · COMBO x9');
  check('share: grid capped at 12 rows × 7 emoji', lines.length === 2 + 12 + 1 && [...lines[2]!].length === 7 && lines[2] === '⬛🟥🟦🟪🟦🟦⬛' && lines[14] === 'https://x/');
}
// ───────────── stage 2: save migration ─────────────
{
  const v1 = { best: 4170, totalDestroyed: 27, plays: 2, settings: { music: false, sfx: true, haptics: true } };
  const m = migrate(v1);
  check('save: v1 → v2 keeps best/plays/destroyed/settings', m.v === 2 && m.best === 4170 && m.plays === 2 && m.totalDestroyed === 27 && m.settings.music === false && m.settings.theme === 'neon');
  check('save: garbage → defaults', JSON.stringify(migrate('nope')) === JSON.stringify(defaultSave()) && migrate(null).shards === 0);
  const bad = migrate({ shards: -5, upgrades: { damage: 99, startBalls: 'x' }, settings: { theme: 'hacker' }, daily: { records: { '20261130': { score: 9 }, evil: {} } } });
  check('save: clamps invalid values, drops bad keys', bad.shards === 0 && bad.upgrades.damage === 4 && bad.upgrades.startBalls === 0 && bad.settings.theme === 'neon' && Object.keys(bad.daily.records).join() === '20261130');
  const round = migrate(JSON.parse(JSON.stringify(m)));
  check('save: v2 round-trips', JSON.stringify(round) === JSON.stringify(m));
}
console.log(`\n${passed} checks passed`);
