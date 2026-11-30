// Headless Chromium end-to-end check (`npm run e2e`, needs a running `npm run preview` on :4173
// and a local Playwright). Real clicks/drags; debug hooks are used only to read state and to
// force a quick game over. Writes screenshots to $E2E_OUT (default: ./e2e-out).
const { chromium } = require('playwright');
const fs = require('node:fs');
const OUT = process.env.E2E_OUT || 'e2e-out';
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
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', deviceScaleFactor: 2 });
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
  ok('damage tier unaffordable? no — 250 ≤ 310', await page.locator('[data-testid=buy-damage]').isEnabled());
  ok('revive (5000) disabled', await page.locator('[data-testid=buy-revive]').isDisabled());
  await page.click('[data-testid=buy-startBalls]');
  await page.waitForTimeout(300);
  shards = await page.evaluate(() => window.__prism.progress.data.shards);
  ok('buying startBalls costs 120', shards === 190, String(shards));
  ok('lab card now shows next cost 400', /400/.test((await page.locator('[data-testid=buy-startBalls]').textContent()) || ''));
  ok('damage now unaffordable (250 > 190) → disabled', await page.locator('[data-testid=buy-damage]').isDisabled());
  await page.screenshot({ path: `${OUT}/2-lab.png` });
  await page.getByRole('button', { name: 'Close' }).last().click();

  // play with the upgrade
  await page.click('[data-testid=play]');
  await page.waitForTimeout(300);
  ok('run starts with 2 balls (startBalls Lv1)', (await page.evaluate(() => window.__prism.game.ownedBalls)) === 2);
  for (let i = 0; i < 3; i++) {
    await page.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 40000 });
    await drag(page, 195, 700, 90 + i * 100, 330);
  }
  const before = await page.evaluate(() => window.__prism.progress.data.shards);
  await forceGameOver(page);
  const earned = Number(await page.locator('.over-shards').getAttribute('data-final'));
  const after = await page.evaluate(() => window.__prism.progress.data.shards);
  const f = await page.evaluate(() => { const g = window.__prism.game; return Math.floor(g.score / 40) + g.rowsCleared * 3 + g.level * 5; });
  ok('game over grants floor(score/40)+rows*3+lv*5 shards', earned === f && earned > 0 && after >= before + earned, `earned=${earned} formula=${f} before=${before} after=${after}`);
  await page.screenshot({ path: `${OUT}/3-gameover.png` });

  // daily
  await page.getByRole('button', { name: 'Home' }).click();
  await page.waitForTimeout(300);
  await page.click('[data-testid=daily]');
  await page.waitForTimeout(300);
  const seed = await page.evaluate(() => window.__prism.game.seed);
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  ok('daily run uses UTC date seed', seed === today, seed);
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

  ok('console errors = 0', errors.length === 0, JSON.stringify(errors));
  await browser.close();
  console.log(failures ? `\n${failures} e2e check(s) FAILED` : '\nall e2e checks passed');
  process.exit(failures ? 1 : 0);
})();
