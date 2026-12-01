// Save schema + migration. Pure (no localStorage) so it is unit-tested in Node.
import { newStreak, StreakState } from './daily';
import { emptyLevels, SKIN_IDS, SKIN_RULES, SkinId, ThemeId, THEME_RULES, UpgradeLevels, UPGRADES } from './meta';

export type Quality = 'auto' | 'high' | 'medium' | 'low';
/** 0 = off, 1 = light, 2 = strong */
export type HapticLevel = 0 | 1 | 2;

export interface Settings {
  music: boolean;
  sfx: boolean;
  haptics: HapticLevel;
  theme: ThemeId;
  /** v3: next-row preview strip */
  preview: boolean;
  /** v3: render quality (auto steps down when fps < 45 for 3 s) */
  quality: Quality;
  /** v3: accessibility — reduced screen shake / zoom punch */
  reduceShake: boolean;
  /** v5: selected ball skin (device-local, never uploaded) */
  ballSkin: SkinId;
}

/** v3: lifetime bests feeding achievements */
export interface Records {
  maxCombo: number;
  maxLevel: number;
  prisms: number;
  bombs: number;
  perfects: number;
  /** v5: lifetime prism splits (STAR skin) */
  splits: number;
}

export interface DailyRecord {
  score: number;
  level: number;
  combo: number;
  card: string;
}

/** v4: one-line tips shown once each (stage 5 gimmicks) */
/** 'aim' (5C) = the drag-to-aim hint, retired after the first 3 turns ever */
export const TIP_IDS = ['fever', 'mirror', 'shield', 'boss', 'aim'] as const;
export type TipId = (typeof TIP_IDS)[number];

export interface Save {
  v: 5;
  best: number;
  totalDestroyed: number;
  plays: number;
  settings: Settings;
  shards: number;
  shardsEarned: number;
  upgrades: UpgradeLevels;
  labPurchases: number;
  streak: StreakState;
  /** UTC day the daily chest was last opened, -1 = never */
  rewardDay: number;
  daily: {
    /** dateKey → the one recorded attempt of that day */
    records: Record<string, DailyRecord>;
    best: number;
    count: number;
  };
  missions: {
    dateKey: string;
    progress: number[];
    done: boolean[];
  };
  /** v3: first-run tutorial finished or skipped */
  tutorialDone: boolean;
  /** v3: tutorial reward (30 shards) granted */
  tutorialRewarded: boolean;
  records: Records;
  /** v3: achievement ids already announced */
  achievements: string[];
  /** v4: tips already shown (each once) */
  tips: TipId[];
  /** v5: skins bought with shards (GOLD) */
  skins: SkinId[];
}

/** kept for the many call sites written against v2 — the shape is the current schema */
export type SaveV2 = Save;

export const SAVE_VERSION = 5;

export const defaultSave = (): Save => ({
  v: 5,
  best: 0,
  totalDestroyed: 0,
  plays: 0,
  settings: { music: true, sfx: true, haptics: 2, theme: 'neon', preview: true, quality: 'auto', reduceShake: false, ballSkin: 'orb' },
  shards: 0,
  shardsEarned: 0,
  upgrades: emptyLevels(),
  labPurchases: 0,
  streak: newStreak(),
  rewardDay: -1,
  daily: { records: {}, best: 0, count: 0 },
  missions: { dateKey: '', progress: [0, 0, 0], done: [false, false, false] },
  tutorialDone: false,
  tutorialRewarded: false,
  records: { maxCombo: 0, maxLevel: 0, prisms: 0, bombs: 0, perfects: 0, splits: 0 },
  achievements: [],
  tips: [],
  skins: [],
});

const num = (v: unknown, d = 0, min = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.floor(v)) : d;
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/**
 * Accepts anything (v1/v2/v3/v4 object, garbage) and returns a valid current (v5) save.
 * v4 → v5 adds `settings.ballSkin` (orb), `skins` (bought, empty) and `records.splits`
 * (seeded from lifetime prisms broken: every broken prism split a ball at least once).
 * v3 → v4 only adds `tips` (empty → returning players see each new-gimmick tip once).
 * v1 (`prismrush.v1`: best/totalDestroyed/plays/settings) is preserved field by field.
 */
