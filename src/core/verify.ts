// Server-side-style run validation, shared by LocalCloud and mirrored 1:1 in supabase/schema.sql
// (submit_run). Pure: no DOM, no time globals.

export const MIN_DURATION_MS = 20_000;
export const MAX_LEVEL = 200;
/** cap = CAP_K × level^CAP_P × max(1, minutes)^CAP_T (see tools/bounds.ts for the fit) */
export const CAP_K = 3600;
export const CAP_P = 1.9;
export const CAP_T = 0.7;

export type RunMode = 'daily' | 'casual';

export interface RunSubmission {
  mode: RunMode;
  /** daily: YYYYMMDD as int; casual: hashed run seed (non-negative int32) */
  seed: number;
  score: number;
  level: number;
  maxCombo: number;
  durationMs: number;
  clientVersion: string;
}

/** Upper bound on a legitimate score for a run that reached `level` in `durationMs`. */
export function maxScoreFor(level: number, durationMs: number): number {
  const minutes = Math.max(1, durationMs / 60_000);
  return Math.floor(CAP_K * Math.pow(Math.max(1, level), CAP_P) * Math.pow(minutes, CAP_T));
}

export type Rejection = 'too-short' | 'bad-shape' | 'score-cap' | 'duplicate-seed';

/**
 * Returns null when the run is verifiable, else why not. `seenSeed` = this user already has a
 * verified run on this seed (one verified run per seed per user).
 */
export function checkRun(r: RunSubmission, seenSeed: boolean): Rejection | null {
  const ints = [r.seed, r.score, r.level, r.maxCombo, r.durationMs];
  if (!ints.every((n) => Number.isInteger(n) && n >= 0) || r.level < 1 || r.level > MAX_LEVEL || r.maxCombo > 99 ||
    (r.mode !== 'daily' && r.mode !== 'casual')) return 'bad-shape';
  if (r.durationMs < MIN_DURATION_MS) return 'too-short';
  if (r.score > maxScoreFor(r.level, r.durationMs)) return 'score-cap';
  if (seenSeed) return 'duplicate-seed';
  return null;
}
