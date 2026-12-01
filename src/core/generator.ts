import { BOSS_COL, BOSS_EVERY, BOSS_HP_BASE, BOSS_HP_MAX, BOSS_HP_STEP, COLS, HP_CAP_FROM, HP_CAP_STEP, HP_MAX, MIRROR_LEVEL, SHIELD_LEVEL, START_ROWS } from './constants';
import { hashString, mulberry32 } from './rng';
import { BLOCK_HP, BlockType } from './types';

export interface LevelParams {
  /** per-cell spawn probability */
  density: number;
  tough: number;
  bomb: number;
  split: number;
  prism: number;
  /** turns a player may keep hitting before the board is forced down anyway */
  pressure: number;
  /** hp multiplier range: each block's hp = baseHp × (1 + floor(rng × hpTiers)) */
  hpTiers: number;
  /** stage 5: chance a row carries its single MIRROR (0 before MIRROR_LEVEL) */
  mirror: number;
  /** stage 5: chance a row carries its single SHIELD (0 before SHIELD_LEVEL) */
  shield: number;
}

/**
 * Difficulty curve. Tuned with tools/sim (bot play) so a decent player lasts ~2–3 minutes:
 * density and TOUGH share climb steadily, specials are sprinkled so every row has something to aim for.
 */
/**
 * hp multiplier growth per level from LV3. v1.4.0: 2.8 → 1.6 and every NORMAL/TOUGH block is capped
 * at HP_MAX (12) — LV8 boards used to show 20–36 hp blocks (tuned with `npm run sim`, see README).
 */
export const HP_TIER_SLOPE = 2.4;
/** opening rows (the pre-filled board) are 5–6 of 7 cells (71–86%) so the first shot can't whiff */
export const OPENING_MIN = 5;
/** stage 5 gimmick rates at their first level (tuned with `npm run sim`) */
export const MIRROR_BASE = 0.16;
export const SHIELD_BASE = 0.14;
/** filler rows (density floor) use row numbers far above anything a run reaches */
export const FILL_ROW_BASE = 1 << 20;

/** NORMAL/TOUGH hp cap for a level: 12 up to LV10, then +HP_CAP_STEP per level (max 255) */
export function hpCap(level: number): number {
  return Math.min(255, level <= HP_CAP_FROM ? HP_MAX : HP_MAX + HP_CAP_STEP * (level - HP_CAP_FROM));
}

export function levelParams(level: number): LevelParams {
  const L = Math.max(1, level) - 1;
  return {
    density: Math.min(0.45 + 0.05 * L, 0.86),
    // v1.1.1: LV1–2 are hp1-only (no TOUGH, no hp tiers) so early shots always break something
    tough: level < 3 ? 0 : Math.min(0.1 + 0.07 * (L - 1), 0.55),
    bomb: Math.min(0.06 + 0.008 * L, 0.11),
    split: Math.max(0.45 - 0.035 * L, 0.18), // chance a row carries its single SPLIT block
    prism: Math.min(0.06 + 0.01 * L, 0.14),
    pressure: Math.max(1, 3 - L),
    hpTiers: level < 3 ? 1 : 1 + (L - 1) * HP_TIER_SLOPE,
    mirror: level < MIRROR_LEVEL ? 0 : Math.min(MIRROR_BASE + 0.02 * (level - MIRROR_LEVEL), 0.3),
    shield: level < SHIELD_LEVEL ? 0 : Math.min(SHIELD_BASE + 0.02 * (level - SHIELD_LEVEL), 0.26),
  };
}

/**
 * FTUE "welcome board": the very first run uses this fixed seed. Opening rows are hand-made:
 * hp1 only, one PRISM in the bottom row, no straight shaft in any column — so the first shot
 * always breaks something, and aiming at the prism always splits.
 * Rows are listed in spawn order (row 0 ends up at the bottom of the opening stack).
 */
export const WELCOME_SEED = 'welcome';
const P = BlockType.Prism, N = BlockType.Normal, _ = -1;
// v1.3.1: the prism moved off-centre (col 1). With it straight above the launcher the very first
// shot split it and the tutorial's prism step closed before it could be read; now step 3 is a
// deliberate aimed shot at the ring-marked prism. Every column still holds ≥ 2 blocks.
export const WELCOME_PRISM_COL = 1;
export const WELCOME_ROWS: readonly (readonly number[])[] = [
  [N, P, _, N, _, N, N],
  [N, _, N, N, N, _, N],
  [_, N, N, _, N, N, _],
];

