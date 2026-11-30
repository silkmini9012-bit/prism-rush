// Progress merge for cloud sync. Rule (stage 3 spec): every counter / level takes the MAX of both
// sides; the server copy is the base ("server-first"); device-only preferences (settings) stay local.
import { hashString } from './rng';
import { UPGRADES } from './meta';
import { migrate, SaveV2, TIP_IDS } from './save';

const max = Math.max;

export function mergeProgress(server: SaveV2, local: SaveV2): SaveV2 {
  const s = migrate(server), l = migrate(local);
  const out = migrate(s); // deep copy of the server side
  out.settings = { ...l.settings };
  out.best = max(s.best, l.best);
  out.totalDestroyed = max(s.totalDestroyed, l.totalDestroyed);
  out.plays = max(s.plays, l.plays);
  out.shards = max(s.shards, l.shards);
  out.shardsEarned = max(s.shardsEarned, l.shardsEarned);
  out.labPurchases = max(s.labPurchases, l.labPurchases);
  for (const u of UPGRADES) out.upgrades[u.id] = max(s.upgrades[u.id], l.upgrades[u.id]);
  out.streak = {
    lastDay: max(s.streak.lastDay, l.streak.lastDay),
    current: max(s.streak.current, l.streak.current),
    best: max(s.streak.best, l.streak.best),
    shieldWeek: max(s.streak.shieldWeek, l.streak.shieldWeek),
  };
  out.rewardDay = max(s.rewardDay, l.rewardDay);
  // daily records: union; same day on both sides → the higher score
  const recs = { ...s.daily.records };
  for (const [k, v] of Object.entries(l.daily.records)) if (!recs[k] || v.score > recs[k]!.score) recs[k] = v;
  out.daily = { records: recs, best: max(s.daily.best, l.daily.best), count: max(s.daily.count, l.daily.count, Object.keys(recs).length) };
  out.tutorialDone = s.tutorialDone || l.tutorialDone;
  out.tutorialRewarded = s.tutorialRewarded || l.tutorialRewarded;
  out.records = {
    maxCombo: max(s.records.maxCombo, l.records.maxCombo), maxLevel: max(s.records.maxLevel, l.records.maxLevel),
    prisms: max(s.records.prisms, l.records.prisms), bombs: max(s.records.bombs, l.records.bombs),
    perfects: max(s.records.perfects, l.records.perfects), splits: max(s.records.splits, l.records.splits),
  };
  out.skins = migrate({ skins: [...s.skins, ...l.skins] }).skins; // purchases: union
  out.achievements = [...new Set([...s.achievements, ...l.achievements])];
  out.tips = TIP_IDS.filter((id) => s.tips.includes(id) || l.tips.includes(id));
  // missions: same day → per-mission max / OR; different day → the newer day wins
  if (s.missions.dateKey === l.missions.dateKey) {
    out.missions = {
      dateKey: s.missions.dateKey,
      progress: [0, 1, 2].map((i) => max(s.missions.progress[i] ?? 0, l.missions.progress[i] ?? 0)),
      done: [0, 1, 2].map((i) => !!(s.missions.done[i] || l.missions.done[i])),
    };
  } else out.missions = migrate(s.missions.dateKey > l.missions.dateKey ? s : l).missions;
  return out;
}

/** True when merging `remote` into `local` would change anything worth saving. */
export function differs(a: SaveV2, b: SaveV2): boolean {
  return JSON.stringify({ ...a, settings: null }) !== JSON.stringify({ ...b, settings: null });
}

/** Run seed as the int the `runs.seed` column stores: daily = YYYYMMDD, casual = 31-bit hash. */
export function seedToInt(seed: string): number {
  return /^\d{8}$/.test(seed) ? Number(seed) : hashString(seed) >>> 1;
}
