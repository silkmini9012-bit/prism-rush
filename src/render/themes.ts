// Six palettes. Every glow/particle/block colour is derived from the active palette:
// palette.ts holds the live (mutable) tables, applyTheme() rewrites them, Renderer.setTheme() re-bakes sprites.
import type { ThemeId } from '../core/meta';
import { BlockType } from '../core/types';

export type RGB = [number, number, number];

export interface Theme {
  id: ThemeId;
  bg: string;
  /** two drifting background glows */
  glowA: RGB;
  glowB: RGB;
  blocks: Record<BlockType, RGB>;
  ball: string;
  ballTemp: string;
  accent: string;
  /** CSS swatch for the picker */
  swatch: [string, string, string];
}

/** stage 5 gimmicks keep one look across palettes: silver glass MIRROR, gold SHIELD */
const MIRROR_RGB: RGB = [200, 216, 240];
const SHIELD_RGB: RGB = [255, 204, 84];
/** stage 5B: the BOSS CORE is hot magenta in every palette */
const CORE_RGB: RGB = [255, 70, 200];

const T = (id: ThemeId, bg: string, glowA: RGB, glowB: RGB, n: RGB, tough: RGB, bomb: RGB, split: RGB, prism: RGB, ball: string, ballTemp: string, accent: string): Theme => ({
  id, bg, glowA, glowB,
  blocks: {
    [BlockType.Normal]: n, [BlockType.Tough]: tough, [BlockType.Bomb]: bomb, [BlockType.Split]: split, [BlockType.Prism]: prism,
    [BlockType.Mirror]: MIRROR_RGB, [BlockType.Shield]: SHIELD_RGB, [BlockType.Core]: CORE_RGB,
  },
  ball, ballTemp, accent,
  swatch: [`rgb(${n.join(',')})`, `rgb(${tough.join(',')})`, `rgb(${bomb.join(',')})`],
});

export const THEMES: Theme[] = [
  T('neon', '#070b1e', [40, 110, 255], [140, 60, 255], [64, 236, 255], [196, 92, 255], [255, 140, 50], [120, 255, 140], [255, 255, 255], '#9fe8ff', '#ffd2ff', '#40ecff'),
  T('ice', '#060d18', [40, 140, 220], [80, 200, 255], [150, 220, 255], [90, 140, 255], [255, 120, 160], [160, 255, 230], [235, 250, 255], '#d8f4ff', '#bfe0ff', '#9fdcff'),
  // accessibility: Okabe–Ito based, safe for red-green (deuteranopia/protanopia); shapes inside blocks also differ
  T('cbDeut', '#06091a', [30, 90, 200], [120, 80, 200], [86, 180, 233], [204, 121, 167], [230, 159, 0], [240, 228, 66], [255, 255, 255], '#cfeaff', '#ffd8ee', '#56b4e9'),
  // accessibility: blue-yellow safe (tritanopia) — teal / crimson / salmon / lavender, distinct in luminance
  T('cbTrit', '#0b0712', [20, 140, 140], [170, 30, 70], [0, 190, 190], [220, 40, 80], [255, 150, 130], [205, 175, 255], [255, 255, 255], '#c8ffff', '#ffd0dc', '#00bebe'),
  T('sunset', '#140716', [255, 80, 90], [255, 150, 40], [255, 120, 110], [255, 70, 170], [255, 200, 60], [255, 230, 140], [255, 240, 220], '#ffd0b0', '#ffb0d8', '#ff8a70'),
  T('toxic', '#05120a', [30, 200, 90], [160, 255, 40], [90, 255, 120], [200, 255, 60], [255, 90, 200], [60, 255, 220], [240, 255, 230], '#c8ffcf', '#f0ffb0', '#6dff8e'),
  T('royal', '#0a061c', [110, 60, 255], [255, 60, 160], [160, 120, 255], [255, 90, 200], [255, 190, 70], [110, 230, 255], [255, 245, 255], '#e0d0ff', '#ffc8ee', '#b48cff'),
  T('gold', '#0e0a04', [255, 170, 40], [255, 110, 30], [255, 205, 90], [255, 150, 60], [255, 90, 70], [255, 240, 170], [255, 255, 235], '#fff0c0', '#ffd890', '#ffc850'),
];

export function themeById(id: ThemeId): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0]!;
}
