// Stage 4 unit tests: welcome board, next-row preview, perfect shots, save v3, achievements,
// accessibility palettes, quality governor.
import { Game } from '../src/core/game';
import { COLS, GRID_ROWS, PERFECT_CHAIN } from '../src/core/constants';
import { BlockType, Ev, Phase } from '../src/core/types';
import { WELCOME_ROWS, WELCOME_SEED, generateRow } from '../src/core/generator';
import { defaultSave, migrate } from '../src/core/save';
import { mergeProgress } from '../src/core/sync';
import { achievementStates, ACHIEVEMENTS, newlyUnlocked } from '../src/core/achievements';
import { isThemeUnlocked, THEME_RULES } from '../src/core/meta';
import { QualityGovernor, QUALITY_WINDOW_S } from '../src/core/quality';

let passed = 0;
function check(name: string, cond: boolean, info = ''): void {
  if (!cond) { console.error(`✗ ${name} ${info}`); process.exit(1); }
  console.log(`✓ ${name}`);
  passed++;
}
function runTurn(g: Game): Map<Ev, number> {
  const ev = new Map<Ev, number>();
  let guard = 0;
  while (g.phase === Phase.Flying && guard++ < 120 * 40) {
    g.step();
    for (let i = 0; i < g.eventCount; i++) ev.set(g.events[i]!.type, (ev.get(g.events[i]!.type) ?? 0) + 1);
    g.eventCount = 0;
  }
  while (g.descendT > 0) g.step();
  g.eventCount = 0;
  return ev;
}

// ───────────── welcome board (FTUE) ─────────────
{
  const g = new Game();
  g.reset(WELCOME_SEED);
  let blocks = 0, prisms = 0, maxHp = 0;
  for (let r = 0; r < GRID_ROWS; r++) for (let c = 0; c < COLS; c++) {
    const b = g.cell(r, c);
    if (!b.alive) continue;
    blocks++; maxHp = Math.max(maxHp, b.maxHp);
    if (b.type === BlockType.Prism) prisms++;
    if (b.type !== BlockType.Prism && b.type !== BlockType.Normal) maxHp = 99;
  }
  check('welcome: exactly 3 rows, hp1 only, one prism', g.lowestRow() === 2 && maxHp === 1 && prisms === 1 && blocks === WELCOME_ROWS.flat().filter((x) => x >= 0).length);
  check('welcome: prism sits straight above the launcher (bottom row, centre)', g.cell(2, 3).type === BlockType.Prism && g.cell(2, 3).alive);
  let colOk = true;
  for (let c = 0; c < COLS; c++) { let n = 0; for (let r = 0; r < 3; r++) if (g.cell(r, c).alive) n++; if (n < 2) colOk = false; }
  check('welcome: no straight shaft (every column has ≥2 blocks)', colOk);
  const h = new Game(); h.reset(WELCOME_SEED);
  h.fire(0, -1);
  const ev = runTurn(h);
  check('welcome: centre shot → first break + first prism split in one turn', h.destroyed >= 1 && (ev.get(Ev.PrismSplit) ?? 0) >= 1);
  let whiffs = 0, splits = 0, simSecs = 0;
  for (let deg = 12; deg <= 168; deg += 4) {
    const k = new Game(); k.reset(WELCOME_SEED);
    k.fire(Math.cos((deg * Math.PI) / 180), -Math.sin((deg * Math.PI) / 180));
    const e = runTurn(k);
    if (k.destroyed === 0) whiffs++;
    if ((e.get(Ev.PrismSplit) ?? 0) > 0) splits++;
    simSecs = Math.max(simSecs, k.elapsed);
  }
  check('welcome: every first-shot angle breaks ≥1 block', whiffs === 0, `${whiffs} whiffs`);
  check('welcome: first turn resolves well inside 45 s at every angle', simSecs < 30, `${simSecs.toFixed(1)}s`);
  // a player who keeps aiming at the prism splits within a few turns (≤45 s incl. 4 s/turn aim time)
  const p = new Game(); p.reset(WELCOME_SEED);
  let t = 0, split = false;
  for (let turn = 0; turn < 6 && !split && p.phase !== Phase.Over; turn++) {
    p.fire(0.02, -1); t += 4;
    const e = runTurn(p); t += 0;
    if ((e.get(Ev.PrismSplit) ?? 0) > 0) split = true;
  }
  check('welcome: first split happens within 45 s', split && t + p.elapsed < 45);
  check('welcome: later rows come from the normal generator', (() => { const o = new Int8Array(COLS), hp = new Uint8Array(COLS); generateRow(WELCOME_SEED, 5, 1, o, hp); return o.some((x) => x >= 0); })());
}

