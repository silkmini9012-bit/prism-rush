// Small pure formatters (Node-testable; i18n only).
import type { MissionKind } from '../core/daily';
import { StrKey, t } from './i18n';

const fmt = (n: number): string => n.toLocaleString('en-US');

const MP_KEY: Record<MissionKind, StrKey> = {
  levelRun: 'mp_level',
  comboRun: 'mp_combo',
  scoreRun: 'mp_score',
  ballsRun: 'mp_balls',
  rowsTotal: 'mp_rows',
  blocksTotal: 'mp_blocks',
  prismTotal: 'mp_count',
  bombTotal: 'mp_count',
};

/** "LV 1 / 4", "×3 / ×5", "1,200 / 5,000 pts" — current value / goal, with the unit spelled out */
export function missionProgressText(kind: MissionKind, progress: number, target: number): string {
  return t(MP_KEY[kind] ?? 'mp_count', { p: fmt(Math.min(progress, target)), n: fmt(target) });
}
