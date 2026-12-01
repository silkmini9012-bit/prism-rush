// Stage 3 unit tests: local auth hashing, progress merge, score validation, leaderboard ranking,
// offline queue, migration preservation. Runs in Node 22 (Web Crypto is global).
import { AuthError, LocalAuth, validateNickname, validateSignUp } from '../src/platform/auth';
import { LocalCloud, OfflineError, QueuedCloud, QUEUE_MAX, CloudProvider, SubmitResult } from '../src/platform/cloud';
import { MemoryKV } from '../src/platform/kv';
import { PBKDF2_ITERATIONS, hashPassword, verifyPassword } from '../src/platform/password';
import { mergeProgress, seedToInt } from '../src/core/sync';
import { defaultSave, migrate } from '../src/core/save';
import { checkRun, maxScoreFor, MIN_DURATION_MS, RunSubmission } from '../src/core/verify';
import { compareRuns, leaderboard, rank, RunRecord } from '../src/core/leaderboard';

let passed = 0;
function check(name: string, cond: boolean, info = ''): void {
  if (!cond) { console.error(`✗ ${name} ${info}`); process.exit(1); }
  console.log(`✓ ${name}`);
  passed++;
}
async function throwsCode(p: Promise<unknown>, code: string): Promise<boolean> {
  try { await p; return false; } catch (e) { return e instanceof AuthError && e.code === code; }
}
const run = (o: Partial<RunSubmission> = {}): RunSubmission => ({
  mode: 'casual', seed: 1, score: 100, level: 1, maxCombo: 1, durationMs: 30_000, clientVersion: 't', ...o,
});

