// Leaderboard ranking — pure; LocalCloud uses it directly, the Supabase views implement the same rules.

export type Period = 'daily' | 'weekly' | 'all';

export interface RunRecord {
  userId: string;
  nickname: string;
  mode: 'daily' | 'casual';
  seed: number;
  score: number;
  level: number;
  maxCombo: number;
  createdAt: number; // ms epoch
  verified: boolean;
}

export interface LbEntry {
  rank: number;
  userId: string;
  nickname: string;
  score: number;
  level: number;
  createdAt: number;
  me: boolean;
}

export interface LbResult {
  top: LbEntry[];
  /** my neighbourhood (±N) when I'm outside the top list; empty otherwise */
  around: LbEntry[];
  me: LbEntry | null;
  total: number;
}

const WEEK_MS = 7 * 86_400_000;

/** Ordering: score desc → earlier run first (got there first) → userId asc (stable). */
export function compareRuns(a: RunRecord, b: RunRecord): number {
  return b.score - a.score || a.createdAt - b.createdAt || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0);
}

export function filterPeriod(runs: readonly RunRecord[], period: Period, now: number, dailySeed: number): RunRecord[] {
  return runs.filter((r) => r.verified && (
    period === 'all' ? true
      : period === 'weekly' ? r.createdAt >= now - WEEK_MS && r.createdAt <= now
        : r.mode === 'daily' && r.seed === dailySeed));
}

/** Each user's single best run. */
export function bestPerUser(runs: readonly RunRecord[]): RunRecord[] {
  const best = new Map<string, RunRecord>();
  for (const r of runs) {
    const cur = best.get(r.userId);
    if (!cur || compareRuns(r, cur) < 0) best.set(r.userId, r);
  }
  return [...best.values()];
}

/** Competition ranking ("1-2-2-4"): equal scores share a rank; order within a tie = earlier first. */
export function rank(runs: readonly RunRecord[], meId: string | null): LbEntry[] {
  const sorted = bestPerUser(runs).sort(compareRuns);
  const out: LbEntry[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i]!;
    const rk = i > 0 && sorted[i - 1]!.score === r.score ? out[i - 1]!.rank : i + 1;
    out.push({ rank: rk, userId: r.userId, nickname: r.nickname, score: r.score, level: r.level, createdAt: r.createdAt, me: r.userId === meId });
  }
  return out;
}

export function leaderboard(
  runs: readonly RunRecord[], period: Period, opts: { now: number; dailySeed: number; meId: string | null; limit?: number; around?: number },
): LbResult {
  const limit = opts.limit ?? 50, around = opts.around ?? 3;
  const ranked = rank(filterPeriod(runs, period, opts.now, opts.dailySeed), opts.meId);
  const idx = ranked.findIndex((e) => e.me);
  const top = ranked.slice(0, limit);
  const aroundList = idx >= limit ? ranked.slice(Math.max(limit, idx - around), idx + around + 1) : [];
  return { top, around: aroundList, me: idx >= 0 ? ranked[idx]! : null, total: ranked.length };
}
