// Stage 5 unit tests: PRISM OVERDRIVE (fever), MIRROR / SHIELD blocks, density floor, haptic
// rhythm, combo pitch ladder, back-button state machine, median quality rule, save v4 tips,
// mission progress text, HUD count-up.
import { Game } from '../src/core/game';
import {
  BALL_SPEED, BOARD_Y, CELL, COLS, DENSITY_FLOOR, FEVER_BASE, FEVER_COMBO, FEVER_EXTEND, FEVER_MAX, MIRROR_LEVEL, PHYS_DT,
  POINTS_PER_HP, SAFE_ROWS, SHIELD_LEVEL, LAUNCH_X, LAUNCH_Y,
} from '../src/core/constants';
import { BlockType, Ev, Phase } from '../src/core/types';
import { generateFill, generateRow, levelParams, WELCOME_ROWS, WELCOME_SEED } from '../src/core/generator';
import { comboBuzz, HapticGate, HAPTIC_MAX_PER_S, softenBuzz } from '../src/core/haptics';
import { comboGain, comboSemis, PENTA_LADDER } from '../src/audio/scale';
import { BackStack, EXIT_WINDOW_MS } from '../src/ui/backStack';
import { medianOf, QualityGovernor, QUALITY_GRACE_S } from '../src/core/quality';
import { defaultSave, migrate, SAVE_VERSION, takeTip } from '../src/core/save';
import { mergeProgress } from '../src/core/sync';
import { missionProgressText } from '../src/ui/format';
import { stepCount } from '../src/render/countup';
import { NEUTRAL_OPTIONS, gameOptionsFrom, emptyLevels } from '../src/core/meta';
import { checkRun, maxScoreFor } from '../src/core/verify';

let passed = 0;
function check(name: string, cond: boolean, info = ''): void {
  if (!cond) { console.error(`✗ ${name} ${info}`); process.exit(1); }
  console.log(`✓ ${name}`);
  passed++;
}

// private sim internals, driven directly so the rule tests are exact
type Internals = { destroy(r: number, c: number): void; tick(dt: number): void; damage(r: number, c: number, a: number, x: number, y: number): void; endTurn(): void; advanceFever(dt: number): void };
const I = (g: Game): Internals => g as unknown as Internals;

function fresh(level = 1): Game {
  const g = new Game();
  g.reset('stage5');
  g.densityFloor = 0;
  for (const b of g.grid) { b.alive = false; b.fuse = -1; }
  g.level = level;
  g.eventCount = 0;
  return g;
}
function put(g: Game, r: number, c: number, t: BlockType, hp = t === BlockType.Shield ? 2 : 1): void {
  const b = g.cell(r, c);
  b.alive = true; b.type = t; b.hp = hp; b.maxHp = hp; b.fuse = -1; b.flash = 0;
}
function events(g: Game, type: Ev): { v: number; x: number; y: number }[] {
  const out: { v: number; x: number; y: number }[] = [];
  for (let i = 0; i < g.eventCount; i++) if (g.events[i]!.type === type) out.push({ v: g.events[i]!.v, x: g.events[i]!.x, y: g.events[i]!.y });
  return out;
}
/** a flying-phase game with `n` hp1 blocks in rows 0..; destroy k of them back-to-back */
function chain(g: Game, n: number): void {
  for (let i = 0; i < n; i++) put(g, Math.floor(i / COLS), i % COLS, BlockType.Normal);
  g.phase = Phase.Flying;
}

