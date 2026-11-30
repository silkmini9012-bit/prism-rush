// Deterministic rule tests for src/core (`npm test`). No framework: throws on the first failure.
import { Game } from '../src/core/game';
import { COLS, GRID_ROWS, LAUNCH_X, LAUNCH_Y, BOARD_Y, CELL } from '../src/core/constants';
import { BlockType, Ev, Phase } from '../src/core/types';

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
console.log(`\n${passed} checks passed`);
