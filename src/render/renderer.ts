import {
  BALL_R, BLOCK_INSET, TRAIL_BUF, FEVER_COMBO, BOARD_Y, CELL, COLS, DANGER_Y, FLOOR_Y, GRID_ROWS, LAUNCH_X, LAUNCH_Y, ROWS_PER_LEVEL,
  SAFE_ROWS, TOP_Y, WORLD_H, WORLD_W, HP_MAX, BOSS_COL, BALL_SPEED,
} from '../core/constants';
import { BLOCK_SIZE, Game, blockLeft, blockTop } from '../core/game';
import { castRay, Ray } from '../core/aim';
import { Ball, BLOCK_TYPES, BlockType, Phase } from '../core/types';
import type { SkinId } from '../core/meta';
import { SkinLook, skinLook } from './skins';
import { stepCount } from './countup';
import { ParticlePool, PK } from './particles';
import { applyTheme, DANGER, DIM, INK, LIVE, SHIELD_GOLD, SPECTRUM, TYPE_CSS, TYPE_RGB } from './palette';
import { Theme } from './themes';
import { bakeBlocks, bakeCore, bakeGlow, bakeGrain, bakeLogoPrism, bakeShardHead, bakeStarHead, bakeVignette, BlockSprites, Sprite } from './sprites';

const TAU = Math.PI * 2;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans KR", sans-serif';
const SCORE_FONT = `800 66px ${FONT}`;
const F600_22 = `600 22px ${FONT}`;
const F600_24 = `600 24px ${FONT}`;
const MAX_POPUPS = 24;
const DUST = 30;
const SHAKE_MAX = 16; // world units at trauma = 1
/** backing-store budget: huge desktop windows render at a lower DPR instead of dropping frames */
const MAX_BACKING_PX = 4_200_000;
const FEVER_ZOOM = 0.02;
const FEVER_IN = 0.15;
const FEVER_OUT = 0.3;
/** perimeter glow heads for the fever border (high / reduced quality) */
const FEVER_HEADS = 28;
const TRAUMA_DECAY = 1.5; // per second, linear

interface Popup {
  active: boolean;
  x: number;
  y: number;
  text: string;
  life: number;
  max: number;
  size: number;
  color: string;
  big: boolean;
  /** non-zero: only one popup per tag lives at a time (new one replaces the old) */
  tag: number;
}

export const POPUP_COMBO = 1;
export const POPUP_BANNER = 2;
/** v1.5.0: OVERCHARGE "⚡+n" (one at a time) */
export const POPUP_OVER = 3;
export const POPUP_SUB = 4;
/** v1.4.0 (5C): HUD hint line lives in the launcher strip (danger line 1090 … floor 1212), never on the board */
export const HINT_Y = 1140;
/** boss bar keeps showing "0 / max" this long after the core breaks (s) */
const BOSS_LINGER = 0.8;

export interface HudInfo {
  /** "next drop in N turns" labels indexed by N (0..3), pre-built so the frame loop never formats */
  dropLabels: string[];
  best: number;
  levelLabel: string;
  bestLabel: string;
  hint: string;
  /** HUD label for the fever gauge */
  feverLabel: string;
  /** centre-top fever chip text: [×2, ×3] (pre-built) */
  feverChip: [string, string];
  /** boss bar label ("CORE") */
  coreLabel: string;
  /** v1.5.0 live shards this run ("◆ 37"), rebuilt by main.ts only when the value changes */
  runShards: string;
}

export interface AimState {
  active: boolean;
  dx: number;
  dy: number;
  /** desktop mouse hovering (no button down): guide + aim-point ring, nothing fires */
  hover: boolean;
}

export type Mode = 'title' | 'play' | 'over';

export class Renderer {
  readonly ctx: CanvasRenderingContext2D;
  /** device px per world unit */
  scale = 1;
  ox = 0;
  oy = 0;
  dpr = 1;
  readonly particles = new ParticlePool();

  private glowWhite!: Sprite;
  private glowType: Sprite[] = [];
  private glowSpec: Sprite[] = [];
  private glowBlue!: Sprite;
  private glowViolet!: Sprite;
  private glowAccent!: Sprite;
  private glowRed!: Sprite;
  private logo!: Sprite;
  private vignette: Sprite;
  private grain: CanvasPattern | null = null;
  private blocks!: BlockSprites;