// ───────────── PRISM OVERDRIVE ─────────────
{
  const g = fresh(); chain(g, 14);
  for (let i = 0; i < FEVER_COMBO - 1; i++) I(g).destroy(0, i);
  check('fever: not active before combo 5', !g.fever && g.combo === 4 && events(g, Ev.FeverStart).length === 0);
  I(g).destroy(0, 4);
  check('fever: combo 5 triggers PRISM OVERDRIVE once, 6 s on the clock', g.fever && events(g, Ev.FeverStart).length === 1 && Math.abs(g.feverLeft - FEVER_BASE) < 1e-9 && g.fevers === 1);
  const d = events(g, Ev.Destroy);
  check('fever: the triggering block already scores ×2', d[4]!.v === POINTS_PER_HP * 5 * 2 && d[3]!.v === POINTS_PER_HP * 4, JSON.stringify(d.map((x) => x.v)));
  g.eventCount = 0;
  I(g).destroy(0, 5);
  check('fever: each block in fever extends the clock by 0.5 s', Math.abs(g.feverLeft - (FEVER_BASE + FEVER_EXTEND)) < 1e-9);
  I(g).destroy(0, 6); I(g).destroy(1, 0); I(g).destroy(1, 1); // combo 9
  const hi = events(g, Ev.Destroy).pop()!;
  check('fever: combo 9 → ×3', g.combo === 9 && g.scoreMult === 3 && hi.v === POINTS_PER_HP * 9 * 3, `${g.combo} ${hi.v}`);
  check('fever: x2 below combo 9', (() => { const h = fresh(); chain(h, 7); for (let i = 0; i < 6; i++) I(h).destroy(0, i); return h.scoreMult === 2; })());
  check('fever: feverPoints tracks the bonus part', g.feverPoints === (50 + 60 + 70 + 80) + 90 * 2);
}
{
  // extension is capped at FEVER_MAX from the start, however long the combo runs
  const g = fresh(); chain(g, 63 - 7);
  let k = 0;
  const next = (): void => { I(g).destroy(Math.floor(k / COLS), k % COLS); k++; };
  for (let i = 0; i < 5; i++) next();
  // v1.5.0: the clock runs only while balls hit blocks — drive "hitting time" directly
  for (let t = 0; t < 48 && g.fever; t++) { next(); for (let s = 0; s < 36 && g.fever; s++) I(g).advanceFever(PHYS_DT); } // a block every 0.3 s
  check('fever: never longer than 12 s from its start (combo kept alive)', !g.fever && g.feverAge <= FEVER_MAX + 1e-6 && g.feverAge >= FEVER_MAX - 0.31,
    `age=${g.feverAge.toFixed(2)}`);
  check('fever: ending by timer reports v=1', events(g, Ev.FeverEnd).some((e) => e.v === 1));
}
{
  // without extensions the base clock runs out after 6 s (comboTimer kept artificially alive)
  const g = fresh(); chain(g, 5);
  for (let i = 0; i < 5; i++) I(g).destroy(0, i);
  g.eventCount = 0;
  let t = 0;
  while (g.fever && t < 20) { g.comboTimer = 1; I(g).advanceFever(PHYS_DT); t += PHYS_DT; }
  check('fever: base clock = 6 s', Math.abs(t - FEVER_BASE) < 2 * PHYS_DT, t.toFixed(3));
}
{
  const g = fresh(); chain(g, 5);
  for (let i = 0; i < 5; i++) I(g).destroy(0, i);
  g.eventCount = 0;
  let t = 0;
  for (let i = 0; i < 120; i++) I(g).tick(PHYS_DT); // 1 s of flight: the combo window expires
  check('fever (v1.4.0): a combo break no longer ends it', g.fever && g.combo === 0 && events(g, Ev.FeverEnd).length === 0);
  const h = fresh(); chain(h, 5);
  for (let i = 0; i < 5; i++) I(h).destroy(0, i);
  I(h).endTurn();
  check('fever (v1.4.0): turn end (combo reset) keeps it running', h.fever && h.phase === Phase.Aim);
}
{
  // same rules in every mode: neutral loadout (daily / practice) vs a maxed Lab
  const max = emptyLevels(); max.comboWindow = 3; max.damage = 4;
  const a = new Game(NEUTRAL_OPTIONS), b = new Game(gameOptionsFrom(max));
  for (const g of [a, b]) { g.reset('x'); g.densityFloor = 0; for (const c of g.grid) c.alive = false; chain(g, 5); for (let i = 0; i < 5; i++) I(g).destroy(0, i); }
  check('fever: identical trigger + clock in every mode', a.fever && b.fever && a.feverLeft === b.feverLeft && a.scoreMult === b.scoreMult);
}
// determinism: whole bot runs with the same seed + shots → identical score, fevers, refills
function botRun(seed: string): string {
  const g = new Game();
  g.reset(seed);
  let turns = 0, refills = 0, fevers = 0;
  let a = 0.3;
  while (g.phase !== Phase.Over && turns < 120) {
    a = (a * 9301 + 49297) % 233280;
    const ang = -Math.PI * (0.15 + 0.7 * (a / 233280));
    if (!g.fire(Math.cos(ang), Math.sin(ang))) { g.step(); continue; }
    turns++;
    while (g.phase === Phase.Flying) {
      g.step();
      for (let i = 0; i < g.eventCount; i++) { const e = g.events[i]!.type; if (e === Ev.Refill) refills++; if (e === Ev.FeverStart) fevers++; }
      g.eventCount = 0;
    }
    while (g.descendT > 0) g.step();
    g.eventCount = 0;
  }
  return `${g.score}/${g.level}/${fevers}/${refills}/${g.destroyed}/${g.rowsSpawned}`;
}
{
  const r1 = botRun('20261130-7'), r2 = botRun('20261130-7'), r3 = botRun('20261130-8');
  check('fever + refill: same seed → identical run (score/level/fevers/refills)', r1 === r2, `${r1} vs ${r2}`);
  check('different seed → different run', r1 !== r3);
}

