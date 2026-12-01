# Changelog

All notable changes to PRISM RUSH. Versions follow `package.json` (Android `versionName`).

## 1.5.0 — 2026-12-01

Playtest feedback on 1.4.0.

### Fixes
- **Combo no longer stops at 9.** It counts to 99. Points: ×combo up to 9, then +1 per 2 combos (×20 at combo 31+).
  Milestones every 5 from combo 10 with a bigger popup, the point multiplier, flash, sound and haptic.
- **Shield fortresses are always breakable.** A shield walled in by its own protected blocks used to be unreachable,
  so the run was lost. Now a hit on a protected block that is already at 0 passes 1 damage to its shield, shown as a gold beam
  with a metallic zip. Same for a shielded boss core.
- **Fever time is no longer wasted.** The clock only runs while balls are hitting blocks (a hit in the last 0.5 s).
  Aiming and balls zig-zagging home spend nothing, and the chip shows ⏸ while it is paused.

### Feel: levelling up and the Lab
- **Level up:** a spectral band sweeps the board, plus flash, zoom punch, confetti, a bigger banner and a fanfare whose key rises
  with the level. A subtitle says what the level brings (tough blocks, mirrors, shields, boss core, tougher blocks, or
  "OVERCHARGE n online").
- **Lab purchase:** the purchase plays the level-up fanfare. The card shows a "LEVEL UP! Lv a → b" ribbon, the new pip fills
  and the effect line glows. The Lab shows its rank ("Lab rank 7 / 18") with a bar.
- **Upgrades show up in play:** a run-start loadout line ("LAB 4 ● ×2 · ⚡ Lv2 · ⏱ +0.08s …"). OVERCHARGE bonus hits get an
  orange "⚡+1" and a zap. Balls glow bigger and hotter for each live OVERCHARGE tier.
- **Shards:** a live "◆ n" counter in the HUD pulses as the run earns. Game over lists where the shards came from
  (score, rows, level, boss cores, Shard Magnet bonus).

### Balance (with no unwinnable fortresses the old curve made runs endless)
- Hp: slope 1.6 → 2.4, cap still 12 through LV10, then +6 per level. SPLIT chance tapers from 45 % to 18 %.
  Shard score coefficient 0.115 → 0.06.
- `npm run sim -- 200`: median 288 s (p10 193, p90 375), avg level 10.7, LV10 reached 59 %.
- `npm run career`: first buy run 3, Lab maxed run 50–59 (median 54).
- `npm run bounds`: 0 / 600 over the unchanged cap (max ratio 0.73).

## 1.4.0 — 2026-11-30

### Fever (PRISM OVERDRIVE) — fixed and louder
- **Fixed:** fever ended the moment the combo broke (0.44 s in a real run). The 6 s base clock now
  runs on its own (aiming included), whatever the combo does; each block destroyed while the combo
  keeps going adds +0.5 s, never past 12 s from the start. ×2 holds for the whole fever, ×3 from
  combo 9. One fever per combo chain.
- Viewport-wide spectral vignette pulsing in from the screen edges (DOM layer, opacity-only),
  background tint sliding to magenta/cyan, a one-frame white flash on trigger, a bigger 0.8 s
  banner and a centre-top **PRISM OVERDRIVE ×2/×3** chip with a time gauge that blinks in the last
  second. When the auto quality drops, only the vignette (+ chip) stays.

### Readability
- One-time gimmick tips moved to the HUD top strip (world y 0–42, above the score): they never
  cover the board or the drag area on any viewport.
- SHIELD protection: marching gold dashed border + gold threads from the shield to every block it
  protects; hitting the shield sends a gold ripple.
- MIRROR bounce: light skim + its own metallic "tick" voice.
- Desktop hover aim: bolder dotted guide, impact ring and the launch angle (°) by the launcher.

### Balance
- Block hp curve: slope 2.8 → 1.6 per level and a hard cap of 12 hits (LV8 boards showed 20–36).
- Shard score coefficient 0.13 → 0.115 (lower hp + longer fevers raised scores).
- Score cap refit (`npm run bounds`) — see README for the numbers.

### BOSS CORE
- Every 10 levels a boss row brings a 2×2 CORE (hp 8, +2 per round, max 20) guarded by tough
  blocks (a shield from round 2), a prism and outer blocks. While it lives the board drops every
  turn and a HUD bar shows its hp. Breaking it: prism wave (1 damage to the 12 cells around it),
  +500 × level, +15 shards, 120 ms slow-mo, flash and its own stinger. Works with prisms, bomb
  chains (2 damage per adjacent core cell), mirrors and shields. Deterministic per seed.

### Ball skins + Customize
- Six ball skins: Orb (free), Comet (300 blocks), Star (100 prism splits), Shard (6 Lab
  upgrades), Orbit (10 daily challenges), Gold (400 shards, confirm dialog).
- Settings' theme picker became the **Customize** screen (also on the hub): 8 themes + 6 skins in
  2-column grids with goals and progress, a live preview drawn by the game renderer, instant save.
- Save schema **v5** (`prismrush.v5`): `settings.ballSkin`, `skins` (bought), `records.splits`.
  v1–v4 still load. The skin choice stays on the device.

### Final polish (stage 5C, UI/text only)
- The "Drag to aim · release to fire" hint moved off the board into the launcher strip, and retires
  for good after the first 3 turns (saved once).
- Gimmick tips: up to 2 lines in a 64-unit HUD strip, one font step smaller if needed — the full
  text shows on 360 px screens (no "…").
- Boss HUD bar shows "hp / max" on its right; it holds "0 / max" briefly when the core breaks.

### Release
- Version 1.4.0, store copy + two new store screenshots (fever, boss core), privacy/terms list the
  new on-device data.

## 1.3.1
Korean strings, quality-notice rules, live blocks-broken counter, action-driven tutorial.

## 1.3.0
FTUE tutorial + welcome board, material SFX, perfect shots, preview strip, auto quality, a11y,
screen transitions, store packaging (icons, splash, store graphics, AAB), legal pages.

## 1.2.0
Accounts (device / Supabase), cloud progress sync, verified leaderboards, offline submission queue.

## 1.1.x
Shards + Prism Lab, daily challenge + share card, streaks, daily chest, missions, themes, polish.

## 1.0.0
Core loop, feel, offline Android APK, Pages web build.
