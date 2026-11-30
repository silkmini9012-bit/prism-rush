// Save schema + migration. Pure (no localStorage) so it is unit-tested in Node.
import { newStreak, StreakState } from './daily';
import { emptyLevels, ThemeId, THEME_RULES, UpgradeLevels, UPGRADES } from './meta';

export interface Settings {
  music: boolean;
  sfx: boolean;
  haptics: boolean;
  theme: ThemeId;
}

export interface DailyRecord {
  score: number;
  level: number;
  combo: number;
  card: string;
}

export interface SaveV2 {
  v: 2;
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
}

export const defaultSave = (): SaveV2 => ({
  v: 2,
  best: 0,
  totalDestroyed: 0,
  plays: 0,
  settings: { music: true, sfx: true, haptics: true, theme: 'neon' },
  shards: 0,
  shardsEarned: 0,
  upgrades: emptyLevels(),
  labPurchases: 0,
  streak: newStreak(),
  rewardDay: -1,
  daily: { records: {}, best: 0, count: 0 },
  missions: { dateKey: '', progress: [0, 0, 0], done: [false, false, false] },
});

const num = (v: unknown, d = 0, min = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.floor(v)) : d;
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/**
 * Accepts anything (v1 object, v2 object, garbage) and returns a valid v2 save.
 * v1 (`prismrush.v1`: best/totalDestroyed/plays/settings) is preserved field by field.
 */
export function migrate(raw: unknown): SaveV2 {
  const d = defaultSave();
  const r = obj(raw);
  const s = obj(r.settings);
  const themeOk = THEME_RULES.some((t) => t.id === s.theme);
  const out: SaveV2 = {
    v: 2,
    best: num(r.best),
    totalDestroyed: num(r.totalDestroyed),
    plays: num(r.plays),
    settings: {
      music: bool(s.music, true),
      sfx: bool(s.sfx, true),
      haptics: bool(s.haptics, true),
      theme: themeOk ? (s.theme as ThemeId) : 'neon',
    },
    shards: num(r.shards),
    shardsEarned: num(r.shardsEarned),
    upgrades: emptyLevels(),
    labPurchases: num(r.labPurchases),
    streak: d.streak,
    rewardDay: num(r.rewardDay, -1, -1),
    daily: d.daily,
    missions: d.missions,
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