// ───────────── MIRROR ─────────────
{
  check('mirror: never before LV5, at most 1 per row from LV5', (() => {
    const row = new Int8Array(COLS), hp = new Uint8Array(COLS);
    let seen = 0;
    for (let lv = 1; lv <= 20; lv++) {
      for (let n = 3; n < 400; n++) {
        generateRow(`m${lv}`, n, lv, row, hp);
        const m = [...row].filter((x) => x === BlockType.Mirror).length;
        if (m > 1 || (lv < MIRROR_LEVEL && m > 0)) return false;
        seen += m;
      }
    }
    return seen > 200;
  })());
  check('mirror: LV1–4 rows are unchanged by the gimmick pass (no extra rng)', levelParams(4).mirror === 0 && levelParams(MIRROR_LEVEL).mirror > 0);
}
{
  // ball moving up-right hits the mirror's bottom face: vx kept, vy flipped exactly
  const g = fresh(5);
  put(g, 4, 3, BlockType.Mirror);
  const ball = g.balls[0]!;
  const vx = 600, vy = -Math.sqrt(BALL_SPEED * BALL_SPEED - 600 * 600);
  Object.assign(ball, { active: true, x: 3 * CELL + 30, y: BOARD_Y + 5 * CELL + 6, px: 0, py: 0, vx, vy, temp: false, chain: 0, dmgAcc: 0, trailLen: 0, trailHead: 0 });
  g.phase = Phase.Flying;
  let bounced = false;
  for (let i = 0; i < 40 && !bounced; i++) { I(g).tick(PHYS_DT); bounced = events(g, Ev.MirrorBounce).length > 0; }
  const ain = Math.atan2(-vy, vx), aout = Math.atan2(ball.vy, ball.vx);
  check('mirror: bottom face — angle in = angle out (vx kept, vy flipped)', bounced && Math.abs(ball.vx - vx) < 1e-6 && Math.abs(ball.vy + vy) < 1e-6 && Math.abs(ain - aout) < 1e-9,
    `${ball.vx} ${ball.vy}`);
  check('mirror: takes no damage, stays alive, no score', g.cell(4, 3).alive && g.score === 0 && g.destroyed === 0);
}
{
  const g = fresh(5);
  put(g, 4, 3, BlockType.Mirror);
  const ball = g.balls[0]!;
  Object.assign(ball, { active: true, x: 3 * CELL - 10, y: BOARD_Y + 4 * CELL + 50, px: 0, py: 0, vx: 1200, vy: -900, temp: false, chain: 0, dmgAcc: 0, trailLen: 0, trailHead: 0 });
  g.phase = Phase.Flying;
  let bounced = false;
  for (let i = 0; i < 40 && !bounced; i++) { I(g).tick(PHYS_DT); bounced = events(g, Ev.MirrorBounce).length > 0; }
  check('mirror: side face — vx flipped, vy kept', bounced && ball.vx === -1200 && ball.vy === -900, `${ball.vx} ${ball.vy}`);
}
{
  const g = fresh(5);
  put(g, 4, 3, BlockType.Mirror);
  put(g, 4, 4, BlockType.Bomb);
  put(g, 0, 0, BlockType.Normal);
  g.phase = Phase.Flying;
  I(g).damage(4, 4, 1, 0, 0);
  check('mirror: a bomb blast is the only way to break it', !g.cell(4, 3).alive && g.mirrorsBroken === 1);
  const h = fresh(5);
  put(h, 4, 3, BlockType.Mirror);
  I(h).damage(4, 3, 99, 0, 0);
  check('mirror: direct damage does nothing', h.cell(4, 3).alive && h.cell(4, 3).hp === 1);
}
{
  const g = fresh(5);
  put(g, 6, 2, BlockType.Mirror);
  put(g, 6, 4, BlockType.Normal);
  put(g, 2, 0, BlockType.Normal);
  check('mirror: excluded from lowest row + occupancy', g.lowestRow() === 6 && Math.abs(g.occupancy() - 2 / (SAFE_ROWS * COLS)) < 1e-9);
  g.phase = Phase.Flying;
  I(g).destroy(6, 4);
  check('mirror: a row holding only a mirror counts as cleared', events(g, Ev.RowClear).length === 1 && g.rowsCleared === 1);
}
{
  // a mirror reaching the danger row shatters; it never ends the run
  const g = fresh(5);
  put(g, SAFE_ROWS - 1, 3, BlockType.Mirror);
  put(g, 0, 0, BlockType.Normal);
  g.fire(0.05, -1);
  let guard = 0;
  let shattered = 0;
  while (g.phase === Phase.Flying && guard++ < 120 * 30) { g.step(); shattered += events(g, Ev.MirrorShatter).length; g.eventCount = 0; }
  check('mirror: shatters at the danger line, no game over', shattered === 1 && g.phase === Phase.Aim && !g.grid.some((b) => b.alive && b.type === BlockType.Mirror));
}