export function migrate(raw: unknown): Save {
  const d = defaultSave();
  const r = obj(raw);
  const s = obj(r.settings);
  const themeOk = THEME_RULES.some((t) => t.id === s.theme);
  const out: Save = {
    v: 5,
    best: num(r.best),
    totalDestroyed: num(r.totalDestroyed),
    plays: num(r.plays),
    settings: {
      music: bool(s.music, true),
      sfx: bool(s.sfx, true),
      // v1/v2 stored a boolean → true = strong, false = off
      haptics: typeof s.haptics === 'boolean' ? (s.haptics ? 2 : 0) : (Math.min(2, num(s.haptics, 2)) as HapticLevel),
      theme: themeOk ? (s.theme as ThemeId) : 'neon',
      preview: bool(s.preview, true),
      quality: ['auto', 'high', 'medium', 'low'].includes(s.quality as string) ? (s.quality as Quality) : 'auto',
      reduceShake: bool(s.reduceShake, false),
      ballSkin: SKIN_IDS.includes(s.ballSkin as SkinId) ? (s.ballSkin as SkinId) : 'orb',
    },
    shards: num(r.shards),
    shardsEarned: num(r.shardsEarned),
    upgrades: emptyLevels(),
    labPurchases: num(r.labPurchases),
    streak: d.streak,
    rewardDay: num(r.rewardDay, -1, -1),
    daily: d.daily,
    missions: d.missions,
    // v1/v2 players have already played: never push the first-run tutorial on them
    tutorialDone: bool(r.tutorialDone, num(r.plays) > 0),
    tutorialRewarded: bool(r.tutorialRewarded, false),
    records: d.records,
    achievements: Array.isArray(r.achievements) ? r.achievements.filter((x): x is string => typeof x === 'string').slice(0, 64) : [],
    tips: Array.isArray(r.tips) ? TIP_IDS.filter((id) => (r.tips as unknown[]).includes(id)) : [],
    skins: Array.isArray(r.skins) ? SKIN_RULES.filter((k) => k.price !== undefined && (r.skins as unknown[]).includes(k.id)).map((k) => k.id) : [],
  };
  const rc = obj(r.records);
  out.records = {
    maxCombo: Math.min(99, num(rc.maxCombo)), maxLevel: num(rc.maxLevel), prisms: num(rc.prisms), bombs: num(rc.bombs), perfects: num(rc.perfects),
    splits: num(rc.splits, num(rc.prisms)),
  };
  const up = obj(r.upgrades);
  for (const u of UPGRADES) out.upgrades[u.id] = Math.min(u.costs.length, num(up[u.id]));
  const st = obj(r.streak);
  out.streak = {
    lastDay: num(st.lastDay, -1, -1),
    current: num(st.current),
    best: num(st.best),
    shieldWeek: num(st.shieldWeek, -1, -1),
  };
  const dl = obj(r.daily);
  const recs = obj(dl.records);
  const records: Record<string, DailyRecord> = {};
  for (const k of Object.keys(recs)) {
    if (!/^\d{8}$/.test(k)) continue;
    const x = obj(recs[k]);
    records[k] = { score: num(x.score), level: num(x.level, 1), combo: num(x.combo), card: typeof x.card === 'string' ? x.card : '' };
  }
  out.daily = { records, best: num(dl.best), count: num(dl.count, Object.keys(records).length) };
  const m = obj(r.missions);
  const prog = Array.isArray(m.progress) ? m.progress : [];
  const done = Array.isArray(m.done) ? m.done : [];
  out.missions = {
    dateKey: typeof m.dateKey === 'string' ? m.dateKey : '',
    progress: [0, 1, 2].map((i) => num(prog[i])),
    done: [0, 1, 2].map((i) => bool(done[i], false)),
  };
  return out;
}

/** Mark a tip as shown. Returns true only the first time (caller shows the tip then). */
export function takeTip(save: Save, id: TipId): boolean {
  if (save.tips.includes(id)) return false;
  save.tips.push(id);
  return true;
}
