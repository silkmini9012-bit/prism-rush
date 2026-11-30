// Ball skin looks (stage 5B). Unlock rules live in src/core/meta.ts (SKIN_RULES); this table is
// pure render data read by Renderer.drawBalls / the cosmetics preview. Decorations (sparkles,
// rings, afterimages) shrink with renderer.quality; the trail + head always draw.
import type { SkinId } from '../core/meta';
import type { RGB } from './themes';

export type SkinHead = 'orb' | 'star' | 'shard' | 'orbit';

export interface SkinLook {
  id: SkinId;
  /** trail colour; null = the theme's ball colour (LIVE.ball / LIVE.ballTemp) */
  trail: string | null;
  /** trail samples drawn outside fever (fever always draws the full TRAIL_BUF) */
  trailLen: number;
  /** trail width multiplier */
  trailW: number;
  head: SkinHead;
  /** head glow tint; null = theme ball glow */
  glow: RGB | null;
  /** sparkle particles per ball per second at quality 2 (× particleScale()) */
  sparkle: number;
  sparkleColor: string;
  /** afterimage copies along the trail (quality 2; 1 at quality 1; 0 at quality 0) */
  ghosts: number;
  /** orbiting rings (quality ≥ 1; 1 at quality 0) */
  rings: number;
  /** CSS swatch for the cosmetics grid */
  swatch: string;
}

export const SKINS: readonly SkinLook[] = [
  { id: 'orb', trail: null, trailLen: 16, trailW: 1, head: 'orb', glow: null, sparkle: 0, sparkleColor: '#ffffff', ghosts: 0, rings: 0,
    swatch: 'radial-gradient(circle at 40% 40%, #ffffff 0 30%, #9fe8ff 45%, rgba(64,236,255,0) 70%)' },
  { id: 'comet', trail: '#ff9a3c', trailLen: 24, trailW: 1.25, head: 'orb', glow: [255, 150, 60], sparkle: 0, sparkleColor: '#ffb347', ghosts: 0, rings: 0,
    swatch: 'linear-gradient(120deg, rgba(255,120,40,0) 10%, #ff9a3c 55%, #fff2d8 72%, rgba(255,255,255,0) 80%)' },
  { id: 'star', trail: '#fff4b0', trailLen: 14, trailW: 0.8, head: 'star', glow: [255, 240, 160], sparkle: 22, sparkleColor: '#fff6c8', ghosts: 0, rings: 0,
    swatch: 'radial-gradient(circle, #ffffff 0 18%, #fff275 30%, rgba(255,242,117,0) 62%)' },
  { id: 'shard', trail: '#c8b8ff', trailLen: 16, trailW: 0.9, head: 'shard', glow: [170, 150, 255], sparkle: 0, sparkleColor: '#ffffff', ghosts: 0, rings: 0,
    swatch: 'conic-gradient(#ff4f7b, #ffb347, #fff275, #6dff9e, #4fd8ff, #8a7dff, #ff6bf0, #ff4f7b)' },
  { id: 'orbit', trail: '#7ff2ff', trailLen: 16, trailW: 0.9, head: 'orbit', glow: [64, 236, 255], sparkle: 0, sparkleColor: '#ffffff', ghosts: 0, rings: 2,
    swatch: 'radial-gradient(circle, #ffffff 0 22%, rgba(0,0,0,0) 24% 40%, #7ff2ff 42% 47%, rgba(0,0,0,0) 49% 60%, #b05cff 62% 66%, rgba(0,0,0,0) 68%)' },
  { id: 'gold', trail: '#ffc850', trailLen: 20, trailW: 1.1, head: 'orb', glow: [255, 200, 80], sparkle: 6, sparkleColor: '#ffe08a', ghosts: 3, rings: 0,
    swatch: 'radial-gradient(circle at 40% 40%, #fff6d0 0 25%, #ffc850 45%, #b07a10 70%, rgba(0,0,0,0) 72%)' },
];

export function skinLook(id: SkinId): SkinLook {
  return SKINS.find((s) => s.id === id) ?? SKINS[0]!;
}
