// Permanent progression ("the Lab"). Pure data + functions: no DOM, no randomness.

export type UpgradeId = 'startBalls' | 'damage' | 'comboWindow' | 'specialRate' | 'shardGain' | 'revive';

export interface UpgradeDef {
  id: UpgradeId;
  /** cost of going from level i to i+1 */
  costs: readonly number[];
}

export const UPGRADES: readonly UpgradeDef[] = [
  // v1.1.1 economy (tools/career.ts): first buy on run 3–5, everything maxed in ~40–60 runs
  { id: 'startBalls', costs: [180, 250, 380] },
  { id: 'damage', costs: [220, 280, 380, 480] },
  { id: 'comboWindow', costs: [160, 230, 340] },
  { id: 'specialRate', costs: [200, 260, 360] },
  { id: 'shardGain', costs: [170, 240, 340, 460] },
  { id: 'revive', costs: [650] },
];

export type UpgradeLevels = Record<UpgradeId, number>;

export const emptyLevels = (): UpgradeLevels => ({
  startBalls: 0, damage: 0, comboWindow: 0, specialRate: 0, shardGain: 0, revive: 0,
});

export function upgradeDef(id: UpgradeId): UpgradeDef {
  return UPGRADES.find((u) => u.id === id)!;
}

export function maxLevel(id: UpgradeId): number {
  return upgradeDef(id).costs.length;
}

/** Cost of the next level, or null when maxed. */
export function nextCost(levels: UpgradeLevels, id: UpgradeId): number | null {
  const lv = levels[id] ?? 0;
  const costs = upgradeDef(id).costs;
  return lv < costs.length ? costs[lv]! : null;
}

export function canBuy(levels: UpgradeLevels, shards: number, id: UpgradeId): boolean {
  const c = nextCost(levels, id);
  return c !== null && shards >= c;
}

/** Pure purchase. Returns the new levels + shards, or null if not affordable / maxed. */
export function buy(levels: UpgradeLevels, shards: number, id: UpgradeId): { levels: UpgradeLevels; shards: number } | null {
  const c = nextCost(levels, id);
  if (c === null || shards < c) return null;
  return { levels: { ...levels, [id]: levels[id] + 1 }, shards: shards - c };
}

// ───────────── effects ─────────────

/** Game levels at which each damage upgrade level adds +1 ball damage. */
export const DAMAGE_THRESHOLDS = [2, 6, 10, 14] as const;
export const COMBO_WINDOW_STEP = 0.08;
export const SPECIAL_RATE_STEP = 0.025;
export const SHARD_GAIN_STEP = 0.08;

/** Options the Game constructor accepts. All neutral by default (= daily-challenge loadout). */
export interface GameOptions {
  startBalls: number;
  /** extra ball damage unlocked at DAMAGE_THRESHOLDS[0..n-1] */
  damageTiers: number;
  comboWindowBonus: number;
  specialBonus: number;
  revives: number;
}

export const NEUTRAL_OPTIONS: Readonly<GameOptions> = {
  startBalls: 1, damageTiers: 0, comboWindowBonus: 0, specialBonus: 0, revives: 0,
};

export function gameOptionsFrom(levels: UpgradeLevels): GameOptions {
  return {
    startBalls: 1 + levels.startBalls,
    damageTiers: levels.damage,
    comboWindowBonus: levels.comboWindow * COMBO_WINDOW_STEP,
    specialBonus: levels.specialRate * SPECIAL_RATE_STEP,
    revives: levels.revive,
  };
}

/**
 * Bonus damage per hit at a given game level: +0.25 for every reached threshold the player owns.
 * Flat +1 per tier was simulated first and made runs endless (bot: 17 min, level 35), because it
 * halves every block's effective hp from level 2 on. The fraction is paid out deterministically
 * by a per-ball accumulator in Game (every 4th hit deals +1 per tier).
 */
export function damageBonus(tiers: number, gameLevel: number): number {
  let d = 0;
  for (let i = 0; i < tiers && i < DAMAGE_THRESHOLDS.length; i++) if (gameLevel >= DAMAGE_THRESHOLDS[i]!) d += 0.25;
  return d;
}

/**
 * SHARD reward for a finished run (v1.1.1): √score·K + rows·R + level·L, × (1 + 8%·shardGain).
 * v1.1.0 used floor(score/40)+rows·3+lv·5 → bot earned ~800–2300/run and maxed the Lab in ~6 runs,
 * because score grows super-linearly with level (hp tiers × combo). √ compresses that growth.
 */
export const SHARD_SCORE_K = 0.13;
export const SHARD_ROW = 0.3;
export const SHARD_LEVEL = 1;

export function shardsForRun(score: number, rowsCleared: number, level: number, shardGainLv = 0): number {
  const base = Math.sqrt(Math.max(0, score)) * SHARD_SCORE_K + rowsCleared * SHARD_ROW + level * SHARD_LEVEL;
  return Math.floor(base * (1 + SHARD_GAIN_STEP * shardGainLv));
}

export function totalPurchases(levels: UpgradeLevels): number {
  let n = 0;
  for (const u of UPGRADES) n += levels[u.id] ?? 0;
  return n;
}

// ───────────── themes (unlock rules only; colours live in src/render/themes.ts) ─────────────

export type ThemeId = 'neon' | 'ice' | 'cbDeut' | 'cbTrit' | 'sunset' | 'toxic' | 'royal' | 'gold';

export interface UnlockStats {
  bestStreak: number;
  totalDestroyed: number;
  labPurchases: number;
  dailyRecords: number;
}

export interface ThemeRule {
  id: ThemeId;
  /** null = free */
  need: null | { kind: keyof UnlockStats; value: number };
}

export const THEME_RULES: readonly ThemeRule[] = [
  { id: 'neon', need: null },
  { id: 'ice', need: null },
  // accessibility palettes are always free
  { id: 'cbDeut', need: null },
  { id: 'cbTrit', need: null },
  { id: 'sunset', need: { kind: 'bestStreak', value: 3 } },
  { id: 'toxic', need: { kind: 'totalDestroyed', value: 500 } },
  { id: 'royal', need: { kind: 'labPurchases', value: 10 } },
  { id: 'gold', need: { kind: 'dailyRecords', value: 7 } },
];

export function isThemeUnlocked(id: ThemeId, s: UnlockStats): boolean {
  const r = THEME_RULES.find((t) => t.id === id);
  if (!r) return false;
  return r.need === null || s[r.need.kind] >= r.need.value;
}
