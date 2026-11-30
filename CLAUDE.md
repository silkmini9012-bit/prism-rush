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
- Capacitor plugins allowed: haptics, share, splash-screen, status-bar. Nothing else.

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
