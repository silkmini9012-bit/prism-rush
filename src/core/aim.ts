import { BALL_R, COLS, FLOOR_Y, GRID_ROWS, LAUNCH_X, LAUNCH_Y, TOP_Y, WORLD_W } from './constants';
import { BLOCK_SIZE, Game, blockLeft, blockTop } from './game';
import { BlockType } from './types';

const DEG = Math.PI / 180;
const ASSIST_DEG = 3;

export interface Ray {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

/**
 * Casts a ball-sized ray (blocks expanded by BALL_R, i.e. Minkowski box) against walls and blocks.
 * Writes contact point + reflected direction into `out`. Returns travelled distance.
 */
export function castRay(game: Game, x: number, y: number, dx: number, dy: number, maxDist: number, out: Ray): number {
  let tMin = maxDist;
  let nx = 0, ny = 0;
  // side / top walls
  if (dx < 0) { const t = (BALL_R - x) / dx; if (t < tMin) { tMin = t; nx = 1; ny = 0; } }
  if (dx > 0) { const t = (WORLD_W - BALL_R - x) / dx; if (t < tMin) { tMin = t; nx = -1; ny = 0; } }
  if (dy < 0) { const t = (TOP_Y + BALL_R - y) / dy; if (t < tMin) { tMin = t; nx = 0; ny = 1; } }
  if (dy > 0) { const t = (FLOOR_Y - BALL_R - y) / dy; if (t < tMin) { tMin = t; nx = 0; ny = 0; } }
  // blocks (slab test against expanded AABB)
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (!game.cell(r, c).alive) continue;
      const L = blockLeft(c) - BALL_R, T = blockTop(r) - BALL_R;
      const R = L + BLOCK_SIZE + 2 * BALL_R, B = T + BLOCK_SIZE + 2 * BALL_R;
      let t0 = -Infinity, t1 = Infinity, ax = 0, ay = 0;
      if (Math.abs(dx) < 1e-9) { if (x < L || x > R) continue; }
      else {
        let a = (L - x) / dx, b = (R - x) / dx;
        let n = -1;
        if (a > b) { const tmp = a; a = b; b = tmp; n = 1; }
        if (a > t0) { t0 = a; ax = n; ay = 0; }
        if (b < t1) t1 = b;
      }
      if (Math.abs(dy) < 1e-9) { if (y < T || y > B) continue; }
      else {
        let a = (T - y) / dy, b = (B - y) / dy;
        let n = -1;
        if (a > b) { const tmp = a; a = b; b = tmp; n = 1; }
        if (a > t0) { t0 = a; ax = 0; ay = n; }
        if (b < t1) t1 = b;
      }
      if (t0 > t1 || t0 < 0 || t0 >= tMin) continue;
      tMin = t0; nx = ax; ny = ay;
    }
  }
  out.x = x + dx * tMin;
  out.y = y + dy * tMin;
  const vn = dx * nx + dy * ny;
  out.dx = dx - 2 * vn * nx;
  out.dy = dy - 2 * vn * ny;
  return tMin;
}

/**
 * Aim assist: if a block centre lies within ±3° of the finger direction, nudge most of the way
 * toward the closest one (angle first, then distance). Writes the result into `dir`.
 */
export function assistAim(game: Game, dir: { x: number; y: number }): void {
  const a = Math.atan2(dir.y, dir.x);
  let best = Infinity, bestA = a;
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const cb = game.cell(r, c);
      if (!cb.alive || cb.type === BlockType.Mirror) continue; // never snap onto an unbreakable mirror
      const bx = blockLeft(c) + BLOCK_SIZE / 2 - LAUNCH_X;
      const by = blockTop(r) + BLOCK_SIZE / 2 - LAUNCH_Y;
      const ba = Math.atan2(by, bx);
      const d = Math.abs(ba - a);
      if (d > ASSIST_DEG * DEG) continue;
      const score = d * 1000 + Math.hypot(bx, by) * 0.01;
      if (score < best) { best = score; bestA = ba; }
    }
  }
  if (best === Infinity) return;
  const na = a + (bestA - a) * 0.7;
  dir.x = Math.cos(na);
  dir.y = Math.sin(na);
}