/** Bitmask of empty columns for opening row k (deterministic; avoids row k-1's gaps). */
export function openingGaps(seed: string, k: number): number {
  const avoid = k > 0 ? openingGaps(seed, k - 1) : 0;
  const rng = mulberry32(hashString(`open:${seed}:${k}`));
  const n = COLS - OPENING_MIN - (rng() < 0.5 ? 1 : 0); // 1 or 2 gaps
  let mask = 0, placed = 0, guard = 0;
  while (placed < n && guard++ < 100) {
    const c = Math.floor(rng() * COLS);
    if ((mask >> c) & 1 || (avoid >> c) & 1) continue;
    mask |= 1 << c;
    placed++;
  }
  return mask;
}

/**
 * Deterministic row pattern: the same (seed, rowNumber, level) always yields the same row,
 * which is what a daily challenge needs. Writes block types into `out` (length COLS), -1 = empty.
 */
export function generateRow(
  seed: string, rowNumber: number, level: number, out: Int8Array, hpOut: Uint8Array, specialBonus = 0,
): void {
  const rng = mulberry32(hashString(seed) ^ Math.imul(rowNumber + 1, 0x9e3779b1));
  const base = levelParams(level);
  // Lab "specialRate": more prisms/bombs/splits. Same seed + same bonus → same row (still deterministic).
  const p = specialBonus > 0
    ? { ...base, prism: base.prism + specialBonus, bomb: base.bomb + specialBonus * 0.6, split: Math.min(0.9, base.split + specialBonus * 2) }
    : base;
  let count = 0;
  if (seed === WELCOME_SEED && rowNumber < WELCOME_ROWS.length) {
    const w = WELCOME_ROWS[rowNumber]!;
    for (let c = 0; c < COLS; c++) { out[c] = w[c]!; hpOut[c] = 1; }
    return;
  }
  if (rowNumber < START_ROWS) {
    // dense opening: 5–6 blocks; the 1–2 gaps never line up with the previous opening row's gaps,
    // so there is no straight shaft for the very first shot to slip through
    const gaps = openingGaps(seed, rowNumber);
    for (let c = 0; c < COLS; c++) {
      if ((gaps >> c) & 1) out[c] = -1;
      else { out[c] = BlockType.Normal; count++; }
    }
  } else {
    for (let c = 0; c < COLS; c++) {
      if (rng() < p.density) {
        out[c] = BlockType.Normal;
        count++;
      } else out[c] = -1;
    }
  }
  // At least two blocks per row so a fresh row is always worth shooting at…
  while (count < 2) {
    const c = Math.floor(rng() * COLS);
    if (out[c] === -1) {
      out[c] = BlockType.Normal;
      count++;
    }
  }
  // …and never a full wall before level 6 (always a gap to thread the ball through).
  if (count === COLS && level < 6) {
    out[Math.floor(rng() * COLS)] = -1;
  }
  for (let c = 0; c < COLS; c++) {
    if (out[c] === -1) continue;
    const r = rng();
    let t: BlockType = BlockType.Normal;
    let acc = p.prism;
    if (r < acc) t = BlockType.Prism;
    else if (r < (acc += p.bomb)) t = BlockType.Bomb;
    else if (r < (acc += p.tough)) t = BlockType.Tough;
    out[c] = t;
    // Specials stay one-hit (their payoff is the effect); NORMAL/TOUGH get the level hp tier.
    const tier = t === BlockType.Normal || t === BlockType.Tough ? 1 + Math.floor(rng() * p.hpTiers) : 1;
    hpOut[c] = Math.min(hpCap(level), BLOCK_HP[t] * tier);
  }
  // At most one SPLIT (+1 ball) per row keeps ball growth roughly linear.
  if (rng() < p.split) {
    const start = Math.floor(rng() * COLS);
    for (let k = 0; k < COLS; k++) {
      const c = (start + k) % COLS;
      if (out[c] === BlockType.Normal) {
        out[c] = BlockType.Split;
        hpOut[c] = 1;
        break;
      }
    }
  }
  // Stage 5 gimmicks: at most one MIRROR and one SHIELD per row, each replacing a NORMAL cell.
  // rng is only consumed when the gimmick is unlocked, so LV1–4 rows are unchanged.
  if (p.mirror > 0 && rng() < p.mirror) placeOne(out, hpOut, BlockType.Mirror, rng);
  if (p.shield > 0 && rng() < p.shield) placeOne(out, hpOut, BlockType.Shield, rng);
}