  private trauma = 0;
  private zoom = 1;
  private shx = 0;
  private shy = 0;
  private time = 0;
  private flashA = 0;
  private readonly popups: Popup[] = [];
  private readonly dust = new Float32Array(DUST * 4);
  private readonly ray: Ray = { x: 0, y: 0, dx: 0, dy: 0 };
  private readonly ray2: Ray = { x: 0, y: 0, dx: 0, dy: 0 };
  private digitW = 40;
  /** 2 high / 1 medium / 0 low — set from QualityGovernor */
  quality = 2;
  /** accessibility: scale for shake + zoom punch (1 normal, 0.25 reduced) */
  shakeScale = 1;
  /** next-row preview strip on/off (settings) */
  showPreview = true;
  /** FTUE: pulsing ring at a world point (finger or suggested aim) */
  readonly ring2 = { active: false, x: 0, y: 0, arrow: false };
  private sweepT = 0;
  /** blocks hidden after the game-over shatter */
  hideBlocks = false;
  displayScore = 0;
  levelPulse = 0;
  /** PRISM OVERDRIVE visual intensity 0..1 (ramps in 0.15 s, fades out 0.3 s) */
  feverA = 0;
  private feverOn = false;
  private insets = { t: 0, r: 0, b: 0, l: 0 };
  /** quarter-res background (base + drifting glows), refreshed every few frames: 1 full-screen pass instead of 3 */
  private bg = document.createElement('canvas');
  private bgFrame = 0;
  private bgLevel = -1;
  private fontCache = new Map<number, string>();
  /** 1-frame white flash at the moment fever starts */
  private whiteFrame = false;
  /** active ball skin (look table) + its baked sprites */
  skin: SkinLook = skinLook('orb');
  private skinGlow: Sprite | null = null;
  private starHead!: Sprite;
  private shardHead!: Sprite;
  private sparkAcc = 0;
  /** cosmetics preview: one simulated ball bouncing in a 600×220 box (allocated once) */
  private readonly pvBall: Ball = {
    active: true, x: 120, y: 80, px: 120, py: 80, vx: 520, vy: 380, temp: false,
    trail: new Float32Array(TRAIL_BUF * 2), trailHead: 0, trailLen: 0, dmgAcc: 0, chain: 0,
  };
  private readonly pvBalls: Ball[] = [this.pvBall];
  private readonly pvParticles = new ParticlePool(80);
  private pvTrailT = 0;
  private pvTime = 0;
  private core!: Sprite;
  private bestStr = '';
  private bestVal = -1;
  private lvStr = '';
  private bossDowned = 0;
  /** v1.5.0 LEVEL UP sweep (1 → 0) */
  private lvSweepT = 0;
  /** v1.5.0 HUD shard counter pulse (1 → 0) when the run's shards go up */
  shardPulse = 0;
  /** v1.5.0 Lab OVERCHARGE tiers live this run (0–4): bigger, hotter ball glow */
  ballPower = 0;
  private overT = 0;
  private bossLingerUntil = -1;
  private bossMaxSeen = 1;
  private bossStr = '';
  private bossKey = -1;
  private lvVal = -1;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.glowWhite = bakeGlow(128);
    this.bakeTypeGlows();
    for (const hex of SPECTRUM) {
      const n = parseInt(hex.slice(1), 16);
      this.glowSpec.push(bakeGlow(128, [(n >> 16) & 255, (n >> 8) & 255, n & 255]));
    }
    this.glowBlue = bakeGlow(256, [40, 110, 255]);
    this.glowViolet = bakeGlow(256, [140, 60, 255]);
    this.glowAccent = bakeGlow(128, [64, 236, 255]);
    this.glowRed = bakeGlow(128, [255, 50, 90]);
    this.logo = bakeLogoPrism(512);
    this.vignette = bakeVignette();
    this.grain = bakeGrain();
    this.starHead = bakeStarHead(64);
    this.shardHead = bakeShardHead(64);
    for (let i = 0; i < MAX_POPUPS; i++) {
      this.popups.push({ active: false, x: 0, y: 0, text: '', life: 0, max: 1, size: 30, color: INK, big: false, tag: 0 });
    }
    for (let i = 0; i < DUST; i++) {
      this.dust[i * 4] = Math.random() * WORLD_W;
      this.dust[i * 4 + 1] = Math.random() * WORLD_H;
      this.dust[i * 4 + 2] = 4 + Math.random() * 10; // speed
      this.dust[i * 4 + 3] = 0.3 + Math.random() * 0.7; // brightness
    }
    this.resize();
  }

  private bakeTypeGlows(): void {
    this.glowType.length = 0;
    for (let t = 0; t < BLOCK_TYPES; t++) this.glowType.push(bakeGlow(128, TYPE_RGB[t as BlockType]));
  }

  /** Switch palette: rewrites live colour tables and re-bakes every sprite derived from them. */
  setTheme(th: Theme): void {
    applyTheme(th);
    this.bakeTypeGlows();
    this.glowBlue = bakeGlow(256, th.glowA);
    this.glowViolet = bakeGlow(256, th.glowB);
    const n = parseInt(th.accent.slice(1), 16);
    this.glowAccent = bakeGlow(128, [(n >> 16) & 255, (n >> 8) & 255, n & 255]);
    this.blocks = bakeBlocks(BLOCK_SIZE, this.scale);
    this.core = bakeCore(CELL * 2 - 10, this.scale);
    this.bgFrame = 0;
    this.bgLevel = -1;
    this.setSkin(this.skin.id);
  }

  /** Ball skin: swaps the look table + re-bakes its head glow (theme-tinted when the skin has none). */
  setSkin(id: SkinId): void {
    this.skin = skinLook(id);
    const gl = this.skin.glow;
    this.skinGlow = gl ? bakeGlow(128, gl) : null;
  }

  setInsets(t: number, r: number, b: number, l: number): void {
    this.insets = { t, r, b, l };
    this.resize();
  }

  resize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    // DPR cap 2, and a pixel budget so a 4K desktop window doesn't fill 33 MP per frame
    this.dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1, Math.sqrt(MAX_BACKING_PX / Math.max(1, w * h))));
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    const { t, r, b, l } = this.insets;
    const aw = (w - l - r) * this.dpr, ah = (h - t - b) * this.dpr;
    this.scale = Math.min(aw / WORLD_W, ah / WORLD_H);
    this.ox = l * this.dpr + (aw - WORLD_W * this.scale) / 2;
    this.oy = t * this.dpr + (ah - WORLD_H * this.scale) / 2;
    this.blocks = bakeBlocks(BLOCK_SIZE, this.scale);
    this.core = bakeCore(CELL * 2 - 10, this.scale);
    this.bg.width = Math.max(1, Math.ceil(this.canvas.width / 4));
    this.bg.height = Math.max(1, Math.ceil(this.canvas.height / 4));
    this.bgFrame = 0;
    this.ctx.font = SCORE_FONT;
    this.digitW = this.ctx.measureText('0').width;
  }

  /** client (CSS px) → world */
  toWorld(cx: number, cy: number, out: { x: number; y: number }): void {
    out.x = (cx * this.dpr - this.ox) / this.scale;
    out.y = (cy * this.dpr - this.oy) / this.scale;
  }

  /** world → client CSS px (for positioning DOM over the board) */
  toClient(wx: number, wy: number, out: { x: number; y: number }): void {
    out.x = (wx * this.scale + this.ox) / this.dpr;
    out.y = (wy * this.scale + this.oy) / this.dpr;
  }

  // ───────────────────────────── effects API ─────────────────────────────

  addTrauma(t: number): void {
    this.trauma = Math.min(1, this.trauma + t * this.shakeScale);
  }

  punch(): void {
    if (this.shakeScale >= 1) this.zoom = this.zoomRest() + 0.02;
  }

  /** resting zoom: 1, or 1.02 during fever (high quality, full shake setting only) */
  private zoomRest(): number {
    return this.quality === 2 && this.shakeScale >= 1 ? 1 + FEVER_ZOOM * this.feverA : 1;
  }

  /** PRISM OVERDRIVE on/off (visuals ramp; the sim owns the real state) */
  setFever(on: boolean): void {
    this.feverOn = on;
    if (on) {
      this.whiteFrame = true; // one full white frame, then the usual flash decay
      this.flash(0.35);
      this.edgeSweep();
    }
  }

  /** MIRROR bounce: short light skim across the face (2 sparks + a thin ray) */
  mirrorGlint(x: number, y: number): void {
    const n = this.quality === 0 ? 1 : 2;
    for (let i = 0; i < n; i++) this.particles.spawn(PK.Spark, x, y, (Math.random() - 0.5) * 120, (Math.random() - 0.5) * 120, 0.16, 30, '#ffffff', BlockType.Mirror);
    if (this.quality > 0) {
      const p = this.particles.spawn(PK.Ray, x, y, 0, 0, 0.18, 90, '#ffffff');
      if (p) p.rot = Math.random() * TAU;
    }
  }

  /** SHIELD hit: two staggered gold rings (water-ripple read) */
  ripple(x: number, y: number, color: string): void {
    this.particles.spawn(PK.Ring, x, y, 0, 0, 0.32, 70, color);
    if (this.quality > 0) this.particles.spawn(PK.Ring, x, y, 0, 0, 0.5, 110, color);
  }

  /** BOSS CORE break: spectral rings sweep the whole board (7 / 3 / 1 by quality) */
  prismWave(x: number, y: number): void {
    const n = this.quality === 2 ? SPECTRUM.length : this.quality === 1 ? 3 : 1;
    for (let i = 0; i < n; i++) {
      this.particles.spawn(PK.Ring, x, y, 0, 0, 0.55 + i * 0.07, 700 + i * 60, SPECTRUM[(i * 2) % SPECTRUM.length]!);
    }
    this.edgeSweep();
  }

  /**
   * v1.5.0 LEVEL UP: a spectral band sweeps the board top → bottom, edge sweep, flash, zoom punch
   * and a confetti burst at the banner (particleScale()).
   */
  levelUpFx(): void {
    this.lvSweepT = 1;
    this.flash(0.55);
    this.punch();
    this.addTrauma(0.25);
    this.edgeSweep();
    this.burst(WORLD_W / 2, 420, BlockType.Prism, 1.6);
    this.burst(WORLD_W / 2, 420, BlockType.Split, 1.2);
    this.ring(WORLD_W / 2, 420, 380, LIVE.accent, 0.6);
  }

  /** v1.5.0 shield relay: gold sparks fly from the 0-hp block into its shield + ring there */
  shieldRelayFx(fx: number, fy: number, sx: number, sy: number): void {
    const n = this.quality === 0 ? 1 : 3;
    for (let i = 0; i < n; i++) {
      const k = 0.16 + i * 0.03;
      this.particles.spawn(PK.Spark, fx, fy, (sx - fx) / k, (sy - fy) / k, k, 34, SHIELD_GOLD, BlockType.Shield);
    }
    this.particles.spawn(PK.Ring, sx, sy, 0, 0, 0.3, 80, SHIELD_GOLD);
  }

  /** v1.5.0 OVERCHARGE bonus hit: orange spark + a small "⚡+n" (rate-limited, one popup at a time) */
  overchargeFx(x: number, y: number, n: number): void {
    this.particles.spawn(PK.Spark, x, y, 0, -60, 0.25, 46, '#ffb347', BlockType.Bomb);
    if (this.time - this.overT < 0.15) return;
    this.overT = this.time;
    this.popup(x, y - 34, OVER_TXT[Math.min(4, Math.max(1, n))]!, '#ffb347', 26, 0.45, false, POPUP_OVER);
  }

  /** PERFECT: a light sweep runs around the board edge */
  edgeSweep(): void {
    this.sweepT = 1;
  }

  flash(a: number): void {
    this.flashA = Math.max(this.flashA, a);
  }

  popup(x: number, y: number, text: string, color: string, size: number, life: number, big = false, tag = 0): void {
    // E-polish: a new combo popup instantly retires the previous one (no ghosting stack)
    if (tag !== 0) for (const p of this.popups) if (p.active && p.tag === tag) p.active = false;
    for (const p of this.popups) {
      if (p.active) continue;
      p.active = true;
      p.x = x; p.y = y; p.text = text; p.color = color; p.size = size; p.life = life; p.max = life; p.big = big; p.tag = tag;
      return;
    }
  }

  burst(x: number, y: number, type: BlockType, intensity: number): void {
    const P = this.particles;
    const color = TYPE_CSS[type];
    // shard count by material (8–14 band, shifted per type) × quality budget
    const base = SHARDS_BY_TYPE[type] ?? 10;
    const n = Math.max(2, Math.round((base - 2 + Math.floor(Math.random() * 5)) * this.particleScale()));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const sp = 260 + Math.random() * 520 * intensity;
      const col = type === BlockType.Prism ? SPECTRUM[i % SPECTRUM.length]! : color;
      P.spawn(PK.Shard, x + (Math.random() - 0.5) * 50, y + (Math.random() - 0.5) * 50,
        Math.cos(a) * sp, Math.sin(a) * sp - 260, 0.55 + Math.random() * 0.45, 7 + Math.random() * 10, col);
    }
    const sparks = this.quality === 0 ? 2 : 6;
    for (let i = 0; i < sparks; i++) {
      const a = Math.random() * TAU, sp = 120 + Math.random() * 380;
      P.spawn(PK.Spark, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.3 + Math.random() * 0.3, 26 + Math.random() * 20, color, type);
    }
    P.spawn(PK.Ring, x, y, 0, 0, 0.35, 140 * intensity, color);
    const rays = this.quality === 0 ? 0 : this.quality === 1 ? 2 : 3 + Math.floor(Math.random() * 2);
    for (let i = 0; i < rays; i++) {
      const p = P.spawn(PK.Ray, x, y, 0, 0, 0.28, 240 + Math.random() * 160, color);
      if (p) p.rot = Math.random() * TAU;
    }
  }

  particleScale(): number {
    return this.quality === 2 ? 1 : this.quality === 1 ? 0.55 : 0.25;
  }

  sparks(x: number, y: number, type: BlockType, n0: number): void {
    const color = TYPE_CSS[type];
    const n = this.quality === 2 ? n0 : Math.max(1, Math.round(n0 * this.particleScale()));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, sp = 80 + Math.random() * 260;
      this.particles.spawn(PK.Spark, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.18 + Math.random() * 0.18, 16 + Math.random() * 12, color, type);
    }
  }

  ring(x: number, y: number, size: number, color: string, life = 0.4): void {
    this.particles.spawn(PK.Ring, x, y, 0, 0, life, size, color);
  }

  prismFlare(x: number, y: number): void {
    for (let i = 0; i < SPECTRUM.length; i++) {
      const a = -Math.PI / 2 + (i - 3) * 0.22;
      const p = this.particles.spawn(PK.Ray, x, y, 0, 0, 0.22, 120, SPECTRUM[i]!);
      if (p) p.rot = a;
    }
  }

  /** P2-11 refraction flash: white core pop + spectral rings fanning out at the split point. */
  refractFlash(x: number, y: number): void {
    const P = this.particles;
    for (let i = 0; i < 4; i++) {
      P.spawn(PK.Spark, x, y, 0, 0, 0.16 + i * 0.03, 120 - i * 18, '#ffffff', BlockType.Prism);
    }
    for (let i = 0; i < SPECTRUM.length; i += 2) P.spawn(PK.Ring, x, y, 0, 0, 0.22 + i * 0.03, 50 + i * 14, SPECTRUM[i]!);
    this.prismFlare(x, y);
    this.flash(0.12);
  }

  /** Game over: every block bursts into shards, staggered by row. */
  /** Celebration burst at a DOM position (Lab purchase etc.). */
  burstAtClient(cx: number, cy: number, type: BlockType): void {
    const w = { x: 0, y: 0 };
    this.toWorld(cx, cy, w);
    this.burst(w.x, w.y, type, 1.2);
    this.ring(w.x, w.y, 180, TYPE_CSS[type], 0.5);
  }

  shatterAll(game: Game): void {
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const b = game.cell(r, c);
        if (!b.alive) continue;
        const x = c * CELL + CELL / 2, y = BOARD_Y + r * CELL + CELL / 2;
        const color = TYPE_CSS[b.type];
        for (let i = 0; i < 6; i++) {
          const a = Math.random() * TAU, sp = 200 + Math.random() * 700;
          this.particles.spawn(PK.Shard, x + (Math.random() - 0.5) * 70, y + (Math.random() - 0.5) * 70,
            Math.cos(a) * sp, Math.sin(a) * sp - 400, 0.9 + Math.random() * 0.8, 8 + Math.random() * 12, color);
        }
      }
    }
    this.hideBlocks = true;
  }

  // ───────────────────────────── frame ─────────────────────────────

  update(dt: number): void {
    this.time += dt;
    if (this.sweepT > 0) this.sweepT = Math.max(0, this.sweepT - dt / 0.55);
    if (this.lvSweepT > 0) this.lvSweepT = Math.max(0, this.lvSweepT - dt / 0.7);
    if (this.shardPulse > 0) this.shardPulse = Math.max(0, this.shardPulse - dt / 0.6);
    this.trauma = Math.max(0, this.trauma - TRAUMA_DECAY * dt);
    const s = this.trauma * this.trauma * SHAKE_MAX;
    const t = this.time;
    this.shx = s * (Math.sin(t * 61.3) * 0.6 + Math.sin(t * 23.7 + 1.3) * 0.4);
    this.shy = s * (Math.sin(t * 53.9 + 2.1) * 0.6 + Math.sin(t * 31.1 + 0.7) * 0.4);
    this.feverA = this.feverOn ? Math.min(1, this.feverA + dt / FEVER_IN) : Math.max(0, this.feverA - dt / FEVER_OUT);
    this.zoom += (this.zoomRest() - this.zoom) * Math.min(1, dt * 9);
    this.flashA = Math.max(0, this.flashA - dt * 6);
    this.levelPulse = Math.max(0, this.levelPulse - dt);
    this.particles.update(dt);
    for (const p of this.popups) {
      if (!p.active) continue;
      p.life -= dt;
      p.y -= (p.big ? 20 : 70) * dt;
      if (p.life <= 0) p.active = false;
    }
    for (let i = 0; i < DUST; i++) {
      const k = i * 4;
      this.dust[k + 1]! -= this.dust[k + 2]! * dt;
      this.dust[k]! += Math.sin(t * 0.3 + i) * 3 * dt;
      if (this.dust[k + 1]! < -10) this.dust[k + 1] = WORLD_H + 10;
    }
  }

  private worldTransform(shake: boolean): void {
    const z = shake ? this.zoom : 1;
    const s = this.scale * z;
    const sx = shake ? this.shx : 0, sy = shake ? this.shy : 0;
    this.ctx.setTransform(s, 0, 0, s,
      this.ox + this.scale * (WORLD_W / 2) * (1 - z) + sx * s,
      this.oy + this.scale * (WORLD_H / 2) * (1 - z) + sy * s);
  }

  draw(game: Game, alpha: number, mode: Mode, aim: AimState, hud: HudInfo): void {
    const g = this.ctx;
    this.drawBackground(mode === 'title' ? 0 : game.level);
    const fever = mode === 'play' && this.feverA > 0.01;
    // quality 2: spectral backdrop + orbiting border glow; below that only the viewport vignette
    // (DOM, .fever-fx) + HUD chip + background tint stay — the glow heads go
    if (fever && this.quality === 2) this.drawFeverBackdrop();
    this.worldTransform(true);
    if (mode === 'title') {
      this.drawTitlePrism();
    } else {
      this.drawFrame(game);
      if (this.showPreview && !this.hideBlocks) this.drawPreview(game);
      if (!this.hideBlocks) this.drawBlocks(game);
      if (mode === 'play' && aim.active && game.canFire()) this.drawAim(game, aim);
      this.drawBalls(game, alpha);
      this.drawLauncher(game, mode);
    }
    this.drawParticles();
    if (this.sweepT > 0 && mode !== 'title') this.drawSweep();
    if (this.lvSweepT > 0 && mode !== 'title') this.drawLevelSweep();
    if (fever && this.quality === 2) this.drawFeverBorder();
    if (this.ring2.active && mode === 'play') this.drawTutorialRing();
    this.drawPopups();
    if (mode !== 'title') {
      this.worldTransform(false);
      this.drawHud(game, hud);
    }
    if (this.whiteFrame) {
      this.whiteFrame = false;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = this.shakeScale < 1 ? 0.45 : 0.85; // reduced-motion setting softens it
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, this.canvas.width, this.canvas.height);
      g.globalAlpha = 1;
    } else if (this.flashA > 0.01) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = this.flashA * 0.35;
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, this.canvas.width, this.canvas.height);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }
  }

  private drawBackground(level: number): void {
    const g = this.ctx;
    const w = this.canvas.width, h = this.canvas.height, t = this.time;
    if (this.bgFrame-- <= 0 || level !== this.bgLevel) {
      // slow gradient shift: two huge tinted glows drifting (baked at 1/4 res, every 4th frame)
      this.bgFrame = this.feverA > 0.01 ? 1 : 3; // fever tint moves → re-bake every other frame
      this.bgLevel = level;
      const b = this.bg.getContext('2d')!;
      const bw = this.bg.width, bh = this.bg.height;
      b.globalCompositeOperation = 'source-over';
      b.globalAlpha = 1;
      b.fillStyle = LIVE.bg;
      b.fillRect(0, 0, bw, bh);
      b.globalCompositeOperation = 'lighter';
      const big = Math.max(bw, bh) * 1.3;
      b.globalAlpha = 0.22;
      b.drawImage(this.glowBlue, bw * (0.25 + 0.2 * Math.sin(t * 0.07)) - big / 2, bh * (0.2 + 0.1 * Math.cos(t * 0.05)) - big / 2, big, big);
      b.globalAlpha = 0.16 + Math.min(0.12, level * 0.01);
      b.drawImage(this.glowViolet, bw * (0.8 + 0.15 * Math.cos(t * 0.06)) - big / 2, bh * (0.85 + 0.1 * Math.sin(t * 0.045)) - big / 2, big, big);
      if (this.feverA > 0.01) {
        // PRISM OVERDRIVE: the whole background slides toward magenta (top) / cyan (bottom)
        const fa = this.feverA;
        b.globalAlpha = 0.42 * fa;
        b.drawImage(this.glowSpec[6]!, bw * (0.3 + 0.15 * Math.sin(t * 0.8)) - big / 2, bh * 0.15 - big / 2, big, big);
        b.globalAlpha = 0.36 * fa;
        b.drawImage(this.glowSpec[4]!, bw * (0.7 - 0.15 * Math.sin(t * 0.7)) - big / 2, bh * 0.9 - big / 2, big, big);
      }
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.drawImage(this.bg, 0, 0, w, h);
    g.globalCompositeOperation = 'lighter';
    // dust
    this.worldTransform(false);
    const dustN = this.quality === 2 ? DUST : this.quality === 1 ? DUST >> 1 : 0;
    for (let i = 0; i < dustN; i++) {
      const k = i * 4;
      const s = 10 + this.dust[k + 3]! * 8;
      g.globalAlpha = 0.12 + 0.18 * this.dust[k + 3]! * (0.6 + 0.4 * Math.sin(t * 1.3 + i));
      g.drawImage(this.glowWhite, this.dust[k]! - s / 2, this.dust[k + 1]! - s / 2, s, s);
    }
    g.globalCompositeOperation = 'source-over';
    // film grain
    if (this.grain && this.quality === 2) {
      g.setTransform(1, 0, 0, 1, (Math.random() * 160) | 0, (Math.random() * 160) | 0);
      g.globalAlpha = 0.035;
      g.fillStyle = this.grain;
      g.fillRect(-160, -160, w + 160, h + 160);
    }
    g.globalAlpha = 1;
  }

  private drawTitlePrism(): void {
    const g = this.ctx;
    const t = this.time;
    const cx = WORLD_W / 2, cy = 470;
    g.globalCompositeOperation = 'lighter';
    // spectral starburst slowly rotating behind the prism
    for (let i = 0; i < 8; i++) {
      const a = t * 0.15 + (i * TAU) / 8;
      g.save();
      g.translate(cx, cy + 20);
      g.rotate(a);
      g.globalAlpha = 0.22 + 0.08 * Math.sin(t * 1.7 + i);
      g.drawImage(this.glowSpec[i % SPECTRUM.length]!, 60, -(i % 2 ? 7 : 12), 420, i % 2 ? 14 : 24);
      g.restore();
    }
    g.globalAlpha = 0.6 + 0.1 * Math.sin(t * 2);
    g.drawImage(this.glowBlue, cx - 260, cy - 260, 520, 520);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.save();
    g.translate(cx, cy);
    g.rotate(Math.sin(t * 0.5) * 0.18 + t * 0.12);
    const sx = 0.75 + 0.25 * Math.cos(t * 0.8);
    g.scale(sx, 1);
    g.drawImage(this.logo, -230, -230, 460, 460);
    g.restore();
  }

  private drawFrame(game: Game): void {
    const g = this.ctx;
    g.globalCompositeOperation = 'lighter';
    g.strokeStyle = 'rgba(90,140,255,0.22)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(1, FLOOR_Y);
    g.lineTo(1, TOP_Y);
    g.lineTo(WORLD_W - 1, TOP_Y);
    g.lineTo(WORLD_W - 1, FLOOR_Y);
    g.stroke();
    // danger line: pulses red as the stack approaches
    const low = game.lowestRow();
    const near = low >= SAFE_ROWS - 2 ? 1 : low >= SAFE_ROWS - 3 ? 0.4 : 0;
    const pulse = near > 0 ? near * (0.55 + 0.45 * Math.sin(this.time * 9)) : 0;
    g.strokeStyle = DANGER;
    g.globalAlpha = 0.25 + pulse * 0.6;
    g.lineWidth = 3;
    g.setLineDash(DASH_DANGER);
    g.lineDashOffset = -this.time * 30;
    g.beginPath();
    g.moveTo(0, DANGER_Y);
    g.lineTo(WORLD_W, DANGER_Y);
    g.stroke();
    g.setLineDash(NO_DASH);
    g.lineDashOffset = 0;
    if (pulse > 0) {
      g.globalAlpha = pulse * 0.5;
      g.drawImage(this.glowRed, -100, DANGER_Y - 60, WORLD_W + 200, 120);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    // floor line
    g.fillStyle = 'rgba(120,170,255,0.18)';
    g.fillRect(0, FLOOR_Y, WORLD_W, 2);
  }

  private drawBlocks(game: Game): void {
    const g = this.ctx;
    const bs = this.blocks;
    const k = 1 / this.scale; // sprite px → world
    const off = game.descendT > 0 ? -CELL * easeOutBack(game.descendT) : 0;
    const spriteW = (BLOCK_SIZE * this.scale + bs.pad * 2) * k;
    const padW = bs.pad * k;
    g.font = this.font(34);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const b = game.cell(r, c);
        if (!b.alive || b.type === BlockType.Core) continue; // the core is drawn once as a 2×2 below
        const x = blockLeft(c), y = blockTop(r) + off;
        let spr = bs.normal[b.type]!;
        if (b.type === BlockType.Tough && b.hp * 2 <= b.maxHp) spr = bs.cracked;
        let sc = 1;
        if (b.flash > 0) sc = 1 + b.flash * 0.6;
        if (b.fuse >= 0) sc = 1 + 0.08 * Math.sin(this.time * 60);
        if (b.type === BlockType.Prism) sc *= 1 + 0.03 * Math.sin(this.time * 4 + c);
        if (sc !== 1) {
          const cx = x + BLOCK_SIZE / 2, cy = y + BLOCK_SIZE / 2;
          const w = spriteW * sc;
          g.drawImage(spr, cx - w / 2, cy - w / 2, w, w);
        } else {
          g.drawImage(spr, x - padW, y - padW, spriteW, spriteW);
        }
        const guarded = game.isProtected(r, c);
        if (guarded) {
          // v1.4.0: gold rim + marching gold dashed border = "protected, can't break yet"
          g.globalCompositeOperation = 'lighter';
          g.globalAlpha = 0.75 + 0.25 * Math.sin(this.time * 5 + c + r);
          g.drawImage(bs.guard, x - padW, y - padW, spriteW, spriteW);
          g.globalCompositeOperation = 'source-over';
          g.globalAlpha = 0.95;
          this.dashedRect(x - 5, y - 5, BLOCK_SIZE + 10, BLOCK_SIZE + 10);
          g.globalAlpha = 1;
        }
        if (b.type === BlockType.Mirror) {
          // slow sheen drifting across the face; brighter right after a bounce
          const k = (this.time * 0.35 + c * 0.17 + r * 0.11) % 1;
          g.globalCompositeOperation = 'lighter';
          g.globalAlpha = 0.18 + Math.min(1, b.flash * 8) * 0.6;
          g.drawImage(this.glowWhite, x - 10 + k * (BLOCK_SIZE - 20), y - 6, 40, BLOCK_SIZE + 12);
          g.globalAlpha = 1;
          g.globalCompositeOperation = 'source-over';
        } else if (b.type === BlockType.Shield) {
          // the emblem fills the face: hp sits small in the corner (2 → 1 before it breaks)
          g.font = this.font(22);
          g.fillStyle = b.hp <= 1 ? '#ffffff' : SHIELD_GOLD;
          g.fillText(NUM[Math.max(0, b.hp)] ?? '', x + BLOCK_SIZE - 15, y + BLOCK_SIZE - 14);
          g.font = this.font(34);
        } else if (b.maxHp > 1 || b.hp < b.maxHp) {
          // stored (shield-held) damage reads gold; hp 0 = will break when the shield falls
          g.fillStyle = guarded && b.hp < b.maxHp ? SHIELD_GOLD : INK;
          g.fillText(NUM[Math.max(0, b.hp)] ?? '', x + BLOCK_SIZE / 2, y + BLOCK_SIZE / 2 + 2);
        }
        if (b.flash > 0 && b.type !== BlockType.Mirror) {
          // 1-frame-ish white flash on hit
          g.globalCompositeOperation = 'lighter';
          g.globalAlpha = Math.min(1, b.flash * 9);
          g.drawImage(bs.white, x - padW, y - padW, spriteW, spriteW);
          g.globalAlpha = 1;
          g.globalCompositeOperation = 'source-over';
        }
      }
    }
    if (game.bossActive) this.drawCore(game, off);
    this.drawShieldLinks(game, off);
  }

  /** marching gold dashes around a rect (shield protection) — cached dash array, no allocation */
  private dashedRect(x: number, y: number, w: number, h: number): void {
    const g = this.ctx;
    g.strokeStyle = SHIELD_GOLD;
    g.lineWidth = 3;
    g.setLineDash(DASH_GUARD);
    g.lineDashOffset = -this.time * 26;
    g.strokeRect(x, y, w, h);
    g.setLineDash(NO_DASH);
    g.lineDashOffset = 0;
  }

  /** thin gold threads from each SHIELD to every block it protects (only the gap between them) */
  private drawShieldLinks(game: Game, off: number): void {
    const g = this.ctx;
    let any = false;
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const s = game.cell(r, c);
        if (!s.alive || s.type !== BlockType.Shield) continue;
        const sx = c * CELL + CELL / 2, sy = BOARD_Y + r * CELL + CELL / 2 + off;
        for (let dr = -1; dr <= 1; dr++) {
          const rr = r + dr;
          if (rr < 0 || rr >= GRID_ROWS) continue;
          for (let dc = -1; dc <= 1; dc++) {
            const cc = c + dc;
            if ((dr === 0 && dc === 0) || cc < 0 || cc >= COLS) continue;
            const n = game.cell(rr, cc);
            if (!n.alive || n.type === BlockType.Shield || n.type === BlockType.Mirror) continue;
            if (!any) {
              any = true;
              g.globalCompositeOperation = 'lighter';
              g.strokeStyle = SHIELD_GOLD;
              g.lineWidth = 2.5;
              g.globalAlpha = 0.55 + 0.25 * Math.sin(this.time * 4);
              g.beginPath();
            }
            const ex = sx + dc * CELL, ey = sy + dr * CELL;
            g.moveTo(sx + (ex - sx) * 0.36, sy + (ey - sy) * 0.36);
            g.lineTo(sx + (ex - sx) * 0.64, sy + (ey - sy) * 0.64);
          }
        }
      }
    }
    if (any) {
      g.stroke();
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }
  }

  /** BOSS CORE: one 2×2 sprite + rotating spectral ring + big hp, gold dashes when shielded */
  private drawCore(game: Game, off: number): void {
    const g = this.ctx;
    const k = 1 / this.scale;
    const size = CELL * 2 - BLOCK_INSET * 2;
    const x = blockLeft(BOSS_COL), y = blockTop(game.bossRow) + off;
    const cx = x + size / 2, cy = y + size / 2;
    const top = game.cell(game.bossRow, BOSS_COL);
    const pulse = 1 + 0.025 * Math.sin(this.time * 5) + top.flash * 0.5;
    const w = (this.core.width * k) * pulse;
    g.drawImage(this.core, cx - w / 2, cy - w / 2, w, w);
    // inner spectral ring: 7 arcs, rotating
    g.globalCompositeOperation = 'lighter';
    g.lineWidth = 6;
    const rot = this.time * 1.4;
    for (let i = 0; i < SPECTRUM.length; i++) {
      g.strokeStyle = SPECTRUM[i]!;
      g.globalAlpha = 0.7;
      const a0 = rot + (i * TAU) / SPECTRUM.length;
      g.beginPath();
      g.arc(cx, cy, size * 0.33, a0, a0 + TAU / SPECTRUM.length - 0.12);
      g.stroke();
    }
    g.globalAlpha = 0.35 + 0.25 * Math.sin(this.time * 3);
    g.drawImage(this.glowType[BlockType.Core]!, cx - size * 0.45, cy - size * 0.45, size * 0.9, size * 0.9);
    if (top.flash > 0) {
      g.globalAlpha = Math.min(1, top.flash * 8) * 0.8;
      g.fillStyle = '#ffffff';
      g.fillRect(x + 8, y + 8, size - 16, size - 16);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    if (game.coreProtected()) this.dashedRect(x - 5, y - 5, size + 10, size + 10);
    g.font = this.font(58);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = game.coreProtected() && game.bossHp < game.bossMaxHp ? SHIELD_GOLD : INK;
    g.fillText(NUM[Math.max(0, game.bossHp)] ?? '', cx, cy + 3);
    g.font = this.font(34);
  }

  private drawAim(game: Game, aim: AimState): void {
    const g = this.ctx;
    const r1 = this.ray, r2 = this.ray2;
    const sx = LAUNCH_X, sy = LAUNCH_Y - BALL_R - 1;
    const d1 = castRay(game, sx, sy, aim.dx, aim.dy, 2400, r1);
    const d2 = castRay(game, r1.x, r1.y, r1.dx, r1.dy, 240, r2);
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = '#bfefff';
    const step = 26;
    const phase = (this.time * 90) % step;
    const dot = aim.hover ? 5 : 4.2; // mouse hover: slightly bolder guide
    for (let d = phase; d < d1; d += step) {
      g.globalAlpha = 0.85 - (d / d1) * 0.35;
      g.beginPath();
      g.arc(sx + aim.dx * d, sy + aim.dy * d, dot, 0, TAU);
      g.fill();
    }
    for (let d = step - ((d1 - phase) % step); d < d2; d += step) {
      g.globalAlpha = 0.5 * (1 - d / 240);
      g.beginPath();
      g.arc(r1.x + r1.dx * d, r1.y + r1.dy * d, 3.4, 0, TAU);
      g.fill();
    }
    // ghost ball at first contact
    g.globalAlpha = 0.5;
    g.drawImage(this.glowWhite, r1.x - 30, r1.y - 30, 60, 60);
    g.globalAlpha = 0.8;
    g.strokeStyle = '#bfefff';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(r1.x, r1.y, BALL_R, 0, TAU);
    g.stroke();
    if (aim.hover) {
      // desktop hover: aim-point ring at the first contact (mouse users see the shot before clicking)
      // + the launch angle (cached strings) next to the launcher
      const deg = Math.round(Math.atan2(-aim.dy, aim.dx) / (Math.PI / 180));
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 0.95;
      g.font = this.font(24);
      g.textAlign = aim.dx >= 0 ? 'right' : 'left';
      g.textBaseline = 'middle';
      g.fillStyle = '#bfefff';
      g.fillText(DEGS[deg] ?? '', LAUNCH_X + (aim.dx >= 0 ? -34 : 34), LAUNCH_Y - 44);
      // short protractor arc from horizontal to the aim
      g.strokeStyle = 'rgba(191,239,255,0.55)';
      g.lineWidth = 2;
      g.beginPath();
      const a = Math.atan2(aim.dy, aim.dx);
      if (aim.dx >= 0) g.arc(sx, sy, 30, a, 0); else g.arc(sx, sy, 30, Math.PI, a);
      g.stroke();
      g.globalCompositeOperation = 'lighter';
      const p = (this.time * 1.6) % 1;
      g.strokeStyle = LIVE.accent;
      g.lineWidth = 3;
      g.globalAlpha = 0.9;
      g.beginPath();
      g.arc(r1.x, r1.y, 22, 0, TAU);
      g.stroke();
      g.globalAlpha = (1 - p) * 0.7;
      g.beginPath();
      g.arc(r1.x, r1.y, 22 + p * 26, 0, TAU);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }

  private drawBalls(game: Game, alpha: number): void {
    this.drawBallList(this.ctx, game.balls, alpha, game.fever || this.feverA > 0.5);
  }

  /**
   * Trails + heads for a ball list in the active skin. Tapered trails are batched by segment index
   * (one stroke per segment per pass, not per ball). Shared by the board and the cosmetics preview.
   */
  private drawBallList(g: CanvasRenderingContext2D, balls: readonly Ball[], alpha: number, fever: boolean): void {
    const sk = this.skin;
    const q = this.quality;
    g.globalCompositeOperation = 'lighter';
    g.lineCap = 'round';
    // ring holds TRAIL_BUF samples; fever draws all of them (1.5× the normal TRAIL_LEN)
    const TB = TRAIL_BUF;
    const N = fever ? TRAIL_BUF : Math.min(TRAIL_BUF, sk.trailLen);
    for (let pass = 0; pass < 2; pass++) {
      const temp = pass === 1;
      g.strokeStyle = sk.trail ?? (temp ? LIVE.ballTemp : LIVE.ball);
      const ak = temp && sk.trail ? 0.7 : 1;
      for (let i = 1; i <= N; i++) {
        const f = i / N;
        g.globalAlpha = (0.05 + f * f * 0.45) * ak;
        g.lineWidth = BALL_R * (0.35 + 1.45 * f) * sk.trailW;
        g.beginPath();
        let any = false;
        for (const b of balls) {
          if (!b.active || b.temp !== temp) continue;
          const n = Math.min(N, b.trailLen);
          if (n === 0) continue;
          if (i === N) {
            // head segment: newest sample → interpolated ball position (no gap behind the ball)
            const hi = ((b.trailHead - 1 + TB) % TB) * 2;
            g.moveTo(b.trail[hi]!, b.trail[hi + 1]!);
            g.lineTo(b.px + (b.x - b.px) * alpha, b.py + (b.y - b.py) * alpha);
            any = true;
            continue;
          }
          const k = i - (N - n); // align newest segments across balls of different trail length
          if (k < 1) continue;
          const i0 = ((b.trailHead - n + k - 1 + 2 * TB) % TB) * 2;
          const i1 = ((b.trailHead - n + k + 2 * TB) % TB) * 2;
          g.moveTo(b.trail[i0]!, b.trail[i0 + 1]!);
          g.lineTo(b.trail[i1]!, b.trail[i1 + 1]!);
          any = true;
        }
        if (any) g.stroke();
      }
    }
    // GOLD afterimages: faded copies at older trail samples (quality-scaled)
    const ghosts = q === 2 ? sk.ghosts : q === 1 ? Math.min(1, sk.ghosts) : 0;
    if (ghosts > 0 && sk.trail) {
      g.fillStyle = sk.trail;
      for (let k = 1; k <= ghosts; k++) {
        g.globalAlpha = 0.34 * (1 - k / (ghosts + 1));
        g.beginPath();
        for (const b of balls) {
          if (!b.active || b.trailLen <= k * 4) continue;
          const gi = ((b.trailHead - 1 - k * 4 + 2 * TB) % TB) * 2;
          g.moveTo(b.trail[gi]! + BALL_R, b.trail[gi + 1]!);
          g.arc(b.trail[gi]!, b.trail[gi + 1]!, BALL_R, 0, TAU);
        }
        g.fill();
      }
    }
    g.globalAlpha = 0.9;
    for (const b of balls) {
      if (!b.active) continue;
      const x = b.px + (b.x - b.px) * alpha, y = b.py + (b.y - b.py) * alpha;
      const glow = b.temp ? this.glowType[BlockType.Tough]! : this.skinGlow ?? this.glowType[BlockType.Normal]!;
      const gs = 68 * (1 + 0.14 * this.ballPower); // OVERCHARGE: hotter, bigger glow per tier
      g.drawImage(glow, x - gs / 2, y - gs / 2, gs, gs);
      if (this.ballPower > 0 && !b.temp) {
        g.globalAlpha = 0.18 * this.ballPower;
        g.drawImage(this.glowType[BlockType.Bomb]!, x - 30, y - 30, 60, 60);
        g.globalAlpha = 0.9;
      }
    }
    g.globalAlpha = 1;
    if (sk.head === 'star' || sk.head === 'shard') {
      // sprite heads, spun (star) or pointed along the flight path (shard)
      const spr = sk.head === 'star' ? this.starHead : this.shardHead;
      const s = BALL_R * (sk.head === 'star' ? 3.2 : 2.6);
      for (const b of balls) {
        if (!b.active) continue;
        const x = b.px + (b.x - b.px) * alpha, y = b.py + (b.y - b.py) * alpha;
        g.save();
        g.translate(x, y);
        g.rotate(sk.head === 'star' ? this.time * 4 : Math.atan2(b.vy, b.vx) + Math.PI / 2);
        g.drawImage(spr, -s / 2, -s / 2, s, s);
        g.restore();
      }
      g.globalCompositeOperation = 'source-over';
      return;
    }
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = sk.id === 'gold' ? '#fff0c0' : '#ffffff';
    g.beginPath();
    for (const b of balls) {
      if (!b.active) continue;
      const x = b.px + (b.x - b.px) * alpha, y = b.py + (b.y - b.py) * alpha;
      g.moveTo(x + BALL_R, y);
      g.arc(x, y, BALL_R, 0, TAU);
    }
    g.fill();
    if (sk.rings > 0) {
      // ORBIT: two tilted rings spinning around the ball (one at quality 0)
      const rings = q === 0 ? 1 : sk.rings;
      g.globalCompositeOperation = 'lighter';
      g.lineWidth = 2.5;
      for (let i = 0; i < rings; i++) {
        g.strokeStyle = i === 0 ? '#7ff2ff' : '#c48cff';
        g.globalAlpha = 0.85;
        const rot = this.time * (i === 0 ? 3.2 : -2.4) + i * 1.2;
        g.beginPath();
        for (const b of balls) {
          if (!b.active) continue;
          const x = b.px + (b.x - b.px) * alpha, y = b.py + (b.y - b.py) * alpha;
          const rx = BALL_R * 2.1, ry = BALL_R * 0.75;
          g.moveTo(x + Math.cos(rot) * rx, y + Math.sin(rot) * rx);
          g.ellipse(x, y, rx, ry, rot, 0, TAU);
        }
        g.stroke();
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }
  }

  /** skin sparkles (STAR / GOLD): pooled sparks along live balls, × particleScale(), none at quality 0 */
  tickSkin(balls: readonly Ball[], dt: number, pool: ParticlePool = this.particles): void {
    const sk = this.skin;
    if (sk.sparkle <= 0 || this.quality === 0) return;
    let live = 0;
    for (const b of balls) if (b.active) live++;
    if (live === 0) return;
    this.sparkAcc += dt * sk.sparkle * this.particleScale() * Math.min(live, 12);
    const glow = sk.id === 'gold' ? BlockType.Shield : BlockType.Prism;
    let k = 0;
    while (this.sparkAcc >= 1) {
      this.sparkAcc -= 1;
      // round-robin over the live balls
      let n = (k++ * 7 + ((this.time * 60) | 0)) % live;
      for (const b of balls) {
        if (!b.active) continue;
        if (n-- > 0) continue;
        pool.spawn(PK.Spark, b.x + (Math.random() - 0.5) * 16, b.y + (Math.random() - 0.5) * 16,
          (Math.random() - 0.5) * 60, (Math.random() - 0.5) * 60, 0.3 + Math.random() * 0.2, 12 + Math.random() * 10, sk.sparkleColor, glow);
        break;
      }
    }
  }

  /**
   * Cosmetics preview: the real skin + theme code path on a small canvas (600×220 world box,
   * one ball bouncing, its own 80-particle pool). Called per frame only while the screen is open.
   */
  drawSkinPreview(cv: HTMLCanvasElement, dt: number): void {
    const g = cv.getContext('2d');
    if (!g) return;
    const W = 600, H = 172;
    const b = this.pvBall;
    this.pvTime += dt;
    b.px = b.x; b.py = b.y;
    const sub = 4, h = dt / sub;
    for (let i = 0; i < sub; i++) {
      b.x += b.vx * h; b.y += b.vy * h;
      if (b.x < BALL_R + 4) { b.x = BALL_R + 4; b.vx = Math.abs(b.vx); }
      else if (b.x > W - BALL_R - 4) { b.x = W - BALL_R - 4; b.vx = -Math.abs(b.vx); }
      if (b.y < BALL_R + 4) { b.y = BALL_R + 4; b.vy = Math.abs(b.vy); }
      else if (b.y > H - BALL_R) { b.y = H - BALL_R; b.vy = -Math.abs(b.vy); }
    }
    const sp = Math.hypot(b.vx, b.vy) || 1;
    b.vx *= (BALL_SPEED * 0.5) / sp; b.vy *= (BALL_SPEED * 0.5) / sp;
    this.pvTrailT += dt;
    while (this.pvTrailT >= 1 / 40) {
      this.pvTrailT -= 1 / 40;
      const hh = b.trailHead;
      b.trail[hh * 2] = b.x; b.trail[hh * 2 + 1] = b.y;
      b.trailHead = (hh + 1) % TRAIL_BUF;
      if (b.trailLen < TRAIL_BUF) b.trailLen++;
    }
    this.tickSkin(this.pvBalls, dt, this.pvParticles);
    this.pvParticles.update(dt);
    const sc = cv.width / W;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = LIVE.bg;
    g.fillRect(0, 0, cv.width, cv.height);
    g.setTransform(sc, 0, 0, sc, 0, 0);
    // a strip of the theme's blocks under the box (normal, tough, bomb, split, prism, mirror, shield)
    const bw = 64, pad = (this.blocks.pad / this.scale) * (bw / BLOCK_SIZE);
    for (let i = 0; i < 7; i++) {
      const x = 20 + i * ((W - 40 - bw) / 6);
      g.drawImage(this.blocks.normal[i]!, x - pad, H + 4 - pad, bw + pad * 2, bw + pad * 2);
    }
    this.drawParticles(g, this.pvParticles);
    this.drawBallList(g, this.pvBalls, 1, false);
  }

  private drawLauncher(game: Game, mode: Mode): void {
    const g = this.ctx;
    const x = LAUNCH_X, y = LAUNCH_Y;
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 0.6 + 0.2 * Math.sin(this.time * 3);
    g.drawImage(this.glowAccent, x - 60, y - 40, 120, 80);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.strokeStyle = LIVE.accent;
    g.lineWidth = 3;
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(x - 26, y + 26);
    g.lineTo(x, y + 4);
    g.lineTo(x + 26, y + 26);
    g.stroke();
    if (game.phase === Phase.Aim && mode === 'play') {
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(x, y - BALL_R - 1, BALL_R, 0, TAU);
      g.fill();
    }
    // ball count: 12 dots (one per ball, '+' tint past 12) + ×N
    const n = game.ownedBalls;
    const dots = Math.min(12, n);
    g.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 12; i++) {
      const dx = x - 5.5 * 16 + i * 16, dy = y + 56;
      g.globalAlpha = i < dots ? 1 : 0.16;
      g.fillStyle = i < dots ? (n > 12 && i === 11 ? '#fff275' : LIVE.ball) : '#9fb8ff';
      g.beginPath();
      g.arc(dx, dy, i < dots ? 5 : 4, 0, TAU);
      g.fill();
    }
    g.globalAlpha = 1;
    g.font = this.font(30);
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillStyle = INK;
    g.fillText(BALLS[n] ?? '', x + 40, y + 18);
    // pressure pips: turns until the board is forced down
    g.textAlign = 'right';
    g.fillStyle = DIM;
    const pips = game.pressure;
    for (let i = 0; i < 3; i++) {
      g.globalAlpha = i < pips ? 0.9 : 0.18;
      g.fillStyle = i < pips ? '#9fb8ff' : '#9fb8ff';
      g.beginPath();
      const px = x - 50 - i * 22, py = y + 18;
      g.moveTo(px - 7, py - 5);
      g.lineTo(px + 7, py - 5);
      g.lineTo(px, py + 6);
      g.closePath();
      g.fill();
    }
    g.globalAlpha = 1;
  }

  /** next row (what spawns on the next descend), translucent mini-blocks above the top wall */
  private drawPreview(game: Game): void {
    const g = this.ctx;
    const y = TOP_Y - 22, h = 14;
    g.globalCompositeOperation = 'lighter';
    for (let c = 0; c < COLS; c++) {
      const t = game.nextRow[c]!;
      if (t < 0) continue;
      g.globalAlpha = 0.3 + 0.1 * Math.sin(this.time * 2 + c);
      g.fillStyle = TYPE_CSS[t as BlockType];
      g.fillRect(c * CELL + 14, y, CELL - 28, h);
      if ((game.nextHp[c] ?? 1) > 1) {
        g.globalAlpha = 0.55;
        g.fillRect(c * CELL + 14, y - 5, (CELL - 28) * Math.min(1, game.nextHp[c]! / HP_MAX), 3);
      }
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }

  /** LEVEL UP sweep: a stacked spectral band travelling down the board (sprites only) */
  private drawLevelSweep(): void {
    const g = this.ctx;
    const k = 1 - this.lvSweepT;
    const y = TOP_Y + (FLOOR_Y - TOP_Y) * k;
    const a = Math.sin(Math.PI * Math.min(1, k * 1.15));
    g.globalCompositeOperation = 'lighter';
    const bands = this.quality === 0 ? 2 : SPECTRUM.length;
    for (let i = 0; i < bands; i++) {
      g.globalAlpha = 0.5 * a;
      g.drawImage(this.glowSpec[i]!, -80, y - 70 + i * 16 - bands * 6, WORLD_W + 160, 70);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }

  /** PERFECT edge sweep: two light heads race around the board perimeter */
  private drawSweep(): void {
    const g = this.ctx;
    const k = 1 - this.sweepT; // 0 → 1
    const per = 2 * (WORLD_W + (FLOOR_Y - TOP_Y));
    g.globalCompositeOperation = 'lighter';
    for (let h = 0; h < 2; h++) {
      for (let tail = 0; tail < 6; tail++) {
        let d = ((h === 0 ? k : 1 - k) * per - tail * 26 * (h === 0 ? 1 : -1) + per) % per;
        let px: number, py: number;
        if (d < WORLD_W) { px = d; py = TOP_Y; }
        else if ((d -= WORLD_W) < FLOOR_Y - TOP_Y) { px = WORLD_W; py = TOP_Y + d; }
        else if ((d -= FLOOR_Y - TOP_Y) < WORLD_W) { px = WORLD_W - d; py = FLOOR_Y; }
        else { d -= WORLD_W; px = 0; py = FLOOR_Y - d; }
        const s2 = 120 - tail * 14;
        g.globalAlpha = this.sweepT * (1 - tail / 6) * 0.9;
        g.drawImage(tail === 0 ? this.glowWhite : this.glowAccent, px - s2 / 2, py - s2 / 2, s2, s2);
      }
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }

  /** FTUE ring: pulsing double ring at the finger / suggested aim point */
  private drawTutorialRing(): void {
    const g = this.ctx;
    const p = (this.time * 1.4) % 1;
    g.globalCompositeOperation = 'lighter';
    g.strokeStyle = LIVE.accent;
    for (let i = 0; i < 2; i++) {
      const f = (p + i * 0.5) % 1;
      g.globalAlpha = (1 - f) * 0.9;
      g.lineWidth = 5 - 3 * f;
      g.beginPath();
      g.arc(this.ring2.x, this.ring2.y, 26 + f * 70, 0, TAU);
      g.stroke();
    }
    g.globalAlpha = 0.5 + 0.3 * Math.sin(this.time * 8);
    g.drawImage(this.glowAccent, this.ring2.x - 40, this.ring2.y - 40, 80, 80);
    if (this.ring2.arrow) {
      // bobbing arrow under the target block, pointing up at it (the side the ball comes from)
      const bob = Math.sin(this.time * 6) * 8;
      const ax = this.ring2.x, ay = this.ring2.y + 92 + bob;
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 0.95;
      g.fillStyle = LIVE.accent;
      g.beginPath();
      g.moveTo(ax, ay - 22);
      g.lineTo(ax + 18, ay);
      g.lineTo(ax + 7, ay);
      g.lineTo(ax + 7, ay + 22);
      g.lineTo(ax - 7, ay + 22);
      g.lineTo(ax - 7, ay);
      g.lineTo(ax - 18, ay);
      g.closePath();
      g.fill();
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }

  private drawParticles(g: CanvasRenderingContext2D = this.ctx, P: ParticlePool = this.particles): void {
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < P.count; i++) {
      const p = P.items[i]!;
      const f = p.life / p.max;
      switch (p.kind) {
        case PK.Shard: {
          g.globalAlpha = Math.min(1, f * 1.6);
          g.fillStyle = p.color;
          const s = p.size * (0.5 + 0.5 * f);
          const c = Math.cos(p.rot) * s * 0.5, sn = Math.sin(p.rot) * s * 0.5;
          g.beginPath();
          g.moveTo(p.x + c, p.y + sn);
          g.lineTo(p.x - sn * 0.6, p.y + c * 0.6);
          g.lineTo(p.x - c, p.y - sn);
          g.lineTo(p.x + sn * 0.6, p.y - c * 0.6);
          g.closePath();
          g.fill();
          break;
        }
        case PK.Spark: {
          g.globalAlpha = f;
          const s = p.size * (0.4 + 0.6 * f);
          g.drawImage(this.glowType[p.glow] ?? this.glowWhite, p.x - s / 2, p.y - s / 2, s, s);
          break;
        }
        case PK.Ring: {
          g.globalAlpha = f * 0.9;
          g.strokeStyle = p.color;
          g.lineWidth = 2 + 8 * f;
          g.beginPath();
          g.arc(p.x, p.y, p.size * (1 - f * f) + 6, 0, TAU);
          g.stroke();
          break;
        }
        case PK.Ray: {
          g.globalAlpha = f * 0.8;
          g.strokeStyle = p.color;
          g.lineWidth = 6 * f + 1;
          const L = p.size * (1.2 - f);
          g.beginPath();
          g.moveTo(p.x + Math.cos(p.rot) * L * 0.25, p.y + Math.sin(p.rot) * L * 0.25);
          g.lineTo(p.x + Math.cos(p.rot) * L, p.y + Math.sin(p.rot) * L);
          g.stroke();
          break;
        }
      }
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }

  private drawPopups(): void {
    const g = this.ctx;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const p of this.popups) {
      if (!p.active) continue;
      const f = p.life / p.max;
      const age = 1 - f;
      const pop = p.big ? (age < 0.15 ? 0.6 + (age / 0.15) * 0.6 : 1.2 - Math.min(0.2, (age - 0.15) * 0.8)) : 1;
      g.globalAlpha = Math.min(1, f * 3);
      g.font = this.font(Math.round(p.size * pop));
      if (p.big) {
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha *= 0.5;
        g.drawImage(this.glowWhite, p.x - p.size * 3, p.y - p.size, p.size * 6, p.size * 2);
        g.globalCompositeOperation = 'source-over';
        g.globalAlpha = Math.min(1, f * 3);
      }
      g.fillStyle = p.color;
      g.fillText(p.text, p.x, p.y);
    }
    g.globalAlpha = 1;
  }

  private font(px: number): string {
    let f = this.fontCache.get(px);
    if (!f) {
      f = `800 ${px}px ${FONT}`;
      this.fontCache.set(px, f);
    }
    return f;
  }

  private drawHud(game: Game, hud: HudInfo): void {
    const g = this.ctx;
    // score: integer count-up in fixed-width digit cells (no fractional roll → no ghosting)
    this.drawScore(this.displayScore, WORLD_W / 2, 74);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = F600_22;
    g.fillStyle = DIM;
    const bv = Math.max(hud.best, game.score);
    if (bv !== this.bestVal) {
      this.bestVal = bv;
      this.bestStr = `${hud.bestLabel} ${bv}`;
    }
    // boss bar: live core, or "0 / max" for BOSS_LINGER s after it breaks
    if (game.bossesDowned < this.bossDowned) this.bossDowned = game.bossesDowned; // new run
    if (game.bossesDowned > this.bossDowned) { this.bossDowned = game.bossesDowned; this.bossLingerUntil = this.time + BOSS_LINGER; }
    const bossBar = game.bossActive || this.time < this.bossLingerUntil;
    if (game.bossActive) this.bossMaxSeen = game.bossMaxHp;
    if (game.fever) this.drawFeverChip(game, hud);
    else if (!bossBar) g.fillText(this.bestStr, WORLD_W / 2, 128); // the boss bar takes this line
    if (bossBar) this.drawBossBar(game, hud, game.bossActive ? Math.max(0, game.bossHp) : 0, this.bossMaxSeen);
    // level, top-left
    const lp = this.levelPulse;
    g.textAlign = 'left';
    g.font = this.font(Math.round(30 * (1 + lp * 0.4)));
    g.fillStyle = lp > 0 ? '#fff275' : INK;
    if (game.level !== this.lvVal) { this.lvVal = game.level; this.lvStr = `${hud.levelLabel} ${game.level}`; } // formatted only on change
    g.fillText(this.lvStr, 26, 62);
    const prog = game.rowsCleared % ROWS_PER_LEVEL;
    for (let i = 0; i < ROWS_PER_LEVEL; i++) {
      g.fillStyle = i < prog ? LIVE.accent : 'rgba(160,190,255,0.2)';
      g.fillRect(26 + i * 20, 88, 15, 5);
    }
    this.drawFeverGauge(game, hud);
    // v1.5.0 live run shards (left HUD, under the fever gauge), pulses when it rises
    if (hud.runShards) {
      const sp = this.shardPulse;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.font = this.font(Math.round(20 * (1 + sp * 0.35)));
      g.fillStyle = sp > 0 ? '#ffffff' : LIVE.accent;
      g.fillText(hud.runShards, 26, 132);
    }
    // P2-10: pressure made visible right on the danger line
    const pr = Math.max(0, Math.min(3, game.pressure));
    const hot = pr <= 1;
    g.textAlign = 'right';
    g.textBaseline = 'bottom';
    g.font = this.font(hot ? 24 : 21);
    g.globalAlpha = hot ? 0.65 + 0.35 * Math.sin(this.time * 7) : 0.7;
    g.fillStyle = hot ? DANGER : '#9fb8ff';
    g.fillText(hud.dropLabels[pr] ?? '', WORLD_W - 14, DANGER_Y - 8);
    g.globalAlpha = 1;
    g.textBaseline = 'middle';
    if (hud.hint) {
      g.textAlign = 'center';
      g.font = F600_24;
      g.globalAlpha = 0.55 + 0.35 * Math.sin(this.time * 3);
      g.fillStyle = INK;
      g.fillText(hud.hint, WORLD_W / 2, HINT_Y);
      g.globalAlpha = 1;
    }
  }

  /** advance the HUD count-up (called from update so it runs at frame rate, not per draw) */
  tickScore(target: number, dt: number): void {
    this.displayScore = stepCount(this.displayScore, target, dt);
  }

  /** Integer score, one fixed-width cell per digit, drawn from cached digit strings (no formatting). */
  private drawScore(value: number, cx: number, cy: number): void {
    const g = this.ctx;
    const v = Math.max(0, Math.floor(value));
    let digits = 1;
    while (v >= 10 ** digits && digits < 9) digits++;
    const dw = this.digitW;
    const left = cx - (digits * dw) / 2;
    g.font = SCORE_FONT;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = INK;
    let rest = v;
    for (let i = 0; i < digits; i++) {
      const d = rest % 10;
      rest = (rest - d) / 10;
      g.fillText(DIGITS[d]!, left + (digits - 1 - i) * dw + dw / 2, cy + 4);
    }
  }

  /**
   * v1.4.0 centre-top chip (replaces the BEST line during fever, world y 104–131):
   * "PRISM OVERDRIVE ×2/×3" + remaining-time gauge; blinks in the last second.
   */
  private drawFeverChip(game: Game, hud: HudInfo): void {
    const g = this.ctx;
    const w = 340, h = 27, x = WORLD_W / 2 - w / 2, y = 104;
    const left = game.feverLeft;
    // v1.5.0: the clock only runs while balls hit blocks — paused = ⏸ + dimmed gauge, no blink
    const run = game.feverRunning;
    const blink = run && left < 1 ? (Math.sin(this.time * 22) > 0 ? 1 : 0.3) : 1;
    const f = Math.max(0, Math.min(1, left / Math.max(0.001, game.feverSpan)));
    g.globalAlpha = blink;
    g.fillStyle = 'rgba(24,8,44,0.82)';
    pill(g, x, y, w, h);
    g.fill();
    g.strokeStyle = SPECTRUM[((this.time * 6) | 0) % SPECTRUM.length]!;
    g.lineWidth = 2.5;
    g.stroke();
    // gauge along the chip's bottom edge
    const gw = w - 36, gx = x + 18, gy = y + h - 7;
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.fillRect(gx, gy, gw, 3);
    const seg = 7, sw = gw / seg, fill = gw * f;
    g.globalAlpha = blink * (run ? 1 : 0.45);
    for (let i = 0; i < seg && i * sw < fill; i++) {
      g.fillStyle = SPECTRUM[(i + (run ? (this.time * 8) | 0 : 0)) % SPECTRUM.length]!;
      g.fillRect(gx + i * sw, gy, Math.min(sw, fill - i * sw), 3);
    }
    g.globalAlpha = blink;
    if (!run) {
      // pause glyph at the chip's left end
      g.fillStyle = '#ffffff';
      g.fillRect(x + 14, y + 6, 4, 12);
      g.fillRect(x + 22, y + 6, 4, 12);
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = this.font(17);
    g.fillStyle = '#ffffff';
    g.fillText(game.scoreMult >= 3 ? hud.feverChip[1] : hud.feverChip[0], WORLD_W / 2, y + 11);
    g.globalAlpha = 1;
  }

  /** BOSS CORE hp bar in the HUD band (world y 134–140), under the score / fever chip, above the preview strip */
  private drawBossBar(game: Game, hud: HudInfo, hp: number, max: number): void {
    const g = this.ctx;
    const w = 240, x = WORLD_W / 2 - w / 2 + 10, y = 134, h = 6;
    const f = Math.max(0, Math.min(1, hp / Math.max(1, max)));
    // "hp / max" right of the bar, formatted only when the numbers change
    const key = hp * 1000 + max;
    if (key !== this.bossKey) { this.bossKey = key; this.bossStr = `${hp} / ${max}`; }
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    g.font = this.font(15);
    g.fillStyle = TYPE_CSS[BlockType.Core];
    g.fillText(hud.coreLabel, x - 10, y + h / 2 + 1);
    g.fillStyle = 'rgba(255,70,200,0.18)';
    g.fillRect(x, y, w, h);
    g.fillStyle = game.coreProtected() ? SHIELD_GOLD : TYPE_CSS[BlockType.Core];
    g.globalAlpha = 0.75 + 0.25 * Math.sin(this.time * 6);
    g.fillRect(x, y, w * f, h);
    g.globalAlpha = 1;
    g.textAlign = 'left';
    g.fillStyle = hp > 0 ? INK : TYPE_CSS[BlockType.Core];
    g.fillText(this.bossStr, x + w + 10, y + h / 2 + 1);
  }

  /** top-left, under the level pips: combo → 5 gauge before fever, remaining time during it */
  private drawFeverGauge(game: Game, hud: HudInfo): void {
    const g = this.ctx;
    const x = 26, y = 101, w = 95, h = 6;
    const on = game.fever;
    const f = on ? Math.max(0, Math.min(1, game.feverLeft / Math.max(0.001, game.feverSpan))) : Math.min(1, game.combo / FEVER_COMBO);
    g.fillStyle = 'rgba(160,190,255,0.16)';
    g.fillRect(x, y, w, h);
    if (f > 0) {
      if (on) {
        // spectral fill, segment colours scroll with time
        const seg = 7, sw = w / seg;
        const fill = w * f;
        for (let i = 0; i < seg && i * sw < fill; i++) {
          g.fillStyle = SPECTRUM[(i + ((this.time * 8) | 0)) % SPECTRUM.length]!;
          g.fillRect(x + i * sw, y, Math.min(sw, fill - i * sw), h);
        }
      } else {
        g.fillStyle = LIVE.accent;
        g.globalAlpha = 0.55 + 0.45 * f;
        g.fillRect(x, y, w * f, h);
        g.globalAlpha = 1;
      }
    }
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.font = this.font(15);
    g.fillStyle = on ? SPECTRUM[((this.time * 6) | 0) % SPECTRUM.length]! : DIM;
    g.fillText(hud.feverLabel, x + w + 8, y + h / 2 + 1);
  }

  /** fever backdrop (high quality): drifting spectral tint + vignette, both under the board */
  private drawFeverBackdrop(): void {
    const g = this.ctx;
    const w = this.canvas.width, h = this.canvas.height, a = this.feverA;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'lighter';
    const big = Math.max(w, h) * 1.1;
    const k = this.time * 0.6;
    g.globalAlpha = 0.16 * a;
    g.drawImage(this.glowSpec[((k | 0) % SPECTRUM.length)]!, w * (0.5 + 0.3 * Math.sin(k)) - big / 2, h * 0.35 - big / 2, big, big);
    g.globalAlpha = 0.12 * a;
    g.drawImage(this.glowSpec[(((k | 0) + 3) % SPECTRUM.length)]!, w * (0.5 - 0.3 * Math.sin(k)) - big / 2, h * 0.75 - big / 2, big, big);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 0.85 * a;
    g.drawImage(this.vignette, 0, 0, w, h);
    g.globalAlpha = 1;
  }

  /** fever border: spectral glow heads orbiting the board frame (all qualities; fewer heads when low) */
  private drawFeverBorder(): void {
    const g = this.ctx;
    const per = 2 * (WORLD_W + (FLOOR_Y - TOP_Y));
    const heads = this.quality === 2 ? FEVER_HEADS : FEVER_HEADS >> 1;
    const off = (this.time * 260) % per;
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < heads; i++) {
      let d = (off + (i * per) / heads) % per;
      let px: number, py: number;
      if (d < WORLD_W) { px = d; py = TOP_Y; }
      else if ((d -= WORLD_W) < FLOOR_Y - TOP_Y) { px = WORLD_W; py = TOP_Y + d; }
      else if ((d -= FLOOR_Y - TOP_Y) < WORLD_W) { px = WORLD_W - d; py = FLOOR_Y; }
      else { d -= WORLD_W; px = 0; py = FLOOR_Y - d; }
      const s2 = 90 + 30 * Math.sin(this.time * 4 + i);
      g.globalAlpha = this.feverA * 0.75;
      g.drawImage(this.glowSpec[i % SPECTRUM.length]!, px - s2 / 2, py - s2 / 2, s2, s2);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }
}

/** base shard count per material (Normal, Tough, Bomb, Split, Prism) */
const SHARDS_BY_TYPE = [10, 13, 14, 9, 12, 12, 13];
const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
const NUM: string[] = Array.from({ length: 256 }, (_, i) => String(i));
const BALLS: string[] = Array.from({ length: 64 }, (_, i) => `×${i}`);
const OVER_TXT: string[] = ['', '⚡+1', '⚡+2', '⚡+3', '⚡+4'];
const DEGS: string[] = Array.from({ length: 181 }, (_, i) => `${i}°`);
const DASH_GUARD = [12, 8];
const NO_DASH: number[] = [];
const DASH_DANGER = [14, 12];

function easeOutBack(t: number): number {
  // t goes 1 → 0 while descending; offset = -CELL * f(t)
  const u = 1 - t;
  const c1 = 1.4, c3 = c1 + 1;
  const e = 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
  return 1 - e;
}

/** rounded pill path (manual arcs: CanvasRenderingContext2D.roundRect is missing on older WebViews) */
function pill(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const r = h / 2;
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.arc(x + w - r, y + r, r, -Math.PI / 2, Math.PI / 2);
  g.lineTo(x + r, y + h);
  g.arc(x + r, y + r, r, Math.PI / 2, (3 * Math.PI) / 2);
  g.closePath();
}