// ───────────── SHIELD ─────────────
{
  check('shield: never before LV7, ≤1 per row, hp 2', (() => {
    const row = new Int8Array(COLS), hp = new Uint8Array(COLS);
    let seen = 0;
    for (let lv = 1; lv <= 20; lv++) {
      for (let n = 3; n < 400; n++) {
        generateRow(`s${lv}`, n, lv, row, hp);
        let m = 0;
        for (let c = 0; c < COLS; c++) if (row[c] === BlockType.Shield) { m++; if (hp[c] !== 2) return false; }
        if (m > 1 || (lv < SHIELD_LEVEL && m > 0)) return false;
        seen += m;
      }
    }
    return seen > 150;
  })());
}
{
  const g = fresh(7);
  put(g, 4, 3, BlockType.Shield);
  for (const [r, c] of [[3, 2], [3, 3], [3, 4], [4, 2], [4, 4], [5, 2], [5, 3], [5, 4]] as const) put(g, r, c, BlockType.Normal);
  put(g, 4, 5, BlockType.Normal); put(g, 2, 3, BlockType.Normal);
  const ring = [[3, 2], [3, 3], [3, 4], [4, 2], [4, 4], [5, 2], [5, 3], [5, 4]].every(([r, c]) => g.isProtected(r!, c!));
  check('shield: protects all 8 neighbours, not distance 2, not itself', ring && !g.isProtected(4, 5) && !g.isProtected(2, 3) && !g.isProtected(4, 3));
  g.phase = Phase.Flying;
  I(g).damage(3, 3, 1, 0, 0);
  check('shield: protected block stores damage (hp 0) but does not break', g.cell(3, 3).alive && g.cell(3, 3).hp === 0 && events(g, Ev.Shielded).length === 1 && g.destroyed === 0);
  I(g).damage(3, 3, 5, 0, 0);
  check('shield: still unbreakable while the shield stands', g.cell(3, 3).alive && g.cell(3, 3).hp === 0);
  check('shield (v1.5.0): a hit on a 0-hp protected block passes 1 damage to the shield', g.cell(4, 3).hp === 1 && events(g, Ev.ShieldRelay).length === 1);
  g.cell(4, 3).hp = 2; // restore for the hp-2 checks below
  put(g, 5, 3, BlockType.Normal, 3);
  I(g).damage(4, 3, 1, 0, 0);
  check('shield: hp 2 — first hit only cracks it', g.cell(4, 3).alive && g.cell(4, 3).hp === 1);
  g.eventCount = 0;
  I(g).damage(4, 3, 1, 0, 0);
  check('shield: breaks → ShieldBreak + protection lifted', !g.cell(4, 3).alive && events(g, Ev.ShieldBreak).length === 1 && !g.isProtected(3, 3) && g.shieldsBroken === 1);
  check('shield: the break wave (1 dmg) finishes stored-damage blocks and hp1 neighbours', !g.cell(3, 3).alive && !g.cell(3, 2).alive && !g.cell(5, 4).alive);
  check('shield: the wave only chips sturdier neighbours (hp 3 → 2), distance 2 untouched', g.cell(5, 3).alive && g.cell(5, 3).hp === 2 && g.cell(4, 5).alive && g.cell(2, 3).alive);
}
{
  const g = fresh(7);
  put(g, 4, 3, BlockType.Shield);
  put(g, 4, 2, BlockType.Bomb);
  put(g, 5, 2, BlockType.Normal);
  put(g, 5, 1, BlockType.Normal);
  g.phase = Phase.Flying;
  I(g).damage(4, 2, 1, 0, 0); // the bomb itself is protected → stores, doesn't blow
  check('shield: a protected bomb cannot detonate', g.cell(4, 2).alive && events(g, Ev.Explode).length === 0);
  const h = fresh(7);
  put(h, 4, 3, BlockType.Shield);
  put(h, 5, 4, BlockType.Normal);
  put(h, 6, 5, BlockType.Bomb);
  put(h, 6, 6, BlockType.Normal);
  h.phase = Phase.Flying;
  I(h).damage(6, 5, 1, 0, 0);
  check('shield: a blast breaks unprotected neighbours, a protected one only stores the damage', !h.cell(6, 6).alive && h.cell(5, 4).alive && h.cell(5, 4).hp === 0,
    `${h.cell(5, 4).alive} ${h.cell(5, 4).hp}`);
  const cb = fresh(7);
  put(cb, 4, 3, BlockType.Shield);
  put(cb, 5, 4, BlockType.Bomb); // protected bomb next to an unprotected one
  put(cb, 6, 5, BlockType.Bomb);
  put(cb, 0, 0, BlockType.Normal);
  cb.phase = Phase.Flying;
  I(cb).damage(6, 5, 1, 0, 0);
  for (let i = 0; i < 40; i++) I(cb).tick(PHYS_DT);
  check('shield: a protected bomb never chain-detonates (it stores the blast)', cb.cell(5, 4).alive && cb.cell(5, 4).fuse < 0 && events(cb, Ev.Explode).length === 1);
  const k = fresh(7);
  put(k, 4, 3, BlockType.Shield); put(k, 4, 4, BlockType.Shield);
  check('shield: shields never protect each other', !k.isProtected(4, 3) && !k.isProtected(4, 4));
}

