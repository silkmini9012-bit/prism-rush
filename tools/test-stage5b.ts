// Stage 5B unit tests: fever clock independent of the combo, hp curve cap, BOSS CORE,
// ball skins (unlock / purchase), save v5 migration.
import { Game } from '../src/core/game';
import {
  BOARD_Y, BOSS_COL, BOSS_EVERY, BOSS_POINTS, BOSS_SHARDS, CELL, COLS, FEVER_BASE, FEVER_COMBO, FEVER_EXTEND, FEVER_MAX, HP_MAX,
  PHYS_DT, POINTS_PER_HP, SAFE_ROWS,
} from '../src/core/constants';
import { BlockType, Ev, Phase } from '../src/core/types';
import { bossHp, bossRound, generateBossRow, generateRow, hpCap, levelParams, WELCOME_ROWS, WELCOME_SEED } from '../src/core/generator';
import { buySkin, isSkinUnlocked, SKIN_RULES, SkinStats, skinProgress } from '../src/core/meta';
import { defaultSave, migrate, SAVE_VERSION, takeTip } from '../src/core/save';
import { mergeProgress } from '../src/core/sync';
import { SupabaseCloud } from '../src/platform/supabase';

let passed = 0;
function check(name: string, cond: boolean, info = ''): void {
  if (!cond) { console.error(`✗ ${name} ${info}`); process.exit(1); }
  console.log(`✓ ${name}`);
  passed++;
}

type Internals = { destroy(r: number, c: number): void; tick(dt: number): void; damage(r: number, c: number, a: number, x: number, y: number): void; endTurn(): void; advanceFever(dt: number): void };
const I = (g: Game): Internals => g as unknown as Internals;

