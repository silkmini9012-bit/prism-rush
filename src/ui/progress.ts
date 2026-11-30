// Meta-progression controller: owns the save, applies the pure rules from src/core.
import {
  buildShareCard, dailyReward, deviceTz, liveProgress, localDateKey, localDay, Mission, missionsFor, msUntilNextLocalDay,
  RunStats, shieldAvailable, visit, VisitResult,
} from '../core/daily';
import type { Game } from '../core/game';
import {
  buy, buySkin, gameOptionsFrom, GameOptions, isSkinUnlocked, isThemeUnlocked, NEUTRAL_OPTIONS, shardsForRun, SKIN_RULES, SkinId, SkinStats,
  ThemeId, THEME_RULES, totalPurchases, UnlockStats, UpgradeId,
} from '../core/meta';
import type { DailyRecord, SaveV2 } from '../core/save';
import { newlyUnlocked } from '../core/achievements';
import { load, save } from './storage';

export type RunMode = 'normal' | 'daily' | 'practice';

export const TUTORIAL_REWARD = 30;

export const SHARE_URL = 'https://silkmini9012-bit.github.io/prism-rush/';

export interface LaunchInfo {
  streak: VisitResult;
  /** chest amount to offer, 0 if already opened today */
  chest: number;
  chestDay: number;
}

export interface RunResult {
  shards: number;
  isBest: boolean;
  mode: RunMode;
  dailyKey: string;
  card: string;
  newThemes: ThemeId[];
  newSkins: SkinId[];
  newAchievements: string[];
}

export class Progress {
  readonly data: SaveV2 = load();
  /** missions for today (regenerated when the UTC day rolls over) */
  missions: Mission[] = [];
  private runStats: RunStats = { maxCombo: 0, prisms: 0, rows: 0, maxBalls: 0, blocks: 0, level: 1, bombs: 0, score: 0 };

  constructor(private now: () => number = Date.now) {
    this.syncMissions();
  }

  persist(): void {
    save(this.data);
  }

  /** local calendar day; tz is read per call so travelling / DST is picked up */
  private day(): number {
    const n = this.now();
    return localDay(n, deviceTz(n));
  }

  get todayKey(): string {
    const n = this.now();
    return localDateKey(n, deviceTz(n));
  }

  get countdownMs(): number {
    const n = this.now();
    return msUntilNextLocalDay(n, deviceTz(n));
  }

  get shieldReady(): boolean {
    return shieldAvailable(this.data.streak, this.day());
  }

  todayRecord(): DailyRecord | null {
    return this.data.daily.records[this.todayKey] ?? null;
  }

  private syncMissions(): void {
    const key = this.todayKey;
    this.missions = missionsFor(key);
    if (this.data.missions.dateKey !== key) this.data.missions = { dateKey: key, progress: [0, 0, 0], done: [false, false, false] };
  }

  /** First thing on boot: register the visit (streak) and report the pending chest. */
  onLaunch(): LaunchInfo {
    const day = this.day();
    const r = visit(this.data.streak, day);
    this.data.streak = r.state;
    this.syncMissions();
    this.persist();
    const chest = this.data.rewardDay === day ? 0 : dailyReward(this.data.streak.current);
    return { streak: r.result, chest, chestDay: ((Math.max(1, this.data.streak.current) - 1) % 7) + 1 };
  }

  claimChest(): number {
    const day = this.day();
    if (this.data.rewardDay === day) return 0;
    const n = dailyReward(this.data.streak.current);
    this.data.rewardDay = day;
    this.addShards(n);
    this.persist();
    return n;
  }

  addShards(n: number): void {
    this.data.shards += n;
    this.data.shardsEarned += n;
  }

  /** Called for every destroyed block during a run; persisted at turn end / app hide. */
  onBlockDestroyed(): void {
    this.data.totalDestroyed++;
  }

  // ───────────── first-run tutorial ─────────────

  /** First run ever (or tutorial never finished/skipped) → welcome board + tutorial. */
  get needsTutorial(): boolean {
    return !this.data.tutorialDone;
  }

  /** Finished (true → +30 shards once) or skipped (false → no reward). */
  completeTutorial(finished: boolean): number {
    this.data.tutorialDone = true;
    let reward = 0;
    if (finished && !this.data.tutorialRewarded) {
      this.data.tutorialRewarded = true;
      reward = TUTORIAL_REWARD;
      this.addShards(reward);
    }
    this.persist();
    return reward;
  }

  // ───────────── lab ─────────────

  buy(id: UpgradeId): boolean {
    const r = buy(this.data.upgrades, this.data.shards, id);
    if (!r) return false;
    this.data.upgrades = r.levels;
    this.data.shards = r.shards;
    this.data.labPurchases++;
    this.persist();
    return true;
  }

  /** The daily record run uses the neutral loadout so every player faces the same board. */
  optionsFor(mode: RunMode): GameOptions {
    return mode === 'normal' ? gameOptionsFrom(this.data.upgrades) : { ...NEUTRAL_OPTIONS };
  }

  seedFor(mode: RunMode): string {
    return mode === 'normal' ? `${this.todayKey}-${this.data.plays}` : this.todayKey;
  }

  /** "daily" if today's record attempt is still open, else "practice" */
  dailyMode(): RunMode {
    return this.todayRecord() ? 'practice' : 'daily';
  }

  // ───────────── themes ─────────────

