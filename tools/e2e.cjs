// Headless Chromium end-to-end check (`npm run e2e`, needs a running `npm run preview` on :4173
// and a local Playwright). Real clicks/drags; debug hooks are used only to read state and to
// force a quick game over. Writes screenshots to $E2E_OUT (default: ./e2e-out).
const { chromium } = require('playwright');
const fs = require('node:fs');
const OUT = process.env.E2E_OUT || 'e2e-out';
const DOCS = process.env.DOCS_OUT || ''; // set to docs/ to refresh the committed screenshots
const URL = process.env.E2E_URL || 'http://localhost:4173/?debug=1';
fs.mkdirSync(OUT, { recursive: true });

let failures = 0;
const ok = (name, cond, info = '') => { console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : ' ' + info}`); if (!cond) failures++; };

async function drag(page, x0, y0, x1, y1) {
  await page.mouse.move(x0, y0); await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 5 }); await page.mouse.up();
}
async function forceGameOver(page) {
  await page.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 40000 });
  await page.evaluate(() => {
    const g = window.__prism.game;
    for (let c = 0; c < 7; c++) { const b = g.cell(8, c); b.alive = true; b.type = 1; b.hp = 999; b.maxHp = 999; }
    g.pressure = 1;
  });
  await drag(page, 195, 700, 195, 300);
  await page.waitForFunction(() => window.__prism.state === 'over', null, { timeout: 40000 });
  await page.waitForFunction(() => document.querySelector('.over-shards')?.dataset.final !== undefined, null, { timeout: 5000 });
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const watch = (p, tag) => {
    p.on('pageerror', (e) => errors.push(`${tag} pageerror: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(`${tag} console: ${m.text()}`); });
  };

  // 1) v1 → v2 migration in a real browser
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US' });
    await ctx.addInitScript(() => {
      if (!localStorage.getItem('prismrush.v2'))
        localStorage.setItem('prismrush.v1', JSON.stringify({ best: 4170, totalDestroyed: 27, plays: 2, settings: { music: false, sfx: true, haptics: true } }));
    });
    const p = await ctx.newPage(); watch(p, 'migrate');
    await p.goto(URL); await p.waitForTimeout(1300);
    const best = await p.locator('.title-best').textContent();
    ok('v1 save migrated (best 4,170 kept)', /4,170/.test(best || ''), best);
    const v3 = await p.evaluate(() => JSON.parse(localStorage.getItem('prismrush.v3') || '{}'));
    ok('v1 → v3 written with music=false preserved, veteran skips tutorial', v3.v === 3 && v3.settings && v3.settings.music === false && v3.tutorialDone === true);
    await ctx.close();
  }

  // 2) main flow
  // timezone pinned to KST so the local-midnight day key is checked against a known offset
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', deviceScaleFactor: 2, timezoneId: 'Asia/Seoul' });
  await ctx.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('prismrush.v2', JSON.stringify({ v: 2, shards: 300, plays: 1 }));
    }
  });
  const page = await ctx.newPage(); watch(page, 'main');
  await page.goto(URL);
  await page.waitForTimeout(1300);
  // daily chest
  ok('daily chest offered on first launch of the day', await page.locator('[data-testid=claim]').isVisible());
  await page.click('[data-testid=claim]');
  let shards = await page.evaluate(() => window.__prism.progress.data.shards);
  ok('chest adds 10 shards', shards === 310, String(shards));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/1-title.png` });

  // lab purchase
  await page.click('[data-testid=lab]');
  await page.waitForTimeout(250);
  ok('damage (220 ≤ 310) affordable', await page.locator('[data-testid=buy-damage]').isEnabled());
  ok('revive (650) disabled', await page.locator('[data-testid=buy-revive]').isDisabled());
  const blur = async (sel) => page.evaluate((q) => getComputedStyle(document.querySelector(q)).backdropFilter, sel);
  ok('P2-8 lab modal uses dim + blur(8px)', (await blur('.modal.lab')) === 'blur(8px)', await blur('.modal.lab'));
  ok('P2-8 chest modal uses the same blur(8px)', (await blur('.modal.chest')) === 'blur(8px)');
  await page.click('[data-testid=buy-startBalls]');
  await page.waitForTimeout(300);
  shards = await page.evaluate(() => window.__prism.progress.data.shards);
  ok('buying startBalls costs 180', shards === 130, String(shards));
  ok('lab card now shows next cost 250', /250/.test((await page.locator('[data-testid=buy-startBalls]').textContent()) || ''));
  ok('damage now unaffordable (220 > 130) → disabled', await page.locator('[data-testid=buy-damage]').isDisabled());
  await page.screenshot({ path: `${OUT}/2-lab.png` });
  await page.getByRole('button', { name: 'Close' }).last().click();

  // play with the upgrade
  await page.click('[data-testid=play]');
  await page.waitForTimeout(300);
  ok('run starts with 2 balls (startBalls Lv1)', (await page.evaluate(() => window.__prism.game.ownedBalls)) === 2);
  const board = await page.evaluate(() => { const g = window.__prism.game; let n = 0, hp = 0; for (let r = 0; r < 3; r++) for (let c = 0; c < 7; c++) { const b = g.cell(r, c); if (b.alive) { n++; hp = Math.max(hp, b.maxHp); } } return { n, hp }; });
  ok('P0-1 opening board 15–18 of 21 cells filled', board.n >= 15 && board.n <= 18, JSON.stringify(board));
  ok('P0-2 LV1 board is hp1-only', board.hp === 1);
  const ballsMission = await page.evaluate(() => { const p = window.__prism.progress; const i = p.missions.findIndex((m) => m.kind === 'ballsRun'); return i < 0 ? 'n/a' : p.missionProgress(i, window.__prism.game); });
  ok('P0-5 "collect balls" mission reads 0 at run start (or not rolled today)', ballsMission === 0 || ballsMission === 'n/a', String(ballsMission));
  if (DOCS) {
    await page.addStyleTag({ content: '.fps{display:none!important}' });
    await page.screenshot({ path: `${DOCS}/v111-1-first-aim.png` });
  }
  // the very first real shot must break something (P0-1)
  await page.mouse.move(195, 700); await page.mouse.down();
  await page.mouse.move(150, 330, { steps: 5 });
  if (DOCS) { await page.waitForTimeout(150); await page.screenshot({ path: `${DOCS}/v111-1-first-aim.png` }); }
  await page.mouse.up();
  if (DOCS) { await page.waitForTimeout(520); await page.screenshot({ path: `${DOCS}/v111-2-first-shot-trail.png` }); }
  await page.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 40000 });
  ok('P0-1 first shot destroyed ≥1 block', (await page.evaluate(() => window.__prism.game.destroyed)) >= 1);
  // P2-10: drop countdown label tracks the pressure clock
  const drop = await page.evaluate(() => { const g = window.__prism.game, h = window.__prism.hud; return { p: g.pressure, label: h.dropLabels[g.pressure] }; });
  ok('P2-10 danger-line label shows turns to next drop', drop.p === 2 && drop.label === 'Drop in 2 turns', JSON.stringify(drop));
  // P2-11: a prism split fires the refraction flash + its own sound exactly once
  await page.evaluate(() => {
    const P = window.__prism; window.__refr = { snd: 0, fx: 0 };
    const a = P.audio.refract.bind(P.audio); P.audio.refract = () => { window.__refr.snd++; a(); };
    const r = P.renderer.refractFlash.bind(P.renderer); P.renderer.refractFlash = (x, y) => { window.__refr.fx++; r(x, y); };
    const g = P.game; for (const b of g.grid) b.alive = false;
    const put = (r2, c, t) => { const b = g.cell(r2, c); b.alive = true; b.type = t; b.hp = 1; b.maxHp = 1; b.fuse = -1; };
    put(5, 3, 4); put(0, 0, 0); g.ownedBalls = 1;
  });
  await drag(page, 195, 700, 195, 300);
  await page.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 40000 });
  const refr = await page.evaluate(() => window.__refr);
  ok('P2-11 prism split → refraction flash + refract sound once', refr.fx === 1 && refr.snd === 1, JSON.stringify(refr));
  for (let i = 0; i < 1; i++) {
    await page.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 40000 });
    await drag(page, 195, 700, 90 + i * 100, 330);
  }
  const before = await page.evaluate(() => window.__prism.progress.data.shards);
  await forceGameOver(page);
  const earned = Number(await page.locator('.over-shards').getAttribute('data-final'));
  const after = await page.evaluate(() => window.__prism.progress.data.shards);
  const f = await page.evaluate(() => { const g = window.__prism.game; return Math.floor(Math.sqrt(g.score) * 0.2 + g.rowsCleared * 0.3 + g.level); });
  ok('game over grants √score·0.2+rows·0.3+lv shards', earned === f && earned > 0 && after >= before + earned, `earned=${earned} formula=${f} before=${before} after=${after}`);
  await page.screenshot({ path: `${OUT}/3-gameover.png` });
  if (DOCS) await page.screenshot({ path: `${DOCS}/v111-3-gameover.png` });

  // daily
  await page.getByRole('button', { name: 'Home' }).click();
  await page.waitForTimeout(400);
  ok('P0-4 title shows BEST big + new-best celebration', (await page.locator('[data-testid=title-best]').isVisible()) &&
    (await page.locator('.title-best.celebrate').count()) === 1);
  await page.click('[data-testid=daily]');
  await page.waitForTimeout(300);
  const seed = await page.evaluate(() => window.__prism.game.seed);
  const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; });
  const kst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).replace(/-/g, '');
  ok('P1-7 daily seed = device-local (KST) date', seed === today && seed === kst, `${seed} vs ${kst}`);
  ok('daily run uses neutral loadout (1 ball)', (await page.evaluate(() => window.__prism.game.ownedBalls)) === 1);
  await page.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 40000 });
  await drag(page, 195, 700, 250, 330);
  await forceGameOver(page);
  ok('over title is the daily header', /DAILY #\d{8}/.test((await page.locator('.over h2').textContent()) || ''));
  await page.click('[data-testid=share]');
  await page.waitForSelector('[data-testid=share-card]', { state: 'visible' });
  const card = (await page.locator('[data-testid=share-card]').textContent()) || '';
  const lines = card.split('\n');
  ok('share card line 1', lines[0] === `PRISM RUSH #${today}`, lines[0]);
  ok('share card line 2', /^SCORE [\d,]+ · LV \d+ · COMBO x\d$/.test(lines[1] || ''), lines[1]);
  const grid = lines.slice(2, -1);
  ok('share card grid: 1–12 rows of 7 emoji', grid.length >= 1 && grid.length <= 12 && grid.every((l) => [...l].length === 7 && /^[⬛🟥🟦🟪]+$/u.test(l)), JSON.stringify(grid));
  ok('share card URL', lines[lines.length - 1] === 'https://silkmini9012-bit.github.io/prism-rush/');
  await page.screenshot({ path: `${OUT}/4-share.png` });
  fs.writeFileSync(`${OUT}/share-card.txt`, card);

  // daily is recorded once; next attempt is practice
  await page.getByRole('button', { name: 'Close' }).last().click();
  await page.getByRole('button', { name: 'Home' }).click();
  await page.waitForTimeout(300);
  ok('title daily card shows the record and offers Practice', /Practice/.test((await page.locator('[data-testid=daily]').textContent()) || '') && /Recorded/.test((await page.locator('.daily-status').textContent()) || ''));

  // revive (Lab Lv1) → modal → resume; then a theme switch re-bakes sprites without errors
  await page.evaluate(() => { const d = window.__prism.progress.data; d.upgrades.revive = 1; d.streak.best = 3; });
  await page.click('[data-testid=play]');
  await page.waitForTimeout(300);
  await page.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 40000 });
  await page.evaluate(() => { const g = window.__prism.game; for (let c = 0; c < 7; c++) { const b = g.cell(8, c); b.alive = true; b.type = 1; b.hp = 999; b.maxHp = 999; } g.pressure = 1; });
  await drag(page, 195, 700, 195, 300);
  await page.waitForFunction(() => window.__prism.state === 'revive', null, { timeout: 40000 });
  await page.getByRole('button', { name: 'Revive' }).click();
  ok('revive resumes the run with bottom rows cleared', (await page.evaluate(() => window.__prism.state)) === 'play' && (await page.evaluate(() => window.__prism.game.lowestRow())) < 6);
  await page.getByRole('button', { name: 'PAUSED' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  ok('locked theme (gold) disabled', await page.locator('[data-testid=theme-gold]').isDisabled());
  await page.click('[data-testid=theme-sunset]');
  await page.waitForTimeout(200);
  ok('theme switched to sunset (streak 3 unlock)', (await page.evaluate(() => window.__prism.progress.data.settings.theme)) === 'sunset');
  await page.getByRole('button', { name: 'Close' }).last().click();
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/5-sunset.png` });

  // ───────────── stage 3: guest → sign up → ranked run → leaderboard → sign out → sign in ─────────────
  {
    const actx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', deviceScaleFactor: 2 });
    const ap = await actx.newPage(); watch(ap, 'account');
    await ap.goto(URL);
    await ap.waitForTimeout(1300);
    if (await ap.locator('[data-testid=claim]').isVisible()) await ap.click('[data-testid=claim]');
    await ap.waitForFunction(() => window.__prism.account && window.__prism.account.session, null, { timeout: 10000 });
    const chip = (await ap.locator('[data-testid=account]').textContent()) || '';
    ok('S3 boot starts a guest session + "Device account" badge (no Supabase env)', /Guest-\d{4}/.test(chip) && /Device account/.test(chip), chip);
    await ap.click('[data-testid=account]');
    await ap.click('[data-testid=tab-signup]');
    await ap.fill('[data-testid=email]', 'bad-email');
    await ap.fill('[data-testid=password]', 'short');
    await ap.fill('[data-testid=nickname]', 'Neo');
    await ap.click('[data-testid=auth-submit]');
    await ap.waitForTimeout(200);
    ok('S3 sign-up validation message shown', /valid email/.test((await ap.locator('[data-testid=auth-error]').textContent()) || ''));
    await ap.fill('[data-testid=email]', 'neo@prism.test');
    await ap.fill('[data-testid=password]', 'redpill123');
    await ap.click('[data-testid=auth-submit]');
    await ap.waitForFunction(() => window.__prism.account.session && !window.__prism.account.session.guest, null, { timeout: 10000 });
    const stored = await ap.evaluate(() => localStorage.getItem('prismrush.accounts.v1') || '');
    ok('S3 sign-up: PBKDF2 record stored, no plaintext password', !stored.includes('redpill123') && /"iterations":120000/.test(stored) && /"salt":"[0-9a-f]{32}"/.test(stored));
    ok('S3 profile shows nickname + stats', (await ap.locator('[data-testid=nick-edit]').inputValue()) === 'Neo' && (await ap.locator('[data-testid=stat-plays]').isVisible()));
    await ap.getByRole('button', { name: 'Close' }).last().click();
    // a real ranked run: play ≥20 s of game time, then end it
    await ap.click('[data-testid=play]');
    await ap.waitForTimeout(300);
    let turns = 0;
    while ((await ap.evaluate(() => window.__prism.game.elapsed)) < 21 && turns < 40) {
      await ap.waitForFunction(() => window.__prism.game.canFire() || window.__prism.state !== 'play', null, { timeout: 40000 });
      if ((await ap.evaluate(() => window.__prism.state)) !== 'play') break;
      await drag(ap, 195, 700, 80 + (turns % 5) * 60, 320);
      turns++;
    }
    if ((await ap.evaluate(() => window.__prism.state)) === 'play') await forceGameOver(ap);
    else await ap.waitForFunction(() => window.__prism.state === 'over', null, { timeout: 40000 });
    await ap.waitForFunction(() => (document.querySelector('[data-testid=submit-note]')?.textContent || '').length > 0, null, { timeout: 10000 });
    const note = (await ap.locator('[data-testid=submit-note]').textContent()) || '';
    const runInfo = await ap.evaluate(() => ({ score: window.__prism.game.score, secs: window.__prism.game.elapsed }));
    ok('S3 run ≥20s submitted + verified (ranked)', /Ranked #1/.test(note) && runInfo.secs >= 20, `${note} ${JSON.stringify(runInfo)}`);
    await ap.screenshot({ path: `${OUT}/6-ranked.png` });
    await ap.getByRole('button', { name: 'Home' }).click();
    await ap.waitForTimeout(300);
    await ap.click('[data-testid=leaderboard]');
    await ap.click('[data-testid=lb-all]');
    await ap.waitForFunction(() => document.querySelector('[data-testid=lb-body]')?.dataset.state === 'ready', null, { timeout: 10000 });
    const me = (await ap.locator('[data-testid=lb-me]').textContent()) || '';
    await ap.screenshot({ path: `${OUT}/7-leaderboard.png` });
    ok('S3 leaderboard renders with my row highlighted', /#1/.test(me) && /Neo/.test(me) && me.replace(/\D/g, '').includes(String(runInfo.score)), me);
    await ap.click('[data-testid=lb-daily]');
    await ap.waitForFunction(() => ['ready', 'empty'].includes(document.querySelector('[data-testid=lb-body]')?.dataset.state || ''), null, { timeout: 10000 });
    ok('S3 "Today" tab shows the empty state (casual run is not a daily)', (await ap.locator('[data-testid=lb-body]').getAttribute('data-state')) === 'empty');
    await ap.getByRole('button', { name: 'Close' }).last().click();
    const before = await ap.evaluate(() => { const d = window.__prism.progress.data; return { best: d.best, shards: d.shards, plays: d.plays }; });
    // sign out → device copy cleared
    await ap.click('[data-testid=account]');
    await ap.click('[data-testid=signout]');
    await ap.waitForTimeout(300);
    const out = await ap.evaluate(() => { const d = window.__prism.progress.data; return { best: d.best, shards: d.shards, session: window.__prism.account.session }; });
    ok('S3 sign-out clears the session and the device working copy', out.session === null && out.best === 0 && out.shards === 0, JSON.stringify(out));
    // sign back in → progress restored from the account
    await ap.click('[data-testid=tab-signin]');
    await ap.fill('[data-testid=email]', 'NEO@prism.test');
    await ap.fill('[data-testid=password]', 'wrongpass1');
    await ap.click('[data-testid=auth-submit]');
    await ap.waitForTimeout(400);
    ok('S3 wrong password rejected', /Wrong email or password/.test((await ap.locator('[data-testid=auth-error]').textContent()) || ''));
    await ap.fill('[data-testid=password]', 'redpill123');
    await ap.click('[data-testid=auth-submit]');
    await ap.waitForFunction(() => window.__prism.account.session && window.__prism.account.session.nickname === 'Neo', null, { timeout: 10000 });
    const after = await ap.evaluate(() => { const d = window.__prism.progress.data; return { best: d.best, shards: d.shards, plays: d.plays }; });
    ok('S3 re-login restores progress (best/shards/plays)', JSON.stringify(after) === JSON.stringify(before), `${JSON.stringify(before)} → ${JSON.stringify(after)}`);
    ok('S3 profile best matches', ((await ap.locator('[data-testid=stat-best]').textContent()) || '').replace(/\D/g, '') === String(before.best));
    await ap.screenshot({ path: `${OUT}/8-profile.png` });
    // offline queue: go offline in Supabase terms isn't possible locally → assert queue empty + flush no-op
    ok('S3 offline queue empty after a local submit', (await ap.evaluate(() => window.__prism.account.pendingCount())) === 0);
    // delete account (2-step confirm)
    await ap.click('[data-testid=delete]');
    await ap.click('[data-testid=delete-yes]');
    await ap.waitForTimeout(400);
    const gone = await ap.evaluate(() => ({ s: window.__prism.account.session, users: localStorage.getItem('prismrush.accounts.v1') || '' }));
    ok('S3 delete account removes the user (confirm step)', gone.s === null && !gone.users.includes('neo@prism.test'));
    await actx.close();
  }

  // ───────────── stage 4: FTUE, transitions, preview, accessibility, quality, layout ─────────────
  {
    const fctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', deviceScaleFactor: 2 });
    const fp = await fctx.newPage(); watch(fp, 'ftue');
    await fp.goto(URL);
    await fp.waitForTimeout(1300);
    if (await fp.locator('[data-testid=claim]').isVisible()) await fp.click('[data-testid=claim]');
    const shards0 = await fp.evaluate(() => window.__prism.progress.data.shards);
    await fp.click('[data-testid=play]');
    await fp.waitForTimeout(250);
    ok('S4 veil fades on the title → board switch', (await fp.locator('.veil.fading').count()) === 1);
    ok('S4 first run = welcome board (prism in the bottom row, col 1)', (await fp.evaluate(() => { const g = window.__prism.game; const b = g.cell(2, 1); return g.seed === 'welcome' && b.alive && b.type === 4; })));
    ok('S4 tutorial step 1 shown + pulsing ring', /Drag anywhere to aim/.test((await fp.locator('[data-testid=tut-text]').textContent()) || '') &&
      (await fp.evaluate(() => window.__prism.renderer.ring2.active)));
    await fp.addStyleTag({ content: '.fps{display:none!important}' });
    await fp.mouse.move(195, 720); await fp.mouse.down();
    await fp.mouse.move(196, 420, { steps: 6 });
    await fp.waitForTimeout(400);
    ok('S4 holding the aim advances to step 2 (release to fire)', (await fp.locator('.tutorial').getAttribute('data-step')) === '2');
    ok('S4 ring follows the finger', (await fp.evaluate(() => Math.abs(window.__prism.renderer.ring2.y - 520) < 200)));
    await fp.screenshot({ path: `${OUT}/9-tutorial.png` });
    await fp.mouse.up();
    // v1.3.1: the centre shot breaks a block but the prism step must stay readable and wait for a real split
    await fp.waitForTimeout(1200);
    const mid = await fp.evaluate(() => ({ step: window.__prism.tutStep, text: window.__prism.tutText, arrow: window.__prism.renderer.ring2.arrow, ring: window.__prism.renderer.ring2.active, done: window.__prism.progress.data.tutorialDone, d: window.__prism.game.destroyed }));
    ok('v131 tutorial: after the first shot step 3 stays on screen (≥1.2 s), first block broken', mid.step === 3 && /prism/i.test(mid.text) && !mid.done && mid.d >= 1, JSON.stringify(mid));
    ok('v131 tutorial: prism step marks the block with pulse ring + arrow', mid.ring && mid.arrow);
    await fp.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 30000 });
    await fp.waitForTimeout(1500);
    ok('v131 tutorial: step 3 does not auto-advance without a split (still step 3 after the turn)', (await fp.evaluate(() => window.__prism.tutStep)) === 3 && (await fp.locator('.tutorial').isVisible()));
    await fp.screenshot({ path: `${OUT}/9b-tutorial-prism.png` });
    // aim at the ring-marked prism
    const target = await fp.evaluate(() => { const o = { x: 0, y: 0 }; const r = window.__prism.renderer; r.toClient(r.ring2.x, r.ring2.y, o); return o; });
    await drag(fp, 195, 720, target.x, target.y);
    await fp.waitForFunction(() => /✓/.test(window.__prism.tutText), null, { timeout: 15000 });
    ok('v131 tutorial: the split shows the ✓ confirmation line', /✓/.test(await fp.evaluate(() => window.__prism.tutText)));
    await fp.waitForFunction(() => window.__prism.progress.data.tutorialDone, null, { timeout: 15000 });
    const ft = await fp.evaluate(() => ({ d: window.__prism.game.destroyed, p: window.__prism.game.prismsDestroyed, t: window.__prism.game.elapsed, s: window.__prism.progress.data.shards, r: window.__prism.progress.data.tutorialRewarded }));
    ok('S4 first break + first split well inside 45 s', ft.d >= 1 && ft.p >= 1 && ft.t < 45, JSON.stringify(ft));
    ok('S4 tutorial complete → +30 shards, saved', ft.r === true && ft.s === shards0 + 30 && (await fp.evaluate(() => JSON.parse(localStorage.getItem('prismrush.v3')).tutorialDone)));
    await fp.waitForTimeout(250);
    ok('S4 tutorial card hidden after completion', !(await fp.locator('.tutorial').isVisible()));
    // material SFX: a TOUGH block in the path uses the metal voice
    await fp.waitForFunction(() => window.__prism.game.canFire() || window.__prism.state !== 'play', null, { timeout: 40000 });
    await fp.evaluate(() => { const g = window.__prism.game; const b = g.cell(5, 3); b.alive = true; b.type = 1; b.hp = b.maxHp = 6; b.fuse = -1; });
    await drag(fp, 195, 700, 196, 300);
    await fp.waitForFunction(() => window.__prism.audio.lastMaterial === 1, null, { timeout: 8000 }).catch(() => undefined);
    ok('S4 material SFX: tough hit → metal voice', (await fp.evaluate(() => window.__prism.audio.lastMaterial)) === 1);
    // pause ducks the music by 8 dB instead of stopping it
    await fp.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 40000 });
    await fp.getByRole('button', { name: 'PAUSED' }).click();
    ok('S4 pause ducks music (−8 dB), modal enters with transition', (await fp.evaluate(() => window.__prism.audio.isDucked)) &&
      (await fp.locator('.modal.entering').count()) >= 1);
    await fp.waitForTimeout(250);
    ok('S4 transition class removed after 180 ms', (await fp.locator('.modal.entering').count()) === 0);
    ok('S4 modal card animates from scale .96 (pop)', (await fp.evaluate(() => { const st = [...document.styleSheets].flatMap((x) => [...x.cssRules]).find((r) => r.name === 'pop'); return !!st && /scale\(0?\.96\)/.test(st.cssText); })));
    // settings: preview toggle, reduced shake, haptics level, colour-blind palette, manual quality
    await fp.getByRole('button', { name: 'Settings' }).click();
    await fp.click('[data-testid=set-preview]');
    await fp.click('[data-testid=set-reduceShake]');
    await fp.click('[data-testid=haptics-1]');
    await fp.click('[data-testid=theme-cbDeut]');
    await fp.click('[data-testid=quality-low]');
    const st = await fp.evaluate(() => ({ s: window.__prism.progress.data.settings, prev: window.__prism.renderer.showPreview, shake: window.__prism.renderer.shakeScale, q: window.__prism.renderer.quality }));
    ok('S4 next-row preview toggle', st.s.preview === false && st.prev === false);
    ok('S4 a11y: reduced shake + 3-level haptics', st.s.reduceShake === true && st.shake === 0.25 && st.s.haptics === 1);
    ok('S4 a11y: colour-blind palette selectable (free)', st.s.theme === 'cbDeut');
    ok('S4 manual quality = low applies immediately', st.s.quality === 'low' && st.q === 0);
    await fp.click('[data-testid=set-preview]');
    await fp.click('[data-testid=quality-auto]');
    await fp.getByRole('button', { name: 'Close' }).last().click();
    await fp.getByRole('button', { name: 'Resume' }).click();
    ok('S4 resume un-ducks the music', !(await fp.evaluate(() => window.__prism.audio.isDucked)));
    ok('S4 preview strip shows the exact next row', (await fp.evaluate(() => window.__prism.renderer.showPreview && [...window.__prism.game.nextRow].some((x) => x >= 0))));
    // BGM layers by level band
    const layers = await fp.evaluate(() => { const a = window.__prism.audio; a.setIntensity(4, 0); const l4 = a.layerState; a.setIntensity(7, 0); const l7 = a.layerState; a.setIntensity(1, 0); return { l4, l7 }; });
    ok('S4 BGM: kick layer from LV4, lead layer from LV7', layers.l4[4] === 1 && layers.l4[5] === 0 && layers.l7[5] === 1);
    // auto quality under real CPU throttling (CDP): v1.3.1 rules — no judgement in the first 15 s of
    // play, 5 consecutive low seconds, notice once, placed in the HUD corner (not over the board)
    await fp.evaluate(() => { window.__notices = 0; new MutationObserver(() => { const n = document.querySelector('[data-testid=notice]'); if (n && n.classList.contains('entering')) window.__notices++; }).observe(document.querySelector('[data-testid=notice]'), { attributes: true }); });
    const cdp = await fctx.newCDPSession(fp);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 24 });
    const q0 = await fp.evaluate(() => window.__prism.renderer.quality);
    const deadline = Date.now() + 90_000;
    let i = 0;
    while (Date.now() < deadline && (await fp.evaluate(() => window.__prism.renderer.quality)) === 2) {
      await fp.waitForFunction(() => window.__prism.game.canFire() || window.__prism.state !== 'play' || window.__prism.renderer.quality < 2, null, { timeout: 60000 });
      if ((await fp.evaluate(() => window.__prism.state)) !== 'play') break;
      if ((await fp.evaluate(() => window.__prism.renderer.quality)) < 2) break;
      await fp.evaluate(() => { const g = window.__prism.game; for (let c = 0; c < 7; c++) { const b = g.cell(8, c); b.alive = false; } g.pressure = 3; });
      await drag(fp, 195, 700, 120 + (i++ % 4) * 50, 330);
    }
    const q1 = await fp.evaluate(() => ({ q: window.__prism.renderer.quality, played: window.__prism.quality.playSeconds }));
    await fp.waitForTimeout(300);
    const note = await fp.evaluate(() => {
      const n = document.querySelector('[data-testid=notice]'); const r = n.getBoundingClientRect();
      const R = window.__prism.renderer, a = { x: 0, y: 0 }, b = { x: 0, y: 0 };
      R.toClient(0, 170, a); R.toClient(700, 1300, b); // board top wall → bottom of the launcher area
      return { text: n.textContent, visible: !n.classList.contains('hidden'), overBoard: r.bottom > a.y + 1 && r.top < b.y, rect: [r.left, r.top, r.right, r.bottom], boardTop: a.y };
    });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    ok('v131 auto quality: steps down only after ≥15 s of play + 5 low seconds (CPU ×24)', q0 === 2 && q1.q < 2 && q1.played >= 20, JSON.stringify(q1));
    ok('v131 quality notice: shown, in the HUD corner — not over the board or launcher', note.visible && !note.overBoard, JSON.stringify(note));
    ok('v131 quality notice: exact English copy', note.text === 'Graphics lowered automatically for smoother play', note.text);
    ok('v131 quality notice: once per session', (await fp.evaluate(() => window.__notices)) === 1 && (await fp.evaluate(() => window.__prism.quality.announce())) === false);
    // first game over → retry focused after 0.6 s, backdrop tap restarts
    await forceGameOver(fp);
    await fp.waitForTimeout(750);
    ok('S4 first game over: "Play again" auto-focused after 0.6 s', (await fp.evaluate(() => document.activeElement?.dataset?.testid)) === 'retry');
    await fp.screenshot({ path: `${OUT}/10-first-over.png` });
    await fp.mouse.click(195, 40); // backdrop, outside the card
    await fp.waitForTimeout(300);
    ok('S4 one tap on the backdrop restarts', (await fp.evaluate(() => window.__prism.state)) === 'play' && (await fp.evaluate(() => window.__prism.game.turn)) === 0);
    await fctx.close();

    // skip path: no reward, never shown again
    const sctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ko-KR' });
    const sp = await sctx.newPage(); watch(sp, 'skip');
    await sp.goto(URL); await sp.waitForTimeout(1300);
    if (await sp.locator('[data-testid=claim]').isVisible()) await sp.click('[data-testid=claim]');
    const s0 = await sp.evaluate(() => window.__prism.progress.data.shards);
    await sp.click('[data-testid=play]'); await sp.waitForTimeout(250);
    ok('S4 tutorial is localised (ko)', /드래그/.test((await sp.locator('[data-testid=tut-text]').textContent()) || ''));
    await sp.click('[data-testid=tut-skip]'); await sp.waitForTimeout(250);
    const sk = await sp.evaluate(() => ({ done: window.__prism.progress.data.tutorialDone, s: window.__prism.progress.data.shards, ring: window.__prism.renderer.ring2.active }));
    ok('S4 skip: tutorial done, no reward, ring off', sk.done && sk.s === s0 && !sk.ring && !(await sp.locator('.tutorial').isVisible()));
    await sctx.close();

    // landscape phone → rotate prompt
    const lctx = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, locale: 'en-US' });
    const lp = await lctx.newPage(); watch(lp, 'landscape');
    await lp.goto(URL); await lp.waitForTimeout(1300);
    ok('S4 landscape phone shows "rotate to portrait"', await lp.locator('[data-testid=rotate]').isVisible() && /rotate/.test((await lp.locator('[data-testid=rotate]').textContent()) || ''));
    await lctx.close();

    // 360×640: HUD pieces don't overlap, title hub fits
    const xctx = await browser.newContext({ viewport: { width: 360, height: 640 }, locale: 'ko-KR', deviceScaleFactor: 2 });
    const xp = await xctx.newPage(); watch(xp, '360');
    await xp.goto(URL); await xp.waitForTimeout(1300);
    if (await xp.locator('[data-testid=claim]').isVisible()) await xp.click('[data-testid=claim]');
    await xp.waitForTimeout(300);
    const hub = await xp.evaluate(() => {
      const ids = ['account', 'shards', 'daily', 'play', 'lab', 'leaderboard'];
      const rs = ids.map((id) => document.querySelector(`[data-testid=${id}]`).getBoundingClientRect());
      let overlap = false;
      for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i], b = rs[j];
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlap = true;
      }
      const play = rs[3];
      return { overlap, playVisible: play.bottom <= innerHeight && play.top >= 0 };
    });
    ok('S4 360×640 title hub: no overlapping controls, PLAY on screen', !hub.overlap && hub.playVisible, JSON.stringify(hub));
    await xp.click('[data-testid=play]'); await xp.waitForTimeout(400);
    if (await xp.locator('[data-testid=tut-skip]').isVisible()) await xp.click('[data-testid=tut-skip]');
    const hud = await xp.evaluate(() => {
      const r = window.__prism.renderer, o = { x: 0, y: 0 };
      const pb = document.querySelector('.pause-btn').getBoundingClientRect();
      const pts = [[26, 62], [130, 62], [350, 74], [350, 128], [500, 74]].map(([x, y]) => { r.toClient(x, y, o); return { x: o.x, y: o.y }; });
      const hit = pts.some((p) => p.x >= pb.left && p.x <= pb.right && p.y >= pb.top && p.y <= pb.bottom);
      r.toClient(700, 0, o);
      return { hit, pause: [pb.left, pb.top, pb.right, pb.bottom], boardRight: o.x, w: innerWidth };
    });
    ok('S4 360×640 HUD: level/score/best never under the pause button', !hud.hit, JSON.stringify(hud));
    await xp.screenshot({ path: `${OUT}/11-360x640.png` });
    await xctx.close();
  }

  // legal pages (served from dist/, deployed to Pages /privacy/ and /terms/)
  {
    const gctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ko-KR' });
    const gp = await gctx.newPage(); watch(gp, 'legal');
    const base = URL.replace(/\?.*$/, '');
    await gp.goto(base + 'privacy/');
    ok('S4 /privacy/ auto-selects Korean for ko devices', /개인정보 처리방침/.test((await gp.locator('article[data-lang=ko]').textContent()) || '') && await gp.locator('article[data-lang=ko]').isVisible() && !(await gp.locator('article[data-lang=en]').isVisible()));
    await gp.click('button[data-l=en]');
    ok('S4 /privacy/ English toggle + table rendered', await gp.locator('article[data-lang=en]').isVisible() && (await gp.locator('article[data-lang=en] table td').count()) >= 8);
    await gp.goto(base + 'terms/?lang=en');
    ok('S4 /terms/ renders (en via ?lang)', /Terms of Use/.test((await gp.locator('article[data-lang=en] h1').textContent()) || ''));
    await gp.goto(URL); await gp.waitForTimeout(1300);
    if (await gp.locator('[data-testid=claim]').isVisible()) await gp.click('[data-testid=claim]');
    await gp.click('.gear'); await gp.waitForTimeout(250);
    const href = await gp.locator('[data-testid=legal-privacy]').getAttribute('href');
    ok('S4 settings link to the privacy policy (ko)', href === 'https://silkmini9012-bit.github.io/prism-rush/privacy/?lang=ko', href || '');
    await gctx.close();
  }

  // ───────────── v1.3.1: blocks-broken counter + profile best ─────────────
  {
    const bctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ko-KR' });
    await bctx.addInitScript(() => { if (!sessionStorage.getItem('b')) { sessionStorage.setItem('b', '1'); localStorage.setItem('prismrush.v2', JSON.stringify({ v: 2, best: 0, plays: 1, totalDestroyed: 7 })); } });
    const bp = await bctx.newPage(); watch(bp, 'blocks');
    await bp.goto(URL); await bp.waitForTimeout(1300);
    if (await bp.locator('[data-testid=claim]').isVisible()) await bp.click('[data-testid=claim]');
    ok('v131 v2 save → v3 keeps the blocks-broken total (7)', (await bp.evaluate(() => window.__prism.progress.data.totalDestroyed)) === 7);
    let sum = 7;
    for (let run = 0; run < 3; run++) {
      await bp.click('[data-testid=play]'); await bp.waitForTimeout(300);
      for (let k = 0; k < 2; k++) {
        await bp.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 30000 });
        await drag(bp, 195, 700, 100 + k * 150, 330);
      }
      await forceGameOver(bp);
      sum += await bp.evaluate(() => window.__prism.game.destroyed);
      await bp.getByRole('button', { name: '홈' }).click(); await bp.waitForTimeout(400);
    }
    const line = (await bp.locator('.title-stats').textContent()) || '';
    ok('v131 title "부순 블록" = sum of blocks broken over 3 runs (+ migrated 7)', line.includes(`부순 블록 ${sum.toLocaleString()}`) && sum > 7, `${line} vs ${sum}`);
    const best = await bp.evaluate(() => window.__prism.progress.data.best);
    await bp.click('[data-testid=account]'); await bp.waitForTimeout(300);
    ok('v131 profile "최고점" shows the best after game over', best > 0 && ((await bp.locator('[data-testid=stat-best]').textContent()) || '').replace(/\D/g, '') === String(best));
    await bp.getByRole('button', { name: '닫기' }).last().click();
    // a run that never reaches game over (tab closed mid-run) still counts
    await bp.click('[data-testid=play]'); await bp.waitForTimeout(300);
    await bp.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 30000 });
    await drag(bp, 195, 700, 140, 330);
    await bp.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 30000 });
    const mid = await bp.evaluate(() => window.__prism.game.destroyed);
    await bp.reload(); await bp.waitForTimeout(1300);
    ok('v131 blocks broken in an unfinished run survive a reload', (await bp.evaluate(() => window.__prism.progress.data.totalDestroyed)) === sum + mid && mid > 0, `${sum}+${mid}`);
    await bctx.close();
  }

  // P0-3: desktop side panel shows run stats, not the seed (no ?debug)
  {
    const dctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
    const dp = await dctx.newPage(); watch(dp, 'desktop');
    await dp.goto(URL.replace('?debug=1', ''));
    await dp.waitForTimeout(1300);
    if (await dp.locator('[data-testid=claim]').isVisible()) await dp.click('[data-testid=claim]');
    await dp.click('[data-testid=play]');
    await dp.waitForTimeout(400);
    const side = (await dp.locator('.side-r').textContent()) || '';
    ok('P0-3 run panel shows rows/combo/balls, no seed', /Rows cleared/.test(side) && /Max combo/.test(side) && /Most balls/.test(side) && !/Seed|\d{8}-\d/.test(side), side);
    await dctx.close();
  }

  ok('console errors = 0', errors.length === 0, JSON.stringify(errors));
  await browser.close();
  console.log(failures ? `\n${failures} e2e check(s) FAILED` : '\nall e2e checks passed');
  process.exit(failures ? 1 : 0);
})();
