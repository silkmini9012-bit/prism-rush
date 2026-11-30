// Haptic rhythm rules (pure; platform.ts does the actual vibration). Tested in Node.
//   • destroy buzz strength follows the combo: 1–2 light, 3–4 medium, 5+ heavy
//   • every buzz is throttled (≥ HAPTIC_MIN_GAP_MS apart) and capped per rolling second, so a
//     30-ball volley never turns into a motor drone

export type Buzz = 'light' | 'medium' | 'heavy' | 'success';

export const HAPTIC_MIN_GAP_MS = 60;
export const HAPTIC_MAX_PER_S = 8;

export function comboBuzz(combo: number): Buzz {
  return combo >= 5 ? 'heavy' : combo >= 3 ? 'medium' : 'light';
}

/** settings level 1 ("light"): everything one notch softer, no heavy */
export function softenBuzz(kind: Buzz, level: number): Buzz {
  if (level !== 1) return kind;
  return kind === 'heavy' ? 'medium' : kind === 'medium' ? 'light' : kind;
}

/** Throttle + rate cap. `now` is passed in (ms) so the rule is deterministic in tests. */
export class HapticGate {
  private last = -Infinity;
  /** ring of the last HAPTIC_MAX_PER_S accepted timestamps */
  private readonly ring = new Float64Array(HAPTIC_MAX_PER_S).fill(-Infinity);
  private head = 0;

  allow(now: number): boolean {
    if (now - this.last < HAPTIC_MIN_GAP_MS) return false;
    // oldest of the last N accepted buzzes must be ≥ 1 s old
    if (now - this.ring[this.head]! < 1000) return false;
    this.last = now;
    this.ring[this.head] = now;
    this.head = (this.head + 1) % HAPTIC_MAX_PER_S;
    return true;
  }

  reset(): void {
    this.last = -Infinity;
    this.ring.fill(-Infinity);
    this.head = 0;
  }
}