(async () => {
  // ───────────── password hashing ─────────────
  const rec = await hashPassword('correct horse');
  check('pbkdf2: 120,000 iterations, 16-byte salt, 256-bit key', rec.iterations === PBKDF2_ITERATIONS && PBKDF2_ITERATIONS === 120_000 &&
    rec.salt.length === 32 && rec.hash.length === 64 && rec.algo === 'PBKDF2-SHA256');
  check('pbkdf2: correct password verifies', await verifyPassword('correct horse', rec));
  check('pbkdf2: wrong password fails', !(await verifyPassword('correct hors', rec)));
  const rec2 = await hashPassword('correct horse');
  check('pbkdf2: random salt → different hash for same password', rec2.salt !== rec.salt && rec2.hash !== rec.hash);
  check('pbkdf2: record never contains the password', !JSON.stringify(rec).includes('correct'));

  // ───────────── LocalAuth ─────────────
  const kv = new MemoryKV();
  const auth = new LocalAuth(kv, 1000); // fewer iterations keep the suite fast; production = 120k
  check('validate: email/password/nickname rules', validateSignUp('bad', 'x'.repeat(8), 'ok') === 'email-invalid' &&
    validateSignUp('a@b.io', 'short', 'ok') === 'password-short' && validateSignUp('a@b.io', '12345678', 'x') === 'nickname-invalid' &&
    validateNickname('x'.repeat(17)) === 'nickname-invalid' && validateNickname('프리즘왕') === null && validateSignUp('a@b.io', '12345678', 'Neo') === null);
  const g = await auth.signInGuest();
  check('guest: instant session with Guest- nickname', g.guest && /^Guest-\d{4}$/.test(g.nickname) && (await auth.getSession())?.userId === g.userId);
  const up = await auth.signUpEmail('Neo@Matrix.io', 'redpill123', 'Neo');
  check('guest → sign-up keeps the same user id', up.userId === g.userId && !up.guest && up.email === 'neo@matrix.io');
  const stored = kv.get('prismrush.accounts.v1')!;
  check('stored account has salt+hash, no plaintext password', !stored.includes('redpill123') && /"hash":"[0-9a-f]{64}"/.test(stored));
  await auth.signOut();
  check('sign-out clears the session', (await auth.getSession()) === null);
  check('wrong password → bad-credentials', await throwsCode(auth.signInEmail('neo@matrix.io', 'bluepill1'), 'bad-credentials'));
  check('unknown email → bad-credentials (no account enumeration)', await throwsCode(auth.signInEmail('x@y.io', 'redpill123'), 'bad-credentials'));
  const back = await auth.signInEmail(' NEO@matrix.io ', 'redpill123');
  check('sign-in is case/space-insensitive on email', back.userId === g.userId);
  check('duplicate email rejected', await throwsCode(auth.signUpEmail('neo@matrix.io', 'whatever1', 'Neo2'), 'email-taken'));
  await auth.signOut();
  check('duplicate nickname (case-insensitive) rejected', await throwsCode(auth.signUpEmail('t@x.io', 'whatever1', 'neo'), 'nickname-taken'));
  await auth.signInEmail('neo@matrix.io', 'redpill123');
  const renamed = await auth.updateNickname('Morpheus');
  check('updateNickname validates + persists', renamed.nickname === 'Morpheus' && auth.nicknameOf(g.userId) === 'Morpheus');
  let fired = 0;
  const off = auth.onAuthChange(() => fired++);
  await auth.signOut(); off(); await auth.signInEmail('neo@matrix.io', 'redpill123');
  check('onAuthChange fires and unsubscribes', fired === 1);
  await auth.deleteAccount();
  check('deleteAccount removes the user and signs out', (await auth.getSession()) === null &&
    await throwsCode(auth.signInEmail('neo@matrix.io', 'redpill123'), 'bad-credentials'));

  // ───────────── progress merge ─────────────
  const a = migrate({ best: 900, shards: 40, plays: 9, totalDestroyed: 100, upgrades: { damage: 2, startBalls: 0 }, labPurchases: 2,
    streak: { lastDay: 100, current: 3, best: 5, shieldWeek: 10 }, settings: { theme: 'gold', music: false },
    daily: { records: { '20261201': { score: 500, level: 3, combo: 2, card: 'A' } }, best: 500, count: 1 },
    missions: { dateKey: '20261201', progress: [3, 0, 7], done: [false, false, true] } });
  const b = migrate({ best: 1200, shards: 10, plays: 4, totalDestroyed: 300, upgrades: { damage: 1, startBalls: 2 }, labPurchases: 3,
    streak: { lastDay: 101, current: 1, best: 4, shieldWeek: 11 }, settings: { theme: 'ice', music: true },
    daily: { records: { '20261201': { score: 800, level: 4, combo: 3, card: 'B' }, '20261130': { score: 50, level: 1, combo: 1, card: 'C' } }, best: 800, count: 2 },
    missions: { dateKey: '20261201', progress: [5, 2, 1], done: [true, false, false] } });
  const m = mergeProgress(a, b);
  check('merge: best/shards/plays/destroyed take max', m.best === 1200 && m.shards === 40 && m.plays === 9 && m.totalDestroyed === 300);
  check('merge: upgrades per id take max', m.upgrades.damage === 2 && m.upgrades.startBalls === 2 && m.labPurchases === 3);
  check('merge: streak fields take max', m.streak.current === 3 && m.streak.best === 5 && m.streak.lastDay === 101 && m.streak.shieldWeek === 11);
  check('merge: daily records union, higher score wins per day', m.daily.records['20261201']!.card === 'B' && !!m.daily.records['20261130'] && m.daily.count === 2 && m.daily.best === 800);
  check('merge: same-day missions max/OR', m.missions.progress.join() === '5,2,7' && m.missions.done.join() === 'true,false,true');
  check('merge: device settings stay local', m.settings.theme === 'ice' && m.settings.music === true);
  const old = migrate({ ...a, missions: { dateKey: '20261130', progress: [9, 9, 9], done: [true, true, true] } });
  check('merge: newer mission day wins over stale one', mergeProgress(old, b).missions.dateKey === '20261201' && mergeProgress(old, b).missions.progress[0] === 5);
  check('merge: commutative on counters, idempotent', JSON.stringify(mergeProgress(m, m)) === JSON.stringify(m) &&
    mergeProgress(b, a).best === m.best && mergeProgress(b, a).upgrades.damage === 2);
  check('merge: empty server never loses local progress', JSON.stringify({ ...mergeProgress(defaultSave(), b), settings: null }) === JSON.stringify({ ...b, settings: null }));

  // stage 1 & 2 saves survive migration + a merge with an empty account
  const v1 = { best: 4170, totalDestroyed: 27, plays: 2, settings: { music: false, sfx: true, haptics: true } };
  const v1m = mergeProgress(defaultSave(), migrate(v1));
  check('migration: stage-1 save preserved through account merge', v1m.best === 4170 && v1m.plays === 2 && v1m.totalDestroyed === 27 && v1m.settings.music === false);
  const v2 = { v: 2, best: 12480, shards: 333, upgrades: { startBalls: 1, revive: 1 }, labPurchases: 2, streak: { lastDay: 20000, current: 4, best: 6, shieldWeek: 2857 },
    daily: { records: { '20261130': { score: 12480, level: 7, combo: 9, card: 'PRISM RUSH #20261130' } }, best: 12480, count: 1 }, settings: { theme: 'sunset' } };
  const v2m = mergeProgress(defaultSave(), migrate(v2));
  check('migration: stage-2 save (shards/lab/streak/daily) preserved', v2m.shards === 333 && v2m.upgrades.revive === 1 && v2m.streak.best === 6 &&
    v2m.daily.records['20261130']!.score === 12480 && v2m.settings.theme === 'sunset');

  // ───────────── score validation ─────────────
  check('verify: 19,999 ms → too-short', checkRun(run({ durationMs: MIN_DURATION_MS - 1 }), false) === 'too-short');
  check('verify: exactly 20,000 ms accepted', checkRun(run({ durationMs: MIN_DURATION_MS }), false) === null);
  const cap = maxScoreFor(5, 60_000);
  check('verify: score == cap accepted, cap+1 rejected', checkRun(run({ level: 5, durationMs: 60_000, score: cap }), false) === null &&
    checkRun(run({ level: 5, durationMs: 60_000, score: cap + 1 }), false) === 'score-cap');
  check('verify: cap grows with level and (sub-linearly) with time', maxScoreFor(6, 60_000) > cap && maxScoreFor(5, 240_000) > cap &&
    maxScoreFor(5, 240_000) < cap * 4 && maxScoreFor(5, 30_000) === cap);
  check('verify: same seed twice → duplicate-seed', checkRun(run(), true) === 'duplicate-seed');
  check('verify: malformed runs → bad-shape', checkRun(run({ score: -1 }), false) === 'bad-shape' && checkRun(run({ level: 0 }), false) === 'bad-shape' &&
    checkRun(run({ maxCombo: 100 }), false) === 'bad-shape' && checkRun(run({ maxCombo: 42 }), false) !== 'bad-shape' && checkRun(run({ score: 1.5 }), false) === 'bad-shape' &&
    checkRun({ ...run(), mode: 'evil' as 'daily' }, false) === 'bad-shape');
  check('seedToInt: daily key verbatim, casual hash fits int4', seedToInt('20261201') === 20261201 &&
    seedToInt('20261201-5') >= 0 && seedToInt('20261201-5') <= 0x7fffffff && seedToInt('20261201-5') !== seedToInt('20261201-6'));

  // ───────────── leaderboard ─────────────
  const R = (userId: string, score: number, createdAt: number, o: Partial<RunRecord> = {}): RunRecord => ({
    userId, nickname: userId.toUpperCase(), mode: 'casual', seed: 1, score, level: 3, maxCombo: 2, createdAt, verified: true, ...o,
  });
  const NOW = 1_000_000_000_000;
  const runs = [R('a', 500, NOW - 10), R('b', 900, NOW - 5), R('c', 500, NOW - 20), R('a', 700, NOW - 1), R('d', 300, NOW - 3, { verified: false })];
  const ranked = rank(runs.filter((r) => r.verified), 'c');
  check('lb: sorted by score desc, one best per user', ranked.map((e) => `${e.userId}${e.score}`).join() === 'b900,a700,c500');
  const tie = rank([R('x', 100, 5), R('y', 100, 3), R('z', 50, 1)], null);
  check('lb: ties share rank (1-1-3), earlier run listed first', tie.map((e) => `${e.userId}${e.rank}`).join() === 'y1,x1,z3');
  check('lb: unverified runs never ranked', leaderboard(runs, 'all', { now: NOW, dailySeed: 0, meId: null }).top.every((e) => e.userId !== 'd'));
  check('lb: compareRuns stable on full tie (userId)', compareRuns(R('a', 1, 1), R('b', 1, 1)) < 0);
  const many = Array.from({ length: 120 }, (_, i) => R(`u${String(i).padStart(3, '0')}`, 10_000 - i * 10, NOW - i));
  const lb = leaderboard(many, 'all', { now: NOW, dailySeed: 0, meId: 'u080' });
  check('lb: top 50 + my ±3 window when outside top', lb.top.length === 50 && lb.around.length === 7 &&
    lb.around[3]!.me && lb.around[0]!.rank === 78 && lb.around[6]!.rank === 84 && lb.me!.rank === 81 && lb.total === 120);
  const inTop = leaderboard(many, 'all', { now: NOW, dailySeed: 0, meId: 'u010' });
  check('lb: no extra window when I am in the top 50', inTop.around.length === 0 && inTop.me!.rank === 11 && inTop.top[10]!.me);
  const per = [R('a', 100, NOW - 8 * 86_400_000), R('b', 50, NOW - 86_400_000), R('c', 80, NOW, { mode: 'daily', seed: 20261201 }), R('e', 999, NOW, { mode: 'daily', seed: 20261130 })];
  check('lb: weekly excludes runs older than 7 days', leaderboard(per, 'weekly', { now: NOW, dailySeed: 0, meId: null }).top.map((e) => e.userId).join() === 'e,c,b');
  check('lb: today = daily-mode runs on today\'s seed only', leaderboard(per, 'daily', { now: NOW, dailySeed: 20261201, meId: null }).top.map((e) => e.userId).join() === 'c');
  check('lb: empty board handled', leaderboard([], 'all', { now: NOW, dailySeed: 0, meId: 'x' }).me === null);

  // ───────────── LocalCloud + offline queue ─────────────
  const ckv = new MemoryKV();
  const lc = new LocalCloud(ckv, () => null, () => NOW);
  const s1 = await lc.submitRun('u1', 'U1', run({ seed: 11, score: 500 }));
  const s2 = await lc.submitRun('u1', 'U1', run({ seed: 11, score: 900 }));
  const s3 = await lc.submitRun('u1', 'U1', run({ seed: 12, durationMs: 5000 }));
  check('LocalCloud: verifies, then duplicate seed + too-short are stored unverified', s1.verified && s2.reason === 'duplicate-seed' && s3.reason === 'too-short');
  check('LocalCloud: leaderboard shows only the verified run', (await lc.fetchLeaderboard({ period: 'all', limit: 50, aroundUser: 'u1', dailySeed: 0 })).top.map((e) => e.score).join() === '500');
  await lc.pushProgress('u1', migrate({ best: 42 }));
  check('LocalCloud: progress round-trips per user', (await lc.pullProgress('u1'))!.best === 42 && (await lc.pullProgress('u2')) === null);
  let online = false;
  const sent: number[] = [];
  const flaky: CloudProvider = {
    ...lc,
    pushProgress: lc.pushProgress.bind(lc), pullProgress: lc.pullProgress.bind(lc), fetchLeaderboard: lc.fetchLeaderboard.bind(lc), deleteUserData: lc.deleteUserData.bind(lc),
    async submitRun(_u, _n, r): Promise<SubmitResult> { if (!online) throw new OfflineError('down'); sent.push(r.seed); return { verified: true, reason: null }; },
  };
  const qkv = new MemoryKV();
  const qc = new QueuedCloud(flaky, qkv);
  for (let i = 0; i < 25; i++) await qc.submitRun('u1', 'U1', run({ seed: 100 + i }));
  check('queue: offline submits are buffered, capped at 20 (oldest dropped)', qc.pending().length === QUEUE_MAX && qc.pending()[0]!.run.seed === 105);
  await qc.submitRun('u2', 'U2', run({ seed: 999 }));
  online = true;
  const n = await qc.flush('u1');
  check('queue: flush sends this user\'s runs in order', n === 19 && sent.join() === Array.from({ length: 19 }, (_, i) => 106 + i).join());
  check('queue: other users\' items wait for their sign-in', qc.pending().length === 1 && qc.pending()[0]!.userId === 'u2');
  online = false;
  const q2 = await qc.submitRun('u2', 'U2', run({ seed: 1000 }));
  check('queue: submit result reports queued when offline', q2.queued === true && qc.pending().length === 2);

  console.log(`\n${passed} account/cloud checks passed`);
})();
