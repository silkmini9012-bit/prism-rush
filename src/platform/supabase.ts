// Supabase adapters. This module is only reached through a dynamic import in backend.ts, so the
// SDK chunk is never downloaded when VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are absent.
// Uses the anon key only; every privileged check lives in SQL (RLS + SECURITY DEFINER RPCs).
import type { SupabaseClient, User } from '@supabase/supabase-js';
import type { LbEntry, LbResult } from '../core/leaderboard';
import { migrate, SaveV2 } from '../core/save';
import type { RunSubmission } from '../core/verify';
import { AuthError, AuthErrorCode, AuthProvider, Session, validateNickname, validateSignUp, normEmail } from './auth';
import { CloudProvider, LbQuery, OfflineError, SubmitResult } from './cloud';

function isNetwork(e: unknown): boolean {
  const m = String((e as { message?: string })?.message ?? e);
  return (typeof navigator !== 'undefined' && navigator.onLine === false) || /fetch|network|Failed to fetch|timeout/i.test(m);
}

function authCode(e: { message?: string; code?: string } | null): AuthErrorCode {
  const m = `${e?.code ?? ''} ${e?.message ?? ''}`.toLowerCase();
  if (/invalid login|invalid_credentials|invalid credentials/.test(m)) return 'bad-credentials';
  if (/already registered|already exists|user_already_exists|email_exists/.test(m)) return 'email-taken';
  if (/nickname|duplicate key|23505/.test(m)) return 'nickname-taken';
  if (/password/.test(m)) return 'password-short';
  if (/email/.test(m)) return 'email-invalid';
  return isNetwork(e) ? 'offline' : 'unknown';
}

export class SupabaseAuth implements AuthProvider {
  readonly provider = 'supabase' as const;

  constructor(private sb: SupabaseClient) {}

  private async toSession(u: User | null | undefined): Promise<Session | null> {
    if (!u) return null;
    const { data } = await this.sb.from('profiles').select('nickname').eq('id', u.id).maybeSingle();
    return {
      userId: u.id,
      nickname: (data?.nickname as string | undefined) ?? (u.user_metadata?.nickname as string | undefined) ?? 'Player',
      email: u.email ?? null,
      guest: u.is_anonymous === true,
      provider: 'supabase',
    };
  }

  async signUpEmail(email: string, password: string, nickname: string): Promise<Session> {
    const bad = validateSignUp(email, password, nickname);
    if (bad) throw new AuthError(bad);
    const { data: cur } = await this.sb.auth.getUser();
    if (cur.user?.is_anonymous) {
      // guest → permanent account: link email/password to the same user id (runs + progress carry over)
      const { data, error } = await this.sb.auth.updateUser({ email: normEmail(email), password, data: { nickname: nickname.trim() } });
      if (error) throw new AuthError(authCode(error), error.message);
      await this.setNick(nickname);
      return (await this.toSession(data.user))!;
    }
    const { data, error } = await this.sb.auth.signUp({ email: normEmail(email), password, options: { data: { nickname: nickname.trim() } } });
    if (error) throw new AuthError(authCode(error), error.message);
    if (!data.session) throw new AuthError('unknown', 'Check your inbox to confirm the email, then sign in.');
    return (await this.toSession(data.user))!;
  }

  async signInEmail(email: string, password: string): Promise<Session> {
    const { data, error } = await this.sb.auth.signInWithPassword({ email: normEmail(email), password });
    if (error) throw new AuthError(authCode(error), error.message);
    return (await this.toSession(data.user))!;
  }

  async signInGuest(): Promise<Session> {
    const { data, error } = await this.sb.auth.signInAnonymously();
    if (error) throw new AuthError(authCode(error), error.message);
    return (await this.toSession(data.user))!;
  }

  async signOut(): Promise<void> {
    await this.sb.auth.signOut();
  }

  async getSession(): Promise<Session | null> {
    const { data } = await this.sb.auth.getSession();
    return this.toSession(data.session?.user);
  }

  onAuthChange(cb: (s: Session | null) => void): () => void {
    const { data } = this.sb.auth.onAuthStateChange((_e, session) => { void this.toSession(session?.user).then(cb); });
    return () => data.subscription.unsubscribe();
  }

  private async setNick(nickname: string): Promise<void> {
    const { error } = await this.sb.rpc('set_nickname', { new_nickname: nickname.trim() });
    if (error) throw new AuthError(authCode(error), error.message);
  }

