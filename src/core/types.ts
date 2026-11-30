export const enum BlockType {
  Normal = 0,
  Tough = 1,
  Bomb = 2,
  Split = 3,
  Prism = 4,
}

export const BLOCK_HP: Record<BlockType, number> = {
  [BlockType.Normal]: 1,
  [BlockType.Tough]: 2,
  [BlockType.Bomb]: 1,
  [BlockType.Split]: 1,
  [BlockType.Prism]: 1,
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
