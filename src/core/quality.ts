// Auto quality: pure frame-time governor (tested in Node). The renderer reads `level`.
//   2 = high (all effects), 1 = medium (fewer particles, no grain, lighter glow), 0 = low.
//
// v1.3.1 rules (a desktop tripped the old 3 s-average rule within 10 s of play):
//   • nothing is judged during the first QUALITY_GRACE_S of play (shader warm-up, first volley)
//   • fps is measured in 1 s buckets; only QUALITY_LOW_STREAK_S *consecutive* buckets below
//     QUALITY_MIN_FPS step the level down; any good bucket resets the streak
//   • the caller toasts only once per session (`announce()` returns true once)
export type QualityLevel = 0 | 1 | 2;

export const QUALITY_GRACE_S = 15;
export const QUALITY_BUCKET_S = 1;
export const QUALITY_LOW_STREAK_S = 5;
export const QUALITY_MIN_FPS = 45;

export class QualityGovernor {
  level: QualityLevel = 2;
  /** manual override; null = auto */
  forced: QualityLevel | null = null;
  private played = 0;
  private bucketT = 0;
  private bucketFrames = 0;
  private lowStreak = 0;
  private announced = false;

  setMode(mode: 'auto' | 'high' | 'medium' | 'low'): void {
    this.forced = mode === 'auto' ? null : mode === 'high' ? 2 : mode === 'medium' ? 1 : 0;
    this.level = this.forced ?? 2;
    this.bucketT = 0;
    this.bucketFrames = 0;
    this.lowStreak = 0;
  }

  /** seconds of active play observed (for tests / debug) */
  get playSeconds(): number {
    return this.played;
  }

  /**
   * Feed one frame's real dt (seconds) during active play. Returns true when the level changed.
   * Never steps back up automatically — oscillating quality looks worse than a stable lower tier.
   */
  tick(dt: number): boolean {
    if (this.forced !== null || this.level === 0) return false;
    if (dt <= 0 || dt > 0.5) return false; // tab switch / stall — not a perf signal
    this.played += dt;
    if (this.played < QUALITY_GRACE_S) return false;
    this.bucketT += dt;
    this.bucketFrames++;
    if (this.bucketT < QUALITY_BUCKET_S) return false;
    const fps = this.bucketFrames / this.bucketT;
    const len = this.bucketT;
    this.bucketT = 0;
    this.bucketFrames = 0;
    if (fps >= QUALITY_MIN_FPS) {
      this.lowStreak = 0;
      return false;
    }
    this.lowStreak += len;
    if (this.lowStreak + 1e-9 < QUALITY_LOW_STREAK_S) return false;
    this.lowStreak = 0;
    this.level = (this.level - 1) as QualityLevel;
    return true;
  }

  /** true exactly once per session — gate for the "graphics lowered" toast */
  announce(): boolean {
    if (this.announced) return false;
    this.announced = true;
    return true;
  }

  /** particle budget multiplier for spawners */
  get particleScale(): number {
    return this.level === 2 ? 1 : this.level === 1 ? 0.55 : 0.25;
  }
}