  async updateNickname(nickname: string): Promise<Session> {
    const bad = validateNickname(nickname);
    if (bad) throw new AuthError(bad);
    await this.setNick(nickname);
    const s = await this.getSession();
    if (!s) throw new AuthError('no-session');
    return s;
  }

  async deleteAccount(): Promise<void> {
    const { error } = await this.sb.rpc('delete_my_account');
    if (error) throw new AuthError(authCode(error), error.message);
    await this.sb.auth.signOut();
  }
}

type Row = { user_id: string; nickname: string; score: number; level: number; created_at: string };

export class SupabaseCloud implements CloudProvider {
  constructor(private sb: SupabaseClient) {}

  private fail(e: { message?: string } | null): never {
    if (isNetwork(e)) throw new OfflineError(e?.message ?? 'offline');
    throw new Error(e?.message ?? 'supabase error');
  }

  async pushProgress(userId: string, d: SaveV2): Promise<void> {
    const { error } = await this.sb.from('profiles').update({
      best_score: d.best, shards: d.shards, upgrades: d.upgrades,
      skins: { theme: d.settings.theme }, streak: d.streak.current, last_play: new Date().toISOString().slice(0, 10),
      progress: { ...d, settings: undefined },
    }).eq('id', userId);
    if (error) this.fail(error);
  }

  async pullProgress(userId: string): Promise<SaveV2 | null> {
    const { data, error } = await this.sb.from('profiles').select('progress').eq('id', userId).maybeSingle();
    if (error) this.fail(error);
    return data?.progress ? migrate(data.progress) : null;
  }

  async submitRun(_userId: string, _nickname: string, r: RunSubmission): Promise<SubmitResult> {
    const { data, error } = await this.sb.rpc('submit_run', {
      p_mode: r.mode, p_seed: r.seed, p_score: r.score, p_level: r.level, p_max_combo: r.maxCombo,
      p_duration_ms: r.durationMs, p_client_version: r.clientVersion,
    });
    if (error) this.fail(error);
    const res = (data ?? {}) as { verified?: boolean; reason?: string | null };
    return { verified: !!res.verified, reason: (res.reason ?? null) as SubmitResult['reason'] };
  }

  async fetchLeaderboard(q: LbQuery): Promise<LbResult> {
    const view = q.period === 'daily' ? 'leaderboard_daily' : q.period === 'weekly' ? 'leaderboard_weekly' : 'leaderboard_all';
    const COLS = 'user_id,nickname,score,level,created_at';
    const base = (count = false) => {
      const b = count ? this.sb.from(view).select('user_id', { count: 'exact', head: true }) : this.sb.from(view).select(COLS);
      return q.period === 'daily' ? b.eq('seed', q.dailySeed) : b;
    };
    const { data, error } = await base().order('score', { ascending: false }).order('created_at', { ascending: true }).limit(q.limit);
    if (error) this.fail(error);
    const rows = (data ?? []) as Row[];
    const toEntry = (r: Row, rank: number): LbEntry => ({
      rank, userId: r.user_id, nickname: r.nickname, score: r.score, level: r.level,
      createdAt: Date.parse(r.created_at), me: r.user_id === q.aroundUser,
    });
    // competition ranks inside the page
    const top: LbEntry[] = [];
    rows.forEach((r, i) => top.push(toEntry(r, i > 0 && rows[i - 1]!.score === r.score ? top[i - 1]!.rank : i + 1)));
    let me = top.find((e) => e.me) ?? null;
    let around: LbEntry[] = [];
    if (!me && q.aroundUser) {
      const mine = await base().eq('user_id', q.aroundUser).maybeSingle();
      const m = mine.data as Row | null;
      if (m) {
        const higher = await base(true).gt('score', m.score);
        const myRank = (higher.count ?? 0) + 1;
        me = toEntry(m, myRank);
        const above = await base().gt('score', m.score).order('score', { ascending: true }).limit(3);
        const below = await base().lt('score', m.score).order('score', { ascending: false }).limit(3);
        const a = ((above.data ?? []) as Row[]).reverse();
        around = [
          ...a.map((r, i) => toEntry(r, myRank - (a.length - i))),
          me,
          ...((below.data ?? []) as Row[]).map((r, i) => toEntry(r, myRank + 1 + i)),
        ];
      }
    }
    const total = await base(true);
    return { top, around, me, total: total.count ?? top.length };
  }

  async deleteUserData(): Promise<void> {
    /* cascades from delete_my_account() */
  }
}
