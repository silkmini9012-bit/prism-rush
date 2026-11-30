// Store assets (`npm run store`, needs `npm run preview` on :4173 and a local Playwright):
//   store/feature-1024x500.png, store/promo-180x120.png, docs/screenshots/01..10 (1080×1920).
// Game frames are captured from the real build with staged states (debug hooks), then
// composited under a headline band in an HTML template rendered by Chromium.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..');
const URL = process.env.STORE_URL || 'http://localhost:4173/?debug=1';
const RAW = path.join(ROOT, 'store', 'raw');
const SHOTS = path.join(ROOT, 'docs', 'screenshots');
fs.mkdirSync(RAW, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });
const b64 = (p) => `data:image/png;base64,${fs.readFileSync(p).toString('base64')}`;

const COPY = [
  ['01-one-finger', '한 손가락', '드래그로 조준, 놓으면 발사'],
  ['02-prism-split', '프리즘 분열', '프리즘에 닿으면 공이 둘로 갈라진다'],
  ['03-combo', '콤보', '연쇄 파괴로 최대 ×9 배율'],
  ['04-daily', '데일리', '매일 같은 보드, 전 세계와 한 판 승부'],
  ['05-lab', '랩 성장', '파편으로 영구 업그레이드'],
  ['06-leaderboard', '리더보드', '오늘 · 주간 · 전체 순위'],
  ['07-achievements', '업적', '12개의 업적과 테마 해금'],
  ['08-start', '지금 시작', '광고 없음 · 오프라인 플레이 · 무료'],
  ['09-fever', '프리즘 오버드라이브', '콤보 5로 발동 · 6초간 점수 ×2'],
  ['10-boss', '보스 코어', '10레벨마다 등장 · 부수면 큰 보너스'],
];

async function stage(page, setup) {
  await page.goto(URL);
  await page.waitForTimeout(1200);
  await page.addStyleTag({ content: '.fps{display:none!important} .toast{display:none!important}' });
  if (await page.locator('[data-testid=claim]').isVisible()) await page.click('[data-testid=claim]');
  await page.waitForTimeout(250);
  await setup(page);
}

const seedSave = (extra = {}) => ({
  v: 5, tips: ['fever', 'mirror', 'shield', 'boss'], skins: ['gold'], tutorialDone: true, tutorialRewarded: true, plays: 42, best: 48210, totalDestroyed: 3120, shards: 1240, shardsEarned: 3900,
  upgrades: { startBalls: 2, damage: 2, comboWindow: 1, specialRate: 1, shardGain: 2, revive: 0 }, labPurchases: 8,
  streak: { lastDay: Math.floor(Date.now() / 864e5), current: 6, best: 9, shieldWeek: -1 }, rewardDay: Math.floor(Date.now() / 864e5) + 1,
  records: { maxCombo: 9, maxLevel: 14, prisms: 260, bombs: 71, perfects: 5 }, achievements: [],
  daily: { records: {}, best: 31840, count: 9 }, settings: { music: false, sfx: false, haptics: 2, theme: 'neon', preview: true, quality: 'high', reduceShake: false, ballSkin: 'orb' },
  ...extra,
});

async function fillBoard(page, rows) {
  await page.evaluate((rows) => {
    const g = window.__prism.game;
    for (const b of g.grid) b.alive = false;
    rows.forEach((row, r) => row.forEach((t, c) => {
      if (t < 0) return;
      const b = g.cell(r, c); b.alive = true; b.type = t; b.hp = b.maxHp = t === 1 ? 2 + ((r * 7 + c) % 9) : 1; b.fuse = -1;
    }));
  }, rows);
}