  unlockStats(): UnlockStats {
    return {
      bestStreak: this.data.streak.best,
      totalDestroyed: this.data.totalDestroyed,
      labPurchases: Math.max(this.data.labPurchases, totalPurchases(this.data.upgrades)),
      dailyRecords: this.data.daily.count,
    };
  }

  unlockedThemes(): ThemeId[] {
    const s = this.unlockStats();
    return THEME_RULES.filter((r) => isThemeUnlocked(r.id, s)).map((r) => r.id);
  }

  // ───────────── ball skins ─────────────

  skinStats(): SkinStats {
    return {
      totalDestroyed: this.data.totalDestroyed,
      prismSplits: this.data.records.splits,
      labPurchases: Math.max(this.data.labPurchases, totalPurchases(this.data.upgrades)),
      dailyPlays: this.data.daily.count,
    };
  }

  unlockedSkins(): SkinId[] {
    const s = this.skinStats();
    return SKIN_RULES.filter((r) => isSkinUnlocked(r.id, s, this.data.skins)).map((r) => r.id);
  }

  /** GOLD (shop skin): pay shards, own it, select it. false if not affordable / already owned. */
  buySkin(id: SkinId): boolean {
    const r = buySkin(id, this.data.shards, this.data.skins);
    if (!r) return false;
    this.data.shards = r.shards;
    this.data.skins = r.owned;
    this.data.settings.ballSkin = id;
    this.persist();
    return true;
  }

  /** select an unlocked skin (saved at once). false if locked. */
  selectSkin(id: SkinId): boolean {
    if (!this.unlockedSkins().includes(id)) return false;
    this.data.settings.ballSkin = id;
    this.persist();
    return true;
  }

  // ───────────── missions (live) ─────────────

  beginRun(mode: RunMode): void {
    this.syncMissions();
    this.data.plays++;
    if (mode === 'daily') {
      // the attempt counts the moment it starts (no retry by quitting)
      this.data.daily.records[this.todayKey] = { score: 0, level: 1, combo: 0, card: '' };
      this.data.daily.count++;
    }
    this.persist();
  }

  private fillStats(g: Game): RunStats {
    const r = this.runStats;
    r.maxCombo = g.maxCombo;
    r.prisms = g.prismsDestroyed;
    r.rows = g.rowsCleared;
    r.maxBalls = g.ballsHeldForMissions();
    r.blocks = g.destroyed;
    r.level = g.level;
    r.bombs = g.bombsDestroyed;
    r.score = g.score;
    return r;
  }

  /** Progress of mission i including the live run. */
  missionProgress(i: number, g: Game | null): number {
    const m = this.missions[i]!;
    const saved = this.data.missions.progress[i] ?? 0;
    return g ? liveProgress(m, saved, this.fillStats(g)) : Math.min(m.target, saved);
  }

  /** Call during a run; returns indexes of missions completed just now (reward already granted). */
  checkMissions(g: Game): number[] {
    let done: number[] | null = null;
    for (let i = 0; i < this.missions.length; i++) {
      if (this.data.missions.done[i]) continue;
      if (this.missionProgress(i, g) >= this.missions[i]!.target) {
        this.data.missions.done[i] = true;
        this.addShards(this.missions[i]!.reward);
        (done ??= []).push(i);
      }
    }
    if (done) this.persist();
    return done ?? EMPTY;
  }

  // ───────────── end of run ─────────────

  finishRun(g: Game, mode: RunMode): RunResult {
    const before = this.unlockedThemes();
    const skinsBefore = this.unlockedSkins();
    const rc = this.data.records;
    rc.maxCombo = Math.max(rc.maxCombo, g.maxCombo);
    rc.maxLevel = Math.max(rc.maxLevel, g.level);
    rc.prisms += g.prismsDestroyed;
    rc.bombs += g.bombsDestroyed;
    rc.perfects += g.perfects;
    rc.splits += g.prismSplits;
    for (let i = 0; i < this.missions.length; i++) this.data.missions.progress[i] = this.missionProgress(i, g);
    this.checkMissions(g);
    // + 15 per BOSS CORE broken this run (every mode)
    const shards = shardsForRun(g.score, g.rowsCleared, g.level, mode === 'normal' ? this.data.upgrades.shardGain : 0) + g.bossShards;
    this.addShards(shards);
    const isBest = g.score > this.data.best;
    if (isBest) this.data.best = g.score;
    // v1.3.1: blocks are counted live (onBlockDestroyed) so a run that never reaches game over
    // (tab closed, app swiped away) still counts — no end-of-run addition here
    void g.destroyed;
    const key = this.todayKey;
    let card = '';
    if (mode !== 'normal') {
      card = buildShareCard({ dateKey: key, score: g.score, level: g.level, maxCombo: g.maxCombo, rows: g.rowHistory(12), url: SHARE_URL });
      if (mode === 'daily') {
        this.data.daily.records[key] = { score: g.score, level: g.level, combo: g.maxCombo, card };
        this.data.daily.best = Math.max(this.data.daily.best, g.score);
      }
    }
    this.persist();
    const after = this.unlockedThemes();
    const skinsAfter = this.unlockedSkins();
    const ach = newlyUnlocked(this.data);
    if (ach.length) { this.data.achievements.push(...ach); this.persist(); }
    return { shards, isBest, mode, dailyKey: key, card, newThemes: after.filter((x) => !before.includes(x)),
      newSkins: skinsAfter.filter((x) => !skinsBefore.includes(x)), newAchievements: ach };
  }
}

const EMPTY: number[] = [];