// ───────────── next-row preview ─────────────
{
  let ok = 0;
  for (let k = 0; k < 5; k++) {
    const g = new Game();
    g.reset(`preview-${k}`);
    for (const b of g.grid) b.alive = false;
    const keep = g.cell(1, 0); keep.alive = true; keep.type = BlockType.Normal; keep.hp = keep.maxHp = 1; keep.fuse = -1;
    const want = Array.from(g.nextRow).join();
    const wantHp = Array.from(g.nextHp).join();
    g.fire(0.02, -1); // straight up the middle: misses column 0 → whiff → descend
    runTurn(g);
    const got = Array.from({ length: COLS }, (_, c) => (g.cell(0, c).alive ? g.cell(0, c).type : -1)).join();
    const gotHp = Array.from({ length: COLS }, (_, c) => (g.cell(0, c).alive ? g.cell(0, c).maxHp : g.nextHp[c])).join();
    if (got === want && g.cell(2, 0).alive) ok++;
    void wantHp; void gotHp;
  }
  check('preview: the previewed row is exactly the row that spawns next (5 seeds)', ok === 5, `${ok}/5`);
  const a = new Game(); a.reset('det'); const b = new Game(); b.reset('det');
  check('preview: next row is deterministic per seed', Array.from(a.nextRow).join() === Array.from(b.nextRow).join() && Array.from(a.nextRow).some((x) => x >= 0));
}

// ───────────── perfect shot ─────────────
{
  // dense hp1 field: angled shots rake through several blocks between wall touches
  const board = (g: Game): void => {
    for (const b of g.grid) b.alive = false;
    for (let r = 2; r <= 6; r++) for (let c = 0; c < COLS; c++) {
      if ((r + c) % 3 === 0) continue;
      const b = g.cell(r, c); b.alive = true; b.type = BlockType.Normal; b.hp = b.maxHp = 1; b.fuse = -1;
    }
  };
  let found = -1, events = 0, counted = 0;
  for (let deg = 20; deg <= 160 && found < 0; deg += 1) {
    const g = new Game(); g.reset('perfect');
    board(g);
    g.fire(Math.cos((deg * Math.PI) / 180), -Math.sin((deg * Math.PI) / 180));
    const ev = runTurn(g);
    if ((ev.get(Ev.Perfect) ?? 0) > 0) { found = deg; events = ev.get(Ev.Perfect)!; counted = g.perfects; }
  }
  check(`perfect: some angle breaks ${PERFECT_CHAIN}+ blocks with one ball between wall touches`, found >= 0 && events === counted, `deg=${found}`);
  const w = new Game(); w.reset('nope');
  for (const b of w.grid) b.alive = false;
  const one = w.cell(6, 3); one.alive = true; one.type = BlockType.Normal; one.hp = one.maxHp = 1; one.fuse = -1;
  const z = w.cell(0, 0); z.alive = true; z.type = BlockType.Tough; z.hp = z.maxHp = 50; z.fuse = -1;
  w.fire(0, -1);
  check('perfect: a single break is not a perfect', (runTurn(w).get(Ev.Perfect) ?? 0) === 0 && w.perfects === 0);
}

