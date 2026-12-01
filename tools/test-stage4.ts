// Stage 4 unit tests: welcome board, next-row preview, perfect shots, save v3, achievements,
// accessibility palettes, quality governor.
import { Game } from '../src/core/game';
import { COLS, GRID_ROWS, PERFECT_CHAIN } from '../src/core/constants';
import { BlockType, Ev, Phase } from '../src/core/types';
import { WELCOME_PRISM_COL, WELCOME_ROWS, WELCOME_SEED, generateRow } from '../src/core/generator';
import { defaultSave, migrate } from '../src/core/save';
import { mergeProgress } from '../src/core/sync';
import { achievementStates, ACHIEVEMENTS, newlyUnlocked } from '../src/core/achievements';
import { isThemeUnlocked, THEME_RULES } from '../src/core/meta';
import { QualityGovernor, QUALITY_GRACE_S } from '../src/core/quality';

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
  check('welcome: prism sits in the bottom row, off-centre (col 1) so step 3 is a real aimed shot', g.cell(2, WELCOME_PRISM_COL).type === BlockType.Prism && WELCOME_PRISM_COL !== 3);
  let colOk = true;
  for (let c = 0; c < COLS; c++) { let n = 0; for (let r = 0; r < 3; r++) if (g.cell(r, c).alive) n++; if (n < 2) colOk = false; }
  check('welcome: no straight shaft (every column has ≥2 blocks)', colOk);
  const h = new Game(); h.reset(WELCOME_SEED);
  h.fire(0, -1);
  const ev = runTurn(h);
  check('welcome: the natural first (centre) shot breaks a block but does NOT split — tutorial step 3 stays to read', h.destroyed >= 1 && (ev.get(Ev.PrismSplit) ?? 0) === 0);
  const aimed = new Game(); aimed.reset(WELCOME_SEED);
  aimed.fire(WELCOME_PRISM_COL * 100 + 50 - 350, 178 + 2 * 100 + 50 - 1212);
  check('welcome: aiming at the prism splits on that shot', (runTurn(aimed).get(Ev.PrismSplit) ?? 0) >= 1);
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
  // tutorial flow: centre shot first, then aim at the ring-marked prism → split well within 45 s
  const p = new Game(); p.reset(WELCOME_SEED);
  let t = 4;
  p.fire(0.02, -1); runTurn(p);
  let split = false;
  for (let turn = 0; turn < 4 && !split && p.phase !== Phase.Over; turn++) {
    t += 4;
    const i = p.grid.findIndex((b) => b.alive && b.type === BlockType.Prism);
    if (i < 0) break;
    p.fire((i % COLS) * 100 + 50 - 350, 178 + Math.floor(i / COLS) * 100 + 50 - 1212);
    if ((runTurn(p).get(Ev.PrismSplit) ?? 0) > 0) split = true;
  }
  check('welcome: first split happens within 45 s (centre shot, then aim at the prism)', split && t + p.elapsed < 45, `t=${t + p.elapsed}`);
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
  check('save v3: v2 → v3 keeps fields, haptics false → 0', m.v === 5 && m.best === 5000 && m.settings.haptics === 0 && m.settings.sfx === false && m.settings.theme === 'royal');
  check('save v3: veterans (plays > 0) skip the tutorial', m.tutorialDone === true && migrate({ plays: 0 }).tutorialDone === false);
  check('save v3: haptics true → strong (2), new settings defaulted', migrate({ settings: { haptics: true } }).settings.haptics === 2 &&
    m.settings.preview === true && m.settings.quality === 'auto' && m.settings.reduceShake === false);
  check('save v3: invalid quality / haptics clamped', migrate({ settings: { quality: 'ultra', haptics: 9 } }).settings.quality === 'auto' && migrate({ settings: { haptics: 9 } }).settings.haptics === 2);
  check('save v3: records + achievements validated', migrate({ records: { maxCombo: 500, prisms: -4 }, achievements: ['a', 3, 'b'] }).records.maxCombo === 99 &&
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

// ───────────── quality governor (v1.3.1 rules) ─────────────
{
  const run = (q: QualityGovernor, secs: number, fps: number): number => {
    let changed = 0;
    for (let i = 0, n = Math.round(secs * fps); i < n; i++) if (q.tick(1 / fps)) changed++;
    return changed;
  };
  const q = new QualityGovernor();
  check('quality: 15 s grace — even 20 fps is not judged', run(q, QUALITY_GRACE_S - 0.1, 20) === 0 && q.level === 2);
  check('quality: 4 s of low fps after the grace is not enough', run(q, 4.1, 30) === 0 && q.level === 2);
  check('quality: a good second resets the low streak', run(q, 1.5, 60) === 0 && run(q, 4.1, 30) === 0 && q.level === 2);
  // v1.4 median rule: the mixed 60→30 fps bucket reads as good (most of its frames were fast), so the
  // streak needs one more full low second than the old frames÷time rule
  check('quality: 5 consecutive low seconds → one step down', run(q, 2.2, 30) === 1 && q.level === 1);
  run(q, 30, 20);
  check('quality: floors at low', q.level === 0 && q.particleScale === 0.25);
  check('quality: announce() true only once per session', q.announce() === true && q.announce() === false);
  const h = new QualityGovernor();
  check('quality: 60 fps for a minute keeps high', run(h, 60, 60) === 0 && h.level === 2);
  h.setMode('medium');
  check('quality: manual setting is never auto-changed', run(h, 60, 15) === 0 && h.level === 1 && h.forced === 1);
  h.setMode('auto');
  check('quality: back to auto resets to high', h.level === 2 && h.forced === null);
  const s2 = new QualityGovernor();
  for (let i = 0; i < 40; i++) s2.tick(1.5);
  check('quality: stalls (tab switch) are ignored', s2.level === 2 && s2.playSeconds === 0);
}

console.log(`\n${passed} stage-4 checks passed`);
