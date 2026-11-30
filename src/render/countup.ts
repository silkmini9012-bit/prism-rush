// HUD score count-up (pure). The displayed value is always an integer that only moves toward the
// target, so a frame never shows two numbers overlapping (v1.3.1 rolled fractional digits and the
// previous value ghosted behind the new one, e.g. 673 under 680).

/** time constant: ~90 % of a jump is covered in 0.25 s */
const RATE = 9;

export function stepCount(display: number, target: number, dt: number): number {
  if (display >= target) return target; // never above the real score (restart / revive)
  const gap = target - display;
  const step = Math.max(1, Math.ceil(gap * Math.min(1, dt * RATE)));
  return Math.min(target, Math.floor(display) + step);
}
