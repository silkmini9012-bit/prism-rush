import { BLOCK_TYPES, BlockType } from '../core/types';

import type { Theme } from './themes';

/** live palette values — mutated by applyTheme(); read at draw/bake time */
export const LIVE = { bg: '#070b1e', ball: '#9fe8ff', ballTemp: '#ffd2ff', accent: '#40ecff' };
export const BG = '#070b1e';
export const BG2 = '#0d1433';
export const INK = '#eaf4ff';
export const DIM = 'rgba(190,210,255,0.55)';
export const DANGER = '#ff3b6b';

/** neon colour per block type, as [r,g,b] */
export const TYPE_RGB: Record<BlockType, [number, number, number]> = {
  [BlockType.Normal]: [64, 236, 255],
  [BlockType.Tough]: [196, 92, 255],
  [BlockType.Bomb]: [255, 140, 50],
  [BlockType.Split]: [120, 255, 140],
  [BlockType.Prism]: [255, 255, 255],
  [BlockType.Mirror]: [200, 216, 240],
  [BlockType.Shield]: [255, 204, 84],
  [BlockType.Core]: [255, 70, 200],
};

export function rgba(c: readonly [number, number, number], a: number): string {
  return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
}

/** Pre-built colour strings so the hot loop never formats strings. */
export const TYPE_CSS: Record<BlockType, string> = {
  [BlockType.Normal]: rgba(TYPE_RGB[BlockType.Normal], 1),
  [BlockType.Tough]: rgba(TYPE_RGB[BlockType.Tough], 1),
  [BlockType.Bomb]: rgba(TYPE_RGB[BlockType.Bomb], 1),
  [BlockType.Split]: rgba(TYPE_RGB[BlockType.Split], 1),
  [BlockType.Prism]: rgba(TYPE_RGB[BlockType.Prism], 1),
  [BlockType.Mirror]: rgba(TYPE_RGB[BlockType.Mirror], 1),
  [BlockType.Shield]: rgba(TYPE_RGB[BlockType.Shield], 1),
  [BlockType.Core]: rgba(TYPE_RGB[BlockType.Core], 1),
};

/** gold rim for blocks protected by a SHIELD */
export const SHIELD_GOLD = '#ffd25a';

export function applyTheme(t: Theme): void {
  LIVE.bg = t.bg;
  LIVE.ball = t.ball;
  LIVE.ballTemp = t.ballTemp;
  LIVE.accent = t.accent;
  for (let k = 0; k < BLOCK_TYPES; k++) {
    const rgb = t.blocks[k as BlockType];
    TYPE_RGB[k as BlockType] = rgb;
    TYPE_CSS[k as BlockType] = rgba(rgb, 1);
  }
}

/** rainbow used for prism shards / rays */
export const SPECTRUM = ['#ff4f7b', '#ffb347', '#fff275', '#6dff9e', '#4fd8ff', '#8a7dff', '#ff6bf0'];