function placeOne(out: Int8Array, hpOut: Uint8Array, t: BlockType, rng: () => number): void {
  const start = Math.floor(rng() * COLS);
  for (let k = 0; k < COLS; k++) {
    const c = (start + k) % COLS;
    if (out[c] === BlockType.Normal) {
      out[c] = t;
      hpOut[c] = BLOCK_HP[t];
      return;
    }
  }
}

/**
 * Density-floor filler: deterministic for (seed, rowNumber, k, level). Same generator as a real
 * row but gimmicks are turned into plain blocks (the one-per-row rule must hold after merging).
 */
export function generateFill(seed: string, rowNumber: number, k: number, level: number, out: Int8Array, hpOut: Uint8Array): void {
  generateRow(seed, FILL_ROW_BASE + rowNumber * 4 + k, level, out, hpOut);
  for (let c = 0; c < COLS; c++) {
    if (out[c] === BlockType.Mirror || out[c] === BlockType.Shield) { out[c] = BlockType.Normal; hpOut[c] = 1; }
  }
}

/** boss round for a level (LV10 → 1, LV20 → 2 …), 0 below LV10 */
export function bossRound(level: number): number {
  return Math.floor(Math.max(0, level) / BOSS_EVERY);
}

/** CORE hp for a boss round: 8, 10, 12 … capped at 20 */
export function bossHp(round: number): number {
  return Math.min(BOSS_HP_MAX, BOSS_HP_BASE + BOSS_HP_STEP * (Math.max(1, round) - 1));
}

/**
 * Boss row (stage 5B), deterministic for (seed, rowNumber, level). Writes the top half of the
 * 2×2 CORE (cols BOSS_COL, BOSS_COL+1, type Core, hp = core hp) plus its guard:
 * TOUGH blocks on both sides of the core (from round 2 one of them is a SHIELD, which protects
 * the core), one PRISM and NORMAL/BOMB blocks on the outer columns, and from LV5 rules a MIRROR
 * may take an outer cell. Never called below LV10.
 */
export function generateBossRow(seed: string, rowNumber: number, level: number, out: Int8Array, hpOut: Uint8Array): void {
  const rng = mulberry32(hashString(`boss:${seed}`) ^ Math.imul(rowNumber + 1, 0x85ebca6b));
  const round = Math.max(1, bossRound(level));
  const p = levelParams(level);
  const core = bossHp(round);
  for (let c = 0; c < COLS; c++) { out[c] = -1; hpOut[c] = 0; }
  out[BOSS_COL] = out[BOSS_COL + 1] = BlockType.Core;
  hpOut[BOSS_COL] = hpOut[BOSS_COL + 1] = core;
  const cap = hpCap(level);
  const tier = (): number => Math.min(cap, BLOCK_HP[BlockType.Tough] * (1 + Math.floor(rng() * p.hpTiers)));
  for (const c of [BOSS_COL - 1, BOSS_COL + 2]) { out[c] = BlockType.Tough; hpOut[c] = tier(); }
  if (round >= 2) {
    const c = rng() < 0.5 ? BOSS_COL - 1 : BOSS_COL + 2;
    out[c] = BlockType.Shield;
    hpOut[c] = BLOCK_HP[BlockType.Shield];
  }
  // outer columns: 0, and BOSS_COL+3 … COLS-1
  const outer: number[] = [];
  for (let c = 0; c < COLS; c++) if (c < BOSS_COL - 1 || c > BOSS_COL + 2) outer.push(c);
  const prismAt = outer[Math.floor(rng() * outer.length)]!;
  for (const c of outer) {
    if (c === prismAt) { out[c] = BlockType.Prism; hpOut[c] = 1; continue; }
    const r = rng();
    if (r < 0.25) continue;
    out[c] = r < 0.25 + p.bomb * 3 ? BlockType.Bomb : BlockType.Normal;
    hpOut[c] = out[c] === BlockType.Bomb ? 1 : Math.min(cap, 1 + Math.floor(rng() * p.hpTiers));
  }
  if (level >= MIRROR_LEVEL && rng() < 0.5) {
    const c = outer[Math.floor(rng() * outer.length)]!;
    if (c !== prismAt) { out[c] = BlockType.Mirror; hpOut[c] = 1; }
  }
}
