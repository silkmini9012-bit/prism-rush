// Auto quality: pure frame-time governor (tested in Node). The renderer reads `level`.
//   2 = high (all effects), 1 = medium (fewer particles, no grain, lighter glow), 0 = low.
export type QualityLevel = 0 | 1 | 2;

export const QUALITY_WINDOW_S = 3;
export const QUALITY_MIN_FPS = 45;

export class QualityGovernor {
  level: QualityLevel = 2;
  private t = 0;
  private frames = 0;
  /** manual override; null = auto */
  forced: QualityLevel | null = null;

  setMode(mode: 'auto' | 'high' | 'medium' | 'low'): void {
    this.forced = mode === 'auto' ? null : mode === 'high' ? 2 : mode === 'medium' ? 1 : 0;
    if (this.forced !== null) this.level = this.forced;
    else this.level = 2;
    this.t = 0;
    this.frames = 0;
  }

  /**
   * Feed one frame's real dt (seconds). Every QUALITY_WINDOW_S of *active play* the average fps
   * is checked; below QUALITY_MIN_FPS the level steps down one notch (never back up automatically —
   * oscillating quality looks worse than a stable lower tier). Returns true when the level changed.
   */
  tick(dt: number): boolean {
    if (this.forced !== null || this.level === 0) return false;
    if (dt <= 0 || dt > 0.5) return false; // tab switch / stall — not a perf signal
    this.t += dt;
    this.frames++;
    if (this.t < QUALITY_WINDOW_S) return false;
    const fps = this.frames / this.t;
    this.t = 0;
    this.frames = 0;
    if (fps < QUALITY_MIN_FPS) {
      this.level = (this.level - 1) as QualityLevel;
      return true;
    }
    return false;
  }

  /** particle budget multiplier for spawners */
  get particleScale(): number {
    return this.level === 2 ? 1 : this.level === 1 ? 0.55 : 0.25;
  }
}
