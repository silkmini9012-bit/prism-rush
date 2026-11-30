// Cloud adapter. LocalCloud keeps progress + runs on this device (always works); SupabaseCloud
// (supabase.ts) talks to the real backend. QueuedCloud wraps either and buffers offline submissions.
import { leaderboard, LbResult, Period, RunRecord } from '../core/leaderboard';
import type { SaveV2 } from '../core/save';
import { checkRun, Rejection, RunSubmission } from '../core/verify';
import { KV, readJSON, writeJSON } from './kv';

export interface SubmitResult {
  /** accepted onto the leaderboard */
  verified: boolean;
  reason: Rejection | null;
  /** buffered for later (offline) */
  queued?: boolean;
}

export interface LbQuery {
  period: Period;
  limit: number;
  aroundUser: string | null;
  /** today's daily seed (local YYYYMMDD) for the "today" tab */
  dailySeed: number;
}

export interface CloudProvider {
  pushProgress(userId: string, data: SaveV2): Promise<void>;
  pullProgress(userId: string): Promise<SaveV2 | null>;
  submitRun(userId: string, nickname: string, run: RunSubmission): Promise<SubmitResult>;
  fetchLeaderboard(q: LbQuery): Promise<LbResult>;
  deleteUserData(userId: string): Promise<void>;
}

/** Network-ish failure: the call should be retried later (queued). Anything else is final. */
export class OfflineError extends Error {}

// ───────────── LocalCloud ─────────────

const RUNS = 'prismrush.cloud.runs.v1';
const PROG = 'prismrush.cloud.progress.';
const MAX_RUNS = 500;

export class LocalCloud implements CloudProvider {
  constructor(private kv: KV, private nicknameOf: (id: string) => string | null = () => null, private now: () => number = Date.now) {}

  private runs(): RunRecord[] {
    return readJSON<RunRecord[]>(this.kv, RUNS, []);
  }

  async pushProgress(userId: string, data: SaveV2): Promise<void> {
    writeJSON(this.kv, PROG + userId, data);
  }

  async pullProgress(userId: string): Promise<SaveV2 | null> {
    return readJSON<SaveV2 | null>(this.kv, PROG + userId, null);
  }

  async submitRun(userId: string, nickname: string, run: RunSubmission): Promise<SubmitResult> {
    const runs = this.runs();
    const seen = runs.some((r) => r.userId === userId && r.seed === run.seed && r.verified);
    const reason = checkRun(run, seen);
    runs.push({
      userId, nickname, mode: run.mode, seed: run.seed, score: run.score, level: run.level,
      maxCombo: run.maxCombo, createdAt: this.now(), verified: reason === null,
    });
    // keep the newest MAX_RUNS but never evict verified bests
    while (runs.length > MAX_RUNS) {
      const i = runs.findIndex((r) => !r.verified);
      runs.splice(i >= 0 ? i : 0, 1);
    }
    writeJSON(this.kv, RUNS, runs);
    return { verified: reason === null, reason };
  }

  async fetchLeaderboard(q: LbQuery): Promise<LbResult> {
    const runs = this.runs().map((r) => ({ ...r, nickname: this.nicknameOf(r.userId) ?? r.nickname }));
    return leaderboard(runs, q.period, { now: this.now(), dailySeed: q.dailySeed, meId: q.aroundUser, limit: q.limit });
  }

  async deleteUserData(userId: string): Promise<void> {
    writeJSON(this.kv, RUNS, this.runs().filter((r) => r.userId !== userId));
    this.kv.remove(PROG + userId);
  }
}

// ───────────── offline queue ─────────────

const QUEUE = 'prismrush.queue.v1';
export const QUEUE_MAX = 20;

interface Pending {
  userId: string;
  nickname: string;
  run: RunSubmission;
}

/**
 * Wraps a CloudProvider: a submission that fails with OfflineError is stored (max 20, oldest
 * dropped) and retried in order by flush() — called on boot, on 'online', and after every
 * successful submit. Items belong to a user and are only sent while that user is signed in.
 */
export class QueuedCloud implements CloudProvider {
  constructor(readonly inner: CloudProvider, private kv: KV) {}

  pending(): Pending[] {
    return readJSON<Pending[]>(this.kv, QUEUE, []);
  }

  private setPending(p: Pending[]): void {
    writeJSON(this.kv, QUEUE, p.slice(-QUEUE_MAX));
  }

  async submitRun(userId: string, nickname: string, run: RunSubmission): Promise<SubmitResult> {
    try {
      const r = await this.inner.submitRun(userId, nickname, run);
      void this.flush(userId);
      return r;
    } catch (e) {
      if (!(e instanceof OfflineError)) throw e;
      this.setPending([...this.pending(), { userId, nickname, run }]);
      return { verified: false, reason: null, queued: true };
    }
  }

  /** Sends this user's queued runs in order; stops at the first offline failure. Returns sent count. */
  async flush(userId: string): Promise<number> {
    let sent = 0;
    for (;;) {
      const q = this.pending();
      const i = q.findIndex((p) => p.userId === userId);
      if (i < 0) return sent;
      const p = q[i]!;
      try {
        await this.inner.submitRun(p.userId, p.nickname, p.run);
      } catch (e) {
        if (e instanceof OfflineError) return sent;
        // permanently rejected (e.g. auth) → drop it so the queue can't wedge
      }
      const now = this.pending();
      const j = now.findIndex((x) => x.userId === p.userId && x.run.seed === p.run.seed && x.run.score === p.run.score);
      if (j >= 0) now.splice(j, 1);
      this.setPending(now);
      sent++;
    }
  }

  pushProgress(userId: string, data: SaveV2): Promise<void> { return this.inner.pushProgress(userId, data); }
  pullProgress(userId: string): Promise<SaveV2 | null> { return this.inner.pullProgress(userId); }
  fetchLeaderboard(q: LbQuery): Promise<LbResult> { return this.inner.fetchLeaderboard(q); }
  deleteUserData(userId: string): Promise<void> { return this.inner.deleteUserData(userId); }
}
