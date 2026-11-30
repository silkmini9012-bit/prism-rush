// Account + cloud controller: session lifecycle, progress sync (server-first max-merge with one
// local backup), run submission through the offline queue, leaderboard queries.
import type { Game } from '../core/game';
import type { LbResult, Period } from '../core/leaderboard';
import { defaultSave, migrate, SaveV2 } from '../core/save';
import { mergeProgress, seedToInt } from '../core/sync';
import type { RunSubmission } from '../core/verify';
import { AuthError, Session } from '../platform/auth';
import { Backend } from '../platform/backend';
import { writeJSON } from '../platform/kv';
import type { Progress, RunMode } from './progress';

const BACKUP = 'prismrush.backup.v1';

export type SubmitStatus =
  | { kind: 'verified'; rank: number | null }
  | { kind: 'rejected'; reason: string }
  | { kind: 'queued' }
  | { kind: 'skipped'; why: 'practice' | 'signed-out' }
  | { kind: 'error' };

export class Account {
  session: Session | null = null;
  private pushTimer = 0;
  private listeners = new Set<() => void>();

  constructor(readonly backend: Backend, private progress: Progress, private version: string) {
    backend.auth.onAuthChange((s) => { this.session = s; this.emit(); });
    window.addEventListener('online', () => { void this.flush(); });
  }

  get mode(): 'local' | 'supabase' { return this.backend.mode; }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  /** Boot: restore the session (or start a guest), then sync + flush the queue. Never throws. */
  async init(): Promise<void> {
    try {
      this.session = await this.backend.auth.getSession();
      if (!this.session) this.session = await this.backend.auth.signInGuest();
    } catch {
      this.session = null; // e.g. anonymous sign-in disabled on the server → play signed-out
    }
    if (this.session) await this.sync();
    await this.flush();
    this.emit();
  }

  // ───────────── progress sync ─────────────

  private replaceLocal(next: SaveV2): void {
    const d = this.progress.data;
    const settings = d.settings;
    Object.assign(d, migrate(next));
    d.settings = settings; // device preferences never come from the server
    this.progress.persist();
  }

  /** Pull → keep one local backup → max-merge (server-first) → save → push back. */
  async sync(): Promise<void> {
    const s = this.session;
    if (!s) return;
    try {
      const server = await this.backend.cloud.pullProgress(s.userId);
      const local = migrate(this.progress.data);
      writeJSON(this.backend.kv, BACKUP, { at: Date.now(), userId: s.userId, save: local });
      const merged = server ? mergeProgress(server, local) : local;
      this.replaceLocal(merged);
      await this.backend.cloud.pushProgress(s.userId, this.progress.data);
    } catch {
      /* offline: local stays authoritative until the next sync */
    }
  }

  /** Debounced push after lab buys / chest / run end. */
  schedulePush(): void {
    window.clearTimeout(this.pushTimer);
    this.pushTimer = window.setTimeout(() => {
      const s = this.session;
      if (s) void this.backend.cloud.pushProgress(s.userId, this.progress.data).catch(() => undefined);
    }, 1200);
  }

  // ───────────── auth actions (throw AuthError for the UI) ─────────────

  async signUp(email: string, password: string, nickname: string): Promise<void> {
    this.session = await this.backend.auth.signUpEmail(email, password, nickname);
    await this.sync();
    await this.flush();
    this.emit();
  }

  async signIn(email: string, password: string): Promise<void> {
    // leaving a guest session: its progress stays with that guest id on this device/server
    if (this.session?.guest) await this.pushNow();
    this.session = await this.backend.auth.signInEmail(email, password);
    this.resetLocal();
    await this.sync();
    await this.flush();
    this.emit();
  }

  async startGuest(): Promise<void> {
    this.session = await this.backend.auth.signInGuest();
    await this.sync();
    this.emit();
  }

  /** Push, sign out, and clear this device's working copy (the account keeps it). */
  async signOut(): Promise<void> {
    await this.pushNow();
    await this.backend.auth.signOut();
    this.session = null;
    this.resetLocal();
    this.emit();
  }

  async rename(nickname: string): Promise<void> {
    this.session = await this.backend.auth.updateNickname(nickname);
    this.emit();
  }

  async deleteAccount(): Promise<void> {
    const s = this.session;
    if (!s) throw new AuthError('no-session');
    await this.backend.cloud.deleteUserData(s.userId);
    await this.backend.auth.deleteAccount();
    this.session = null;
    this.resetLocal();
    this.emit();
  }

  private async pushNow(): Promise<void> {
    const s = this.session;
    if (s) await this.backend.cloud.pushProgress(s.userId, this.progress.data).catch(() => undefined);
  }

  private resetLocal(): void {
    const fresh = defaultSave();
    fresh.streak = { ...this.progress.data.streak }; // the device's daily visit streak is not an account asset
    fresh.rewardDay = this.progress.data.rewardDay;
    this.replaceLocal(fresh);
  }

  // ───────────── runs + leaderboard ─────────────

  async submit(g: Game, mode: RunMode, seed: string): Promise<SubmitStatus> {
    if (mode === 'practice') return { kind: 'skipped', why: 'practice' };
    const s = this.session;
    if (!s) return { kind: 'skipped', why: 'signed-out' };
    const run: RunSubmission = {
      mode: mode === 'daily' ? 'daily' : 'casual',
      seed: seedToInt(seed),
      score: g.score,
      level: g.level,
      maxCombo: g.maxCombo,
      durationMs: Math.round(g.elapsed * 1000),
      clientVersion: this.version,
    };
    try {
      const r = await this.backend.cloud.submitRun(s.userId, s.nickname, run);
      if (r.queued) return { kind: 'queued' };
      if (!r.verified) return { kind: 'rejected', reason: r.reason ?? 'unknown' };
      const lb = await this.leaderboard(mode === 'daily' ? 'daily' : 'all').catch(() => null);
      return { kind: 'verified', rank: lb?.me?.rank ?? null };
    } catch {
      return { kind: 'error' };
    }
  }

  async flush(): Promise<number> {
    const s = this.session;
    return s ? this.backend.cloud.flush(s.userId).catch(() => 0) : 0;
  }

  pendingCount(): number {
    const s = this.session;
    return s ? this.backend.cloud.pending().filter((p) => p.userId === s.userId).length : 0;
  }

  leaderboard(period: Period): Promise<LbResult> {
    return this.backend.cloud.fetchLeaderboard({
      period, limit: 50, aroundUser: this.session?.userId ?? null, dailySeed: seedToInt(this.progress.todayKey),
    });
  }
}