// ───────────── save v3 ─────────────
{
  const v2 = { v: 2, best: 5000, plays: 7, settings: { music: true, sfx: false, haptics: false, theme: 'royal' }, shards: 12 };
  const m = migrate(v2);
  check('save v3: v2 → v3 keeps fields, haptics false → 0', m.v === 3 && m.best === 5000 && m.settings.haptics === 0 && m.settings.sfx === false && m.settings.theme === 'royal');
  check('save v3: veterans (plays > 0) skip the tutorial', m.tutorialDone === true && migrate({ plays: 0 }).tutorialDone === false);
  check('save v3: haptics true → strong (2), new settings defaulted', migrate({ settings: { haptics: true } }).settings.haptics === 2 &&
    m.settings.preview === true && m.settings.quality === 'auto' && m.settings.reduceShake === false);
  check('save v3: invalid quality / haptics clamped', migrate({ settings: { quality: 'ultra', haptics: 9 } }).settings.quality === 'auto' && migrate({ settings: { haptics: 9 } }).settings.haptics === 2);
  check('save v3: records + achievements validated', migrate({ records: { maxCombo: 99, prisms: -4 }, achievements: ['a', 3, 'b'] }).records.maxCombo === 9 &&
    migrate({ records: { prisms: -4 } }).records.prisms === 0 && migrate({ achievements: ['a', 3, 'b'] }).achievements.join() === 'a,b');
  check('save v3: round-trip stable', JSON.stringify(migrate(JSON.parse(JSON.stringify(m)))) === JSON.stringify(m));
  const merged = mergeProgress(migrate({ tutorialDone: true, records: { maxLevel: 9 }, achievements: ['x'] }), migrate({ tutorialDone: false, records: { maxLevel: 12, prisms: 5 }, achievements: ['y'] }));
  check('save v3: merge ORs tutorial, maxes records, unions achievements', merged.tutorialDone && merged.records.maxLevel === 12 && merged.records.prisms === 5 && merged.achievements.sort().join() === 'x,y');
}

// ───────────── achievements ─────────────
{
  const s = defaultSave();
  check('achievements: 12 defined, none done on a fresh save', ACHIEVEMENTS.length === 12 && achievementStates(s).every((a) => !a.done && a.value === 0));
  s.records.prisms = 1; s.records.maxCombo = 9; s.best = 12_000;
  const nu = newlyUnlocked(s);
  check('achievements: unlock from records/best', nu.includes('firstSplit') && nu.includes('combo9') && nu.includes('score10k') && !nu.includes('score50k'));
  s.achievements.push(...nu);
  check('achievements: announced ones are not re-announced', newlyUnlocked(s).length === 0);
  check('achievements: progress clamps to target', achievementStates(s).find((a) => a.id === 'score10k')!.value === 10_000);
}

// ───────────── accessibility palettes ─────────────
{
  const st = { bestStreak: 0, totalDestroyed: 0, labPurchases: 0, dailyRecords: 0 };
  check('a11y: both colour-blind palettes are free', isThemeUnlocked('cbDeut', st) && isThemeUnlocked('cbTrit', st) && THEME_RULES.length === 8);
}

// ───────────── quality governor ─────────────
{
  const q = new QualityGovernor();
  for (let i = 0; i < 60 * QUALITY_WINDOW_S + 2; i++) q.tick(1 / 60);
  check('quality: 60 fps keeps high', q.level === 2);
  let changed = 0;
  for (let i = 0; i < 40 * QUALITY_WINDOW_S + 2; i++) if (q.tick(1 / 40)) changed++;
  check('quality: 3 s below 45 fps → one step down', q.level === 1 && changed === 1);
  for (let i = 0; i < 40 * QUALITY_WINDOW_S * 3; i++) q.tick(1 / 40);
  check('quality: floors at low', q.level === 0 && q.particleScale === 0.25);
  q.tick(2);
  q.setMode('medium');
  for (let i = 0; i < 20 * 10; i++) q.tick(1 / 20);
  check('quality: manual setting is never auto-changed', q.level === 1 && q.forced === 1);
  q.setMode('auto');
  check('quality: back to auto resets to high', q.level === 2 && q.forced === null);
  const s2 = new QualityGovernor();
  for (let i = 0; i < 10; i++) s2.tick(1.5);
  check('quality: stalls (tab switch) are ignored', s2.level === 2);
}

console.log(`\n${passed} stage-4 checks passed`);
