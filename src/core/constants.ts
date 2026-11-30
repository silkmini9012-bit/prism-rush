// All gameplay tuning lives here. Units are "world units": the board is 700 wide, 1300 tall,
// and is letterboxed into the screen by the renderer. Core logic never touches pixels.

export const WORLD_W = 700;
export const WORLD_H = 1300;

export const COLS = 7;
export const CELL = WORLD_W / COLS; // 100
export const BLOCK_INSET = 5; // visual + collision inset per side (10u gap between blocks)

export const TOP_Y = 170; // top wall (HUD lives above)
export const BOARD_Y = TOP_Y + 8; // y of row 0
export const SAFE_ROWS = 9; // rows 0..8 are safe; a block entering row 9 crosses the danger line
export const GRID_ROWS = SAFE_ROWS + 1;
export const DANGER_Y = BOARD_Y + SAFE_ROWS * CELL + 12; // 1090
export const LAUNCH_X = WORLD_W / 2;
export const FLOOR_Y = 1212;
export const LAUNCH_Y = FLOOR_Y;

export const BALL_R = 11;
export const BALL_SPEED = 1500; // u/s — crosses the board width in ~0.47s
export const MAX_ACTIVE_BALLS = 48; // hard cap including prism splits
export const MAX_OWNED_BALLS = 40;
export const FIRE_INTERVAL = 0.035; // volley stagger (see README: identical overlapping balls read as one ball)
export const FIRE_WINDOW_MAX = 0.7; // whole volley leaves within this time regardless of count

export const PHYS_HZ = 120;
export const PHYS_DT = 1 / PHYS_HZ;
export const SUBSTEPS = 3; // 1500/120/3 = 4.2u per substep < BALL_R/2 → no tunnelling

export const PRISM_SPLIT_DEG = 14;
export const MIN_BOUNCE_DEG = 6; // keeps balls from skimming horizontally forever
export const MIN_AIM_DEG = 8; // aim cannot go flatter than this above horizontal

export const COMBO_WINDOW = 0.45;
export const COMBO_MAX = 9;
export const POINTS_PER_HP = 10;
export const ROW_CLEAR_BONUS = 50; // × level
export const BALL_LEFT_BONUS = 10; // × balls still in flight at the moment of a row clear
export const BOARD_CLEAR_BONUS = 500;

export const ROWS_PER_LEVEL = 5;
export const START_ROWS = 3;

export const BOMB_CHAIN_DELAY = 0.08;
export const DESCEND_TIME = 0.22;

// Turn length safety: long rallies speed up, then auto-recall so a stuck ball never soft-locks.
export const FAST_FORWARD_AFTER = 9;
export const RECALL_AFTER = 24;

/** Ball trail: TRAIL_LEN samples taken every TRAIL_EVERY ticks (+ one at every bounce) ≈ 0.4s of path. */
export const TRAIL_LEN = 16;
export const TRAIL_EVERY = 3;

/** blocks one ball must destroy between wall touches for a PERFECT shot */
export const PERFECT_CHAIN = 3;