function fresh(level = 1): Game {
  const g = new Game();
  g.reset('stage5b');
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
function count(g: Game, type: Ev): number {
  let n = 0;
  for (let i = 0; i < g.eventCount; i++) if (g.events[i]!.type === type) n++;
  return n;
}
function lastV(g: Game, type: Ev): number {
  let v = NaN;
  for (let i = 0; i < g.eventCount; i++) if (g.events[i]!.type === type) v = g.events[i]!.v;
  return v;
}
/** advance the sim clock by `s` seconds while aiming (no physics, the board stays still) */
function aimFor(g: Game, s: number): void {
  g.phase = Phase.Aim;
  for (let t = 0; t < s - 1e-9; t += PHYS_DT) g.step();
}
/** `s` seconds of balls hitting blocks (the only time the v1.5.0 fever clock runs) */
function hitFor(g: Game, s: number): void {
  for (let t = 0; t < s - 1e-9 && g.fever; t += PHYS_DT) I(g).advanceFever(PHYS_DT);
}
function trigger(g: Game): void {
  for (let i = 0; i < 20; i++) put(g, Math.floor(i / COLS), i % COLS, BlockType.Normal);
  g.phase = Phase.Flying;
  for (let i = 0; i < FEVER_COMBO; i++) I(g).destroy(0, i);
}

// ───────────── A1: fever clock is independent of the combo ─────────────
{
  const g = fresh(); trigger(g);
  check('fever: combo 5 starts a 6 s clock', g.fever && Math.abs(g.feverLeft - FEVER_BASE) < 1e-9);
  // combo breaks right away (window expires during flight)
  for (let i = 0; i < 120; i++) I(g).tick(PHYS_DT);
  check('fever: combo → 0 does not end it', g.fever && g.combo === 0);
  check('fever: ×2 holds with combo 0', g.scoreMult === 2);
  I(g).endTurn();
  check('fever: turn end (combo reset) keeps the clock', g.fever && g.phase === Phase.Aim);
  aimFor(g, 30);
  check('fever (v1.5.0): aiming never spends the clock', g.fever && Math.abs(g.feverLeft - FEVER_BASE) < 1e-9);
  hitFor(g, 5.5);
  check('fever: still on after 5.5 s of hitting with no combo', g.fever);
  g.eventCount = 0;
  hitFor(g, 0.6);
  check('fever: the guaranteed 6 s run out → ends (v=1)', !g.fever && count(g, Ev.FeverEnd) === 1 && lastV(g, Ev.FeverEnd) === 1 && g.feverAge >= FEVER_BASE - 2 * PHYS_DT && g.feverAge <= FEVER_BASE + 2 * PHYS_DT,
    g.feverAge.toFixed(3));
  check('fever: multiplier back to ×1 after it ends', g.scoreMult === 1);
}
{
  // v1.5.0: in flight the clock runs only within FEVER_IDLE (0.5 s) of a block hit
  const g = fresh(); trigger(g);
  g.phase = Phase.Aim;
  for (const b of g.grid) b.alive = false;
  put(g, 0, 0, BlockType.Normal, 99); // far corner: a straight-up shot never touches it
  g.fire(0, -1);
  check('fever: a new volley (combo reset) does not end it', g.fever && g.combo === 0);
  const left0 = g.feverLeft;
  let guard = 0;
  while (g.phase === Phase.Flying && guard++ < 120 * 30) { g.step(); g.eventCount = 0; }
  check('fever (v1.5.0): a volley that hits nothing (balls just bounce home) spends none of it', g.fever && Math.abs(g.feverLeft - left0) < 1e-9, `${left0} → ${g.feverLeft}`);
  const h = fresh(); trigger(h);
  h.phase = Phase.Aim;
  for (const b of h.grid) b.alive = false;
  put(h, 4, 3, BlockType.Normal, 99); // straight above the launcher: one hit going up
  h.fire(0, -1);
  let hits = 0; guard = 0;
  const l0 = h.feverLeft;
  while (h.phase === Phase.Flying && guard++ < 120 * 30) { h.step(); hits += count(h, Ev.Hit); h.eventCount = 0; }
  const spent = l0 - h.feverLeft;
  check('fever (v1.5.0): a hit spends at most FEVER_IDLE (0.5 s) + the time to the next hit, not the ride home', hits >= 1 && spent > 0.3 && spent <= 0.5 * hits + 2 * PHYS_DT, `hits=${hits} spent=${spent.toFixed(3)}`);
}
{
  // extension: +0.5 s per block while the combo runs; never past 12 s
  const g = fresh(); trigger(g);
  I(g).destroy(0, 5);
  check('fever: combo continues → +0.5 s', Math.abs(g.feverLeft - (FEVER_BASE + FEVER_EXTEND)) < 1e-9);
  for (let i = 6; i < 20; i++) I(g).destroy(Math.floor(i / COLS), i % COLS);
  check('fever: clock never exceeds 12 s', g.feverLeft <= FEVER_MAX + 1e-9 && Math.abs(g.feverLeft - FEVER_MAX) < 1e-9, g.feverLeft.toFixed(3));
  // break the combo, then a lone block (combo 1) → no extension
  for (let i = 0; i < 120; i++) I(g).tick(PHYS_DT);
  const before = g.feverLeft;
  put(g, 6, 0, BlockType.Normal);
  I(g).destroy(6, 0);
  check('fever: a fresh combo (1) does not extend', g.combo === 1 && Math.abs(g.feverLeft - before) < 1e-9);
  hitFor(g, FEVER_MAX);
  check('fever: max 12 s from its start', !g.fever && g.feverAge <= FEVER_MAX + 1e-6);
}
{
  // once per combo chain: after it ends, a still-running combo ≥ 5 doesn't instantly re-trigger
  const g = fresh(); trigger(g);
  g.feverLeft = PHYS_DT / 2;
  I(g).advanceFever(PHYS_DT);
  check('fever: ended by the clock', !g.fever);
  put(g, 6, 0, BlockType.Normal);
  g.comboTimer = 1;
  I(g).destroy(6, 0);
  check('fever: combo 6 after the end does not restart it (one fever per combo chain)', !g.fever && g.combo === 6);
  const d = (() => { const h = fresh(); trigger(h); return h.fevers; })();
  check('fever: count per run', d === 1);
}
{
  // points: combo 0 inside fever still doubles
  const g = fresh(); trigger(g);
  for (let i = 0; i < 120; i++) I(g).tick(PHYS_DT);
  put(g, 6, 2, BlockType.Normal, 3);
  g.eventCount = 0;
  I(g).destroy(6, 2);
  check('fever: lone block after a combo break scores ×2', lastV(g, Ev.Destroy) === 3 * POINTS_PER_HP * 1 * 2);
}

// ───────────── A5: hp curve ─────────────
{
  const row = new Int8Array(COLS), hp = new Uint8Array(COLS);
  let max10 = 0, over = 0, sum = 0, n = 0;
  for (let lv = 1; lv <= 40; lv++) {
    for (let r = 3; r < 300; r++) {
      generateRow(`hp${lv}`, r, lv, row, hp);
      for (let c = 0; c < COLS; c++) if (row[c] === BlockType.Normal || row[c] === BlockType.Tough) {
        if (lv <= 10) max10 = Math.max(max10, hp[c]!);
        if (hp[c]! > hpCap(lv)) over++;
        if (lv === 8) { sum += hp[c]!; n++; }
      }
    }
  }
  check('hp: no NORMAL/TOUGH block above 12 up to LV10', max10 === HP_MAX, String(max10));
  check('hp (v1.5.0): from LV11 the cap rises +6 per level, never exceeded', over === 0 && hpCap(10) === 12 && hpCap(11) === 18 && hpCap(14) === 36);
  check('hp: LV8 average well below the v1.3 curve (mean < 10, was ≈ 14)', sum / n < 10, (sum / n).toFixed(2));
  check('hp: slope 2.4 from LV3, LV1–2 still hp1', levelParams(2).hpTiers === 1 && Math.abs(levelParams(8).hpTiers - (1 + 6 * 2.4)) < 1e-9);
  let ok = true;
  for (let k = 0; k < WELCOME_ROWS.length; k++) { generateRow(WELCOME_SEED, k, 1, row, hp); ok &&= [...row].join() === WELCOME_ROWS[k]!.join() && [...hp].every((h) => h === 1 || h === 0); }
  check('hp: welcome board unchanged (hp1)', ok);
}

// ───────────── C: BOSS CORE ─────────────
check('boss: round + hp scale (8, 10 … ≤ 20)', bossRound(9) === 0 && bossRound(10) === 1 && bossRound(29) === 2 &&
  bossHp(1) === 8 && bossHp(2) === 10 && bossHp(5) === 16 && bossHp(7) === 20 && bossHp(30) === 20);
{
  const a = new Int8Array(COLS), ah = new Uint8Array(COLS), b = new Int8Array(COLS), bh = new Uint8Array(COLS);
  generateBossRow('seed', 40, 10, a, ah); generateBossRow('seed', 40, 10, b, bh);
  const same = a.join() === b.join() && ah.join() === bh.join();
  check('boss: boss row deterministic for (seed, row, level)', same);
  check('boss: row has the 2×2 core top half at cols 2–3 with core hp', a[BOSS_COL] === BlockType.Core && a[BOSS_COL + 1] === BlockType.Core && ah[BOSS_COL] === 8);
  check('boss: one prism + guards next to the core', [...a].filter((x) => x === BlockType.Prism).length === 1 &&
    a[BOSS_COL - 1] !== -1 && a[BOSS_COL + 2] !== -1);
  generateBossRow('seed', 40, 20, b, bh);
  check('boss: from round 2 a SHIELD guards the core', b[BOSS_COL - 1] === BlockType.Shield || b[BOSS_COL + 2] === BlockType.Shield);
  // normal rows never contain a core, at any level
  const row = new Int8Array(COLS), hp = new Uint8Array(COLS);
  let core = 0;
  for (let lv = 1; lv <= 40; lv++) for (let r = 0; r < 200; r++) { generateRow(`c${lv}`, r, lv, row, hp); for (let c = 0; c < COLS; c++) if (row[c] === BlockType.Core) core++; }
  check('boss: generateRow never emits a CORE', core === 0);
}

/** run until the level hits `lv` by clearing rows directly (deterministic, no physics) */
function levelTo(g: Game, lv: number): void {
  // rowsCleared → level: each cleared row counts; put a lone block in row 8 and destroy it
  g.phase = Phase.Flying;
  while (g.level < lv) {
    put(g, 8, 6, BlockType.Normal);
    I(g).destroy(8, 6);
  }
  g.pressure = 1; // the next turn end drops the board (→ the queued boss row spawns)
}
/** rows spawned at LV10 may carry random shields/bombs/mirrors: strip them so a test controls the combos */
function plain(g: Game): void {
  for (const b of g.grid) if (b.alive && b.type !== BlockType.Core) { b.type = BlockType.Normal; b.hp = b.maxHp = 50; }
}
{
  const g = fresh(1);
  levelTo(g, 9);
  check('boss: never queued below LV10', !g.bossPending && !g.bossActive);
  g.eventCount = 0;
  levelTo(g, 10);
  check('boss: LV10 queues a boss row (shown in the next-row preview)', g.bossPending && g.nextRow[BOSS_COL] === BlockType.Core && g.nextRow[BOSS_COL + 1] === BlockType.Core);
  put(g, 4, 0, BlockType.Normal, 50); // keep the board non-empty
  I(g).endTurn();
  check('boss: spawns on the next descend as a 2×2 core', g.bossActive && !g.bossPending && g.bossRow === 0 &&
    [0, 1].every((r) => [0, 1].every((dc) => g.cell(r, BOSS_COL + dc).alive && g.cell(r, BOSS_COL + dc).type === BlockType.Core)) && count(g, Ev.BossSpawn) === 1);
  plain(g);
  check('boss: core hp 8 at round 1', g.bossHp === 8 && g.bossMaxHp === 8 && g.cell(1, BOSS_COL).hp === 8);
  // forced descend every turn while the core lives (even after a destroying turn)
  g.phase = Phase.Flying;
  g.pressure = 3;
  put(g, 5, 5, BlockType.Normal); I(g).destroy(5, 5);
  const top = g.bossRow;
  g.eventCount = 0;
  I(g).endTurn();
  check('boss: a live core forces a 1-row drop every turn', g.bossRow === top + 1 && count(g, Ev.Descend) === 1);
  // damage: hits on any of the 4 cells share the hp
  plain(g);
  g.phase = Phase.Flying;
  g.eventCount = 0;
  const r = g.bossRow;
  I(g).damage(r, BOSS_COL, 3, 0, 0);
  I(g).damage(r + 1, BOSS_COL + 1, 2, 0, 0);
  check('boss: shared hp across the 4 cells (8 − 3 − 2 = 3), BossHit events', g.bossHp === 3 && g.cell(r, BOSS_COL + 1).hp === 3 && count(g, Ev.BossHit) === 2, `hp=${g.bossHp} hits=${count(g, Ev.BossHit)} prot=${g.coreProtected()} row=${r}`);
  // reward + wave
  put(g, r - 1, BOSS_COL, BlockType.Normal, 1);
  put(g, r + 2, BOSS_COL + 2, BlockType.Normal, 2);
  put(g, r, BOSS_COL - 1, BlockType.Normal, 1);
  const score0 = g.score, shards0 = g.bossShards, destroyed0 = g.destroyed;
  g.eventCount = 0;
  I(g).damage(r, BOSS_COL + 1, 5, 0, 0);
  check('boss: core breaks → +500×level, +15 shards, BossDown', !g.bossActive && g.bossesDowned === 1 && g.bossShards - shards0 === BOSS_SHARDS &&
    count(g, Ev.BossDown) === 1 && lastV(g, Ev.BossDown) === BOSS_POINTS * g.level && g.score - score0 >= BOSS_POINTS * g.level);
  check('boss: all four core cells gone', [0, 1].every((dr) => [0, 1].every((dc) => !g.cell(r + dr, BOSS_COL + dc).alive)));
  check('boss: prism wave = 1 damage to every block around the core', !g.cell(r - 1, BOSS_COL).alive && !g.cell(r, BOSS_COL - 1).alive &&
    g.cell(r + 2, BOSS_COL + 2).alive && g.cell(r + 2, BOSS_COL + 2).hp === 1 && g.destroyed - destroyed0 >= 3);
  g.eventCount = 0;
  g.phase = Phase.Flying;
  g.pressure = 3;
  put(g, 7, 0, BlockType.Normal); I(g).destroy(7, 0);
  put(g, 7, 1, BlockType.Normal);
  const before = g.rowsSpawned;
  I(g).endTurn();
  check('boss: after the core falls, the pressure clock is back (no forced drop)', g.rowsSpawned === before);
}
{
  // shield + bomb combos
  const g = fresh(1);
  levelTo(g, 10);
  put(g, 4, 0, BlockType.Normal, 50);
  I(g).endTurn();
  plain(g);
  const r = g.bossRow;
  put(g, r + 2, BOSS_COL + 2, BlockType.Shield);
  g.phase = Phase.Flying;
  I(g).damage(r + 1, BOSS_COL, 99, 0, 0);
  check('boss: a SHIELD next to any core cell protects the whole core (hp stored at 0)', g.bossActive && g.bossHp === 0);
  I(g).damage(r + 2, BOSS_COL + 2, 2, 0, 0);
  check('boss: the shield break wave finishes a 0-hp core', !g.bossActive && g.bossesDowned === 1);
  const h = fresh(1);
  levelTo(h, 10);
  put(h, 4, 0, BlockType.Normal, 50);
  I(h).endTurn();
  plain(h);
  const hr = h.bossRow;
  put(h, hr + 2, BOSS_COL, BlockType.Bomb);
  h.phase = Phase.Flying;
  const hp0 = h.bossHp;
  I(h).damage(hr + 2, BOSS_COL, 1, 0, 0);
  check('boss: a bomb blast deals 2 per adjacent core cell (no instant kill)', h.bossActive && h.bossHp === hp0 - 4, `${hp0} → ${h.bossHp}`);
}
{
  // determinism of whole runs that reach a boss (bot, fixed shots)
  const run = (seed: string): string => {
    const g = new Game({ startBalls: 4, damageTiers: 4, comboWindowBonus: 0.24, specialBonus: 0.075, revives: 0 });
    g.reset(seed);
    let a = 0.3, turns = 0, spawns = 0;
    while (g.phase !== Phase.Over && turns < 300) {
      a = (a * 9301 + 49297) % 233280;
      const ang = -Math.PI * (0.15 + 0.7 * (a / 233280));
      if (!g.fire(Math.cos(ang), Math.sin(ang))) { g.step(); continue; }
      turns++;
      while (g.phase === Phase.Flying) { g.step(); for (let i = 0; i < g.eventCount; i++) if (g.events[i]!.type === Ev.BossSpawn) spawns++; g.eventCount = 0; }
      while (g.descendT > 0) g.step();
      g.eventCount = 0;
    }
    return `${g.score}/${g.level}/${spawns}/${g.bossesDowned}/${g.rowsSpawned}`;
  };
  const a = run('boss-det-3'), b = run('boss-det-3');
  check('boss: same seed + shots → identical run (incl. a boss spawn)', a === b && Number(a.split('/')[2]) >= 1, `${a} vs ${b}`);
}
{
  // revive that wipes the core removes it without reward
  const g = fresh(1);
  levelTo(g, 10);
  put(g, 3, 0, BlockType.Normal, 50);
  I(g).endTurn();
  for (let i = 0; i < SAFE_ROWS - 2; i++) { g.phase = Phase.Flying; I(g).endTurn(); if (g.phase === Phase.Over) break; }
  g.revivesLeft = 1;
  g.phase = Phase.Over;
  const ok = g.revive();
  check('boss: a revive wipe that takes the core clears it (no reward)', ok && !g.bossActive && g.bossesDowned === 0 && !g.grid.some((b) => b.alive && b.type === BlockType.Core));
}
check('boss: BOSS_EVERY = 10 and the core sits on the board centre pair', BOSS_EVERY === 10 && BOSS_COL === 2 && (BOSS_COL + 1) * CELL === 300 && BOARD_Y > 0);

// ───────────── B: ball skins ─────────────
{
  const zero: SkinStats = { totalDestroyed: 0, prismSplits: 0, labPurchases: 0, dailyPlays: 0 };
  check('skins: six skins, orb free', SKIN_RULES.length === 6 && SKIN_RULES.map((r) => r.id).join() === 'orb,comet,star,shard,orbit,gold' && isSkinUnlocked('orb', zero, []));
  check('skins: comet at 300 destroyed', !isSkinUnlocked('comet', { ...zero, totalDestroyed: 299 }, []) && isSkinUnlocked('comet', { ...zero, totalDestroyed: 300 }, []));
  check('skins: star at 100 prism splits', !isSkinUnlocked('star', { ...zero, prismSplits: 99 }, []) && isSkinUnlocked('star', { ...zero, prismSplits: 100 }, []));
  check('skins: shard at 6 Lab upgrades', !isSkinUnlocked('shard', { ...zero, labPurchases: 5 }, []) && isSkinUnlocked('shard', { ...zero, labPurchases: 6 }, []));
  check('skins: orbit at 10 dailies', !isSkinUnlocked('orbit', { ...zero, dailyPlays: 9 }, []) && isSkinUnlocked('orbit', { ...zero, dailyPlays: 10 }, []));
  check('skins: gold only by purchase', !isSkinUnlocked('gold', { totalDestroyed: 1e9, prismSplits: 1e9, labPurchases: 99, dailyPlays: 999 }, []) && isSkinUnlocked('gold', zero, ['gold']));
  check('skins: progress clamps to the goal', skinProgress('comet', { ...zero, totalDestroyed: 120 }).value === 120 && skinProgress('comet', { ...zero, totalDestroyed: 999 }).value === 300 &&
    skinProgress('comet', zero).goal === 300);
  check('skins: buy gold 400 → shards − 400, owned', JSON.stringify(buySkin('gold', 450, [])) === JSON.stringify({ shards: 50, owned: ['gold'] }));
  check('skins: cannot buy without 400 shards / twice / a non-shop skin', buySkin('gold', 399, []) === null && buySkin('gold', 9999, ['gold']) === null && buySkin('comet', 9999, []) === null);
}

// ───────────── save v5 ─────────────
{
  check('save v5: version 5', SAVE_VERSION === 5 && defaultSave().v === 5 && defaultSave().settings.ballSkin === 'orb' && defaultSave().skins.length === 0);
  const v4 = { v: 4, best: 1234, plays: 9, tips: ['fever'], settings: { theme: 'ice', haptics: 1 }, records: { prisms: 7 } };
  const m = migrate(v4);
  check('save v5: v4 → v5 keeps fields, adds orb + empty purchases', m.v === 5 && m.best === 1234 && m.tips.join() === 'fever' && m.settings.theme === 'ice' &&
    m.settings.ballSkin === 'orb' && m.skins.length === 0 && m.records.splits === 7); // splits seeded from prisms
  check('save v5: v3 / v2 / v1 still load', migrate({ v: 3, best: 5, tutorialDone: true }).best === 5 && migrate({ v: 2, shards: 300, plays: 1 }).shards === 300 &&
    migrate({ best: 4170, plays: 2, settings: { music: false } }).settings.music === false);
  check('save v5: unknown skin / junk purchases dropped', migrate({ settings: { ballSkin: 'laser' }, skins: ['gold', 'evil', 5, 'gold'] }).settings.ballSkin === 'orb' &&
    migrate({ skins: ['gold', 'evil', 5, 'gold'] }).skins.join() === 'gold');
  check('save v5: selected skin + splits survive a round trip', (() => {
    const s = defaultSave(); s.settings.ballSkin = 'comet'; s.skins = ['gold']; s.records.splits = 42;
    const r = migrate(JSON.parse(JSON.stringify(s)));
    return JSON.stringify(r) === JSON.stringify(s);
  })());
  const a = defaultSave(); a.skins = ['gold']; a.records.splits = 30;
  const b = defaultSave(); b.records.splits = 80;
  const mg = mergeProgress(a, b);
  check('save v5: cloud merge keeps purchased skins + the higher split count', mg.skins.join() === 'gold' && mg.records.splits === 80);
}

// ───────────── 5C: aim hint retirement is a saved one-time tip ─────────────
{
  check('5C aim hint: "aim" survives migration (v4/v5), junk still dropped', migrate({ v: 4, tips: ['aim', 'fever', 'nope'] }).tips.join() === 'fever,aim');
  const s5 = defaultSave();
  check('5C aim hint: retired once (takeTip true, then false)', takeTip(s5, 'aim') && !takeTip(s5, 'aim') && s5.tips.join() === 'aim');
  const a5 = defaultSave(); a5.tips = ['aim'];
  check('5C aim hint: cloud merge keeps it retired', mergeProgress(defaultSave(), a5).tips.includes('aim'));
}

// ───────────── privacy: the skin choice never leaves the device ─────────────
await (async () => {
  let sent: unknown = null;
  const fake = { from: () => ({ update: (row: unknown) => { sent = row; return { eq: async () => ({ error: null }) }; } }) };
  const d = defaultSave(); d.settings.ballSkin = 'orbit'; d.skins = []; d.best = 10;
  await new SupabaseCloud(fake as never).pushProgress('u1', d);
  const json = JSON.stringify(sent);
  check('privacy: cloud push carries no ballSkin / selected skin (device-only setting)', !!sent && !/ballSkin/.test(json) && !/orbit/.test(json), json.slice(0, 120));
  const local = defaultSave(); local.settings.ballSkin = 'star';
  const server = defaultSave(); server.settings.ballSkin = 'gold';
  check('privacy: a cloud merge keeps the device\'s own skin choice', mergeProgress(server, local).settings.ballSkin === 'star');
})();

console.log(`\n${passed} stage-5B checks passed`);
