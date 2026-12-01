import {
  BALL_LEFT_BONUS,
  BALL_R,
  BALL_SPEED,
  BLOCK_INSET,
  BOARD_CLEAR_BONUS,
  BOARD_Y,
  BOMB_CHAIN_DELAY,
  CELL,
  COLS,
  COMBO_MAX,
  COMBO_WINDOW,
  DESCEND_TIME,
  FAST_FORWARD_AFTER,
  FIRE_INTERVAL,
  FIRE_WINDOW_MAX,
  FLOOR_Y,
  GRID_ROWS,
  LAUNCH_X,
  LAUNCH_Y,
  MAX_ACTIVE_BALLS,
  MAX_OWNED_BALLS,
  MIN_AIM_DEG,
  MIN_BOUNCE_DEG,
  PHYS_DT,
  POINTS_PER_HP,
  PRISM_SPLIT_DEG,
  RECALL_AFTER,
  ROW_CLEAR_BONUS,
  ROWS_PER_LEVEL,
  SAFE_ROWS,
  START_ROWS,
  SUBSTEPS,
  TOP_Y,
  PERFECT_CHAIN,
  TRAIL_EVERY,
  TRAIL_BUF as TRAIL,
  WORLD_W,
  FEVER_BASE,
  FEVER_COMBO,
  FEVER_EXTEND,
  FEVER_HI_COMBO,
  FEVER_MAX,
  FEVER_MULT,
  FEVER_MULT_HI,
  DENSITY_FLOOR,
  REFILL_DEPTH,
  REFILL_ROWS,
  BOSS_BLAST_DMG,
  BOSS_COL,
  BOSS_EVERY,
  BOSS_POINTS,
  BOSS_SHARDS,
  COMBO_MULT_MAX,
  FEVER_IDLE,
} from './constants';
import { generateBossRow, generateFill, generateRow, levelParams } from './generator';
import { CellLog } from './daily';
import { GameOptions, NEUTRAL_OPTIONS, damageBonus } from './meta';
import { Ball, Block, BlockType, Ev, GameEvent, Phase } from './types';

const LOG_ROWS = 1024; // row log ring (share card uses the last 12)
const EVENT_CAP = 1024;
const DEG = Math.PI / 180;
const SPLIT_COS = Math.cos(PRISM_SPLIT_DEG * DEG);
const SPLIT_SIN = Math.sin(PRISM_SPLIT_DEG * DEG);
const MIN_VY = Math.sin(MIN_BOUNCE_DEG * DEG) * BALL_SPEED;

export function blockLeft(col: number): number {
  return col * CELL + BLOCK_INSET;
}
export function blockTop(row: number): number {
  return BOARD_Y + row * CELL + BLOCK_INSET;
}
export const BLOCK_SIZE = CELL - BLOCK_INSET * 2;

/** score multiplier for a combo: ×combo up to 9, then +1 per 2 combos, capped at ×COMBO_MULT_MAX */
export function comboMult(combo: number): number {
  const c = Math.max(1, combo | 0);
  return c <= 9 ? c : Math.min(COMBO_MULT_MAX, 9 + ((c - 9) >> 1));
}

/**
 * Pure game state + fixed-step simulation. Knows nothing about canvas, audio or DOM.
 * Communicates outward only through the reusable `events` buffer, drained once per frame.
 */
export class Game {
  readonly grid: Block[] = [];
  readonly balls: Ball[] = [];
  readonly events: GameEvent[] = [];
  eventCount = 0;

  seed = '';
  phase: Phase = Phase.Aim;
  score = 0;
  level = 1;
  rowsCleared = 0;
  ownedBalls = 1;
  destroyed = 0;
  turn = 0;
  rowsSpawned = 0;
  /** turns left before the board is forced down even if the player keeps hitting */
  pressure = 3;

  combo = 0;
  comboTimer = 0;
  maxCombo = 0;
  /** 1→0 while the board slides down one row (render offsets blocks by this) */
  descendT = 0;
  turnTime = 0;
  /** simulated seconds of play this run (excludes pause / menus) — submitted as duration_ms */
  elapsed = 0;
  fastForward = false;

  // ───── PRISM OVERDRIVE (fever) ─────
  /** fever is running */
  fever = false;
  /** sim seconds left on the fever clock */
  feverLeft = 0;
  /** sim seconds since this fever started (FEVER_MAX caps it) */
  feverAge = 0;
  /** sim seconds since a ball last hit a block (the fever clock pauses at ≥ FEVER_IDLE) */
  sinceContact = FEVER_IDLE;
  /** the clock's value when it was last set/extended (HUD bar = feverLeft / feverSpan) */
  feverSpan = FEVER_BASE;
  /** run stats */
  fevers = 0;
  feverPoints = 0;
  /** density floor: the next spawn tops up the board */
  refillPending = false;
  /** occupancy threshold for the refill (tests that hand-build sparse boards set 0) */
  densityFloor = DENSITY_FLOOR;
  mirrorsBroken = 0;
  shieldsBroken = 0;

  // ───── BOSS CORE (stage 5B) ─────
  /** a 2×2 CORE is on the board */
  bossActive = false;
  /** the next spawned row is a boss row (already in nextRow → the preview shows it) */
  bossPending = false;
  bossHp = 0;
  bossMaxHp = 0;
  /** top row of the core (it spans bossRow, bossRow + 1 × BOSS_COL, BOSS_COL + 1) */
  bossRow = 0;
  bossesDowned = 0;
  /** shards earned from cores this run (booked by Progress.finishRun) */
  bossShards = 0;