async function drag(page, x0, y0, x1, y1, release = true) {
  await page.mouse.move(x0, y0); await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 6 });
  if (release) await page.mouse.up();
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ko-KR' });
  await ctx.addInitScript((save) => { if (!sessionStorage.getItem('s')) { sessionStorage.setItem('s', '1'); localStorage.setItem('prismrush.v5', JSON.stringify(save)); } }, seedSave());
  const page = await ctx.newPage();
  const N = 0, T = 1, B = 2, S = 3, P = 4, _ = -1;
  const midBoard = [
    [N, T, _, P, N, T, N], [T, N, N, _, S, N, T], [_, P, T, N, T, _, N], [N, _, N, B, N, N, _], [T, N, _, N, _, T, N], [_, N, T, _, N, _, _],
  ];
  const raw = {};
  const snap = async (name) => { const f = path.join(RAW, `${name}.png`); await page.screenshot({ path: f }); raw[name] = f; };

  // 1 aim
  await stage(page, async (p) => {
    await p.click('[data-testid=play]'); await p.waitForTimeout(300);
    await fillBoard(p, midBoard);
    await p.evaluate(() => { const g = window.__prism.game; g.ownedBalls = 9; g.score = 12480; g.level = 5; window.__prism.renderer.displayScore = 12480; });
    await drag(p, 195, 720, 120, 360, false); await p.waitForTimeout(300);
  });
  await snap('01-one-finger');
  await page.mouse.up();

  // 2 prism split: a row of prisms, many balls
  await stage(page, async (p) => {
    await p.click('[data-testid=play]'); await p.waitForTimeout(300);
    await fillBoard(p, [[N, T, N, T, N, T, N], [T, _, N, _, N, _, T], [_, N, _, P, _, N, _], [_, P, _, P, _, P, _], [_, _, _, P, _, _, _], [_, P, _, P, _, P, _], [_, _, _, P, _, _, _]]);
    await p.evaluate(() => { const g = window.__prism.game; g.ownedBalls = 14; g.score = 22650; g.level = 7; window.__prism.renderer.displayScore = 22650; });
    await drag(p, 195, 720, 195, 360);
    // freeze the sim the moment the volley has refracted into a fan
    await p.evaluate(() => new Promise((res) => {
      const P = window.__prism; let n = 0;
      const tick = () => { if (P.game.prismsDestroyed >= 3 || ++n > 600) { P.freeze = true; res(); } else requestAnimationFrame(tick); };
      tick();
    }));
  });
  await snap('02-prism-split');

  // 3 combo: bomb chain
  await stage(page, async (p) => {
    await p.click('[data-testid=play]'); await p.waitForTimeout(300);
    await fillBoard(p, [[T, N, T, N, T, N, T], [N, B, N, B, N, B, N], [B, N, B, N, B, N, B], [N, B, N, B, N, B, N], [_, _, _, _, _, _, _]]);
    await p.evaluate(() => { const g = window.__prism.game; g.ownedBalls = 6; g.score = 30120; g.level = 8; window.__prism.renderer.displayScore = 30120; });
    await drag(p, 195, 720, 200, 360);
    await p.evaluate(() => new Promise((res) => {
      const P = window.__prism; let n = 0;
      const tick = () => { if (P.game.combo >= 6 || ++n > 900) { P.freeze = true; res(); } else requestAnimationFrame(tick); };
      tick();
    }));
  });
  await snap('03-combo');

  // 4 daily: share card
  await stage(page, async (p) => {
    await p.click('[data-testid=daily]'); await p.waitForTimeout(300);
    await fillBoard(p, midBoard);
    await p.evaluate(() => { const g = window.__prism.game; g.score = 18760; g.level = 6; g.maxCombo = 8; for (let i = 0; i < 9; i++) g.rowsSpawned = Math.max(g.rowsSpawned, 9); });
    for (let i = 0; i < 2; i++) { await p.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 30000 }); await drag(p, 195, 720, 100 + i * 140, 360); }
    await p.waitForFunction(() => window.__prism.game.canFire(), null, { timeout: 30000 });
    await p.evaluate(() => { const g = window.__prism.game; g.score = 18760; for (let c = 0; c < 7; c++) { const b = g.cell(8, c); b.alive = true; b.type = 1; b.hp = b.maxHp = 99; } g.pressure = 1; });
    await drag(p, 195, 720, 195, 300);
    await p.waitForFunction(() => window.__prism.state === 'over', null, { timeout: 30000 });
    await p.waitForTimeout(1500);
    await p.click('[data-testid=share]'); await p.waitForTimeout(400);
  });
  await snap('04-daily');

  // 5 lab
  await stage(page, async (p) => { await p.click('[data-testid=lab]'); await p.waitForTimeout(400); });
  await snap('05-lab');

  // 6 leaderboard: a populated on-device board (sample players)
  await stage(page, async (p) => {
    await p.waitForFunction(() => window.__prism.account && window.__prism.account.session, null, { timeout: 10000 });
    await p.evaluate(() => {
      const me = window.__prism.account.session;
      const names = ['Nova', '프리즘왕', 'Kite', '별빛', 'Orbit', 'Lumen', '하늘색', 'Vex', 'Mira', 'Quark', '은하', 'Pixel'];
      const now = Date.now();
      const runs = names.map((n, i) => ({ userId: `u${i}`, nickname: n, mode: 'casual', seed: 1000 + i, score: 91200 - i * 6100 - (i % 3) * 700, level: 18 - i, maxCombo: 9, createdAt: now - i * 3.6e6, verified: true }));
      runs.push({ userId: me.userId, nickname: me.nickname, mode: 'casual', seed: 77, score: 48210, level: 14, maxCombo: 9, createdAt: now - 1e6, verified: true });
      localStorage.setItem('prismrush.cloud.runs.v1', JSON.stringify(runs));
    });
    await p.click('[data-testid=leaderboard]'); await p.click('[data-testid=lb-all]');
    await p.waitForFunction(() => document.querySelector('[data-testid=lb-body]')?.dataset.state === 'ready', null, { timeout: 8000 });
    await p.waitForTimeout(300);
  });
  await snap('06-leaderboard');

  // 7 achievements (profile)
  await stage(page, async (p) => {
    await p.evaluate(() => { const d = window.__prism.progress.data; d.records = { maxCombo: 9, maxLevel: 14, prisms: 260, bombs: 71, perfects: 5 }; d.best = 48210; d.totalDestroyed = 3120; d.streak.best = 9; d.daily.count = 9; });
    await p.click('[data-testid=account]'); await p.waitForTimeout(400);
    await p.evaluate(() => document.querySelector('[data-testid=achievements]')?.scrollIntoView({ block: 'center' }));
    await p.waitForTimeout(200);
  });
  await snap('07-achievements');

  // 8 title
  await stage(page, async (p) => { await p.waitForTimeout(1200); });
  await snap('08-start');

  // 9 PRISM OVERDRIVE: a dense board + a big angled volley; freeze while the banner is still up
  await stage(page, async (p) => {
    await p.click('[data-testid=play]'); await p.waitForTimeout(300);
    await fillBoard(p, [[N, T, N, P, N, T, N], [T, N, N, N, S, N, T], [N, P, T, N, T, N, N], [N, N, N, B, N, N, N], [T, N, N, N, N, T, N], [N, N, T, N, N, N, N]]);
    await p.evaluate(() => { const g = window.__prism.game; g.ownedBalls = 18; g.score = 64210; g.level = 9; window.__prism.renderer.displayScore = 64210; for (const b of g.grid) if (b.alive && b.type === 1) b.hp = b.maxHp = 2; });
    await drag(p, 195, 720, 120, 420);
    await p.evaluate(() => new Promise((res) => {
      const P = window.__prism; let n = 0, on = -1;
      const tick = () => {
        if (P.game.fever && on < 0) on = n;
        if ((on >= 0 && n - on >= 16) || ++n > 900) { P.freeze = true; res(); } else { if (on >= 0) n++; requestAnimationFrame(tick); }
      };
      tick();
    }));
    await p.waitForTimeout(120);
  });
  await snap('09-fever');

  // 10 BOSS CORE: LV10 boss row in play, comet skin volley hitting the core
  await stage(page, async (p) => {
    await p.evaluate(() => { window.__prism.progress.selectSkin?.('comet'); window.__prism.renderer.setSkin('comet'); });
    await p.click('[data-testid=play]'); await p.waitForTimeout(300);
    await fillBoard(p, [[_, _, _, _, _, _, _], [N, T, _, _, N, T, N], [T, N, N, P, N, _, T], [N, _, T, N, B, N, N]]);
    await p.evaluate(() => { const g = window.__prism.game; g.level = 10; g.rowsCleared = 45; g.score = 98340; window.__prism.renderer.displayScore = 98340; g.queueBoss(); g.pressure = 1; g.ownedBalls = 1; });
    await drag(p, 195, 720, 40, 640);
    await p.waitForFunction(() => window.__prism.game.bossActive && window.__prism.game.canFire(), null, { timeout: 30000 });
    await p.evaluate(() => {
      const g = window.__prism.game; g.ownedBalls = 10; g.pressure = 3;
      for (const b of g.grid) if (b.alive && b.type === 6) b.type = 0;
      for (let r = g.bossRow + 2; r < 10; r++) for (const c of [2, 3]) g.cell(r, c).alive = false; // open lane under the core
    });
    await p.waitForTimeout(400);
    await drag(p, 195, 720, 168, 380);
    await p.evaluate(() => new Promise((res) => {
      const P = window.__prism; let n = 0;
      const tick = () => { if (P.game.bossHp <= P.game.bossMaxHp - 2 || ++n > 900) { P.freeze = true; res(); } else requestAnimationFrame(tick); };
      tick();
    }));
    // staged: the core reads clearly (no hit flash), this shot is about the boss, not the fever
    await p.evaluate(() => {
      const P = window.__prism, g = P.game;
      for (const b of g.grid) b.flash = 0;
      g.fever = false; P.renderer.setFever(false); P.renderer.feverA = 0;
      document.querySelector('.fever-fx')?.classList.remove('on');
    });
    await p.waitForTimeout(400);
  });
  await snap('10-boss');
  await ctx.close();

  // ───── compose 1080×1920 ─────
  const comp = await browser.newPage({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 3 });
  for (const [name, title, sub] of COPY) {
    await comp.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
      *{margin:0;box-sizing:border-box} body{width:360px;height:640px;overflow:hidden;font-family:'Noto Sans KR',system-ui,sans-serif;
      background:radial-gradient(120% 70% at 30% 0%,#1a2a6c 0%,#0b1233 45%,#070b1e 100%);color:#eaf4ff;display:flex;flex-direction:column;align-items:center}
      .t{margin-top:30px;font-weight:900;font-size:38px;letter-spacing:.02em;background:linear-gradient(100deg,#7ff2ff,#fff 45%,#c79bff);-webkit-background-clip:text;color:transparent;filter:drop-shadow(0 0 14px rgba(80,220,255,.5))}
      .s{margin-top:6px;font-size:15px;font-weight:600;color:rgba(205,222,255,.85)}
      .ph{margin-top:22px;width:244px;height:528px;border-radius:30px;padding:6px;background:linear-gradient(160deg,rgba(64,236,255,.7),rgba(150,90,255,.6));box-shadow:0 0 40px rgba(64,236,255,.35),0 20px 50px rgba(0,0,0,.6)}
      .ph img{width:100%;height:100%;border-radius:25px;object-fit:cover;display:block}
    </style></head><body><div class="t">${title}</div><div class="s">${sub}</div><div class="ph"><img src="${b64(raw[name])}"></div></body></html>`);
    await comp.waitForTimeout(150);
    await comp.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  }

  // ───── feature graphic 1024×500 + promo 180×120 ─────
  const logo = b64(path.join(ROOT, 'store', 'src', 'logo-transparent.png'));
  const fg = await browser.newPage({ viewport: { width: 1024, height: 500 } });
  await fg.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
    *{margin:0} body{width:1024px;height:500px;overflow:hidden;font-family:system-ui,sans-serif;color:#eaf4ff;
    background:radial-gradient(70% 90% at 28% 50%,#1b2f78 0%,#0b1233 55%,#070b1e 100%);display:flex;align-items:center}
    img{width:440px;height:440px;margin-left:40px;filter:drop-shadow(0 0 30px rgba(64,236,255,.45))}
    .w{margin-left:10px} .a{font-weight:900;font-size:104px;line-height:.9;letter-spacing:.03em;background:linear-gradient(100deg,#7ff2ff,#fff 45%,#c79bff);-webkit-background-clip:text;color:transparent}
    .b{font-weight:800;font-size:46px;letter-spacing:.55em;margin-top:8px;color:#eaf4ff;opacity:.92}
    .c{margin-top:22px;font-size:24px;color:rgba(200,220,255,.8);letter-spacing:.04em}
  </style></head><body><img src="${logo}"><div class="w"><div class="a">PRISM</div><div class="b">RUSH</div><div class="c">One finger. Every angle.</div></div></body></html>`);
  await fg.waitForTimeout(150);
  await fg.screenshot({ path: path.join(ROOT, 'store', 'feature-1024x500.png') });
  const pr = await browser.newPage({ viewport: { width: 180, height: 120 } });
  await pr.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
    *{margin:0} body{width:180px;height:120px;overflow:hidden;font-family:system-ui,sans-serif;background:radial-gradient(90% 100% at 30% 40%,#1b2f78,#070b1e);display:flex;align-items:center;justify-content:center;gap:4px}
    img{width:78px;height:78px} .a{font-weight:900;font-size:22px;line-height:1;color:#eaf4ff} .b{font-weight:800;font-size:12px;letter-spacing:.4em;color:#9fe8ff;margin-top:4px}
  </style></head><body><img src="${logo}"><div><div class="a">PRISM</div><div class="b">RUSH</div></div></body></html>`);
  await pr.screenshot({ path: path.join(ROOT, 'store', 'promo-180x120.png') });
  await browser.close();
  console.log('store assets written');
})();
