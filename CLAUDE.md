# PRISM RUSH — invariants for anyone (human or agent) editing this repo

## Hard rules
- **No `shadowBlur` in any per-frame code path.** Glow = pre-baked sprites (`src/render/sprites.ts`, bake time only) drawn with `globalCompositeOperation = 'lighter'`.
- **No allocation in the hot loop** (`Game.step`, `Renderer.draw/update`, event handling): no `new`, no array/object literals, no closures, no string formatting per frame. Use the pools (`ParticlePool`, `Game.balls`, `Game.events`) and cached strings (`NUM`, `BALLS`, font cache).
- **`src/core` must not import from render/audio/ui/platform or touch DOM/window.** It runs headless in Node (`npm test`, `npm run sim`).
- Physics is fixed-step 120 Hz (`PHYS_DT`) with render interpolation; frame dt is capped at 33 ms. Never step physics with a variable dt.
- Row generation must stay deterministic for a given `(seed, rowNumber, level)` (daily challenge depends on it). Don't use `Math.random` in `src/core`.
- Particle cap 600, active ball cap 48, DPR cap 2.
- No external image/sound/font files: art via canvas, sound via WebAudio oscillators/noise.
- All user-facing strings live in `src/ui/i18n.ts` (en + ko).
- Capacitor plugins allowed: app (back button / lifecycle), haptics, share, splash-screen, status-bar. Nothing else (`npm run check:android` enforces it).

## Before committing
`npm run typecheck && npm test && npm run build` must pass. Tuning changes → run `npm run sim` and note the result in the commit message.

## Stage 2 additions
- Meta rules (`src/core/meta.ts`, `daily.ts`, `save.ts`) are pure and unit-tested — keep them free of DOM/time globals; pass `now`/day in.
- Upgrade effects reach the sim only through `GameOptions` (`new Game(opts)` / `game.configure(opts)`). Daily + practice runs use `NEUTRAL_OPTIONS`.
- One "day" = the device's LOCAL calendar day everywhere (challenge seed, streak, chest, missions, countdown); pass `tz` (minutes east of UTC) into `src/core/daily.ts`.
- Economy changes → run `npm run career` (target: first buy run 3–5, Lab maxed run 40–60) and `npm run sim -- 200` (median run 3–4 min).
- Save changes → bump the schema in `save.ts` with a migration + test; never break `prismrush.v1`/`v2` loading.
- Run `npm run e2e` (with `npm run preview` up) after UI-flow changes.

## Stage 3 additions
- The app must work with **no backend**. `src/platform/backend.ts` falls back to LocalAuth/LocalCloud; never make a code path require Supabase.
- Supabase: **anon key only**. Never reference a `service_role` key anywhere in the repo or workflows. Privileged logic goes in SQL (RLS / SECURITY DEFINER).
- `src/core/verify.ts` and `max_score_for`/`submit_run` in `supabase/schema.sql` must stay identical. Change both + update the parity values in `supabase/test/schema_test.sql`, then run `npm run test:schema`.
- Passwords (device mode) only via `src/platform/password.ts` (PBKDF2-SHA256, 120k, 16B salt). Never log or store plaintext.
- Adapters take a `KV` (MemoryKV in tests) so they stay testable in Node.

## Stage 4 additions
- The first run uses `WELCOME_SEED` (hand-made rows in `generator.ts`). Keep its guarantees (tests in `tools/test-stage4.ts`): hp1, one prism above the launcher, no empty column.
- Effects must respect `renderer.quality` (0–2) and `renderer.shakeScale`. New particle spawners scale by `particleScale()`.
- Screens/modals show/hide only via `show()`/`hide()` in `src/ui/screens.ts` (180 ms transitions); never toggle `.hidden` directly on them.
- Store assets are generated: `npm run store` (graphics + 8 screenshots), `npm run brand` (+ `npm run assets`) for icons. Don't hand-edit the PNGs.
- Legal pages come from `docs/PRIVACY(.ko).md` / `docs/terms(.ko).md` via `tools/build-legal.mjs` (runs in `npm run build`).