// ───────────── density floor ─────────────
{
  const g = fresh(); g.densityFloor = DENSITY_FLOOR;
  for (let c = 0; c < 3; c++) put(g, 5, c, BlockType.Normal);
  put(g, 1, 1, BlockType.Normal);
  check('density: occupancy = breakable blocks / safe area', Math.abs(g.occupancy() - 4 / (SAFE_ROWS * COLS)) < 1e-9);
  g.fire(0.05, -1);
  let guard = 0, refill = 0, cells = 0;
  while (g.phase === Phase.Flying && guard++ < 120 * 30) { g.step(); for (const e of events(g, Ev.Refill)) { refill++; cells = e.v; } g.eventCount = 0; }
  check('density: < 35 % at turn end → the next spawn tops up the board (Refill event)', refill === 1 && cells > 0);
  // rows ≥ 3 (old rows 2.. shifted down) were not touched: the old row-5 blocks are now on row 6, nothing new below row 2
  const below = g.grid.filter((b, i) => b.alive && Math.floor(i / COLS) >= 3).length;
  check('density: refill stays within the top 3 rows (stack not pushed down)', below === 3 && g.lowestRow() === 6, `below=${below}`);
  check('density: refill never adds mirrors / shields', !g.grid.some((b) => b.alive && (b.type === BlockType.Mirror || b.type === BlockType.Shield)));
}
{
  const g = fresh(); g.densityFloor = DENSITY_FLOOR;
  for (let r = 0; r < 4; r++) for (let c = 0; c < COLS; c++) put(g, r, c, BlockType.Normal, 50);
  g.pressure = 1;
  g.fire(0.05, -1);
  let guard = 0, refill = 0;
  while (g.phase === Phase.Flying && guard++ < 120 * 30) { g.step(); refill += events(g, Ev.Refill).length; g.eventCount = 0; }
  check('density: ≥ 35 % → no refill', refill === 0 && g.occupancy() >= DENSITY_FLOOR);
}
{
  const a = new Int8Array(COLS), ah = new Uint8Array(COLS), b = new Int8Array(COLS), bh = new Uint8Array(COLS);
  generateFill('seed', 12, 0, 9, a, ah); generateFill('seed', 12, 0, 9, b, bh);
  const same = a.join() === b.join() && ah.join() === bh.join();
  generateFill('seed', 12, 1, 9, b, bh);
  check('density: filler rows are deterministic per (seed, row, k, level)', same && a.join() !== b.join());
  const row = new Int8Array(COLS), hp = new Uint8Array(COLS);
  let ok = true;
  for (let k = 0; k < WELCOME_ROWS.length; k++) { generateRow(WELCOME_SEED, k, 1, row, hp); ok &&= [...row].join() === WELCOME_ROWS[k]!.join(); }
  check('welcome board unchanged by the stage-5 generator', ok);
}