  private toFire = 0;
  private fireTimer = 0;
  private fireInterval = FIRE_INTERVAL;
  private aimX = 0;
  private aimY = -1;
  private destroyedThisTurn = 0;
  private pendingSplitGain = 0;
  private fuses = 0;
  private readonly rowBuf = new Int8Array(COLS);
  private readonly hpBuf = new Uint8Array(COLS);
  /** the row that will spawn on the next descend (generated one descend ahead → previewable) */
  readonly nextRow = new Int8Array(COLS);
  readonly nextHp = new Uint8Array(COLS);
  private hasNext = false;
  private tickCount = 0;
  private readonly rowLog = new Uint8Array(LOG_ROWS * COLS);
  readonly opts: GameOptions = { ...NEUTRAL_OPTIONS };

  // run stats (missions / share card)
  prismsDestroyed = 0;
  /** prism splits this run (STAR skin goal) */
  prismSplits = 0;
  perfects = 0;
  bombsDestroyed = 0;
  maxOwnedBalls = 1;
  revivesLeft = 0;
  revived = 0;

  constructor(opts: Partial<GameOptions> = {}) {
    this.configure(opts);
    for (let i = 0; i < GRID_ROWS * COLS; i++) {
      this.grid.push({ alive: false, type: BlockType.Normal, hp: 0, maxHp: 0, flash: 0, rowId: 0, fuse: -1 });
    }
    for (let i = 0; i < MAX_ACTIVE_BALLS; i++) {
      this.balls.push({
        active: false, x: 0, y: 0, px: 0, py: 0, vx: 0, vy: 0, temp: false,
        trail: new Float32Array(TRAIL * 2), trailHead: 0, trailLen: 0, dmgAcc: 0, chain: 0,
      });
    }
    for (let i = 0; i < EVENT_CAP; i++) this.events.push({ type: Ev.Fire, x: 0, y: 0, v: 0, kind: BlockType.Normal });
  }

  /** Upgrade effects (from the Lab) for subsequent resets. Missing fields → neutral. */
  configure(opts: Partial<GameOptions>): void {
    Object.assign(this.opts, NEUTRAL_OPTIONS, opts);
  }

  reset(seed: string): void {
    this.seed = seed;
    for (const b of this.grid) { b.alive = false; b.fuse = -1; b.flash = 0; }
    for (const b of this.balls) b.active = false;
    this.phase = Phase.Aim;
    this.score = 0;
    this.level = 1;
    this.rowsCleared = 0;
    this.ownedBalls = Math.max(1, Math.min(MAX_OWNED_BALLS, this.opts.startBalls));
    this.maxOwnedBalls = this.ownedBalls;
    this.revivesLeft = this.opts.revives;
    this.revived = 0;
    this.prismsDestroyed = 0;
    this.prismSplits = 0;
    this.perfects = 0;
    this.hasNext = false;
    this.bombsDestroyed = 0;
    this.rowLog.fill(0);
    this.destroyed = 0;
    this.turn = 0;
    this.rowsSpawned = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.maxCombo = 0;
    this.toFire = 0;
    this.fuses = 0;
    this.pendingSplitGain = 0;
    this.eventCount = 0;
    this.turnTime = 0;
    this.elapsed = 0;
    this.fastForward = false;
    this.fever = false;
    this.feverLeft = 0;
    this.feverAge = 0;
    this.feverSpan = FEVER_BASE;
    this.sinceContact = FEVER_IDLE;
    this.fevers = 0;
    this.feverPoints = 0;
    this.refillPending = false;
    this.mirrorsBroken = 0;
    this.shieldsBroken = 0;
    this.bossActive = false;
    this.bossPending = false;
    this.bossHp = 0;
    this.bossMaxHp = 0;
    this.bossRow = 0;
    this.bossesDowned = 0;
    this.bossShards = 0;
    this.pressure = levelParams(1).pressure;
    for (let i = 0; i < START_ROWS; i++) this.descend(false);
    this.descendT = 0;
  }

  cell(row: number, col: number): Block {
    return this.grid[row * COLS + col]!;
  }

  activeBallCount(): number {
    let n = 0;
    for (const b of this.balls) if (b.active) n++;
    return n;
  }

  /** Lowest occupied row index, -1 if board empty. Mirrors don't count (they can't be cleared by aiming). */
  lowestRow(): number {
    for (let r = GRID_ROWS - 1; r >= 0; r--) {
      for (let c = 0; c < COLS; c++) { const b = this.cell(r, c); if (b.alive && b.type !== BlockType.Mirror) return r; }
    }
    return -1;
  }

  /** Share of the safe area filled by breakable blocks (mirrors excluded), 0..1. */
  occupancy(): number {
    let n = 0;
    for (let r = 0; r < SAFE_ROWS; r++) {
      for (let c = 0; c < COLS; c++) { const b = this.cell(r, c); if (b.alive && b.type !== BlockType.Mirror) n++; }
    }
    return n / (SAFE_ROWS * COLS);
  }

  /** A live SHIELD sits in one of the 8 neighbours (shields and mirrors are never protected). */
  isProtected(row: number, col: number): boolean {
    const t = this.cell(row, col).type;
    if (t === BlockType.Shield || t === BlockType.Mirror) return false;
    for (let dr = -1; dr <= 1; dr++) {
      const r = row + dr;
      if (r < 0 || r >= GRID_ROWS) continue;
      for (let dc = -1; dc <= 1; dc++) {
        const c = col + dc;
        if ((dr === 0 && dc === 0) || c < 0 || c >= COLS) continue;
        const n = this.cell(r, c);
        if (n.alive && n.type === BlockType.Shield) return true;
      }
    }
    return false;
  }

