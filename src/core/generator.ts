import { COLS } from './constants';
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
}

/**
 * Difficulty curve. Tuned with tools/sim (bot play) so a decent player lasts ~2–3 minutes:
 * density and TOUGH share climb steadily, specials are sprinkled so every row has something to aim for.
 */
export function levelParams(level: number): LevelParams {
  const L = Math.max(1, level) - 1;
  return {
    density: Math.min(0.45 + 0.05 * L, 0.86),
    tough: Math.min(0.1 + 0.07 * L, 0.55),
    bomb: Math.min(0.06 + 0.008 * L, 0.11),
    split: Math.max(0.45 - 0.02 * L, 0.3), // chance a row carries its single SPLIT block
    prism: Math.min(0.06 + 0.01 * L, 0.14),
    pressure: Math.max(1, 3 - L),
    hpTiers: 1 + L * 2.8,
  };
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
  for (let c = 0; c < COLS; c++) {
    if (rng() < p.density) {
      out[c] = BlockType.Normal;
      count++;
    } else out[c] = -1;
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
    hpOut[c] = Math.min(255, BLOCK_HP[t] * tier);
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
}