// ───────────── score cap still covers fever runs ─────────────
{
  check('verify: cap rejects an absurd fever score, accepts a strong real one', checkRun({ mode: 'casual', seed: 1, score: maxScoreFor(8, 240_000) + 1, level: 8, maxCombo: 9, durationMs: 240_000, clientVersion: 't' }, false) === 'score-cap' &&
    checkRun({ mode: 'casual', seed: 1, score: 300_000, level: 9, maxCombo: 9, durationMs: 220_000, clientVersion: 't' }, false) === null);
}

// ───────────── haptic rhythm ─────────────
{
  check('haptics: combo 1–2 light, 3–4 medium, 5+ heavy', comboBuzz(1) === 'light' && comboBuzz(2) === 'light' && comboBuzz(3) === 'medium' && comboBuzz(4) === 'medium' && comboBuzz(5) === 'heavy' && comboBuzz(9) === 'heavy');
  check('haptics: "light" setting softens one notch', softenBuzz('heavy', 1) === 'medium' && softenBuzz('medium', 1) === 'light' && softenBuzz('heavy', 2) === 'heavy');
  const gate = new HapticGate();
  check('haptics: 60 ms throttle', gate.allow(1000) && !gate.allow(1059) && gate.allow(1060));
  const g2 = new HapticGate();
  let n = 0;
  for (let t = 0; t < 1000; t += 61) if (g2.allow(t)) n++;
  let m = 0;
  for (let t = 10_000; t < 20_000; t += 61) if (g2.allow(t)) m++;
  check('haptics: capped at 8 per rolling second (even at the throttle limit)', n === HAPTIC_MAX_PER_S && m <= 10 * HAPTIC_MAX_PER_S + 1 && m >= 9 * HAPTIC_MAX_PER_S, `${n} ${m}`);
}

