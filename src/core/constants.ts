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
/** v1.5.0: the combo keeps counting past 9 (display / records up to 99) … */
export const COMBO_MAX = 99;
/** … the score multiplier is the combo up to ×9, then +1 every 2 combos, capped here (combo 31+) */
export const COMBO_MULT_MAX = 20;
/** v1.5.0: the fever clock only runs while balls are hitting blocks (a hit in the last FEVER_IDLE s) */
export const FEVER_IDLE = 0.5;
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
/** ring-buffer capacity: fever draws 1.5× the trail (TRAIL_LEN × 1.5) */
export const TRAIL_BUF = 24;
export const TRAIL_EVERY = 3;

/** blocks one ball must destroy between wall touches for a PERFECT shot */
export const PERFECT_CHAIN = 3;

// ───── stage 5: PRISM OVERDRIVE (fever) ─────
/** combo that triggers fever */
export const FEVER_COMBO = 5;
/** base fever length (sim seconds) */
export const FEVER_BASE = 6;
/** fever never lasts longer than this from its start, however long the combo runs */
export const FEVER_MAX = 12;
/** each block destroyed during fever adds this much time (capped by FEVER_MAX) */
export const FEVER_EXTEND = 0.5;
/** score multiplier during fever; FEVER_MULT_HI from combo FEVER_HI_COMBO */
export const FEVER_MULT = 2;
export const FEVER_MULT_HI = 3;
export const FEVER_HI_COMBO = 9;

// ───── stage 5: board density floor ─────
/** after a turn, if alive blocks (mirrors excluded) fill less than this share of the safe area … */
export const DENSITY_FLOOR = 0.35;
/** … the next spawn tops up empty cells using this many extra seeded rows … */
export const REFILL_ROWS = 2;
/** … within the top REFILL_DEPTH rows of the board (never pushes the stack down) */
export const REFILL_DEPTH = 3;
/** gimmick blocks: first level they appear at */
export const MIRROR_LEVEL = 5;
export const SHIELD_LEVEL = 7;

// ───── stage 5B: block hp curve ─────
/** hard cap on any NORMAL/TOUGH block's hp (arcade feel: nothing needs more than 12 hits) */
export const HP_MAX = 12;
/** v1.5.0: from this level the cap grows by HP_CAP_STEP per level (late runs stay a fight: with the
 *  shield relay there are no unwinnable fortresses any more, so difficulty has to come from hp) */
export const HP_CAP_FROM = 10;
export const HP_CAP_STEP = 6;

// ───── stage 5B: BOSS CORE ─────
/** a boss row spawns every time the level crosses a multiple of this (10, 20, 30 …) */
export const BOSS_EVERY = 10;
/** left column of the 2×2 CORE (cols 2–3, the centre pair of the top rows) */
export const BOSS_COL = 2;
/** core hp = BOSS_HP_BASE + BOSS_HP_STEP × (round − 1), capped at BOSS_HP_MAX */
export const BOSS_HP_BASE = 8;
export const BOSS_HP_STEP = 2;
export const BOSS_HP_MAX = 20;
/** reward: BOSS_POINTS × level score + BOSS_SHARDS shards (flat, never fever-multiplied) */
export const BOSS_POINTS = 500;
export const BOSS_SHARDS = 15;
/** a bomb blast next to the core deals this much (not an instant kill) */
export const BOSS_BLAST_DMG = 2;