  /** any of the four CORE cells has a SHIELD neighbour → the whole core is protected */
  coreProtected(): boolean {
    if (!this.bossActive) return false;
    for (let dr = 0; dr < 2; dr++) for (let dc = 0; dc < 2; dc++) if (this.isProtected(this.bossRow + dr, BOSS_COL + dc)) return true;
    return false;
  }

  /** the fever clock is ticking right now (a ball hit a block within FEVER_IDLE s) */
  get feverRunning(): boolean {
    return this.fever && this.phase === Phase.Flying && this.sinceContact < FEVER_IDLE;
  }

  /** current score multiplier (fever ×2, ×3 from combo 9) — held for the whole fever, combo or not */
  get scoreMult(): number {
    return this.fever ? (this.combo >= FEVER_HI_COMBO ? FEVER_MULT_HI : FEVER_MULT) : 1;
  }

  canFire(): boolean {
    return this.phase === Phase.Aim && this.descendT <= 0;
  }

  /** Normalises an aim vector, clamping it above MIN_AIM_DEG. Returns false if not aimable. */
  static clampAim(dx: number, dy: number, out: { x: number; y: number }): boolean {
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) return false;
    let a = Math.atan2(-dy, dx); // 0 = right, 90° = straight up
    if (a < 0) a = dx >= 0 ? MIN_AIM_DEG * DEG : (180 - MIN_AIM_DEG) * DEG;
    a = Math.min(Math.max(a, MIN_AIM_DEG * DEG), (180 - MIN_AIM_DEG) * DEG);
    out.x = Math.cos(a);
    out.y = -Math.sin(a);
    return true;
  }

  fire(dirX: number, dirY: number): boolean {
    if (!this.canFire()) return false;
    const len = Math.hypot(dirX, dirY);
    if (len < 1e-6 || dirY >= 0) return false;
    this.aimX = dirX / len;
    this.aimY = dirY / len;
    this.phase = Phase.Flying;
    this.toFire = this.ownedBalls;
    this.fireInterval = Math.min(FIRE_INTERVAL, FIRE_WINDOW_MAX / Math.max(1, this.ownedBalls));
    this.fireTimer = 0;
    this.destroyedThisTurn = 0;
    this.combo = 0;
    this.comboTimer = 0;
    // v1.4.0: the fever clock is independent of the combo — a new volley never ends it
    this.sinceContact = FEVER_IDLE; // paused until the volley's first hit
    this.turnTime = 0;
    this.fastForward = false;
    this.turn++;
    this.emit(Ev.Fire, LAUNCH_X, LAUNCH_Y, this.ownedBalls);
    return true;
  }

  /** Advance one fixed physics tick (PHYS_DT). */
  step(): void {
    const dt = PHYS_DT;
    if (this.phase !== Phase.Over) this.elapsed += dt;
    for (const b of this.grid) if (b.flash > 0) b.flash -= dt;
    if (this.descendT > 0) this.descendT = Math.max(0, this.descendT - dt / DESCEND_TIME);
    // fever clock (v1.5.0): sim time, once per step (fast-forward doesn't speed it up), and only
    // while balls are actually hitting blocks — aiming and balls zig-zagging home don't spend it.
    // The 6 s base is guaranteed whatever the combo does; only extensions need the combo.
    if (this.feverRunning) this.advanceFever(dt);
    if (this.phase !== Phase.Flying) return;
    this.sinceContact += dt;

    this.turnTime += dt;
    if (!this.fastForward && this.turnTime > FAST_FORWARD_AFTER) {
      this.fastForward = true;
      this.emit(Ev.FastForward, LAUNCH_X, LAUNCH_Y, 0);
    }
    const passes = this.fastForward ? 2 : 1;
    for (let p = 0; p < passes; p++) this.tick(dt);

    if (this.turnTime > RECALL_AFTER) {
      for (const b of this.balls) if (b.active) this.collect(b);
      this.toFire = 0;
    }
    if (this.toFire === 0 && this.fuses === 0 && this.activeBallCount() === 0) this.endTurn();
  }

  private tick(dt: number): void {
    // volley
    if (this.toFire > 0) {
      this.fireTimer -= dt;
      while (this.toFire > 0 && this.fireTimer <= 0) {
        this.spawnBall(LAUNCH_X, LAUNCH_Y - BALL_R - 1, this.aimX * BALL_SPEED, this.aimY * BALL_SPEED, false);
        this.toFire--;
        this.fireTimer += this.fireInterval;
      }
    }
    // combo window
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 0; // combo broke: fever (if any) keeps running
    }
    // bomb chain
    if (this.fuses > 0) {
      for (let i = 0; i < this.grid.length; i++) {
        const b = this.grid[i]!;
        if (b.fuse < 0) continue;
        b.fuse -= dt;
        if (b.fuse <= 0) {
          b.fuse = -1;
          this.fuses--;
          this.detonate((i / COLS) | 0, i % COLS);
        }
      }
    }
    const sub = dt / SUBSTEPS;
    for (const ball of this.balls) {
      if (!ball.active) continue;
      ball.px = ball.x;
      ball.py = ball.y;
      for (let s = 0; s < SUBSTEPS && ball.active; s++) this.moveBall(ball, sub);
      if (ball.active && this.tickCount % TRAIL_EVERY === 0) this.pushTrail(ball);
    }
    this.tickCount++;
  }

  private pushTrail(ball: Ball): void {
    const h = ball.trailHead;
    ball.trail[h * 2] = ball.x;
    ball.trail[h * 2 + 1] = ball.y;
    ball.trailHead = (h + 1) % TRAIL;
    if (ball.trailLen < TRAIL) ball.trailLen++;
  }

  private spawnBall(x: number, y: number, vx: number, vy: number, temp: boolean): Ball | null {
    for (const b of this.balls) {
      if (b.active) continue;
      b.active = true;
      b.x = b.px = x;
      b.y = b.py = y;
      b.vx = vx;
      b.vy = vy;
      b.temp = temp;
      b.trailHead = 0;
      b.trailLen = 0;
      b.dmgAcc = 0;
      b.chain = 0;
      return b;
    }
    return null;
  }

  private collect(b: Ball): void {
    b.active = false;
    this.emit(Ev.BallReturn, b.x, FLOOR_Y, b.temp ? 1 : 0);
  }

  private moveBall(ball: Ball, dt: number): void {
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    // walls
    if (ball.x < BALL_R) {
      ball.x = BALL_R;
      if (ball.vx < 0) { ball.vx = -ball.vx; ball.chain = 0; this.pushTrail(ball); this.emit(Ev.Wall, 0, ball.y, 0); }
    } else if (ball.x > WORLD_W - BALL_R) {
      ball.x = WORLD_W - BALL_R;
      if (ball.vx > 0) { ball.vx = -ball.vx; ball.chain = 0; this.pushTrail(ball); this.emit(Ev.Wall, WORLD_W, ball.y, 0); }
    }
    if (ball.y < TOP_Y + BALL_R) {
      ball.y = TOP_Y + BALL_R;
      if (ball.vy < 0) { ball.vy = -ball.vy; ball.chain = 0; this.pushTrail(ball); this.emit(Ev.Wall, ball.x, TOP_Y, 1); }
    }
    if (ball.y > FLOOR_Y - BALL_R && ball.vy > 0) {
      this.collect(ball);
      return;
    }

    // blocks: test the cells overlapping the ball's bounding box, resolve the deepest contact
    const c0 = Math.max(0, Math.floor((ball.x - BALL_R) / CELL));
    const c1 = Math.min(COLS - 1, Math.floor((ball.x + BALL_R) / CELL));
    const r0 = Math.max(0, Math.floor((ball.y - BALL_R - BOARD_Y) / CELL));
    const r1 = Math.min(GRID_ROWS - 1, Math.floor((ball.y + BALL_R - BOARD_Y) / CELL));
    let best = -1;
    let bestPen = 0;
    let nx = 0;
    let ny = 0;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const blk = this.cell(r, c);
        if (!blk.alive) continue;
        const L = blockLeft(c);
        const T = blockTop(r);
        const R = L + BLOCK_SIZE;
        const B = T + BLOCK_SIZE;
        const qx = ball.x < L ? L : ball.x > R ? R : ball.x;
        const qy = ball.y < T ? T : ball.y > B ? B : ball.y;
        let dx = ball.x - qx;
        let dy = ball.y - qy;
        const d2 = dx * dx + dy * dy;
        if (d2 >= BALL_R * BALL_R) continue;
        let pen: number;
        if (d2 > 1e-9) {
          const d = Math.sqrt(d2);
          pen = BALL_R - d;
          dx /= d;
          dy /= d;
        } else {
          // centre inside the box: push out along the shallowest axis
          const pl = ball.x - L, pr = R - ball.x, pt = ball.y - T, pb = B - ball.y;
          const m = Math.min(pl, pr, pt, pb);
          pen = m + BALL_R;
          dx = m === pl ? -1 : m === pr ? 1 : 0;
          dy = dx !== 0 ? 0 : m === pt ? -1 : 1;
        }
        if (pen > bestPen) {
          bestPen = pen;
          best = r * COLS + c;
          nx = dx;
          ny = dy;
        }
      }
    }
    if (best < 0) return;
    const mvx = ball.vx, mvy = ball.vy; // pre-bounce velocity (mirror reflection uses it)
    ball.x += nx * bestPen;
    ball.y += ny * bestPen;
    const vn = ball.vx * nx + ball.vy * ny;
    if (vn < 0) {
      ball.vx -= 2 * vn * nx;
      ball.vy -= 2 * vn * ny;
    }
    this.keepAngle(ball);
    this.pushTrail(ball);
    const blk = this.grid[best]!;
    const row = (best / COLS) | 0;
    const col = best % COLS;
    if (blk.type === BlockType.Mirror) {
      // MIRROR: perfect reflection off the face (axis normal, angle in = angle out), no damage
      ball.vx = mvx; ball.vy = mvy;
      if (Math.abs(nx) >= Math.abs(ny)) { if (ball.vx * nx < 0) ball.vx = -ball.vx; }
      else if (ball.vy * ny < 0) ball.vy = -ball.vy;
      blk.flash = 0.12;
      this.emit(Ev.MirrorBounce, ball.x, ball.y, 0, BlockType.Mirror);
      return;
    }
    if (blk.type === BlockType.Prism && blk.hp > 0) {
      // signature: the ball refracts into two at ±14° around its reflected heading
      const vx = ball.vx, vy = ball.vy;
      ball.vx = vx * SPLIT_COS - vy * SPLIT_SIN;
      ball.vy = vx * SPLIT_SIN + vy * SPLIT_COS;
      this.keepAngle(ball);
      if (this.activeBallCount() < MAX_ACTIVE_BALLS) {
        const nb = this.spawnBall(ball.x, ball.y, vx * SPLIT_COS + vy * SPLIT_SIN, -vx * SPLIT_SIN + vy * SPLIT_COS, true);
        if (nb) this.keepAngle(nb);
        this.prismSplits++;
        this.emit(Ev.PrismSplit, ball.x, ball.y, 0);
      }
    }
    let dmg = 1;
    if (this.opts.damageTiers > 0) {
      ball.dmgAcc += damageBonus(this.opts.damageTiers, this.level);
      if (ball.dmgAcc >= 1) {
        const extra = Math.floor(ball.dmgAcc);
        dmg += extra;
        ball.dmgAcc -= extra;
        this.emit(Ev.Overcharge, ball.x, ball.y, extra);
      }
    }
    const before = this.destroyed;
    this.damage(row, col, dmg, ball.x, ball.y);
    if (this.destroyed > before && ++ball.chain === PERFECT_CHAIN) {
      this.perfects++;
      this.emit(Ev.Perfect, ball.x, ball.y, ball.chain);
    }
  }

  /** Prevent near-horizontal trajectories that would ping-pong between the side walls forever. */
  private keepAngle(b: Ball): void {
    if (Math.abs(b.vy) < MIN_VY) {
      b.vy = b.vy < 0 || (b.vy === 0 && b.y > (TOP_Y + FLOOR_Y) / 2) ? -MIN_VY : MIN_VY;
      const sx = Math.sqrt(BALL_SPEED * BALL_SPEED - MIN_VY * MIN_VY);
      b.vx = b.vx < 0 ? -sx : sx;
    }
  }

  private damage(row: number, col: number, amount: number, hx: number, hy: number): void {
    const blk = this.cell(row, col);
    if (!blk.alive || blk.type === BlockType.Mirror) return; // mirrors only fall to a blast
    this.sinceContact = 0;
    if (blk.type === BlockType.Core) { this.damageCore(amount, hx, hy); return; }
    blk.flash = 0.09;
    if (this.isProtected(row, col)) {
      // SHIELD aura: damage is stored (hp can reach 0) but the block cannot break yet
      const was = blk.hp;
      blk.hp = Math.max(0, blk.hp - amount);
      this.emit(Ev.Shielded, hx, hy, blk.hp, blk.type);
      // v1.5.0: already at 0 → the hit passes through to the shield, so a shield walled in by its
      // own protected blocks can always be broken (no unwinnable fortress)
      if (was === 0) this.relayToShield(row, col);
      return;
    }
    blk.hp -= amount;
    if (blk.hp > 0) {
      this.emit(Ev.Hit, hx, hy, blk.hp, blk.type);
      return;
    }
    this.destroy(row, col);
  }

  /** first live SHIELD next to (row, col) takes 1 damage on its behalf (deterministic scan order) */
  private relayToShield(row: number, col: number): void {
    for (let dr = -1; dr <= 1; dr++) {
      const r = row + dr;
      if (r < 0 || r >= GRID_ROWS) continue;
      for (let dc = -1; dc <= 1; dc++) {
        const c = col + dc;
        if ((dr === 0 && dc === 0) || c < 0 || c >= COLS) continue;
        const s = this.cell(r, c);
        if (!s.alive || s.type !== BlockType.Shield) continue;
        const sx = c * CELL + CELL / 2, sy = BOARD_Y + r * CELL + CELL / 2;
        this.emit(Ev.ShieldRelay, sx, sy, row * COLS + col, BlockType.Shield);
        this.damage(r, c, 1, sx, sy);
        return;
      }
    }
  }

  /** BOSS CORE: shared hp across its 4 cells; a shield next to any cell protects all of it */
  private damageCore(amount: number, hx: number, hy: number): void {
    if (!this.bossActive) return;
    const prot = this.coreProtected();
    if (prot && this.bossHp <= 0) {
      // already at 0: relay the hit to a shield guarding the core
      this.syncCore(0.09);
      this.emit(Ev.Shielded, hx, hy, 0, BlockType.Core);
      for (let i = 0; i < 4; i++) {
        const r = this.bossRow + (i >> 1), c = BOSS_COL + (i & 1);
        if (this.isProtected(r, c)) { this.relayToShield(r, c); return; }
      }
      return;
    }
    this.bossHp = Math.max(prot ? 0 : -1, this.bossHp - amount);
    this.syncCore(0.09);
    if (prot) { this.emit(Ev.Shielded, hx, hy, Math.max(0, this.bossHp), BlockType.Core); return; }
    if (this.bossHp > 0) { this.emit(Ev.BossHit, hx, hy, this.bossHp, BlockType.Core); return; }
    this.destroyCore();
  }

  private syncCore(flash: number): void {
    for (let dr = 0; dr < 2; dr++) {
      for (let dc = 0; dc < 2; dc++) {
        const b = this.cell(this.bossRow + dr, BOSS_COL + dc);
        b.hp = Math.max(0, this.bossHp);
        if (flash > 0) b.flash = flash;
      }
    }
  }

  /** core broken: bonus + shards, prism wave (1 damage to the 12 cells around it), row clears */
  private destroyCore(): void {
    const r0 = this.bossRow;
    for (let dr = 0; dr < 2; dr++) {
      for (let dc = 0; dc < 2; dc++) {
        const b = this.cell(r0 + dr, BOSS_COL + dc);
        b.alive = false; b.hp = 0;
        if (b.fuse >= 0) { b.fuse = -1; this.fuses--; }
        this.rowLog[(b.rowId % LOG_ROWS) * COLS + BOSS_COL + dc] = CellLog.BrokenSpecial;
      }
    }
    this.bossActive = false;
    this.bossHp = 0;
    this.bossesDowned++;
    this.bossShards += BOSS_SHARDS;
    this.destroyed++;
    this.destroyedThisTurn++;
    this.bumpCombo();
    const bonus = BOSS_POINTS * this.level;
    this.score += bonus;
    const cx = (BOSS_COL + 1) * CELL, cy = BOARD_Y + (r0 + 1) * CELL;
    this.emit(Ev.BossDown, cx, cy, bonus, BlockType.Core);
    // the core's own rows first (so the wave can't count a row twice), then the wave
    this.checkRowClear(r0, cy - CELL / 2);
    this.checkRowClear(r0 + 1, cy + CELL / 2);
    for (let r = r0 - 1; r <= r0 + 2; r++) {
      if (r < 0 || r >= GRID_ROWS) continue;
      for (let c = BOSS_COL - 1; c <= BOSS_COL + 2; c++) {
        if (c < 0 || c >= COLS) continue;
        const n = this.cell(r, c);
        if (n.alive && n.type !== BlockType.Mirror) this.damage(r, c, 1, c * CELL + CELL / 2, BOARD_Y + r * CELL + CELL / 2);
      }
    }
  }

  /** a combo step (one destroyed block / core); starts or extends PRISM OVERDRIVE */
  private bumpCombo(): void {
    if (this.comboTimer > 0) this.combo = Math.min(COMBO_MAX, this.combo + 1);
    else this.combo = 1;
    this.comboTimer = COMBO_WINDOW + this.opts.comboWindowBonus;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    if (this.fever) {
      // the combo keeps running → extend, never past FEVER_MAX from the start
      if (this.combo >= 2) {
        const next = Math.min(this.feverLeft + FEVER_EXTEND, FEVER_MAX - this.feverAge);
        if (next > this.feverLeft) { this.feverLeft = next; this.feverSpan = Math.max(this.feverSpan, next); }
      }
    } else if (this.combo === FEVER_COMBO) this.startFever(); // once per combo chain
  }

  /** spend `dt` of fever clock (only called while feverRunning; tests drive it directly) */
  private advanceFever(dt: number): void {
    this.feverAge += dt;
    this.feverLeft -= dt;
    if (this.feverLeft <= 1e-9 || this.feverAge >= FEVER_MAX - 1e-9) this.endFever(1);
  }

  private startFever(): void {
    this.fever = true;
    this.feverAge = 0;
    this.feverLeft = FEVER_BASE;
    this.feverSpan = FEVER_BASE;
    this.fevers++;
    this.emit(Ev.FeverStart, WORLD_W / 2, (TOP_Y + FLOOR_Y) / 2, FEVER_BASE);
  }

  private endFever(timedOut: number): void {
    this.fever = false;
    this.feverLeft = 0;
    this.emit(Ev.FeverEnd, WORLD_W / 2, (TOP_Y + FLOOR_Y) / 2, timedOut);
  }

  private destroy(row: number, col: number): void {
    const blk = this.cell(row, col);
    this.sinceContact = 0;
    blk.alive = false;
    blk.hp = 0;
    if (blk.fuse >= 0) {
      blk.fuse = -1;
      this.fuses--;
    }
    this.destroyed++;
    this.destroyedThisTurn++;
    if (blk.type === BlockType.Prism) this.prismsDestroyed++;
    else if (blk.type === BlockType.Bomb) this.bombsDestroyed++;
    else if (blk.type === BlockType.Mirror) this.mirrorsBroken++;
    else if (blk.type === BlockType.Shield) this.shieldsBroken++;
    {
      const li = (blk.rowId % LOG_ROWS) * COLS + col;
      this.rowLog[li] = blk.type === BlockType.Normal || blk.type === BlockType.Tough ? CellLog.Broken : CellLog.BrokenSpecial;
    }
    const cx = col * CELL + CELL / 2;
    const cy = BOARD_Y + row * CELL + CELL / 2;

    this.bumpCombo();
    const base = blk.maxHp * POINTS_PER_HP * comboMult(this.combo);
    const pts = base * this.scoreMult;
    if (pts > base) this.feverPoints += pts - base;
    this.score += pts;
    this.emit(Ev.Destroy, cx, cy, pts, blk.type);
    if (this.combo >= 2) this.emit(Ev.Combo, cx, cy, this.combo);

    if (blk.type === BlockType.Split) {
      this.pendingSplitGain++;
      this.emit(Ev.SplitGain, cx, cy, 1);
    } else if (blk.type === BlockType.Bomb) {
      this.emit(Ev.Explode, cx, cy, 0);
      this.detonate(row, col);
    } else if (blk.type === BlockType.Shield) {
      // protection lifts, then a 1-damage wave hits every neighbour (stored damage now counts)
      this.emit(Ev.ShieldBreak, cx, cy, 0, BlockType.Shield);
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const r = row + dr, c = col + dc;
          if ((dr === 0 && dc === 0) || r < 0 || c < 0 || r >= GRID_ROWS || c >= COLS) continue;
          const n = this.cell(r, c);
          if (n.alive && n.type !== BlockType.Mirror) this.damage(r, c, 1, c * CELL + CELL / 2, BOARD_Y + r * CELL + CELL / 2);
        }
      }
    }

    this.checkRowClear(row, cy);
  }

  /** row cleared? (mirrors don't hold a row open) → bonus, level up, boss queue, board clear */
  private checkRowClear(row: number, cy: number): void {
    let any = false;
    for (let c = 0; c < COLS; c++) { const b = this.cell(row, c); if (b.alive && b.type !== BlockType.Mirror) { any = true; break; } }
    if (!any) {
      this.rowsCleared++;
      const inFlight = this.activeBallCount();
      const bonus = ROW_CLEAR_BONUS * this.level + BALL_LEFT_BONUS * inFlight;
      this.score += bonus;
      this.emit(Ev.RowClear, WORLD_W / 2, cy, bonus);
      const lvl = 1 + Math.floor(this.rowsCleared / ROWS_PER_LEVEL);
      if (lvl > this.level) {
        const prev = this.level;
        this.level = lvl;
        this.emit(Ev.LevelUp, WORLD_W / 2, cy, lvl);
        if (Math.floor(lvl / BOSS_EVERY) > Math.floor(prev / BOSS_EVERY)) this.queueBoss();
      }
      if (this.lowestRow() < 0) {
        this.score += BOARD_CLEAR_BONUS;
        this.emit(Ev.BoardClear, WORLD_W / 2, (TOP_Y + FLOOR_Y) / 2, BOARD_CLEAR_BONUS);
      }
    }
  }

  /** Bomb: neighbouring blocks (1-cell radius, 8-way) are destroyed; bombs among them chain after a beat. */
  private detonate(row: number, col: number): void {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const r = row + dr, c = col + dc;
        if ((dr === 0 && dc === 0) || r < 0 || c < 0 || r >= GRID_ROWS || c >= COLS) continue;
        const n = this.cell(r, c);
        if (!n.alive || n.fuse >= 0) continue;
        if (n.type === BlockType.Mirror) {
          this.destroy(r, c); // the only way a mirror breaks
        } else if (n.type === BlockType.Core) {
          this.damage(r, c, BOSS_BLAST_DMG, c * CELL + CELL / 2, BOARD_Y + r * CELL + CELL / 2);
        } else if (n.type === BlockType.Bomb && !this.isProtected(r, c)) {
          // (a shield-protected bomb only stores the hit below — it never chains)
          n.fuse = BOMB_CHAIN_DELAY;
          n.flash = BOMB_CHAIN_DELAY + 0.05;
          this.fuses++;
          // the chained bomb itself dies when its fuse runs out (scored then)
        } else {
          const cx = c * CELL + CELL / 2, cy = BOARD_Y + r * CELL + CELL / 2;
          this.damage(r, c, Math.max(1, n.hp), cx, cy);
        }
      }
    }
    // a fused bomb at (row,col) detonating via timer must die too
    const self = this.cell(row, col);
    if (self.alive && self.type === BlockType.Bomb) {
      self.hp = 1;
      this.damage(row, col, 1, col * CELL + CELL / 2, BOARD_Y + row * CELL + CELL / 2);
    }
  }

  private endTurn(): void {
    this.phase = Phase.Aim;
    if (this.pendingSplitGain > 0) {
      this.ownedBalls = Math.min(MAX_OWNED_BALLS, this.ownedBalls + this.pendingSplitGain);
      this.pendingSplitGain = 0;
      if (this.ownedBalls > this.maxOwnedBalls) this.maxOwnedBalls = this.ownedBalls;
    }
    this.combo = 0;
    this.comboTimer = 0;
    this.fastForward = false;
    // density floor: a sparse board gets its empty top cells topped up on the next spawn
    if (this.occupancy() < this.densityFloor) this.refillPending = true;
    // Rule: a turn that destroyed nothing drops the board. Pressure clock (see README) also
    // drops it every few turns so a run stays 2–3 minutes; an empty board refills immediately.
    let drop = this.destroyedThisTurn === 0;
    if (!drop) {
      this.pressure--;
      if (this.pressure <= 0) drop = true;
    }
    if (this.lowestRow() < 0) drop = true;
    if (this.bossActive) drop = true; // a live CORE pulls the board down every turn
    this.emit(Ev.TurnEnd, LAUNCH_X, LAUNCH_Y, drop ? 1 : 0);
    if (drop) {
      this.pressure = levelParams(this.level).pressure;
      this.descend(true);
      if (this.lowestRow() >= SAFE_ROWS) {
        if (this.fever) this.endFever(0);
        this.phase = Phase.Over;
        this.emit(Ev.GameOver, WORLD_W / 2, (TOP_Y + FLOOR_Y) / 2, this.score);
      }
    }
  }

  /** Shift every block down one row and spawn a fresh seeded row on top. */
  private descend(animate: boolean): void {
    for (let r = GRID_ROWS - 1; r >= 1; r--) {
      for (let c = 0; c < COLS; c++) {
        const dst = this.cell(r, c), src = this.cell(r - 1, c);
        dst.alive = src.alive; dst.type = src.type; dst.hp = src.hp; dst.maxHp = src.maxHp;
        dst.flash = 0; dst.rowId = src.rowId; dst.fuse = -1;
      }
    }
    if (this.bossActive) this.bossRow++;
    const id = this.rowsSpawned++;
    if (!this.hasNext) generateRow(this.seed, id, this.level, this.nextRow, this.nextHp, this.opts.specialBonus);
    this.rowBuf.set(this.nextRow);
    this.hpBuf.set(this.nextHp);
    // pre-generate the following row now (at the current level) so the HUD can preview it
    generateRow(this.seed, id + 1, this.level, this.nextRow, this.nextHp, this.opts.specialBonus);
    this.hasNext = true;
    for (let c = 0; c < COLS; c++) {
      const b = this.cell(0, c);
      const t = this.rowBuf[c]!;
      b.flash = 0;
      b.fuse = -1;
      b.rowId = id;
      this.rowLog[(id % LOG_ROWS) * COLS + c] = t < 0 ? CellLog.Empty : CellLog.Alive;
      if (t < 0) { b.alive = false; b.hp = 0; continue; }
      b.alive = true;
      b.type = t as BlockType;
      b.hp = b.maxHp = this.hpBuf[c]!;
    }
    if (this.rowBuf[BOSS_COL] === BlockType.Core) this.placeCore(this.hpBuf[BOSS_COL]!, id);
    // a mirror that reaches the danger row shatters harmlessly (it is not part of the stack)
    for (let c = 0; c < COLS; c++) {
      const b = this.cell(SAFE_ROWS, c);
      if (b.alive && b.type === BlockType.Mirror) {
        b.alive = false;
        this.emit(Ev.MirrorShatter, c * CELL + CELL / 2, BOARD_Y + SAFE_ROWS * CELL + CELL / 2, 0, BlockType.Mirror);
      }
    }
    if (animate && this.refillPending) {
      this.refillPending = false;
      this.refill(id);
    }
    if (animate) {
      this.descendT = 1;
      this.emit(Ev.Descend, WORLD_W / 2, BOARD_Y, 0);
    }
  }

  /** Boss row queued at the level-up: it replaces the previewed next row. */
  private queueBoss(): void {
    if (this.bossActive || this.bossPending) return;
    generateBossRow(this.seed, this.rowsSpawned, this.level, this.nextRow, this.nextHp);
    this.hasNext = true;
    this.bossPending = true;
  }

  /** the boss row just spawned on row 0: the core's bottom half takes row 1 (cols BOSS_COL..+1) */
  private placeCore(hp: number, id: number): void {
    this.bossPending = false;
    this.bossActive = true;
    this.bossRow = 0;
    this.bossMaxHp = hp;
    this.bossHp = hp;
    for (let dc = 0; dc < 2; dc++) {
      const b = this.cell(1, BOSS_COL + dc);
      b.alive = true; b.type = BlockType.Core; b.hp = b.maxHp = hp; b.flash = 0; b.fuse = -1; b.rowId = id;
    }
    this.emit(Ev.BossSpawn, (BOSS_COL + 1) * CELL, BOARD_Y + CELL, hp, BlockType.Core);
  }

  /** Density floor: fill empty cells of rows 1..REFILL_DEPTH-1 from REFILL_ROWS seeded filler rows. */
  private refill(id: number): void {
    let added = 0;
    for (let k = 0; k < REFILL_ROWS; k++) {
      const r = 1 + k;
      if (r >= REFILL_DEPTH) break;
      generateFill(this.seed, id, k, this.level, this.rowBuf, this.hpBuf);
      for (let c = 0; c < COLS; c++) {
        const t = this.rowBuf[c]!;
        const b = this.cell(r, c);
        if (t < 0 || b.alive) continue;
        b.alive = true;
        b.type = t as BlockType;
        b.hp = b.maxHp = this.hpBuf[c]!;
        b.flash = 0;
        b.fuse = -1;
        this.rowLog[(b.rowId % LOG_ROWS) * COLS + c] = CellLog.Alive;
        added++;
      }
    }
    if (added > 0) this.emit(Ev.Refill, WORLD_W / 2, BOARD_Y + CELL, added);
  }

  /**
   * Lab "revive": once per run, after game over, wipe the bottom three rows (the ones at/near the
   * danger line) and hand control back. Returns false if no revive is left or the run isn't over.
   */
  revive(): boolean {
    if (this.phase !== Phase.Over || this.revivesLeft <= 0) return false;
    this.revivesLeft--;
    this.revived++;
    for (let r = SAFE_ROWS - 3; r < GRID_ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const b = this.cell(r, c);
        if (b.alive) { b.alive = false; b.hp = 0; b.fuse = -1; }
      }
    }
    if (this.bossActive && this.bossRow + 1 >= SAFE_ROWS - 3) {
      // the wipe took (part of) the core: it is gone, no reward
      for (let dr = 0; dr < 2; dr++) for (let dc = 0; dc < 2; dc++) { const b = this.cell(this.bossRow + dr, BOSS_COL + dc); b.alive = false; b.hp = 0; }
      this.bossActive = false;
    }
    this.phase = Phase.Aim;
    this.pressure = levelParams(this.level).pressure;
    this.emit(Ev.Revive, WORLD_W / 2, BOARD_Y + (SAFE_ROWS - 2) * CELL, 0);
    return true;
  }

  /**
   * "Collect N balls" mission stat: 0 until the first turn has resolved (nothing collected yet),
   * then the most balls held at once this run.
   */
  ballsHeldForMissions(): number {
    if (this.turn === 0 || (this.turn === 1 && this.phase === Phase.Flying)) return 0;
    return Math.max(this.maxOwnedBalls, this.ownedBalls);
  }

  /** Cell states of the last `max` spawned rows, oldest first (allocates — call at run end only). */
  rowHistory(max = 12): number[][] {
    const out: number[][] = [];
    const from = Math.max(0, this.rowsSpawned - Math.min(max, LOG_ROWS));
    for (let r = from; r < this.rowsSpawned; r++) {
      const row: number[] = [];
      for (let c = 0; c < COLS; c++) row.push(this.rowLog[(r % LOG_ROWS) * COLS + c]!);
      out.push(row);
    }
    return out;
  }

  private emit(type: Ev, x: number, y: number, v: number, kind: BlockType = BlockType.Normal): void {
    if (this.eventCount >= EVENT_CAP) return;
    const e = this.events[this.eventCount++]!;
    e.type = type;
    e.x = x;
    e.y = y;
    e.v = v;
    e.kind = kind;
  }
}
