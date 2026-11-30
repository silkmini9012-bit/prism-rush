// Daily challenge, streak, daily reward and missions. Pure functions of (state, time, tz offset).
// v1.1.1: one "day" = the device's LOCAL calendar day (KST players roll over at midnight, not 09:00).
// `tz` = minutes east of UTC (KST = +540), i.e. -new Date().getTimezoneOffset(). A future server
// leaderboard normalises by storing (dateKey, tz) and comparing on dateKey.

import { hashString, mulberry32 } from './rng';

const DAY_MS = 86_400_000;

/** Local day number (days since epoch in the given offset). */
export function localDay(ms: number, tz = 0): number {
  return Math.floor((ms + tz * 60_000) / DAY_MS);
}

/** "YYYYMMDD" of the local date — also the daily challenge seed. */
export function localDateKey(ms: number, tz = 0): string {
  const d = new Date(ms + tz * 60_000); // read with UTC getters = wall clock in `tz`
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function msUntilNextLocalDay(ms: number, tz = 0): number {
  return (localDay(ms, tz) + 1) * DAY_MS - (ms + tz * 60_000);
}

/** Device offset in minutes east of UTC at instant `ms` (DST-aware). */
export function deviceTz(ms: number): number {
  return -new Date(ms).getTimezoneOffset();
}

/** "HH:MM:SS" countdown */
export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/** Monday-based week index (epoch day 0 was a Thursday → shift by 3). */
export function weekIndex(day: number): number {
  return Math.floor((day + 3) / 7);
}

// ───────────── streak ─────────────

export interface StreakState {
  /** last UTC day the player showed up, -1 = never */
  lastDay: number;
  current: number;
  best: number;
  /** week index in which the weekly shield was last spent, -1 = never */
  shieldWeek: number;
}

export const newStreak = (): StreakState => ({ lastDay: -1, current: 0, best: 0, shieldWeek: -1 });

export function shieldAvailable(s: StreakState, day: number): boolean {
  return s.shieldWeek !== weekIndex(day);
}

export type VisitResult = 'same-day' | 'continued' | 'shielded' | 'reset' | 'first';

/**
 * Register a visit on `day`. Consecutive day → +1. Exactly one missed day → the weekly shield
 * (one per Monday-based week) bridges it. Anything else → restart at 1.
 */
export function visit(s: StreakState, day: number): { state: StreakState; result: VisitResult } {
  if (s.lastDay === day) return { state: s, result: 'same-day' };
  let current: number;
  let shieldWeek = s.shieldWeek;
  let result: VisitResult;
  if (s.lastDay < 0) { current = 1; result = 'first'; }
  else if (day === s.lastDay + 1) { current = s.current + 1; result = 'continued'; }
  else if (day === s.lastDay + 2 && shieldAvailable(s, day)) {
    current = s.current + 1;
    shieldWeek = weekIndex(day);
    result = 'shielded';
  } else if (day < s.lastDay) {
    return { state: s, result: 'same-day' }; // clock went backwards: ignore
  } else { current = 1; result = 'reset'; }
  return { state: { lastDay: day, current, best: Math.max(s.best, current), shieldWeek }, result };
}

// ───────────── daily reward ─────────────

/** 7-day cycle. Six values were specified; day 6 repeats 60 so the cycle ends on the 100 chest. */
export const DAILY_REWARDS = [10, 15, 25, 40, 60, 60, 100] as const;

export function dailyReward(streak: number): number {
  return DAILY_REWARDS[(Math.max(1, streak) - 1) % DAILY_REWARDS.length]!;
}

// ───────────── missions ─────────────

export type MissionKind =
  | 'comboRun' | 'prismTotal' | 'rowsTotal' | 'ballsRun' | 'blocksTotal' | 'levelRun' | 'bombTotal' | 'scoreRun';

/** 'run' = best single run counts; 'total' = accumulates across today's runs */
export const MISSION_SCOPE: Record<MissionKind, 'run' | 'total'> = {
  comboRun: 'run', prismTotal: 'total', rowsTotal: 'total', ballsRun: 'run',
  blocksTotal: 'total', levelRun: 'run', bombTotal: 'total', scoreRun: 'run',
};

const TEMPLATES: { kind: MissionKind; targets: number[]; reward: number }[] = [
  { kind: 'comboRun', targets: [5, 6, 7], reward: 30 },
  { kind: 'prismTotal', targets: [10, 15, 20], reward: 25 },
  { kind: 'rowsTotal', targets: [8, 12, 16], reward: 30 },
  { kind: 'ballsRun', targets: [10, 15, 20], reward: 35 },
  { kind: 'blocksTotal', targets: [60, 100, 150], reward: 25 },
  { kind: 'levelRun', targets: [4, 5, 6], reward: 35 },
  { kind: 'bombTotal', targets: [6, 10, 14], reward: 25 },
  { kind: 'scoreRun', targets: [3000, 6000, 10000], reward: 40 },
];

export interface Mission {
  kind: MissionKind;
  target: number;
  reward: number;
}

/** Three distinct missions for a date key, deterministic. */
export function missionsFor(dateKey: string): Mission[] {
  const rng = mulberry32(hashString(`missions:${dateKey}`));
  const pool = TEMPLATES.slice();
  const out: Mission[] = [];
  for (let i = 0; i < 3; i++) {
    const k = Math.floor(rng() * pool.length);
    const t = pool.splice(k, 1)[0]!;
    const tier = Math.floor(rng() * t.targets.length);
    out.push({ kind: t.kind, target: t.targets[tier]!, reward: t.reward + tier * 10 });
  }
  return out;
}

/** Stats a run reports (live during the run and at the end). */
export interface RunStats {
  maxCombo: number;
  prisms: number;
  rows: number;
  maxBalls: number;
  blocks: number;
  level: number;
  bombs: number;
  score: number;
}

export function statFor(kind: MissionKind, r: RunStats): number {
  switch (kind) {
    case 'comboRun': return r.maxCombo;
    case 'prismTotal': return r.prisms;
    case 'rowsTotal': return r.rows;
    case 'ballsRun': return r.maxBalls;
    case 'blocksTotal': return r.blocks;
    case 'levelRun': return r.level;
    case 'bombTotal': return r.bombs;
    case 'scoreRun': return r.score;
  }
}

/** Progress shown for a mission = saved progress combined with the current run. */
export function liveProgress(m: Mission, saved: number, run: RunStats): number {
  const v = statFor(m.kind, run);
  return Math.min(m.target, MISSION_SCOPE[m.kind] === 'total' ? saved + v : Math.max(saved, v));
}

// ───────────── share card ─────────────

/** per-cell state of a spawned row, as logged by Game */
export const enum CellLog { Empty = 0, Alive = 1, Broken = 2, BrokenSpecial = 3 }

const EMOJI = ['⬛', '🟥', '🟦', '🟪'];

export interface ShareInput {
  dateKey: string;
  score: number;
  level: number;
  maxCombo: number;
  /** rows × 7 cell states (oldest row first) */
  rows: number[][];
  url: string;
}

/** The text players paste. Grid = the last ≤12 rows spawned; 🟦 broken, 🟪 special broken, 🟥 survived, ⬛ empty. */
export function buildShareCard(s: ShareInput): string {
  const rows = s.rows.slice(-12);
  const grid = rows.map((r) => r.map((c) => EMOJI[c] ?? EMOJI[0]).join('')).join('\n');
  return [
    `PRISM RUSH #${s.dateKey}`,
    `SCORE ${s.score.toLocaleString('en-US')} · LV ${s.level} · COMBO x${s.maxCombo}`,
    grid,
    s.url,
  ].filter((l) => l.length > 0).join('\n');
}
