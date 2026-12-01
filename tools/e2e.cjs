// Headless Chromium end-to-end check (`npm run e2e`, needs a running `npm run preview` on :4173
// and a local Playwright). Real clicks/drags; debug hooks are used only to read state and to
// force a quick game over. Writes screenshots to $E2E_OUT (default: ./e2e-out).
const { chromium } = require('playwright');
const fs = require('node:fs');
const OUT = process.env.E2E_OUT || 'e2e-out';
const DOCS = process.env.DOCS_OUT || ''; // set to docs/ to refresh the committed screenshots
const URL = process.env.E2E_URL || 'http://localhost:4173/?debug=1';
fs.mkdirSync(OUT, { recursive: true });

// all one-time tip texts (en + ko) from the i18n source, for the narrow-screen fit check
const I18N = fs.readFileSync(require('node:path').join(__dirname, '..', 'src', 'ui', 'i18n.ts'), 'utf8');
const TIPS = [...I18N.matchAll(/^\s*tip(?:Fever|Mirror|Shield|Boss): '([^']+)'/gm)].map((m) => m[1]);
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
    const v3 = await p.evaluate(() => JSON.parse(localStorage.getItem('prismrush.v5') || '{}'));
    ok('v1 → v5 written with music=false preserved, veteran skips tutorial', v3.v === 5 && v3.settings && v3.settings.music === false && v3.tutorialDone === true);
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
  const f = await page.evaluate(() => { const g = window.__prism.game; return Math.floor(Math.sqrt(g.score) * 0.06 + g.rowsCleared * 0.3 + g.level); });
  ok('game over grants √score·0.06+rows·0.3+lv shards', earned === f && earned > 0 && after >= before + earned, `earned=${earned} formula=${f} before=${before} after=${after}`);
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
  await page.click('[data-testid=open-cosmetics]'); await page.waitForTimeout(250);
  ok('locked theme (gold) disabled', await page.locator('[data-testid=theme-gold]').isDisabled());
  await page.click('[data-testid=theme-sunset]');
  await page.waitForTimeout(200);
  ok('theme switched to sunset (streak 3 unlock)', (await page.evaluate(() => window.__prism.progress.data.settings.theme)) === 'sunset');
  await page.click('[data-testid=cos-close]'); await page.waitForTimeout(250);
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
    ok('S4 tutorial complete → +30 shards, saved', ft.r === true && ft.s === shards0 + 30 && (await fp.evaluate(() => JSON.parse(localStorage.getItem('prismrush.v5')).tutorialDone)));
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
    await fp.click('[data-testid=open-cosmetics]'); await fp.waitForTimeout(250);
    await fp.click('[data-testid=theme-cbDeut]');
    await fp.click('[data-testid=cos-close]'); await fp.waitForTimeout(250);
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

  // ───────────── stage 5: back button, auto-pause, hover aim, fever, mirror/shield, safe areas ─────────────
  async function boot(p, skipTut = true) {
    await p.goto(URL); await p.waitForTimeout(1300);
    if (await p.locator('[data-testid=claim]').isVisible()) await p.click('[data-testid=claim]');
    await p.waitForTimeout(200);
  }
  async function play(p) {
    await p.click('[data-testid=play]'); await p.waitForTimeout(350);
    if (await p.locator('[data-testid=tut-skip]').isVisible()) { await p.click('[data-testid=tut-skip]'); await p.waitForTimeout(250); }
    await p.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 20000 });
  }
  const st = (p) => p.evaluate(() => window.__prism.state);
  const popBack = async (p) => { await p.evaluate(() => history.back()); await p.waitForTimeout(300); };
  {
    const c5 = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', deviceScaleFactor: 1 });
    const p = await c5.newPage(); watch(p, 'stage5');
    await boot(p);
    ok('S5 back: hub keeps no history guard (browser back passes through)', (await p.evaluate(() => window.__prism.guard)) === false);
    await p.click('[data-testid=lab]'); await p.waitForTimeout(300);
    ok('S5 back: a hub modal pushes a guard entry', (await p.evaluate(() => window.__prism.guard)) === true);
    await popBack(p);
    ok('S5 back (popstate): Lab modal closes, still on the hub', !(await p.locator('.modal.lab').isVisible()) && (await st(p)) === 'title' && p.url().startsWith('http://localhost'));
    // native rules exercised through the same handler: arm toast, then exit inside 2 s
    await p.evaluate(() => window.__prism.backNative());
    await p.waitForTimeout(100);
    const armToast = (await p.locator('.toast').textContent()) || '';
    ok('S5 back (native rules): hub → "Press back again to exit" toast', /Press back again to exit/.test(armToast) && (await p.evaluate(() => window.__prism.exitArmed)) === 1, armToast);
    await p.evaluate(() => window.__prism.backNative());
    ok('S5 back (native rules): second press within 2 s → App.exitApp()', (await p.evaluate(() => window.__prism.exitCalls)) === 1);
    await play(p);
    ok('S5 back: in play the guard entry exists', (await p.evaluate(() => window.__prism.guard)) === true);
    await popBack(p);
    ok('S5 back (popstate): playing → pause modal', (await st(p)) === 'paused' && (await p.locator('.modal:not(.over) .card h2', { hasText: 'PAUSED' }).isVisible()));
    await p.getByRole('button', { name: 'Settings' }).click(); await p.waitForTimeout(250);
    await popBack(p);
    ok('S5 back: settings over pause → only settings closes', !(await p.locator('.modal.settings').isVisible()) && (await st(p)) === 'paused');
    await popBack(p);
    ok('S5 back: pause card → resume', (await st(p)) === 'play');
    // auto-pause (app hidden) → explicit Resume, a board tap never fires
    const turn0 = await p.evaluate(() => window.__prism.game.turn);
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await p.waitForTimeout(250);
    const note = (await p.locator('[data-testid=pause-note]').textContent()) || '';
    ok('S5 app switch: auto-pause with "tap Resume to continue" note', (await st(p)) === 'paused' && (await p.locator('[data-testid=pause-note]').isVisible()) && /Resume to continue/.test(note), note);
    await drag(p, 195, 700, 195, 300);
    ok('S5 app switch: returning + tapping the board does not fire', (await p.evaluate(() => window.__prism.game.turn)) === turn0 && (await st(p)) === 'paused');
    await p.getByRole('button', { name: 'Resume' }).click(); await p.waitForTimeout(200);
    ok('S5 app switch: Resume continues; manual pause has no note', (await st(p)) === 'play' && (await p.evaluate(() => { const n = document.querySelector('[data-testid=pause-note]'); return n.classList.contains('hidden'); })));
    // desktop hover aim (mouse, no button) — guide + aim-point ring, nothing fires
    await p.mouse.move(150, 420); await p.mouse.move(160, 400, { steps: 3 }); await p.waitForTimeout(120);
    const hov = await p.evaluate(() => ({ a: window.__prism.aim.active, h: window.__prism.aim.hover, t: window.__prism.game.turn }));
    ok('S5 hover aim: mouse hover shows the guide + aim ring without firing', hov.a && hov.h && hov.t === turn0, JSON.stringify(hov));
    await p.screenshot({ path: `${OUT}/s5-hover-aim.png` });
    // haptics preview: picking a level buzzes once (Off stays silent)
    await p.getByRole('button', { name: 'PAUSED' }).click(); await p.getByRole('button', { name: 'Settings' }).click();
    const b0 = await p.evaluate(() => window.__prism.buzzes);
    await p.click('[data-testid=haptics-1]'); await p.waitForTimeout(80);
    const b1 = await p.evaluate(() => ({ n: window.__prism.buzzes, k: window.__prism.lastBuzz }));
    await p.click('[data-testid=haptics-0]'); await p.waitForTimeout(80);
    const b2 = await p.evaluate(() => window.__prism.buzzes);
    await p.click('[data-testid=haptics-2]'); await p.waitForTimeout(80);
    const b3 = await p.evaluate(() => ({ n: window.__prism.buzzes, k: window.__prism.lastBuzz }));
    ok('S5 haptics: each level previews once (light → softened sample, off silent, strong → medium)', b1.n === b0 + 1 && b1.k === 'light' && b2 === b1.n && b3.n === b1.n + 1 && b3.k === 'medium', JSON.stringify({ b0, b1, b2, b3 }));
    await p.getByRole('button', { name: 'Close' }).last().click(); await p.getByRole('button', { name: 'Resume' }).click();
    await p.mouse.move(195, 30); // leave the board
    // PRISM OVERDRIVE: a dense board + a big volley reaches combo 5
    await p.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 20000 });
    await p.evaluate(() => {
      const g = window.__prism.game; g.ownedBalls = 30; g.pressure = 3;
      for (let r = 0; r < 9; r++) for (let c = 0; c < 7; c++) { const b = g.cell(r, c); b.alive = r >= 1 && r <= 6; b.type = 0; b.hp = b.maxHp = 1; b.fuse = -1; }
      window.__fx = { feverA: 0, maxP: 0, popups: 0 };
      const R = window.__prism.renderer; const pop = R.popup.bind(R);
      R.popup = (x, y, text, ...rest) => { if (text === 'PRISM OVERDRIVE') { window.__fx.popups++; window.__fx.banner = rest; } pop(x, y, text, ...rest); };
      const sf = R.setFever.bind(R); R.setFever = (on) => { sf(on); if (on) window.__fx.white = R.whiteFrame; };
      const chip = R.drawFeverChip.bind(R); window.__fx.chips = 0; R.drawFeverChip = (...a) => { window.__fx.chips++; chip(...a); };
      const t0 = performance.now();
      const tick = () => { window.__fx.feverA = Math.max(window.__fx.feverA, R.feverA); window.__fx.maxP = Math.max(window.__fx.maxP, R.particles.count); if (performance.now() - t0 < 20000) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    const aud0 = await p.evaluate(() => window.__prism.audio.fevers);
    await drag(p, 195, 700, 120, 420); // angled: balls spread across the rows (a straight shot just digs one shaft)
    await p.waitForFunction(() => window.__prism.game.fever, null, { timeout: 15000 }).catch(() => undefined);
    await p.waitForTimeout(250);
    await p.screenshot({ path: `${OUT}/s5-fever.png` });
    const fv = await p.evaluate(() => ({ fevers: window.__prism.game.fevers, pts: window.__prism.game.feverPoints, fa: window.__fx.feverA, pop: window.__fx.popups }));
    ok('S5 fever: combo 5 → PRISM OVERDRIVE (banner once, glow ramps in, score bonus)', fv.fevers >= 1 && fv.pop >= 1 && fv.fa > 0.9 && fv.pts > 0, JSON.stringify(fv));
    ok('S5 fever: stinger played', (await p.evaluate(() => window.__prism.audio.fevers)) > aud0);
    const vig = await p.evaluate(() => { const v = document.querySelector('[data-testid=fever-vignette]'); const r = v.getBoundingClientRect(); return { on: v.classList.contains('on'), op: +getComputedStyle(v).opacity, full: r.width === innerWidth && r.height === innerHeight }; });
    ok('S5B fever: viewport vignette element on (covers the whole viewport, not the board)', vig.on && vig.full && vig.op > 0.5, JSON.stringify(vig));
    const fx2 = await p.evaluate(() => ({ b: window.__fx.banner, w: window.__fx.white, c: window.__fx.chips }));
    ok('S5B fever: banner 0.8 s and large (≥ 60), 1-frame white flash, centre-top chip drawn', fx2.b && fx2.b[2] === 0.8 && fx2.b[1] >= 60 && fx2.w === true && fx2.c > 5, JSON.stringify(fx2));
    const tip = (await p.locator('[data-testid=tip]').textContent()) || '';
    const tipBox = await p.evaluate(() => { const r = document.querySelector('[data-testid=tip]').getBoundingClientRect(); const R = window.__prism.renderer, o = { x: 0, y: 0 }; R.toClient(0, 0, o); const top = o.y; R.toClient(0, 64, o); return { top: r.top, bottom: r.bottom, band: top, bandEnd: o.y }; });
    ok('S5B tips: in the HUD top strip (world y 0–64), never over the board or the drag area', tipBox.top >= tipBox.band - 1 && tipBox.bottom <= tipBox.bandEnd + 1, JSON.stringify(tipBox));
    ok('S5 fever: first overdrive shows the one-line tip, saved once', /OVERDRIVE/.test(tip) && (await p.evaluate(() => JSON.parse(localStorage.getItem('prismrush.v5')).tips.includes('fever'))), tip);
    await p.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 40000 });
    // v1.5.0: the clock only runs while balls hit blocks → while aiming the fever waits, paused
    const pz = await p.evaluate(async () => {
      const g = window.__prism.game, R = window.__prism.renderer; const l0 = g.feverLeft;
      let pausedChip = 0; const fr = R.ctx.fillRect.bind(R.ctx);
      R.ctx.fillRect = (x, y, w, h) => { if (w === 4 && h === 12) pausedChip++; return fr(x, y, w, h); };
      await new Promise((r) => setTimeout(r, 1200));
      R.ctx.fillRect = fr;
      return { f: g.fever, run: g.feverRunning, same: g.feverLeft === l0, pausedChip, vig: document.querySelector('[data-testid=fever-vignette]').classList.contains('on') };
    });
    ok('S5D fever: survives the volley and stays paused while aiming (no time lost, ⏸ on the chip)', pz.f && !pz.run && pz.same && pz.pausedChip > 4 && pz.vig, JSON.stringify(pz));
    // spend the rest of the clock as if balls kept hitting → it ends on its own
    await p.evaluate(() => window.__prism.game.advanceFever(99));
    await p.waitForTimeout(450);
    const after = await p.evaluate(() => ({ f: window.__prism.game.fever, a: window.__prism.renderer.feverA, maxP: window.__fx.maxP, age: window.__prism.game.feverAge }));
    ok('S5B fever: ends on its clock, visuals fade out within 0.3 s', !after.f && after.a === 0, JSON.stringify(after));
    ok('S5B fever: vignette gone after the fever', await p.evaluate(() => !document.querySelector('[data-testid=fever-vignette]').classList.contains('on') && +getComputedStyle(document.querySelector('[data-testid=fever-vignette]')).opacity < 0.05));
    ok('S5 fever: particles stay under the 600 cap', after.maxP <= 600, String(after.maxP));
    const spawn = await p.evaluate(() => { const R = window.__prism.renderer; const n = R.particles.count; R.setFever(true); const m = R.particles.count; R.setFever(false); return m - n; });
    ok('S5 fever: switching overdrive on spawns no extra particles (glow is sprite-only)', spawn === 0);
    const lowq = await p.evaluate(async () => {
      const R = window.__prism.renderer; const q = R.quality; R.quality = 0;
      let bd = 0, bo = 0; const a = R.drawFeverBackdrop.bind(R), b = R.drawFeverBorder.bind(R);
      R.drawFeverBackdrop = () => { bd++; a(); }; R.drawFeverBorder = () => { bo++; b(); };
      R.setFever(true); R.feverA = 1;
      await new Promise((r) => setTimeout(r, 250));
      R.setFever(false); R.quality = q; R.drawFeverBackdrop = a; R.drawFeverBorder = b;
      return { bd, bo };
    });
    ok('S5B fever: auto-lowered quality drops the backdrop + glow heads (viewport vignette only)', lowq.bd === 0 && lowq.bo === 0, JSON.stringify(lowq));
    // MIRROR: unbreakable, bounces the ball, one-line tip on first sight
    await p.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 20000 });
    await p.evaluate(() => {
      const g = window.__prism.game; g.ownedBalls = 1; g.pressure = 3;
      for (const b of g.grid) b.alive = false;
      const put = (r, c, t, hp) => { const b = g.cell(r, c); b.alive = true; b.type = t; b.hp = b.maxHp = hp; b.fuse = -1; };
      put(5, 3, 5, 1); put(0, 0, 0, 1);
      window.__mb = 0; const gl = window.__prism.audio.mirrorTick.bind(window.__prism.audio); window.__prism.audio.mirrorTick = () => { window.__mb++; gl(); };
    });
    await drag(p, 195, 700, 196, 300);
    await p.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 30000 });
    const mir = await p.evaluate(() => ({ bounces: window.__mb, alive: window.__prism.game.grid.some((b) => b.alive && b.type === 5), tips: window.__prism.progress.data.tips }));
    ok('S5B mirror: ball bounces off (metallic tick voice), mirror survives the hit', mir.bounces >= 1 && mir.alive, JSON.stringify(mir));
    ok('S5 mirror: first appearance → one-line tip saved', mir.tips.includes('mirror'));
    // SHIELD: the protected block keeps standing with stored damage; gold rim rendered
    await p.evaluate(() => {
      const g = window.__prism.game; g.ownedBalls = 1; g.pressure = 3;
      for (const b of g.grid) b.alive = false;
      const put = (r, c, t, hp) => { const b = g.cell(r, c); b.alive = true; b.type = t; b.hp = b.maxHp = hp; b.fuse = -1; };
      put(4, 3, 6, 2); put(5, 3, 0, 1); put(0, 0, 0, 1);
    });
    ok('S5 shield: neighbour reads as protected', await p.evaluate(() => window.__prism.game.isProtected(5, 3)));
    await drag(p, 195, 700, 196, 300);
    await p.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 30000 });
    const sh = await p.evaluate(() => { const g = window.__prism.game; const s = g.grid.find((b) => b.alive && b.type === 6); return { shield: !!s, tips: window.__prism.progress.data.tips, shieldsBroken: g.shieldsBroken }; });
    ok('S5 shield: tip shown once on first sight; shield must be broken to free the block', sh.tips.includes('shield') && (sh.shield || sh.shieldsBroken === 1), JSON.stringify(sh));
    await p.screenshot({ path: `${OUT}/s5-shield.png` });
    // HUD score: integer count-up (no fractional digit roll → no ghosting)
    const ints = await p.evaluate(async () => {
      const R = window.__prism.renderer, g = window.__prism.game; g.score += 777;
      const seen = [];
      for (let i = 0; i < 240 && R.displayScore !== g.score; i++) { seen.push(R.displayScore); await new Promise((r) => requestAnimationFrame(r)); }
      seen.push(R.displayScore);
      return { allInt: seen.every(Number.isInteger), mono: seen.every((v, i) => i === 0 || v >= seen[i - 1]), last: seen[seen.length - 1], target: g.score };
    });
    ok('S5 HUD score: integer, monotonic count-up that lands on the score', ints.allInt && ints.mono && ints.last === ints.target, JSON.stringify(ints));
    // game over → back → hub
    await forceGameOver(p);
    await popBack(p);
    ok('S5 back: game over → hub', (await st(p)) === 'title');
    const mnum = await p.locator('.missions .mission-num').allTextContents();
    ok('S5 missions: progress reads "current / goal" with its unit (e.g. LV 1 / 4)', mnum.length === 3 && mnum.every((x) => /^(LV |×)?[\d,]+ \/ (×)?[\d,]+( pts| balls| rows| blocks)?$/.test(x)), JSON.stringify(mnum));
    await c5.close();
  }

  // ───────────── stage 5B: fever clock, shield/mirror reads, hover angle, boss core, cosmetics ─────────────
  {
    const cb = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', deviceScaleFactor: 1 });
    await cb.addInitScript(() => {
      if (!sessionStorage.getItem('s5b')) {
        sessionStorage.setItem('s5b', '1');
        localStorage.setItem('prismrush.v4', JSON.stringify({ v: 4, shards: 520, plays: 4, tutorialDone: true, totalDestroyed: 120, tips: ['fever', 'mirror', 'shield'], records: { prisms: 40 } }));
      }
    });
    const p = await cb.newPage(); watch(p, 'stage5b');
    await boot(p);
    const sv = await p.evaluate(() => { const d = window.__prism.progress.data; return { v: JSON.parse(localStorage.getItem('prismrush.v5') || '{}').v, skin: d.settings.ballSkin, splits: d.records.splits, shards: d.shards }; });
    ok('S5B save: v4 → v5 in a real browser (orb skin, splits seeded from prisms)', sv.v === 5 && sv.skin === 'orb' && sv.splits === 40, JSON.stringify(sv));
    // ── cosmetics: open from the hub, preview animates, locked skins show their goal
    await p.click('[data-testid=customize]'); await p.waitForTimeout(400);
    ok('S5B cosmetics: opens from the hub (back-registered modal)', (await p.locator('.modal.cosmetics').isVisible()) && (await p.evaluate(() => document.querySelector('.modal.cosmetics').dataset.back === 'cosmetics')));
    ok('S5B cosmetics: 8 themes + 6 ball skins in 2-column grids', (await p.locator('.cos-grid').count()) === 2 && (await p.locator('[data-testid^=theme-]').count()) === 8 && (await p.locator('[data-testid^=skin-]:not([data-testid=skin-preview]):not([data-testid^=skin-buy])').count()) === 6 &&
      (await p.evaluate(() => getComputedStyle(document.querySelector('.cos-grid')).gridTemplateColumns.split(' ').length)) === 2);
    const px = await p.evaluate(async () => {
      const cv = document.querySelector('[data-testid=skin-preview]'); const g = cv.getContext('2d');
      const sample = () => { const d = g.getImageData(0, 0, cv.width, 172).data; let h = 0, lit = 0; for (let i = 0; i < d.length; i += 64) { h = (h * 31 + d[i] + d[i + 1] * 7) >>> 0; if (d[i] + d[i + 1] + d[i + 2] > 300) lit++; } return { h, lit }; };
      const a = sample(); await new Promise((r) => setTimeout(r, 300)); const b = sample(); return { moved: a.h !== b.h, lit: b.lit };
    });
    ok('S5B cosmetics: preview canvas draws a bouncing ball (pixels change frame to frame)', px.moved && px.lit > 0, JSON.stringify(px));
    ok('S5B cosmetics: COMET locked at 120/300 blocks with its goal + progress', (await p.locator('[data-testid=skin-comet]').isDisabled()) && /300/.test((await p.locator('[data-testid=skin-comet]').textContent()) || '') && /120/.test((await p.locator('[data-testid=skin-comet]').textContent()) || ''));
    ok('S5B cosmetics: STAR / SHARD / ORBIT locked; ORB in use', (await p.locator('[data-testid=skin-star]').isDisabled()) && (await p.locator('[data-testid=skin-shard]').isDisabled()) && (await p.locator('[data-testid=skin-orbit]').isDisabled()) &&
      /In use/.test((await p.locator('[data-testid=skin-orb]').textContent()) || ''));
    // reach the comet goal → unlocks → select (saved at once, renderer switches)
    await p.evaluate(() => { window.__prism.progress.data.totalDestroyed = 300; });
    await p.click('[data-testid=cos-close]'); await p.waitForTimeout(250);
    await p.click('[data-testid=customize]'); await p.waitForTimeout(300);
    await p.click('[data-testid=skin-comet]'); await p.waitForTimeout(150);
    const sel = await p.evaluate(() => ({ s: JSON.parse(localStorage.getItem('prismrush.v5')).settings.ballSkin, r: window.__prism.renderer.skin.id }));
    ok('S5B cosmetics: COMET unlocks at 300 blocks, selecting saves immediately + switches the renderer', sel.s === 'comet' && sel.r === 'comet', JSON.stringify(sel));
    await p.click('[data-testid=theme-ice]'); await p.waitForTimeout(150);
    ok('S5B cosmetics: theme selection saved immediately', (await p.evaluate(() => JSON.parse(localStorage.getItem('prismrush.v5')).settings.theme)) === 'ice');
    // GOLD: 400 shards, confirm modal; back closes the confirm first
    const sh0 = await p.evaluate(() => window.__prism.progress.data.shards); // 520 + today's chest
    ok('S5B cosmetics: GOLD shows its price and is buyable with ≥ 400 shards', /400/.test((await p.locator('[data-testid=skin-gold]').textContent()) || '') && (await p.locator('[data-testid=skin-gold]').isEnabled()));
    await p.click('[data-testid=skin-gold]'); await p.waitForTimeout(250);
    ok('S5B cosmetics: GOLD purchase asks for confirmation', await p.locator('.modal.skin-confirm').isVisible());
    await p.evaluate(() => window.__prism.back()); await p.waitForTimeout(250);
    ok('S5B back: closes only the confirm (customize stays open), nothing bought', !(await p.locator('.modal.skin-confirm').isVisible()) && (await p.locator('.modal.cosmetics').isVisible()) &&
      (await p.evaluate(() => window.__prism.progress.data.shards)) === sh0);
    await p.click('[data-testid=skin-gold]'); await p.waitForTimeout(250);
    await p.click('[data-testid=skin-buy-yes]'); await p.waitForTimeout(250);
    const gold = await p.evaluate(() => { const d = JSON.parse(localStorage.getItem('prismrush.v5')); return { shards: d.shards, skins: d.skins, skin: d.settings.ballSkin, r: window.__prism.renderer.skin.id }; });
    ok('S5B cosmetics: GOLD bought (−400 shards), owned and in use', gold.shards === sh0 - 400 && gold.skins.join() === 'gold' && gold.skin === 'gold' && gold.r === 'gold', JSON.stringify(gold));
    await p.click('[data-testid=skin-gold]'); await p.waitForTimeout(150);
    ok('S5B cosmetics: an owned GOLD never charges twice', (await p.evaluate(() => window.__prism.progress.data.shards)) === sh0 - 400 && !(await p.locator('.modal.skin-confirm').isVisible()));
    await p.click('[data-testid=skin-comet]'); await p.waitForTimeout(100);
    await p.screenshot({ path: `${OUT}/s5b-cosmetics.png` });
    await p.evaluate(() => window.__prism.back()); await p.waitForTimeout(250);
    ok('S5B back: customize closes, hub stays', !(await p.locator('.modal.cosmetics').isVisible()) && (await st(p)) === 'title');
    // restart keeps the choice
    await p.reload(); await p.waitForTimeout(1400);
    if (await p.locator('[data-testid=claim]').isVisible()) await p.click('[data-testid=claim]');
    const kept = await p.evaluate(() => ({ s: window.__prism.progress.data.settings.ballSkin, r: window.__prism.renderer.skin.id, t: window.__prism.progress.data.settings.theme }));
    ok('S5B cosmetics: skin + theme survive an app restart', kept.s === 'comet' && kept.r === 'comet' && kept.t === 'ice', JSON.stringify(kept));
    // settings → Customize entry point (themes moved out of settings)
    await p.locator('.gear').click(); await p.waitForTimeout(250);
    ok('S5B settings: theme grid replaced by a Customize button', (await p.locator('.settings [data-testid=open-cosmetics]').isVisible()) && (await p.locator('.settings .theme-grid').count()) === 0);
    await p.click('[data-testid=open-cosmetics]'); await p.waitForTimeout(250);
    await p.evaluate(() => window.__prism.back()); await p.waitForTimeout(250);
    ok('S5B back: customize over settings closes customize only', !(await p.locator('.modal.cosmetics').isVisible()) && (await p.locator('.modal.settings').isVisible()));
    await p.evaluate(() => window.__prism.back()); await p.waitForTimeout(250);

    // ── in game: skins draw, sparkle only for star/gold, shield dashes + links, hover angle
    await play(p);
    const sk = await p.evaluate(async () => {
      const R = window.__prism.renderer, g = window.__prism.game;
      const out = {};
      for (const id of ['orb', 'comet', 'star', 'shard', 'orbit', 'gold']) {
        R.setSkin(id);
        const b = g.balls[0]; Object.assign(b, { active: true, x: 300, y: 800, px: 300, py: 800, vx: 600, vy: -900, temp: false });
        const n0 = R.particles.count; R.tickSkin(g.balls, 0.5); out[id] = R.particles.count - n0;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        b.active = false;
      }
      const q = R.quality; R.quality = 0; R.setSkin('star'); const b = g.balls[0]; b.active = true; const n1 = R.particles.count; R.tickSkin(g.balls, 0.5); out.lowQ = R.particles.count - n1; b.active = false; R.quality = q;
      R.setSkin(window.__prism.progress.data.settings.ballSkin);
      return out;
    });
    ok('S5B skins: all six draw in game; sparkles only STAR / GOLD; none at low quality', sk.orb === 0 && sk.comet === 0 && sk.star > 0 && sk.gold > 0 && sk.shard === 0 && sk.orbit === 0 && sk.lowQ === 0, JSON.stringify(sk));
    await p.evaluate(() => {
      const g = window.__prism.game; g.pressure = 3; g.ownedBalls = 1;
      for (const b of g.grid) b.alive = false;
      const put = (r, c, t, hp) => { const b = g.cell(r, c); b.alive = true; b.type = t; b.hp = b.maxHp = hp; b.fuse = -1; };
      put(4, 3, 6, 2); put(4, 2, 0, 3); put(5, 3, 0, 3); put(0, 0, 0, 1); put(2, 5, 5, 1);
      const R = window.__prism.renderer; window.__d = { dash: 0, links: 0 };
      const d = R.dashedRect.bind(R); R.dashedRect = (...a) => { window.__d.dash++; d(...a); };
      const l = R.drawShieldLinks.bind(R); R.drawShieldLinks = (...a) => { window.__d.links++; l(...a); };
    });
    await p.waitForTimeout(300);
    const sd = await p.evaluate(() => window.__d);
    ok('S5B shield: protected blocks get gold dashed borders + threads from the shield', sd.dash >= 2 * 5 && sd.links > 5, JSON.stringify(sd));
    // shield hit → ripple (two rings)
    const rip = await p.evaluate(() => { const R = window.__prism.renderer; const n = R.particles.count; R.ripple(350, 600, '#ffcc54'); return R.particles.count - n; });
    ok('S5B shield: hit ripple = 2 rings', rip === 2);
    // mirror bounce = its own metallic voice + light skim
    const mt = await p.evaluate(() => { const a = window.__prism.audio, R = window.__prism.renderer; const t0 = a.mirrorTicks, n = R.particles.count; a.mirrorTick(); R.mirrorGlint(300, 500); return { tick: a.mirrorTicks - t0, fx: R.particles.count - n }; });
    ok('S5B mirror: metallic tick counted + skim particles (sparks + ray)', mt.tick === 1 && mt.fx >= 2, JSON.stringify(mt));
    // hover: guide + angle label (mouse only)
    await p.evaluate(() => { const R = window.__prism.renderer; window.__deg = ''; const ft = R.ctx.fillText.bind(R.ctx); R.ctx.fillText = (txt, ...a) => { if (/^\d+°$/.test(txt)) window.__deg = txt; return ft(txt, ...a); }; });
    await p.mouse.move(120, 500); await p.mouse.move(130, 480, { steps: 3 }); await p.waitForTimeout(150);
    const hv = await p.evaluate(() => ({ h: window.__prism.aim.hover, deg: window.__deg, dx: window.__prism.aim.dx, dy: window.__prism.aim.dy }));
    const expDeg = Math.round(Math.atan2(-hv.dy, hv.dx) * 180 / Math.PI);
    ok('S5B hover aim: dotted guide + impact ring + launch angle label', hv.h && hv.deg === `${expDeg}°`, JSON.stringify(hv));
    await p.screenshot({ path: `${OUT}/s5b-hover-angle.png` });
    await p.mouse.move(195, 30);

    // ── BOSS CORE: queued at LV10, 2×2 core, HUD bar, forced drop, break → bonus + shards + slow-mo + flash + stinger
    await p.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 20000 });
    await p.evaluate(() => {
      const g = window.__prism.game; for (const b of g.grid) b.alive = false;
      const put = (r, c, t, hp) => { const b = g.cell(r, c); b.alive = true; b.type = t; b.hp = b.maxHp = hp; b.fuse = -1; };
      put(3, 0, 0, 50); put(3, 6, 0, 50);
      g.level = 10; g.rowsCleared = 45; g.queueBoss(); g.pressure = 1;
      const R = window.__prism.renderer; window.__bb = 0; const bb = R.drawBossBar.bind(R); R.drawBossBar = (...a) => { window.__bb++; bb(...a); };
    });
    ok('S5B boss: LV10 queues the boss row (preview shows the core)', await p.evaluate(() => window.__prism.game.bossPending && window.__prism.game.nextRow[2] === 7 && window.__prism.game.nextRow[3] === 7));
    await drag(p, 195, 700, 196, 300);
    await p.waitForFunction(() => window.__prism.game.bossActive, null, { timeout: 30000 });
    await p.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 30000 });
    await p.waitForTimeout(300);
    const bs = await p.evaluate(() => { const g = window.__prism.game; return { hp: g.bossHp, max: g.bossMaxHp, row: g.bossRow, cells: g.grid.filter((b) => b.alive && b.type === 7).length, bar: window.__bb, tip: window.__prism.progress.data.tips.includes('boss') }; });
    ok('S5B boss: 2×2 CORE on the board (hp 8), HUD boss bar drawn, one-time tip', bs.cells === 4 && bs.hp === 8 && bs.max === 8 && bs.bar > 3 && bs.tip, JSON.stringify(bs));
    await p.screenshot({ path: `${OUT}/s5b-boss.png` });
    // 5C: "hp / max" right of the boss bar
    await p.evaluate(() => {
      const c = window.__prism.renderer.ctx; window.__bt = []; const ft = c.fillText.bind(c);
      c.fillText = (txt, ...a) => { if (/^\d+ \/ \d+$/.test(txt)) { window.__bt.push([performance.now(), txt]); if (window.__bt.length > 400) window.__bt.shift(); } return ft(txt, ...a); };
    });
    await p.waitForTimeout(150);
    const bn0 = await p.evaluate(() => window.__bt.length ? window.__bt[window.__bt.length - 1][1] : '');
    await p.evaluate(() => { const g = window.__prism.game; for (const b of g.grid) if (b.alive && b.type === 6) b.type = 0; g.damage(g.bossRow, 2, 3, 300, 400); });
    await p.waitForTimeout(150);
    const bn1 = await p.evaluate(() => window.__bt[window.__bt.length - 1][1]);
    ok('S5C boss bar: remaining / max shown right of the bar ("8 / 8" → "5 / 8")', bn0 === '8 / 8' && bn1 === '5 / 8', JSON.stringify([bn0, bn1]));
    const row0 = bs.row;
    await p.evaluate(() => { const g = window.__prism.game; g.pressure = 3; g.ownedBalls = 1; });
    await drag(p, 195, 700, 40, 640);
    await p.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 30000 });
    ok('S5B boss: a live core forces the board down every turn', (await p.evaluate(() => window.__prism.game.bossRow)) === row0 + 1);
    const br = await p.evaluate(async () => {
      const g = window.__prism.game, a = window.__prism.audio, R = window.__prism.renderer;
      const s0 = g.score, d0 = a.bossDowns; let flash = 0, rings = 0;
      const fl = R.flash.bind(R); R.flash = (v) => { flash = Math.max(flash, v); fl(v); };
      const pw = R.prismWave.bind(R); R.prismWave = (...x) => { rings++; pw(...x); };
      for (const b of g.grid) if (b.alive && b.type === 6) b.type = 0; // random LV10 rows may hold a shield guarding the core
      g.phase = 1; g.damage(g.bossRow, 2, 99, 300, 400);
      const bonus = g.score - s0;
      await new Promise((r) => setTimeout(r, 200));
      return { active: g.bossActive, downed: g.bossesDowned, shards: g.bossShards, bonus, lv: g.level, stinger: a.bossDowns - d0, flash, rings };
    });
    const bnBreak = await p.evaluate(() => window.__bt.filter((x) => x[1] === '0 / 5' || x[1] === '0 / 8').length);
    await p.waitForTimeout(1300);
    const bnAfter = await p.evaluate(() => { const t = performance.now(); return window.__bt.filter((x) => t - x[0] < 400).length; });
    ok('S5C boss bar: holds "0 / 8" at the break, then disappears', bnBreak > 2 && bnAfter === 0 && (await p.evaluate(() => window.__bt.some((x) => x[1] === '0 / 8'))), JSON.stringify({ bnBreak, bnAfter }));
    ok('S5B boss: core break → +500×LV, +15 shards, prism wave, full flash, stinger', !br.active && br.downed === 1 && br.shards === 15 && br.bonus >= 500 * br.lv && br.rings === 1 && br.flash >= 1 && br.stinger === 1, JSON.stringify(br));
    await forceGameOver(p);
    const fin = await p.evaluate(() => ({ shown: Number(document.querySelector('.over-shards').dataset.final), boss: window.__prism.game.bossShards }));
    ok('S5B boss: core shards booked on the run result', fin.boss === 15 && fin.shown >= 15, JSON.stringify(fin));
    await cb.close();
  }

  // ───────────── v1.5.0: combo past 9, level-up fanfare, Lab payoff, shard breakdown, shield relay ─────────────
  {
    const dc = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US' });
    await dc.addInitScript(() => {
      if (!sessionStorage.getItem('d')) {
        sessionStorage.setItem('d', '1');
        localStorage.setItem('prismrush.v5', JSON.stringify({ v: 5, plays: 3, tutorialDone: true, shards: 600, tips: ['fever', 'mirror', 'shield', 'boss', 'aim'], upgrades: { damage: 2, startBalls: 1 }, labPurchases: 3 }));
      }
    });
    const p = await dc.newPage(); watch(p, 'v150');
    await boot(p);
    // Lab: a purchase is a level-up (ribbon Lv a → b, rank bar, fanfare)
    await p.click('[data-testid=lab]'); await p.waitForTimeout(300);
    ok('S5D lab: rank shown (levels bought / all)', /Lab rank 3 \/ 18/.test((await p.locator('[data-testid=lab-rank]').textContent()) || ''));
    const lu0 = await p.evaluate(() => window.__prism.audio.levelUps);
    await p.click('[data-testid=buy-comboWindow]'); await p.waitForTimeout(200);
    const rib = (await p.locator('[data-testid=up-ribbon]').textContent()) || '';
    ok('S5D lab: purchase → "LEVEL UP! Lv0 → Lv1" ribbon on that card + fanfare + rank 4 / 18', /LEVEL UP! Lv0 → Lv1/.test(rib) && (await p.evaluate(() => window.__prism.audio.levelUps)) === lu0 + 1 &&
      /Lab rank 4 \/ 18/.test((await p.locator('[data-testid=lab-rank]').textContent()) || ''), rib);
    await p.screenshot({ path: `${OUT}/s5d-lab-levelup.png` });
    await p.evaluate(() => window.__prism.back()); await p.waitForTimeout(250);
    // run start: the Lab loadout is shown
    await p.evaluate(() => { window.__toasts = []; const el = document.querySelector('.toast'); new MutationObserver(() => window.__toasts.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true }); });
    await play(p);
    const lo = await p.evaluate(() => window.__toasts.join(' | '));
    ok('S5D run start: Lab loadout line (balls, overcharge, combo window)', /LAB 4/.test(lo) && /● ×2/.test(lo) && /⚡ Lv2/.test(lo) && /⏱ \+0\.08s/.test(lo), lo);
    ok('S5D HUD: live run shards counter', /^◆ \d+$/.test(await p.evaluate(() => window.__prism.hud.runShards)));
    // level-up fanfare: LV2 brings OVERCHARGE 1 online, LV3 announces tough blocks
    await p.evaluate(() => {
      const P = window.__prism, R = P.renderer; window.__lv = { pops: [], sweep: 0 };
      const pop = R.popup.bind(R); R.popup = (x, y, text, col, size, ...rest) => { window.__lv.pops.push([text, size]); pop(x, y, text, col, size, ...rest); };
      const fx = R.levelUpFx.bind(R); R.levelUpFx = () => { window.__lv.sweep++; fx(); };
      const g = P.game; for (const b of g.grid) b.alive = false;
      const put = (r, c) => { const b = g.cell(r, c); b.alive = true; b.type = 0; b.hp = b.maxHp = 1; b.fuse = -1; };
      put(8, 6); put(2, 2); g.rowsCleared = 4; g.phase = 1; g.destroy(8, 6);
    });
    await p.waitForTimeout(500);
    const lv2 = await p.evaluate(() => ({ lv: window.__prism.game.level, pops: window.__lv.pops, sweep: window.__lv.sweep, pw: window.__prism.renderer.ballPower, lu: window.__prism.audio.levelUps, pulse: window.__prism.renderer.shardPulse }));
    ok('S5D level up: banner (big), board sweep, fanfare, OVERCHARGE 1 online subtitle, ball power up', lv2.lv === 2 && lv2.sweep === 1 && lv2.pops.some((x) => x[0] === 'LEVEL 2' && x[1] >= 76) &&
      lv2.pops.some((x) => /OVERCHARGE 1 online/.test(x[0])) && lv2.pw === 1 && lv2.lu >= lu0 + 2, JSON.stringify(lv2));
    await p.screenshot({ path: `${OUT}/s5d-levelup.png` });
    await p.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 20000 });
    await p.evaluate(() => { const g = window.__prism.game; for (const b of g.grid) b.alive = false; const b = g.cell(8, 6); b.alive = true; b.type = 0; b.hp = b.maxHp = 1; g.cell(2, 2).alive = true; g.cell(2, 2).hp = 9; g.rowsCleared = 9; g.phase = 1; g.destroy(8, 6); });
    await p.waitForTimeout(400);
    ok('S5D level up: LV3 subtitle says what is new (tough blocks)', await p.evaluate(() => window.__lv.pops.some((x) => /TOUGH blocks join/.test(x[0]))));
    // combo past 9: 15 in a row → COMBO ×10 / ×15 milestones with the point multiplier
    await p.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 20000 });
    await p.evaluate(() => {
      const g = window.__prism.game; for (const b of g.grid) b.alive = false;
      for (let i = 0; i < 21; i++) { const b = g.cell(1 + Math.floor(i / 7), i % 7); b.alive = true; b.type = 0; b.hp = b.maxHp = 1; b.fuse = -1; }
      const b = g.cell(7, 0); b.alive = true; b.type = 0; b.hp = b.maxHp = 99;
      g.phase = 1; g.comboTimer = 0;
      for (let i = 0; i < 15; i++) g.destroy(1 + Math.floor(i / 7), i % 7);
    });
    await p.waitForTimeout(400);
    const cb = await p.evaluate(() => ({ max: window.__prism.game.maxCombo, pops: window.__lv.pops.map((x) => x[0]).filter((x) => /COMBO|points/.test(x)) }));
    ok('S5D combo: climbs past 9 with milestones at 10 / 15 (+ "×9 / ×12 points")', cb.max === 15 && cb.pops.includes('COMBO ×10') && cb.pops.includes('COMBO ×15') && cb.pops.includes('×12 points'), JSON.stringify(cb));
    // shield relay visual
    await p.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 20000 });
    const rl = await p.evaluate(async () => {
      const P = window.__prism, g = P.game, R = P.renderer; for (const b of g.grid) b.alive = false;
      const put = (r, c, t, hp) => { const b = g.cell(r, c); b.alive = true; b.type = t; b.hp = b.maxHp = hp; b.fuse = -1; };
      put(6, 6, 6, 2); put(5, 6, 1, 1); put(6, 5, 1, 1); put(7, 6, 1, 1); put(5, 5, 1, 1); put(7, 5, 1, 1); put(0, 0, 0, 50);
      let n = 0; const f = R.shieldRelayFx.bind(R); R.shieldRelayFx = (...a) => { n++; f(...a); };
      g.phase = 1; g.damage(5, 6, 1, 0, 0); g.damage(5, 6, 1, 0, 0); g.damage(5, 6, 1, 0, 0);
      await new Promise((r) => setTimeout(r, 300));
      return { n, shield: g.cell(6, 6).alive, freed: [[5, 6], [6, 5], [7, 6]].every(([r, c]) => !g.cell(r, c).alive) };
    });
    ok('S5D shield fortress: 0-hp hits relay to the walled-in shield (gold beam), it breaks and frees the ring', rl.n === 2 && !rl.shield && rl.freed, JSON.stringify(rl));
    // game over: shard breakdown adds up to the total
    await forceGameOver(p);
    await p.waitForTimeout(1200);
    const br = await p.evaluate(() => {
      const rows = [...document.querySelectorAll('[data-testid=shard-breakdown] .sb-row')].map((r) => [r.children[0].textContent, Number(r.children[1].textContent.replace(/[^\d]/g, ''))]);
      return { rows, sum: rows.reduce((n, r) => n + r[1], 0), total: Number(document.querySelector('.over-shards').dataset.final) };
    });
    ok('S5D game over: shard breakdown (score / rows / level …) adds up to the shards earned', br.rows.length >= 3 && br.sum === br.total && /Score/.test(br.rows[0][0]), JSON.stringify(br));
    await p.screenshot({ path: `${OUT}/s5d-breakdown.png` });
    await dc.close();
  }
  // 5C: the aim hint retires after the first 3 turns ever (saved once)
  {
    const hc = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US' });
    await hc.addInitScript(() => { if (!sessionStorage.getItem('h')) { sessionStorage.setItem('h', '1'); localStorage.setItem('prismrush.v5', JSON.stringify({ v: 5, plays: 2, tutorialDone: true })); } });
    const p = await hc.newPage(); watch(p, 'aimhint');
    await boot(p); await play(p);
    const seen = [];
    for (let i = 0; i < 3; i++) {
      seen.push(await p.evaluate(() => window.__prism.hud.hint));
      await p.evaluate(() => { const g = window.__prism.game; for (const b of g.grid) b.alive = false; g.cell(4, 3).alive = true; g.cell(4, 3).hp = 99; g.pressure = 3; });
      await drag(p, 195, 700, 196, 300);
      await p.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 30000 });
    }
    const after = await p.evaluate(() => ({ h: window.__prism.hud.hint, saved: JSON.parse(localStorage.getItem('prismrush.v5')).tips.includes('aim'), turn: window.__prism.game.turn }));
    ok('S5C aim hint: shown through the first 3 turns, then hidden and saved once', seen.every((x) => /Drag to aim/.test(x)) && after.h === '' && after.saved && after.turn === 3, JSON.stringify({ seen, after }));
    await forceGameOver(p);
    await p.click('[data-testid=retry]'); await p.waitForTimeout(400);
    ok('S5C aim hint: stays hidden on later runs', (await p.evaluate(() => window.__prism.hud.hint)) === '');
    await hc.close();
  }
  // touch never hovers
  {
    const tc = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'en-US' });
    const p = await tc.newPage(); watch(p, 'touch');
    await boot(p); await play(p);
    await p.evaluate(() => { window.__hov = false; const a = window.__prism.aim; const iv = setInterval(() => { if (a.hover) window.__hov = true; }, 5); setTimeout(() => clearInterval(iv), 3000); });
    await p.touchscreen.tap(195, 500);
    await p.waitForTimeout(200);
    ok('S5 hover aim: touch input never enters hover mode', (await p.evaluate(() => window.__hov)) === false);
    await tc.close();
  }
  // safe areas: 4 viewports (incl. a 44 px cutout + 24 px gesture bar) — HUD, pause, launcher, modal buttons clear
  for (const vp of [{ w: 360, h: 640 }, { w: 390, h: 844 }, { w: 412, h: 915 }, { w: 390, h: 844, sat: 44, sab: 24 }]) {
    const tag = `${vp.w}×${vp.h}${vp.sat ? ` cutout ${vp.sat}/${vp.sab}` : ''}`;
    const sc = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, locale: 'en-US', deviceScaleFactor: 2 });
    // returning player (tutorial done) → the aim hint is on screen for the 5C placement check
    await sc.addInitScript(() => { if (!sessionStorage.getItem('sa')) { sessionStorage.setItem('sa', '1'); localStorage.setItem('prismrush.v5', JSON.stringify({ v: 5, plays: 1, tutorialDone: true })); } });
    const p = await sc.newPage(); watch(p, `safe ${tag}`);
    await boot(p);
    if (vp.sat) {
      await p.addStyleTag({ content: `:root{--sat:${vp.sat}px !important;--sab:${vp.sab}px !important}` });
      await p.evaluate(() => window.dispatchEvent(new Event('resize'))); await p.waitForTimeout(150);
    }
    await play(p);
    // 5C: aim hint in the launcher strip, never over the board — even with the board filled to the danger line
    const H = await p.evaluate(async () => {
      const P = window.__prism, g = P.game, R = P.renderer;
      for (let r = 0; r < 9; r++) for (let c = 0; c < 7; c++) { const b = g.cell(r, c); b.alive = true; b.type = 0; b.hp = b.maxHp = 9; b.fuse = -1; }
      let hit = null; const c2 = R.ctx; const ft = c2.fillText.bind(c2);
      c2.fillText = (txt, x, y, ...a) => { if (txt === P.hud.hint) { const m = c2.getTransform(); hit = { dev: m.d * y + m.f, sc: m.d }; } return ft(txt, x, y, ...a); };
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      c2.fillText = ft;
      const o = { x: 0, y: 0 }; R.toClient(0, 178 + 9 * 100, o); const boardBottom = o.y; R.toClient(0, 1212, o);
      return { hint: P.hud.hint, top: hit && (hit.dev - 14 * hit.sc) / R.dpr, bottom: hit && (hit.dev + 14 * hit.sc) / R.dpr, boardBottom, floor: o.y };
    });
    ok(`S5C safe area ${tag}: aim hint drawn below the board (launcher strip) on a full board`, !!H.hint && H.top !== null && H.top > H.boardBottom && H.bottom < H.floor, JSON.stringify(H));
    await p.evaluate(() => { const g = window.__prism.game; for (const b of g.grid) b.alive = false; g.cell(2, 3).alive = true; });
    const L = await p.evaluate(({ sat, sab }) => {
      const R = window.__prism.renderer, o = { x: 0, y: 0 };
      const at = (x, y) => { R.toClient(x, y, o); return { x: o.x, y: o.y }; };
      const score = at(350, 40), lv = at(26, 40), launcherBottom = at(350, 1276).y, boardBottom = at(700, 1300).y;
      const pb = document.querySelector('.pause-btn').getBoundingClientRect();
      return { scoreTop: score.y, lvTop: lv.y, pbTop: pb.top, pbRight: pb.right, pbLeft: pb.left, pbBottom: pb.bottom, launcherBottom, boardBottom, H: innerHeight, W: innerWidth, sat, sab, scoreRight: at(470, 74).x, scoreY: at(350, 74).y };
    }, { sat: vp.sat || 0, sab: vp.sab || 0 });
    ok(`S5 safe area ${tag}: HUD score/LV below the top inset`, L.scoreTop >= L.sat && L.lvTop >= L.sat, JSON.stringify(L));
    ok(`S5 safe area ${tag}: pause button inside the safe area, clear of the score`, L.pbTop >= L.sat && L.pbRight <= L.W && !(L.pbLeft < L.scoreRight && L.pbBottom > L.scoreY - 30), JSON.stringify(L));
    ok(`S5 safe area ${tag}: launcher + ball count keep a margin above the bottom inset`, L.launcherBottom <= L.H - L.sab - 4, JSON.stringify(L));
    // notice stays inside the HUD band (never over the board's top wall)
    await p.evaluate(() => window.__prism.notice('Graphics lowered automatically for smoother play'));
    await p.waitForTimeout(250);
    const N = await p.evaluate(() => {
      const n = document.querySelector('[data-testid=notice]').getBoundingClientRect(); const R = window.__prism.renderer, a = { x: 0, y: 0 }, b = { x: 0, y: 0 };
      R.toClient(0, 100, a); R.toClient(0, 170, b);
      return { top: n.top, bottom: n.bottom, bandTop: a.y, wall: b.y };
    });
    ok(`S5 safe area ${tag}: quality notice fully inside the HUD band above the board`, N.bottom <= N.wall + 0.5 && N.top >= N.bandTop - 0.5, JSON.stringify(N));
    // 5C: every real tip (en + ko) shows in full — ≤ 2 lines inside the 64-unit HUD strip, no ellipsis
    const T = await p.evaluate(async (texts) => {
      const out = [];
      for (const txt of texts) {
        window.__prism.tip(txt);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const e = document.querySelector('[data-testid=tip]'), n = e.getBoundingClientRect(); const R = window.__prism.renderer, a = { x: 0, y: 0 }, b = { x: 0, y: 0 }, c = { x: 0, y: 0 };
        R.toClient(0, 0, a); R.toClient(0, 64, b); R.toClient(0, 178, c);
        const lh = parseFloat(getComputedStyle(e).lineHeight);
        out.push({ txt: txt.slice(0, 14), top: n.top, bottom: n.bottom, band: a.y, bandEnd: b.y, board: c.y, full: e.scrollHeight <= e.clientHeight + 1, lines: Math.round((e.clientHeight - 2) / lh), sm: e.classList.contains('tip-sm') });
      }
      return out;
    }, TIPS);
    const badT = T.filter((x) => !(x.top >= x.band - 0.5 && x.bottom <= x.bandEnd + 0.5 && x.bottom < x.board && x.full && x.lines <= 2));
    ok(`S5C safe area ${tag}: all ${T.length} gimmick tips (en+ko) show in full, ≤ 2 lines, inside the HUD strip`, badT.length === 0, JSON.stringify(badT.length ? badT : T.filter((x) => x.sm).length));
    if (vp.w === 360) await p.screenshot({ path: `${OUT}/s5c-tip-360.png` });
    await p.getByRole('button', { name: 'PAUSED' }).click(); await p.waitForTimeout(250);
    const M = await p.evaluate(() => { const bs = [...document.querySelectorAll('.modal:not(.hidden) .card .btn')].map((b) => b.getBoundingClientRect()); return { bottom: Math.max(...bs.map((r) => r.bottom)), top: Math.min(...bs.map((r) => r.top)), H: innerHeight }; });
    ok(`S5 safe area ${tag}: pause modal buttons clear of both insets`, M.bottom <= M.H - (vp.sab || 0) && M.top >= (vp.sat || 0), JSON.stringify(M));
    if (vp.sat) await p.screenshot({ path: `${OUT}/s5-safe-cutout.png` });
    await sc.close();
  }

  ok('console errors = 0', errors.length === 0, JSON.stringify(errors));
  await browser.close();
  console.log(failures ? `\n${failures} e2e check(s) FAILED` : '\nall e2e checks passed');
  process.exit(failures ? 1 : 0);
})();
