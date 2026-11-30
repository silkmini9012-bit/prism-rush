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
    const v2 = await p.evaluate(() => JSON.parse(localStorage.getItem('prismrush.v2') || '{}'));
    ok('v2 written with music=false preserved', v2.v === 2 && v2.settings && v2.settings.music === false);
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