## Stage 5 additions
- Fever (PRISM OVERDRIVE) lives in `src/core/game.ts` only, same rules in every mode (no `GameOptions`). Any change to its scoring → re-fit the cap with `npm run bounds` (0 violations over 600 bot runs) and update verify.ts + schema.sql + parity values together.
- MIRROR / SHIELD and the density-floor refill must stay deterministic for `(seed, rowNumber, level)`; gimmick rng is consumed only when the gimmick is unlocked, so LV1–4 rows (and `WELCOME_SEED`) never change.
- Mirrors never count for occupancy, lowest row, row clear or game over. Tests that hand-build sparse boards set `game.densityFloor = 0`.
- Back-button rules are pure (`src/ui/backStack.ts`). Dismissable modals register with `registerBack()` in `screens.ts`; never handle back by toggling DOM directly.
- All haptics go through `buzz()` (gate: 60 ms + 8/s, `src/core/haptics.ts`); only the settings preview may pass `force`.
- Fever visuals: sprites only, no new particles; quality < 2 → viewport vignette (DOM `.fever-fx`) + HUD chip only.

## Stage 5B additions
- Fever clock is independent of the combo: 6 s guaranteed, spent in `Game.step` once per step (fast-forward never speeds it up) **only while balls hit blocks** (`feverRunning`: Flying and a hit within `FEVER_IDLE` 0.5 s — aiming and balls riding home never spend it, v1.5.0); +0.5 s per block only while the combo continues (combo ≥ 2), ≤ 12 s from the start; ×2 for the whole fever (×3 at combo 9); one fever per combo chain (`combo === FEVER_COMBO`).
- Block hp: `HP_TIER_SLOPE` 2.4, cap `hpCap(level)` = `HP_MAX` 12 through LV10 then +`HP_CAP_STEP` 6 per level (NORMAL/TOUGH). Changing either → `npm run sim -- 200` (median 180–300 s), `npm run career` (Lab maxed 50–65), `npm run bounds` (0 violations).
- BOSS CORE (`BlockType.Core`, 2×2 at cols `BOSS_COL`..+1) is queued when the level crosses a multiple of `BOSS_EVERY`; its row is `generateBossRow(seed, rowNumber, level)` — deterministic, never below LV10. Shared hp lives in `Game.bossHp`; damage goes through `damageCore()` only. Core shards (`game.bossShards`) are booked by `Progress.finishRun`.
- Gimmick tips sit in the HUD top strip (world y 0–64, `.toast.tip`, ≤ 2 lines, `.tip-sm` one font step down if needed), never over the board. The aim hint is drawn at `HINT_Y` (launcher strip) and retires after 3 turns (tip id `aim`).
- Ball skins: unlock rules pure in `meta.ts` (`SKIN_RULES`, `buySkin`), looks in `src/render/skins.ts`. Skin decorations (sparkles / rings / afterimages) shrink with `renderer.quality`; sparkles go through the particle pool. The selected skin (`settings.ballSkin`) is device-only — never add it to cloud payloads.
- Save schema is **v5** (`prismrush.v5`): `settings.ballSkin`, `skins`, `records.splits`. v1–v4 must keep loading.
- Customize screen (`.modal.cosmetics`) and the GOLD confirm are back-registered modals; the preview canvas is drawn by `Renderer.drawSkinPreview` only while it is open.

## v1.5.0 additions
- Combo counts to `COMBO_MAX` 99; points use `comboMult(combo)` (×combo to 9, then +1 per 2 combos, ≤ ×20). `verify.ts` and `submit_run` accept max_combo ≤ 99 (parity test in `schema_test.sql`). Pitch ladder / hitstop stay capped at 9.
- SHIELD relay: a hit on a protected block (or shielded core) already at 0 hp passes 1 damage to the first live neighbouring shield (`relayToShield`, deterministic scan order). Never remove it — it is what makes every board breakable.
- Shards: `SHARD_SCORE_K` 0.06; the game-over breakdown comes from `shardBreakdown()` (parts always sum to `shardsForRun`). Lab effects show in play via `Ev.Overcharge`, `renderer.ballPower` and the run-start loadout line.