// ───────────── combo pitch ladder ─────────────
{
  const midi = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((c) => 60 + comboSemis(c, false));
  check('audio: combo 1→9 = C4 D4 E4 G4 A4 C5 D5 E5 G5', midi.join() === [60, 62, 64, 67, 69, 72, 74, 76, 79].join(), midi.join());
  check('audio: fever = one octave up', [1, 5, 9].every((c) => comboSemis(c, true) === comboSemis(c, false) + 12) && comboSemis(0, false) === 0 && comboSemis(15, false) === PENTA_LADDER[8]);
  let mono = true;
  for (let s = 1; s <= 31; s++) if (comboGain(s) > comboGain(s - 1)) mono = false;
  check('audio: gain normalised (never louder up the ladder, −3 dB/oct)', mono && comboGain(0) === 1 && Math.abs(comboGain(12) - Math.pow(10, -3 / 20)) < 1e-9);
}

// ───────────── back button ─────────────
{
  const b = new BackStack();
  const ctx = (state: Parameters<BackStack['decide']>[0]['state'], modal: string | null = null, native = true, now = 0) => ({ state, modal, native, now });
  check('back: playing → pause', b.decide(ctx('play')).kind === 'pause');
  check('back: paused card → resume', b.decide(ctx('paused')).kind === 'resume');
  const close = b.decide(ctx('paused', 'settings'));
  check('back: a modal on top (settings over pause) closes only that modal', close.kind === 'close' && close.modal === 'settings');
  check('back: game over → home; share card over game over → close share first', b.decide(ctx('over')).kind === 'home' && b.decide(ctx('over', 'share')).kind === 'close');
  check('back: revive prompt / dying are not dismissed by back', b.decide(ctx('revive')).kind === 'ignore' && b.decide(ctx('dying')).kind === 'ignore');
  check('back: hub modal (lab / leaderboard / account) closes', ['lab', 'leaderboard', 'account', 'chest'].every((m) => b.decide(ctx('title', m)).kind === 'close'));
  const h = new BackStack();
  const first = h.decide(ctx('title', null, true, 1000)).kind;
  const second = h.decide(ctx('title', null, true, 1000 + EXIT_WINDOW_MS - 1)).kind;
  check('back: hub → "press again" toast, again within 2 s → exit', first === 'armExit' && second === 'exit');
  const late = new BackStack();
  late.decide(ctx('title', null, true, 0));
  check('back: second press after 2 s only re-arms', late.decide(ctx('title', null, true, EXIT_WINDOW_MS + 1)).kind === 'armExit');
  const leave = new BackStack();
  leave.decide(ctx('title', null, true, 0));
  leave.decide(ctx('play', null, true, 100));
  check('back: leaving the hub disarms the exit', leave.decide(ctx('title', null, true, 200)).kind === 'armExit');
  check('back: web hub passes through to the browser', b.decide(ctx('title', null, false)).kind === 'pass' &&
    !BackStack.handles('title', null, false) && BackStack.handles('title', 'lab', false) && BackStack.handles('play', null, false) && BackStack.handles('title', null, true));
}

