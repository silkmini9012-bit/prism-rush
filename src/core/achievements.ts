// Achievements: pure, derived from the save (lifetime records + counters). No extra tracking.
import { totalPurchases, UPGRADES } from './meta';
import type { Save } from './save';

export interface AchievementDef {
  id: string;
  /** progress value + target for the bar */
  value(s: Save): number;
  target: number;
}

const LAB_MAX = UPGRADES.reduce((n, u) => n + u.costs.length, 0);

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  { id: 'firstSplit', value: (s) => s.records.prisms, target: 1 },
  { id: 'perfect', value: (s) => s.records.perfects, target: 1 },
  { id: 'combo9', value: (s) => s.records.maxCombo, target: 9 },
  { id: 'level10', value: (s) => s.records.maxLevel, target: 10 },
  { id: 'score10k', value: (s) => s.best, target: 10_000 },
  { id: 'score50k', value: (s) => s.best, target: 50_000 },
  { id: 'prism100', value: (s) => s.records.prisms, target: 100 },
  { id: 'bomb50', value: (s) => s.records.bombs, target: 50 },
  { id: 'blocks1k', value: (s) => s.totalDestroyed, target: 1000 },
  { id: 'streak7', value: (s) => s.streak.best, target: 7 },
  { id: 'daily7', value: (s) => s.daily.count, target: 7 },
  { id: 'labMax', value: (s) => Math.max(s.labPurchases, totalPurchases(s.upgrades)), target: LAB_MAX },
];

export interface AchievementState {
  id: string;
  value: number;
  target: number;
  done: boolean;
}

export function achievementStates(s: Save): AchievementState[] {
  return ACHIEVEMENTS.map((a) => {
    const v = Math.min(a.target, a.value(s));
    return { id: a.id, value: v, target: a.target, done: v >= a.target };
  });
}

/** Achievements completed but not yet announced (ids in `s.achievements`). */
export function newlyUnlocked(s: Save): string[] {
  return achievementStates(s).filter((a) => a.done && !s.achievements.includes(a.id)).map((a) => a.id);
}
