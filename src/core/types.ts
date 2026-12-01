export const enum BlockType {
  Normal = 0,
  Tough = 1,
  Bomb = 2,
  Split = 3,
  Prism = 4,
  /** stage 5: unbreakable, reflects perfectly; only a bomb blast removes it (LV5+) */
  Mirror = 5,
  /** stage 5: hp 2; while alive its 8 neighbours take damage but cannot break (LV7+) */
  Shield = 6,
  /** stage 5B: one cell of the 2×2 BOSS CORE (shared hp lives in Game.bossHp; LV10, 20, 30 …) */
  Core = 7,
}

/** highest BlockType value (array sizes for colour / sprite tables) */
export const BLOCK_TYPES = 8;

export const BLOCK_HP: Record<BlockType, number> = {
  [BlockType.Normal]: 1,
  [BlockType.Tough]: 2,
  [BlockType.Bomb]: 1,
  [BlockType.Split]: 1,
  [BlockType.Prism]: 1,
  [BlockType.Mirror]: 1,
  [BlockType.Shield]: 2,
  [BlockType.Core]: 8,
};

export interface Block {
  alive: boolean;
  type: BlockType;
  hp: number;
  maxHp: number;
  /** seconds left of hit flash (render reads) */
  flash: number;
  /** stable id for the row this block was spawned in */
  rowId: number;
  /** pending bomb detonation timer, <0 = none */
  fuse: number;
}

export interface Ball {
  active: boolean;
  x: number;
  y: number;
  px: number; // previous tick position (render interpolation)
  py: number;
  vx: number;
  vy: number;
  /** spawned by a prism; disappears on return instead of being counted */
  temp: boolean;
  /** ring buffer of recent positions for the trail */
  trail: Float32Array;
  trailHead: number;
  trailLen: number;
  /** fractional bonus damage carried between hits (Lab damage upgrade) */
  dmgAcc: number;
  /** blocks this ball destroyed since it last touched a wall ("perfect" pierce detection) */
  chain: number;
}

export const enum Phase {
  Aim = 0,
  Flying = 1,
  Over = 2,
}

export const enum Ev {
  Fire = 1,
  Wall = 2,
  Hit = 3,
  Destroy = 4,
  Explode = 5,
  SplitGain = 6,
  PrismSplit = 7,
  Combo = 8,
  LevelUp = 9,
  RowClear = 10,
  Descend = 11,
  GameOver = 12,
  BallReturn = 13,
  TurnEnd = 14,
  BoardClear = 15,
  FastForward = 16,
  Revive = 17,
  /** one ball destroyed ≥ PERFECT_CHAIN blocks without touching a wall */
  Perfect = 18,
  /** PRISM OVERDRIVE began (v = seconds on the clock) */
  FeverStart = 19,
  /** fever ended (v = 1 clock ran out, 0 run over) */
  FeverEnd = 20,
  /** a ball bounced off a MIRROR */
  MirrorBounce = 21,
  /** a block was hit while protected by a SHIELD (v = damage now stored) */
  Shielded = 22,
  /** a SHIELD broke: protection lifted + 1-damage wave to its neighbours */
  ShieldBreak = 23,
  /** board was sparse: the next spawn filled empty cells (v = cells added) */
  Refill = 24,
  /** a mirror reached the danger row and shattered (no score, no game over) */
  MirrorShatter = 25,
  /** stage 5B: a BOSS CORE entered the board (v = core hp) */
  BossSpawn = 26,
  /** the core took damage (v = hp left) */
  BossHit = 27,
  /** the core broke (v = bonus points; x/y = core centre) */
  BossDown = 28,
  /** v1.5.0: a protected block already at 0 hp passed the hit to its SHIELD (x/y = shield centre, v = source cell index) */
  ShieldRelay = 29,
  /** v1.5.0: Lab OVERCHARGE paid out bonus damage on this hit (v = extra damage) */
  Overcharge = 30,
}

/** Reused event record. `type` decides which fields matter. */
export interface GameEvent {
  type: Ev;
  x: number;
  y: number;
  /** numeric payload: combo, points, level, etc. */
  v: number;
  /** block type for destroy/hit */
  kind: BlockType;
}