// ───────────── quality: median rAF interval ─────────────
{
  const buf = new Float32Array([5, 1, 4, 2, 3]);
  check('quality: medianOf (odd / even)', medianOf(buf, 5) === 3 && medianOf(new Float32Array([4, 1, 3, 2]), 4) === 2.5);
  const q = new QualityGovernor();
  for (let t = 0; t < QUALITY_GRACE_S; t += 1 / 60) q.tick(1 / 60);
  // 60 fps with a 120 ms hitch every 10th frame: frames÷time ≈ 38 fps (old rule would fire), median = 60
  let changed = false;
  for (let i = 0; i < 60 * 12; i++) changed = q.tick(i % 10 === 9 ? 0.12 : 1 / 60) || changed;
  check('quality: periodic hitches on a fast machine never trip it (median)', !changed && q.level === 2 && q.lastFps > 55, q.lastFps.toFixed(1));
  let fired = 0;
  for (let i = 0; i < 30 * 6; i++) if (q.tick(1 / 30)) fired++;
  check('quality: genuinely slow (30 fps median) for 5 s → steps down once', fired === 1 && q.level === 1);
}

// ───────────── save v4: tips ─────────────
{
  const v3 = { v: 3, best: 777, plays: 5, tutorialDone: true, settings: { haptics: 1 } };
  const m = migrate(v3);
  check('save v4: v3 → v4 adds empty tips, keeps fields', m.v === 5 && SAVE_VERSION === 5 && m.tips.length === 0 && m.best === 777 && m.settings.haptics === 1);
  check('save v4: tips validated (unknown ids / junk dropped)', migrate({ tips: ['mirror', 'evil', 3, 'fever'] }).tips.join() === 'fever,mirror' && migrate({ tips: 'x' }).tips.length === 0);
  const s = defaultSave();
  check('save v4: a tip is taken once', takeTip(s, 'fever') === true && takeTip(s, 'fever') === false && s.tips.join() === 'fever');
  check('save v4: round-trips + v1 still loads', JSON.stringify(migrate(JSON.parse(JSON.stringify(s)))) === JSON.stringify(s) && migrate({ best: 4170, plays: 2 }).best === 4170);
  const a = defaultSave(); a.tips = ['mirror'];
  const b2 = defaultSave(); b2.tips = ['shield'];
  check('save v4: cloud merge unions the tips', mergeProgress(a, b2).tips.join() === 'mirror,shield');
}

// ───────────── mission text / HUD count-up ─────────────
{
  check('missions: level shows "LV 1 / 4"', missionProgressText('levelRun', 1, 4) === 'LV 1 / 4');
  check('missions: every kind shows current / goal (clamped)', missionProgressText('comboRun', 3, 5) === '×3 / ×5' && missionProgressText('scoreRun', 1200, 5000) === '1,200 / 5,000 pts' &&
    missionProgressText('blocksTotal', 999, 60) === '60 / 60 blocks' && missionProgressText('prismTotal', 2, 10) === '2 / 10');
  let d = 0, prev = 0, ok = true;
  for (let i = 0; i < 120; i++) { d = stepCount(d, 680, 1 / 60); if (!Number.isInteger(d) || d < prev || d > 680) ok = false; prev = d; }
  check('HUD score: integer count-up, monotonic, never overshoots, lands exactly', ok && d === 680);
  check('HUD score: a smaller target (new run) snaps down at once', stepCount(5000, 0, 1 / 60) === 0 && stepCount(673, 680, 1 / 60) > 673);
}
void LAUNCH_X; void LAUNCH_Y;

console.log(`\n${passed} stage-5 checks passed`);
