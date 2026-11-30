// Auth adapter. LocalAuth (device accounts) always works; SupabaseAuth (src/platform/supabase.ts)
// is loaded only when VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY are set (see backend.ts).
import { KV, readJSON, writeJSON } from './kv';
import { hashPassword, PasswordRecord, randomId, verifyPassword } from './password';

export type Provider = 'local' | 'supabase';

export interface Session {
  userId: string;
  nickname: string;
  email: string | null;
  guest: boolean;
  provider: Provider;
}

export type AuthErrorCode =
  | 'email-invalid' | 'password-short' | 'nickname-invalid' | 'nickname-taken' | 'email-taken'
  | 'bad-credentials' | 'no-session' | 'offline' | 'unknown';

export class AuthError extends Error {
  constructor(readonly code: AuthErrorCode, message?: string) {
    super(message ?? code);
  }
}

export interface AuthProvider {
  readonly provider: Provider;
  signUpEmail(email: string, password: string, nickname: string): Promise<Session>;
  signInEmail(email: string, password: string): Promise<Session>;
  signInGuest(): Promise<Session>;
  signOut(): Promise<void>;
  getSession(): Promise<Session | null>;
  onAuthChange(cb: (s: Session | null) => void): () => void;
  updateNickname(nickname: string): Promise<Session>;
  deleteAccount(): Promise<void>;
}

// ───────────── validation (shared with the Supabase adapter and the SQL constraints) ─────────────

export const NICK_RE = /^[\p{L}\p{N}_\-. ]{2,16}$/u;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const MIN_PASSWORD = 8;

export function normEmail(e: string): string {
  return e.trim().toLowerCase();
}

export function validateSignUp(email: string, password: string, nickname: string): AuthErrorCode | null {
  if (!EMAIL_RE.test(normEmail(email))) return 'email-invalid';
  if (password.length < MIN_PASSWORD) return 'password-short';
  return validateNickname(nickname);
}

export function validateNickname(n: string): AuthErrorCode | null {
  const t = n.trim();
  return t.length >= 2 && [...t].length <= 16 && NICK_RE.test(t) ? null : 'nickname-invalid';
}

// ───────────── LocalAuth ─────────────

interface LocalUser {
  id: string;
  email: string | null;
  nickname: string;
  guest: boolean;
  pw: PasswordRecord | null;
  createdAt: number;
}

const USERS = 'prismrush.accounts.v1';
const SESSION = 'prismrush.session.v1';

export class LocalAuth implements AuthProvider {
  readonly provider = 'local' as const;
  private listeners = new Set<(s: Session | null) => void>();

  constructor(private kv: KV, private iterations?: number) {}

  private users(): LocalUser[] {
    return readJSON<LocalUser[]>(this.kv, USERS, []);
  }

  private saveUsers(u: LocalUser[]): void {
    writeJSON(this.kv, USERS, u);
  }

  /** nickname lookup for leaderboards (LocalCloud) */
  nicknameOf(id: string): string | null {
    return this.users().find((u) => u.id === id)?.nickname ?? null;
  }

  private toSession(u: LocalUser): Session {
    return { userId: u.id, nickname: u.nickname, email: u.email, guest: u.guest, provider: 'local' };
  }

  private setSession(u: LocalUser | null): Session | null {
    if (u) writeJSON(this.kv, SESSION, { userId: u.id });
    else this.kv.remove(SESSION);
    const s = u ? this.toSession(u) : null;
    for (const l of this.listeners) l(s);
    return s;
  }

  private nickTaken(n: string, exceptId: string | null): boolean {
    const k = n.trim().toLowerCase();
    return this.users().some((u) => u.id !== exceptId && u.nickname.toLowerCase() === k);
  }

  async signUpEmail(email: string, password: string, nickname: string): Promise<Session> {
    const bad = validateSignUp(email, password, nickname);
    if (bad) throw new AuthError(bad);
    const e = normEmail(email);
    const users = this.users();
    if (users.some((u) => u.email === e)) throw new AuthError('email-taken');
    const cur = await this.getSession();
    // a guest signing up keeps its id → its runs and progress carry over
    const upgrading = cur?.guest ? users.find((u) => u.id === cur.userId) ?? null : null;
    if (this.nickTaken(nickname, upgrading?.id ?? null)) throw new AuthError('nickname-taken');
    const pw = await hashPassword(password, this.iterations);
    let user: LocalUser;
    if (upgrading) {
      user = { ...upgrading, email: e, nickname: nickname.trim(), guest: false, pw };
      users[users.indexOf(upgrading)] = user;
    } else {
      user = { id: randomId(), email: e, nickname: nickname.trim(), guest: false, pw, createdAt: Date.now() };
      users.push(user);
    }
    this.saveUsers(users);
    return this.setSession(user)!;
  }

  async signInEmail(email: string, password: string): Promise<Session> {
    const u = this.users().find((x) => x.email === normEmail(email));
    if (!u || !u.pw || !(await verifyPassword(password, u.pw))) throw new AuthError('bad-credentials');
    return this.setSession(u)!;
  }

  async signInGuest(): Promise<Session> {
    const users = this.users();
    let nick = '';
    do nick = `Guest-${Math.floor(1000 + Math.random() * 9000)}`; while (this.nickTaken(nick, null));
    const u: LocalUser = { id: randomId(), email: null, nickname: nick, guest: true, pw: null, createdAt: Date.now() };
    users.push(u);
    this.saveUsers(users);
    return this.setSession(u)!;
  }

  async signOut(): Promise<void> {
    this.setSession(null);
  }

  async getSession(): Promise<Session | null> {
    const s = readJSON<{ userId?: string }>(this.kv, SESSION, {});
    const u = s.userId ? this.users().find((x) => x.id === s.userId) : undefined;
    return u ? this.toSession(u) : null;
  }

  onAuthChange(cb: (s: Session | null) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  async updateNickname(nickname: string): Promise<Session> {
    const cur = await this.getSession();
    if (!cur) throw new AuthError('no-session');
    const bad = validateNickname(nickname);
    if (bad) throw new AuthError(bad);
    if (this.nickTaken(nickname, cur.userId)) throw new AuthError('nickname-taken');
    const users = this.users();
    const u = users.find((x) => x.id === cur.userId)!;
    u.nickname = nickname.trim();
    this.saveUsers(users);
    return this.setSession(u)!;
  }

  async deleteAccount(): Promise<void> {
    const cur = await this.getSession();
    if (!cur) throw new AuthError('no-session');
    this.saveUsers(this.users().filter((u) => u.id !== cur.userId));
    this.setSession(null);
  }
}
