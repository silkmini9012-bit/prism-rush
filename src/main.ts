import './style.css';
import { comboMult, Game } from './core/game';
import { assistAim } from './core/aim';
import { BOSS_SHARDS, CELL, BOARD_Y, COLS, FLOOR_Y, LAUNCH_X, LAUNCH_Y, PHYS_DT, WORLD_W, COMBO_MAX, WORLD_H, MIRROR_LEVEL, SHIELD_LEVEL, BOSS_EVERY } from './core/constants';
import { formatCountdown } from './core/daily';
import { COMBO_WINDOW_STEP, overchargeTiers, SHARD_GAIN_STEP, shardBreakdown, shardsForRun, SPECIAL_RATE_STEP, totalPurchases, UPGRADES } from './core/meta';
import type { UpgradeId } from './core/meta';
import { BlockType, Ev } from './core/types';
import { Renderer, AimState, HudInfo, Mode, POPUP_COMBO, POPUP_BANNER, POPUP_SUB } from './render/renderer';
import { LIVE, TYPE_CSS } from './render/palette';
import { themeById } from './render/themes';
import { Audio } from './audio/audio';
import { MissionView, missionText, Screens, TitleView } from './ui/screens';
import { lang, StrKey, t } from './ui/i18n';
import type { Settings } from './ui/storage';
import { storageOk } from './ui/storage';
import { Progress, RunMode } from './ui/progress';
import * as platform from './platform/platform';
import { buzz, exitApp, hideNativeSplash, initPlatform, isNative, onAppState, onBackButton, previewHaptics, setHaptics, shareText } from './platform/platform';
import { comboBuzz } from './core/haptics';
import { comboSemis } from './audio/scale';
import { BackStack, BackState } from './ui/backStack';
import { takeTip, TipId } from './core/save';
import { topModal } from './ui/screens';
import { createBackend } from './platform/backend';
import { QualityGovernor } from './core/quality';
import { WELCOME_SEED } from './core/generator';
import { Account, SubmitStatus } from './ui/account';
import { AccountScreens } from './ui/accountScreens';

declare const __APP_VERSION__: string;

type State = 'boot' | 'title' | 'play' | 'paused' | 'revive' | 'dying' | 'over';

const MAX_FRAME_DT = 0.033;
const SLOWMO_TIME = 0.25;
const SLOWMO_SCALE = 0.35;
const HITSTOP_MIN = 0.035;
const HITSTOP_MAX = 0.09;
const HITSTOP_COOLDOWN = 0.12; // real seconds between hitstops so big volleys don't stutter
const DYING_TIME = 1.15;
const debug = new URLSearchParams(location.search).get('debug') === '1';

document.documentElement.lang = lang;

const canvas = document.getElementById('game') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui') as HTMLElement;
const insetProbe = document.getElementById('safe') as HTMLElement;

const progress = new Progress();
const data = progress.data;
const game = new Game();
const renderer = new Renderer(canvas);
const audio = new Audio();
audio.setMusic(data.settings.music);
audio.setSfx(data.settings.sfx);
setHaptics(data.settings.haptics);
renderer.setTheme(themeById(data.settings.theme));
renderer.setSkin(data.settings.ballSkin);
const quality = new QualityGovernor();
function applyVisualSettings(): void {
  quality.setMode(data.settings.quality);
  renderer.quality = quality.level;
  renderer.shakeScale = data.settings.reduceShake ? 0.25 : 1;
  renderer.showPreview = data.settings.preview;
}
applyVisualSettings();

/** destroy pitch per block colour (semitones): normal 0, tough −3, bomb −7, split +5, prism +9, mirror +12, shield −5, core −12 */
const DESTROY_SEMIS = [0, -3, -7, 5, 9, 12, -5, -12];
const PERFECT_SLOWMO = 0.06;
/** BOSS CORE break: 120 ms slow-mo */
const BOSS_SLOWMO = 0.12;

// ───── FTUE tutorial state ─────
let tutStep = 0; // 0 = off, 1 aim, 2 release, 3 hit the prism
let tutAimT = 0;
let tut3Shown = 0;
let tutFinishing = false;
const TUT3_MIN_MS = 1500;
/** debug-only (?debug=1): freeze sim + particles for store screenshots */
let frozen = false;

let state: State = 'boot';
let mode: RunMode = 'normal';
let acc = 0;
let last = performance.now();
let hitstop = 0;
let hitstopCool = 0;
let slowmo = 0;
let dyingT = 0;
let pointerId = -1;
let lastCard = '';
let sidesDirty = true;
let countdownT = 0;
let pendingBest = false;
const aim: AimState = { active: false, dx: 0, dy: -1, hover: false };
const tmp = { x: 0, y: 0 };
const hud: HudInfo = {
  dropLabels: [0, 1, 2, 3].map((n) => n <= 1 ? t('dropNext') : t('dropIn', { n })), best: data.best, levelLabel: t('level'), bestLabel: t('best'), hint: '',
  feverLabel: t('fever'), feverChip: [`${t('feverBanner')} ×2`, `${t('feverBanner')} ×3`], coreLabel: t('coreLabel'), runShards: '',
};

/** v1.5.0 live shards this run (HUD): formatted only when the value changes (turn end / level / boss) */
let runShardVal = -1;
function updateRunShards(pulse = true): void {
  const n = shardsForRun(game.score, game.rowsCleared, game.level, mode === 'normal' ? data.upgrades.shardGain : 0) + game.bossShards;
  if (n === runShardVal) return;
  if (pulse && n > runShardVal && runShardVal >= 0) renderer.shardPulse = 1;
  runShardVal = n;
  hud.runShards = `◆ ${n}`;
}

/** OVERCHARGE tiers live right now (Lab damage level × reached game-level thresholds) */
function powerNow(): number {
  return mode === 'normal' ? overchargeTiers(data.upgrades.damage, game.level) : 0;
}

let account: Account | null = null;
let accountUi: AccountScreens | null = null;

const screens: Screens = new Screens(uiRoot, {
  onPlay: () => startRun('normal'),
  onDaily: () => startRun(progress.dailyMode()),
  onPause: () => setPaused(true),
  onResume: () => setPaused(false),
  onRestart: () => { abandonRun(); startRun(mode === 'daily' ? 'practice' : mode); },
  onHome: () => { abandonRun(); goTitle(); },
  onShare: () => void doShare(),
  onSettingsChange: (s: Settings) => applySettings(s),
  onClick: () => audio.click(),
  onBuy: (id, ev) => buyUpgrade(id, ev),
  onClaimChest: (ev) => claimChest(ev),
  onRevive: (yes) => answerRevive(yes),
  onSkipTutorial: (): void => endTutorial(false),
  onOpenLab: (): void => screens.openLab(() => ({ shards: data.shards, levels: data.upgrades })),
  onOpenAccount: (): void => accountUi?.open(),
  onOpenLeaderboard: (): void => accountUi?.openLeaderboard('daily'),
  skinView: () => ({ current: data.settings.ballSkin, unlocked: progress.unlockedSkins(), stats: progress.skinStats(), shards: data.shards }),
  onSelectSkin: (id) => {
    if (!progress.selectSkin(id)) return;
    renderer.setSkin(id);
    account?.schedulePush();
  },
  onBuySkin: (id, ev) => {
    if (!progress.buySkin(id)) return;
    renderer.setSkin(id);
    audio.levelUp();
    buzz('success');
    renderer.burstAtClient(ev.clientX, ev.clientY, BlockType.Shield);
    screens.toast(t('skinBought'), 2200);
    screens.renderCosmetics();
    if (state === 'title') screens.renderTitle(titleView());
    account?.schedulePush();
  },
}, () => data.settings, () => ({
  current: data.settings.theme,
  unlocked: progress.unlockedThemes(),
  stats: progress.unlockStats() as unknown as Record<string, number>,
}), __APP_VERSION__);

// ───────────────────────────── layout ─────────────────────────────

function readInsets(): void {
  const cs = getComputedStyle(insetProbe);
  renderer.setInsets(parseFloat(cs.paddingTop) || 0, parseFloat(cs.paddingRight) || 0,
    parseFloat(cs.paddingBottom) || 0, parseFloat(cs.paddingLeft) || 0);
  // expose the board rect so desktop side panels can sit in the margins
  const root = document.documentElement.style;
  root.setProperty('--board-w', `${(WORLD_W * renderer.scale) / renderer.dpr}px`);
  root.setProperty('--board-h', `${(WORLD_H * renderer.scale) / renderer.dpr}px`);
  renderer.toClient(0, 0, tmp);
  root.setProperty('--board-left', `${tmp.x}px`);
  root.setProperty('--board-top', `${tmp.y}px`);
}
window.addEventListener('resize', readInsets);
readInsets();

// ───────────────────────────── meta glue ─────────────────────────────

function missionViews(live: boolean): MissionView[] {
  return progress.missions.map((m, i) => ({
    mission: m,
    progress: progress.missionProgress(i, live ? game : null),
    done: data.missions.done[i] ?? false,
  }));
}

function titleView(): TitleView {
  const rec = progress.todayRecord();
  return {
    shards: data.shards,
    streak: data.streak.current,
    shield: progress.shieldReady,
    best: data.best,
    plays: data.plays,
    destroyed: data.totalDestroyed,
    dailyKey: progress.todayKey,
    dailyRecord: rec ? rec.score : null,
    dailyBest: data.daily.best,
    countdown: formatCountdown(progress.countdownMs),
    missions: missionViews(false),
    newBest: pendingBest,
    account: {
      nickname: account?.session?.nickname ?? null,
      guest: account?.session?.guest ?? false,
      local: (account?.mode ?? 'local') === 'local',
    },
  };
}

/** P0-3: player-facing run stats only; the seed is developer info (shown with ?debug=1). */
function runLines(): string[] {
  const key = progress.todayKey;
  const lines = [
    mode === 'normal' ? `${t('play')}` : mode === 'daily' ? t('dailyRun', { key }) : t('practiceRun', { key }),
    t('statRows', { n: game.rowsCleared }),
    t('statCombo', { n: game.maxCombo }),
    t('statBalls', { n: Math.max(game.maxOwnedBalls, game.ownedBalls) }),
  ];
  if (mode === 'practice') lines.push(t('practiceNote'));
  if (debug) lines.push(`${t('seed')} ${game.seed}`);
  return lines;
}

function buyUpgrade(id: UpgradeId, ev: MouseEvent): void {
  if (!progress.buy(id)) return;
  screens.bought = id;
  // v1.5.0: a purchase is a level-up — fanfare (key rises with the Lab rank), flash, bigger burst
  audio.levelUpBig(totalPurchases(data.upgrades));
  buzz('success');
  renderer.flash(0.35);
  renderer.burstAtClient(ev.clientX, ev.clientY, BlockType.Prism);
  renderer.burstAtClient(ev.clientX, ev.clientY, BlockType.Split);
  renderer.burstAtClient(ev.clientX, ev.clientY, BlockType.Shield);
  screens.renderLab();
  screens.renderTitle(titleView());
  account?.schedulePush();
}

function claimChest(ev: MouseEvent): void {
  const n = progress.claimChest();
  screens.hideChest();
  if (n > 0) {
    audio.levelUp();
    buzz('success');
    renderer.burstAtClient(ev.clientX, ev.clientY, BlockType.Split);
    screens.toast(t('earned', { n }));
  }
  screens.renderTitle(titleView());
  account?.schedulePush();
}

function checkMissionsLive(): void {
  const done = progress.checkMissions(game);
  if (done.length === 0) return;
  for (const i of done) {
    const m = progress.missions[i]!;
    screens.toast(`${t('missionDone', { n: m.reward })} — ${missionText(m)}`, 2400);
    renderer.popup(WORLD_W / 2, 620, `✓ ${t('missions')} +${m.reward}`, LIVE.accent, 40, 1.4, true, POPUP_BANNER);
  }
  audio.levelUp();
  buzz('success');
  sidesDirty = true;
}

// ───────────────────────────── state transitions ─────────────────────────────

function goTitle(): void {
  if (state !== 'title' && state !== 'boot') screens.fadeVeil();
  state = 'title';
  screens.setFever(false);
  if (tutStep) { tutStep = 0; screens.hideTutorial(); renderer.ring2.active = false; }
  audio.stopMusic();
  renderer.particles.clear();
  renderer.hideBlocks = false;
  screens.showTitle(titleView());
  if (pendingBest) {
    // P0-4 celebration: burst behind the BEST number + fanfare, once
    pendingBest = false;
    const el = document.querySelector('[data-testid=title-best]');
    if (el) {
      const r = el.getBoundingClientRect();
      renderer.burstAtClient(r.left + r.width / 2, r.top + r.height / 2, BlockType.Prism);
      renderer.burstAtClient(r.left + r.width / 2, r.top + r.height / 2, BlockType.Bomb);
    }
    audio.levelUp();
    buzz('success');
  }
}

function startRun(m: RunMode): void {
  audio.unlock();
  audio.click();
  mode = m;
  // FTUE: the very first casual run is the fixed welcome board + 3-step tutorial
  const tutorial = m === 'normal' && progress.needsTutorial;
  progress.beginRun(m);
  game.configure(progress.optionsFor(m));
  game.reset(tutorial ? WELCOME_SEED : progress.seedFor(m));
  screens.fadeVeil();
  renderer.particles.clear();
  renderer.hideBlocks = false;
  renderer.displayScore = 0;
  runShardVal = -1;
  updateRunShards(false);
  renderer.ballPower = powerNow();
  renderer.setFever(false);
  renderer.feverA = 0;
  screens.setFever(false);
  acc = 0;
  hitstop = 0;
  slowmo = 0;
  aim.active = false;
  hud.best = data.best;
  // the aim hint stays for the first 3 turns ever (then retired once, saved as tip 'aim')
  hud.hint = tutorial ? '' : !data.tips.includes('aim') ? AIM_HINT : m === 'daily' ? t('dailyRun', { key: progress.todayKey }) : m === 'practice' ? t('practiceNote') : '';
  tutStep = tutorial ? 1 : 0;
  tutAimT = 0;
  tutFinishing = false;
  renderer.ring2.arrow = false;
  if (tutorial) {
    // card sits in the empty band between the welcome rows and the drag area
    renderer.toClient(0, 560, tmp);
    document.documentElement.style.setProperty('--tut-top', `${Math.round(tmp.y)}px`);
    screens.showTutorial(1, t('tut1'));
    renderer.ring2.active = true;
    renderer.ring2.x = LAUNCH_X;
    renderer.ring2.y = 900; // suggested drag start, straight above the launcher
  } else {
    screens.hideTutorial();
    renderer.ring2.active = false;
  }
  state = 'play';
  sidesDirty = true;
  screens.showGame();
  audio.setIntensity(1, 0);
  audio.startMusic();
  if (m !== 'normal') screens.toast(m === 'daily' ? t('dailyRun', { key: progress.todayKey }) : t('practiceNote'));
  else if (!tutorial) {
    // v1.5.0: show what the Lab gives this run
    const lo = loadoutText();
    if (lo) screens.toast(lo, 2400);
  }
}

/** Leaving mid-run (home / restart) still ends the run: progress + shards are booked. */
function abandonRun(): void {
  if (state === 'play' || state === 'paused' || state === 'revive' || state === 'dying') {
    progress.finishRun(game, mode);
    hud.best = data.best;
    void submitRun(false);
  }
  screens.showPause(false);
  screens.showRevive(false);
}

function setPaused(p: boolean, auto = false): void {
  if (p && state === 'play') {
    state = 'paused';
    aim.active = false;
    aim.hover = false;
    pointerId = -1;
    // auto-pause (app backgrounded / screen off): the card says so, and only Resume continues —
    // no tap on the board can fire on return
    screens.showPause(true, auto ? t('autoPaused') : '');
    audio.duck(true); // −8 dB, music keeps going
  } else if (!p && state === 'paused') {
    state = 'play';
    screens.showPause(false);
    last = performance.now();
    audio.duck(false);
  }
}

/** Tutorial step machine: aim (hold ≥0.25 s) → release → hit the prism (split) → reward. */
function tutorialTick(dt: number): void {
  if (!tutStep) return;
  if (tutStep === 1) {
    if (aim.active) {
      tutAimT += dt;
      if (tutAimT >= 0.25) { tutStep = 2; screens.showTutorial(2, t('tut2')); }
    }
  }
  if (aim.active && tutStep <= 2) {
    // ring follows the finger (world point at the drag position)
    renderer.ring2.x = aimFinger.x;
    renderer.ring2.y = aimFinger.y;
  }
  if (tutStep === 3 && !tutFinishing) pointAtPrism();
}

/** step 3 = "hit the prism": ring + arrow track the prism block (it moves when the board drops) */
function pointAtPrism(): boolean {
  const pr = game.grid.findIndex((b) => b.alive && b.type === BlockType.Prism);
  if (pr < 0) return false;
  renderer.ring2.active = true;
  renderer.ring2.arrow = true;
  renderer.ring2.x = (pr % 7) * 100 + 50;
  renderer.ring2.y = 178 + Math.floor(pr / 7) * 100 + 50 + (game.descendT > 0 ? -100 * game.descendT : 0);
  return true;
}

function tutorialFired(): void {
  if (tutStep === 1 || tutStep === 2) {
    // steps advance only on real actions: aim (1) → fire (2) → prism split (3)
    tutStep = 3;
    tut3Shown = performance.now();
    screens.showTutorial(3, t('tut3'));
    pointAtPrism();
  }
}

/** split seen → keep step 3 on screen ≥ 1.5 s, flash the ✓ line, then finish */
function tutorialSplit(): void {
  if (tutStep !== 3 || tutFinishing) return;
  tutFinishing = true;
  const wait = Math.max(0, TUT3_MIN_MS - (performance.now() - tut3Shown));
  window.setTimeout(() => {
    if (tutStep !== 3) return;
    screens.showTutorial(3, `✓ ${t('tut3ok')}`);
    renderer.ring2.active = false;
    window.setTimeout(() => endTutorial(true), 1200);
  }, wait);
}

function endTutorial(finished: boolean): void {
  if (!tutStep && !progress.needsTutorial) return;
  tutStep = 0;
  tutFinishing = false;
  renderer.ring2.active = false;
  renderer.ring2.arrow = false;
  screens.hideTutorial();
  const reward = progress.completeTutorial(finished);
  if (reward > 0) {
    screens.toast(t('tutDone', { n: reward }), 2600);
    renderer.popup(WORLD_W / 2, 560, `+${reward} ◆`, LIVE.accent, 52, 1.4, true, POPUP_BANNER);
    audio.levelUp();
    buzz('success');
    account?.schedulePush();
  }
}

function startDying(): void {
  state = 'dying';
  dyingT = 0;
  aim.active = false;
  aim.hover = false;
  renderer.setFever(false);
  screens.setFever(false);
  audio.gameOver();
  audio.filterDown(); // music sweeps down under the shatter, then stops
  buzz('success', true); // game over always lands, even right after a destroy buzz
  renderer.addTrauma(0.9);
  renderer.flash(1);
  renderer.shatterAll(game);
}

function answerRevive(yes: boolean): void {
  if (state !== 'revive') return;
  screens.showRevive(false);
  if (yes && game.revive()) {
    handleEvents();
    state = 'play';
    last = performance.now();
    audio.startMusic();
    return;
  }
  startDying();
}

function finishRun(): void {
  state = 'over';
  const r = progress.finishRun(game, mode);
  lastCard = r.card;
  if (r.isBest && mode === 'normal') pendingBest = true;
  hud.best = data.best;
  if (r.isBest) buzz('success');
  const title = mode === 'daily' ? t('dailyRun', { key: r.dailyKey }) : mode === 'practice' ? t('practiceRun', { key: r.dailyKey }) : t('gameOver');
  const note = mode === 'daily' ? t('dailyRecorded') : mode === 'practice' ? t('practiceNote') : '';
  const sb = shardBreakdown(game.score, game.rowsCleared, game.level, mode === 'normal' ? data.upgrades.shardGain : 0);
  const breakdown: [string, number][] = [[t('sb_score'), sb.score], [t('sb_rows'), sb.rows], [t('sb_level'), sb.level]];
  if (game.bossShards > 0) breakdown.push([t('sb_boss'), game.bossShards]);
  if (sb.bonus > 0) breakdown.push([t('sb_bonus'), sb.bonus]);
  screens.showOver({
    score: game.score, best: data.best, isBest: r.isBest, shards: r.shards, title, note, breakdown,
    stats: t('stats', { level: game.level, combo: game.maxCombo, blocks: game.destroyed }),
  }, () => audio.hit(12));
  for (const id of r.newThemes) screens.toast(t('unlocked', { name: t(`t_${id}` as StrKey) }), 2600);
  for (const id of r.newSkins) screens.toast(t('skinUnlocked', { name: t(`s_${id}` as StrKey) }), 2600);
  for (const id of r.newAchievements) screens.toast(t('achUnlocked', { name: t(`a_${id}` as StrKey) }), 2600);
  // first game over ever: focus "Play again" after 0.6 s → one tap restarts
  if (data.plays === 1 && mode === 'normal') screens.focusRetry(600);
  if (tutStep) endTutorial(tutStep === 3);
  void submitRun(true);
  if (!storageOk) screens.toast(t('storageOff'), 3000);
}

function submitText(r: SubmitStatus): string {
  switch (r.kind) {
    case 'verified': return r.rank ? `🏆 ${t('submitRank', { n: r.rank })}` : t('submitVerified');
    case 'queued': return t('submitQueued');
    case 'skipped': return r.why === 'practice' ? t('submitPractice') : t('submitSignedOut');
    case 'rejected': return r.reason === 'too-short' ? t('submitShort') : r.reason === 'duplicate-seed' ? t('submitDup') : t('submitCap');
    case 'error': return t('submitError');
  }
}

/** Ranked submission + progress push; `show` writes the outcome on the game-over card. */
async function submitRun(show: boolean): Promise<void> {
  if (!account) return;
  const r = await account.submit(game, mode, game.seed);
  if (show) screens.setSubmitNote(submitText(r));
  account.schedulePush();
}

function applySettings(s: Settings): void {
  const themeChanged = s.theme !== data.settings.theme;
  const hapticsChanged = s.haptics !== data.settings.haptics;
  data.settings = s;
  audio.setMusic(s.music);
  audio.setSfx(s.sfx);
  // picking a vibration level plays one short sample of it (Off stays silent)
  if (hapticsChanged) previewHaptics(s.haptics);
  else setHaptics(s.haptics);
  if (themeChanged) renderer.setTheme(themeById(s.theme));
  if (s.ballSkin !== renderer.skin.id) renderer.setSkin(s.ballSkin);
  applyVisualSettings();
  progress.persist();
}

/** Share chain: native share sheet → Web Share → clipboard → preview modal (always shows the card). */
async function doShare(): Promise<void> {
  audio.click();
  const text = lastCard || t('shareText', { score: game.score, level: game.level });
  const r = await shareText('PRISM RUSH', text);
  if (r === 'shared') return;
  screens.showShareCard(text, r === 'copied' ? t('copied') : t('copyFail'));
}

// ───────────────────────────── input ─────────────────────────────

const aimFinger = { x: 0, y: 0 };
function updateAim(clientX: number, clientY: number): void {
  renderer.toWorld(clientX, clientY, tmp);
  aimFinger.x = tmp.x;
  aimFinger.y = tmp.y;
  const dx = tmp.x - LAUNCH_X, dy = tmp.y - (LAUNCH_Y - 12);
  // finger below the floor line = cancel zone
  if (tmp.y > FLOOR_Y + 40 || Math.hypot(dx, dy) < 30) {
    aim.active = false;
    return;
  }
  if (!Game.clampAim(dx, dy, tmp)) { aim.active = false; return; }
  assistAim(game, tmp);
  aim.dx = tmp.x;
  aim.dy = tmp.y;
  aim.active = true;
}

canvas.addEventListener('pointerdown', (e) => {
  audio.unlock();
  if (state !== 'play' || pointerId !== -1) return;
  aim.hover = false;
  pointerId = e.pointerId;
  canvas.setPointerCapture(e.pointerId);
  updateAim(e.clientX, e.clientY);
});
canvas.addEventListener('pointermove', (e) => {
  if (state !== 'play') return;
  if (e.pointerId === pointerId) { updateAim(e.clientX, e.clientY); return; }
  // desktop: a mouse hovering with no button down previews the shot (guide + aim-point ring).
  // Touch/pen never hover, so phones are unaffected.
  if (pointerId === -1 && e.pointerType === 'mouse' && e.buttons === 0) {
    updateAim(e.clientX, e.clientY);
    aim.hover = aim.active;
  }
});
canvas.addEventListener('pointerleave', (e) => {
  if (e.pointerType === 'mouse' && pointerId === -1) { aim.active = false; aim.hover = false; }
});
const release = (e: PointerEvent, cancel: boolean): void => {
  if (e.pointerId !== pointerId) return;
  pointerId = -1;
  if (state !== 'play' || cancel) { aim.active = false; return; }
  updateAim(e.clientX, e.clientY);
  if (aim.active && game.fire(aim.dx, aim.dy)) {
    if (hud.hint !== AIM_HINT) hud.hint = '';
    tutorialFired();
  }
  aim.active = false;
  aim.hover = false;
};
canvas.addEventListener('pointerup', (e) => release(e, false));
canvas.addEventListener('pointercancel', (e) => release(e, true));
window.addEventListener('pointerdown', () => audio.unlock(), { capture: true });
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || e.key === 'p') setPaused(state === 'play');
});
/** app left (home button, screen off, tab hidden) → save + auto-pause; back → no auto-resume */
function appHidden(): void {
  progress.persist();
  setPaused(true, true);
  audio.suspend();
}
function appShown(): void {
  audio.resume();
  last = performance.now();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) appHidden(); else appShown(); });
onAppState((active) => { if (active) appShown(); else appHidden(); });

// ───────────────────────────── back button (Android hardware / browser history) ─────────────────────────────

const back = new BackStack();
let exitArmed = 0;
let guardPushed = false;
/** we popped our own stale guard (back on the hub) — swallow that popstate */
let ignorePop = false;

function backCtxState(): BackState {
  return state;
}

let exitCalls = 0;
/** `native` override = debug/e2e only (exercise the Android rules in a browser) */
function handleBack(native = isNative): 'handled' | 'pass' {
  const m = topModal();
  const a = back.decide({ state: backCtxState(), modal: m ? m.id : null, native, now: performance.now() });
  switch (a.kind) {
    case 'close': audio.click(); m?.close(); break;
    case 'pause': setPaused(true); break;
    case 'resume': audio.click(); setPaused(false); break;
    case 'home': audio.click(); abandonRun(); goTitle(); break;
    case 'armExit': exitArmed++; screens.toast(t('exitArm'), 2000); break;
    case 'exit': exitCalls++; exitApp(); break;
    case 'pass': return 'pass';
    case 'ignore': break;
  }
  return 'handled';
}

/** web: keep one guard history entry while a back press would be handled in-app */
function syncBackGuard(): void {
  if (isNative) return;
  const m = topModal();
  const want = BackStack.handles(backCtxState(), m ? m.id : null, false);
  if (want && !guardPushed) {
    history.pushState({ prism: 1 }, '');
    guardPushed = true;
  } else if (!want && guardPushed && !ignorePop) {
    // back on the hub with nothing open: drop our guard so the browser's back leaves right away
    guardPushed = false;
    ignorePop = true;
    history.back();
  }
}
window.addEventListener('popstate', () => {
  if (isNative) return;
  if (ignorePop) { ignorePop = false; return; }
  if (!guardPushed) return; // hub: the browser's back just passes through
  guardPushed = false;
  handleBack();
  syncBackGuard();
});
onBackButton(() => { handleBack(); });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
// landscape on a touch device → the CSS "rotate to portrait" overlay shows; pause the run
const landscape = window.matchMedia('(orientation: landscape) and (max-height: 520px) and (hover: none)');
landscape.addEventListener('change', (e) => { if (e.matches) setPaused(true); });

// ───────────────────────────── one-time tips ─────────────────────────────

const TIP_KEY: Record<TipId, StrKey> = { fever: 'tipFever', mirror: 'tipMirror', shield: 'tipShield', boss: 'tipBoss', aim: 'aimHint' };
function showTip(id: TipId): void {
  if (!takeTip(data, id)) return;
  progress.persist();
  screens.tip(t(TIP_KEY[id]), 3600);
}
/** first MIRROR / SHIELD on the board → its tip (cheap scan, only on descend / run start) */
function scanGimmickTips(): void {
  if (data.tips.includes('mirror') && data.tips.includes('shield')) return;
  for (const b of game.grid) {
    if (!b.alive) continue;
    if (b.type === BlockType.Mirror) showTip('mirror');
    else if (b.type === BlockType.Shield) showTip('shield');
  }
}

// ───────────────────────────── events → juice ─────────────────────────────

function handleEvents(): void {
  for (let i = 0; i < game.eventCount; i++) {
    const e = game.events[i]!;
    switch (e.type) {
      case Ev.Fire:
        audio.fire();
        buzz('light');
        renderer.ring(LAUNCH_X, LAUNCH_Y - 12, 60, '#9fe8ff', 0.25);
        break;
      case Ev.Wall:
        audio.wall();
        renderer.sparks(e.x, e.y, BlockType.Normal, 2);
        break;
      case Ev.Hit:
        audio.hitMaterial(e.kind, comboSemis(game.combo, game.fever));
        renderer.sparks(e.x, e.y, e.kind, 3);
        renderer.addTrauma(0.04);
        // SHIELD hit: gold ripple (two rings) — it cracks before it breaks
        if (e.kind === BlockType.Shield) renderer.ripple(e.x, e.y, TYPE_CSS[BlockType.Shield]);
        break;
      case Ev.Shielded:
        // protected block: damage is stored, gold sparks + a small ring say "not yet"
        audio.hitMaterial(BlockType.Shield, comboSemis(game.combo, game.fever));
        renderer.sparks(e.x, e.y, BlockType.Shield, 3);
        renderer.ring(e.x, e.y, 60, TYPE_CSS[BlockType.Shield], 0.25);
        break;
      case Ev.BossSpawn:
        renderer.popup(WORLD_W / 2, 520, t('bossIn'), TYPE_CSS[BlockType.Core], 62, 1.0, true, POPUP_BANNER);
        renderer.addTrauma(0.4);
        renderer.punch();
        audio.bossSpawn();
        buzz('heavy');
        showTip('boss');
        break;
      case Ev.BossHit:
        audio.hitMaterial(BlockType.Tough, comboSemis(game.combo, game.fever) - 12);
        renderer.sparks(e.x, e.y, BlockType.Core, 4);
        renderer.addTrauma(0.08);
        break;
      case Ev.BossDown:
        // CORE BREAK: 120 ms slow-mo, white flash, prism wave across the board, stinger
        slowmo = Math.max(slowmo, BOSS_SLOWMO);
        renderer.flash(1);
        renderer.addTrauma(0.7);
        renderer.punch();
        renderer.prismWave(e.x, e.y);
        renderer.burst(e.x, e.y, BlockType.Core, 1.8);
        renderer.popup(WORLD_W / 2, 470, `${t('bossDown')} +${e.v}`, '#ffffff', 56, 1.2, true, POPUP_BANNER);
        renderer.popup(e.x, e.y + 70, `+${BOSS_SHARDS} ◆`, LIVE.accent, 36, 1.2);
        audio.bossDown();
        updateRunShards();
        buzz('success', true);
        break;
      case Ev.ShieldBreak:
        audio.shieldBreak();
        renderer.ring(e.x, e.y, 200, TYPE_CSS[BlockType.Shield], 0.4);
        renderer.addTrauma(0.2);
        buzz('medium');
        break;
      case Ev.Overcharge:
        // Lab OVERCHARGE paid out bonus damage on this hit
        renderer.overchargeFx(e.x, e.y, e.v);
        audio.overcharge();
        break;
      case Ev.ShieldRelay: {
        // 0-hp protected block → its shield takes the hit
        const r = (e.v / COLS) | 0, c = e.v % COLS;
        renderer.shieldRelayFx(c * CELL + CELL / 2, BOARD_Y + r * CELL + CELL / 2, e.x, e.y);
        audio.shieldRelay();
        break;
      }
      case Ev.MirrorBounce:
        audio.mirrorTick(); // own metallic material voice
        renderer.mirrorGlint(e.x, e.y);
        break;
      case Ev.MirrorShatter:
        renderer.burst(e.x, e.y, BlockType.Mirror, 0.8);
        audio.destroy(false, 9);
        break;
      case Ev.FeverStart:
        // PRISM OVERDRIVE: banner 0.6 s + stinger + one heavy buzz; first ever → one-line tip
        renderer.setFever(true);
        screens.setFever(true);
        renderer.popup(WORLD_W / 2, 520, FEVER_TXT, '#ffffff', 60, 0.8, true, POPUP_BANNER);
        renderer.punch();
        audio.fever();
        buzz('heavy');
        showTip('fever');
        break;
      case Ev.FeverEnd:
        renderer.setFever(false); // 0.3 s fade-out
        screens.setFever(false);
        audio.feverEnd();
        break;
      case Ev.Destroy: {
        const combo = Math.max(1, game.combo);
        audio.destroy(false, DESTROY_SEMIS[e.kind] ?? 0);
        buzz(comboBuzz(combo)); // haptic rhythm: 1–2 light, 3–4 medium, 5+ heavy (gated)
        renderer.burst(e.x, e.y, e.kind, 0.8 + combo * 0.06);
        renderer.addTrauma(0.1 + combo * 0.02);
        renderer.popup(e.x, e.y - 10, `+${e.v}`, TYPE_CSS[e.kind], 26, 0.6);
        progress.onBlockDestroyed();
        if (game.destroyed % 5 === 0) checkMissionsLive();
        if (hitstopCool <= 0) {
          hitstop = Math.max(hitstop, HITSTOP_MIN + ((Math.min(9, combo) - 1) / 8) * (HITSTOP_MAX - HITSTOP_MIN));
          hitstopCool = HITSTOP_COOLDOWN;
        }
        break;
      }
      case Ev.Combo:
        audio.combo(e.v, game.fever);
        if (e.v === 3 || e.v === 5 || e.v === 7 || e.v === 9) {
          renderer.punch();
          renderer.addTrauma(0.15);
          renderer.popup(WORLD_W / 2, 300, COMBO_TXT[e.v] ?? '', e.v >= 7 ? '#ff6bf0' : '#fff275', 54, 0.8, true, POPUP_COMBO);
        } else if (e.v >= 10 && e.v % 5 === 0) {
          // v1.5.0: the combo climbs past 9 — milestones every 5 grow louder (×10 … ×20 points)
          const big = Math.min(4, (e.v - 10) / 5);
          renderer.punch();
          renderer.addTrauma(0.2 + 0.05 * big);
          renderer.flash(0.2 + 0.05 * big);
          renderer.popup(WORLD_W / 2, 300, COMBO_TXT[e.v] ?? '', MILESTONE_COL[Math.min(MILESTONE_COL.length - 1, big | 0)]!, 60 + big * 6, 1.0, true, POPUP_COMBO);
          renderer.popup(WORLD_W / 2, 350, MULT_TXT[e.v] ?? '', '#ffffff', 26, 1.0, false, POPUP_SUB);
          audio.comboMilestone(e.v);
          buzz('heavy');
        }
        audio.setIntensity(game.level, e.v);
        checkMissionsLive();
        break;
      case Ev.Explode:
        audio.destroy(true);
        buzz('medium');
        renderer.addTrauma(0.35);
        renderer.flash(0.5);
        renderer.ring(e.x, e.y, 260, TYPE_CSS[BlockType.Bomb], 0.45);
        renderer.burst(e.x, e.y, BlockType.Bomb, 1.4);
        break;
      case Ev.PrismSplit:
        audio.refract();
        renderer.refractFlash(e.x, e.y);
        buzz('success');
        tutorialSplit();
        break;
      case Ev.Perfect:
        // PERFECT: edge light sweep + 60 ms slow-mo
        renderer.edgeSweep();
        renderer.popup(WORLD_W / 2, 360, t('perfect'), '#ffffff', 58, 0.9, true, POPUP_COMBO);
        slowmo = Math.max(slowmo, PERFECT_SLOWMO);
        audio.combo(9, game.fever);
        buzz('medium');
        break;
      case Ev.SplitGain:
        audio.gain();
        renderer.popup(e.x, e.y - 40, '+1 ●', TYPE_CSS[BlockType.Split], 34, 0.9);
        break;
      case Ev.RowClear:
        slowmo = SLOWMO_TIME;
        renderer.flash(0.6);
        renderer.popup(WORLD_W / 2, e.y, `${t('rowClear')} +${e.v}`, '#ffffff', 40, 0.9, true, POPUP_BANNER);
        buzz('medium');
        break;
      case Ev.BoardClear:
        renderer.popup(WORLD_W / 2, e.y, `${t('boardClear')} +${e.v}`, '#7dff8c', 50, 1.3, true);
        renderer.punch();
        buzz('success');
        break;
      case Ev.LevelUp: {
        // v1.5.0: full fanfare — board sweep, flash, confetti, big banner + what this level brings
        audio.levelUpBig(e.v);
        renderer.levelPulse = 1;
        renderer.levelUpFx();
        renderer.popup(WORLD_W / 2, 420, t('levelUp', { level: e.v }), LIVE.accent, 78, 1.4, true, POPUP_BANNER);
        const pw = powerNow();
        const sub = pw > renderer.ballPower ? t('lvPower', { n: pw }) : levelNews(e.v);
        if (pw > renderer.ballPower) renderer.ballPower = pw;
        if (sub) renderer.popup(WORLD_W / 2, 492, sub, '#fff275', 30, 1.6, false, POPUP_SUB);
        buzz('success');
        audio.setIntensity(e.v, game.combo);
        updateRunShards();
        break;
      }
      case Ev.Descend:
        renderer.addTrauma(0.12);
        scanGimmickTips();
        break;
      case Ev.Refill:
        renderer.ring(e.x, e.y, 300, LIVE.accent, 0.35);
        break;
      case Ev.FastForward:
        renderer.popup(WORLD_W / 2, FLOOR_Y - 80, `▶▶ ${t('speedUp')}`, '#9fb8ff', 28, 1.0);
        break;
      case Ev.BallReturn:
        if (e.v === 0) renderer.sparks(e.x, FLOOR_Y, BlockType.Normal, 2);
        break;
      case Ev.TurnEnd:
        audio.setIntensity(game.level, 0);
        updateRunShards();
        if (hud.hint === AIM_HINT && game.turn >= AIM_HINT_TURNS) {
          hud.hint = '';
          if (takeTip(data, 'aim')) progress.persist();
        }
        progress.persist(); // live counters (blocks broken) survive a closed tab
        checkMissionsLive();
        sidesDirty = true;
        break;
      case Ev.GameOver:
        if (game.revivesLeft > 0) {
          state = 'revive';
          aim.active = false;
          audio.stopMusic();
          buzz('heavy');
          renderer.addTrauma(0.5);
          screens.showRevive(true);
        } else startDying();
        break;
      case Ev.Revive:
        renderer.flash(0.8);
        renderer.punch();
        renderer.ring(e.x, e.y, 420, LIVE.accent, 0.6);
        audio.levelUp();
        break;
    }
  }
  game.eventCount = 0;
}

// ───────────────────────────── loop ─────────────────────────────

let fpsEl: HTMLElement | null = null;
let fpsFrames = 0;
let fpsT = 0;
if (debug) {
  fpsEl = document.createElement('div');
  fpsEl.className = 'fps';
  document.body.append(fpsEl);
  (window as unknown as Record<string, unknown>).__prism = {
    game, renderer, get state() { return state; },
    fire: (dx: number, dy: number) => game.fire(dx, dy),
    progress,
    audio,
    hud,
    get account() { return account; },
    quality,
    get tutStep() { return tutStep; },
    get tutText() { return document.querySelector('[data-testid=tut-text]')?.textContent ?? ''; },
    get buzzes() { return platform.buzzCount; },
    get lastBuzz() { return platform.lastBuzz; },
    get exitArmed() { return exitArmed; },
    get guard() { return guardPushed; },
    aim,
    back: () => handleBack(),
    backNative: () => handleBack(true),
    get exitCalls() { return exitCalls; },
    notice: (m: string) => screens.notice(m, 4000),
    tip: (m: string) => screens.tip(m, 4000),
    autoPause: () => appHidden(),
    set freeze(v: boolean) { frozen = v; },
  };
}

function frame(now: number): void {
  requestAnimationFrame(frame);
  const realDt = Math.max(0, (now - last) / 1000);
  const rawDt = Math.min(MAX_FRAME_DT, realDt);
  last = now;

  if (state === 'play') {
    tutorialTick(rawDt);
    // auto quality: 3 s windows of real frame time during play
    if (quality.tick(realDt)) {
      renderer.quality = quality.level;
      // once per session, in the HUD corner — never over the board or the launcher
      if (quality.announce()) screens.notice(t('qualityLowered'), 3200);
    }
  }

  if (frozen) {
    renderer.draw(game, 1, 'play', aim, hud);
    return;
  }

  if (state === 'play' || state === 'dying') {
    hitstopCool -= rawDt;
    if (hitstop > 0) {
      hitstop -= rawDt;
      renderer.update(rawDt * 0.15); // particles crawl during hit-stop
    } else {
      let scale = 1;
      if (slowmo > 0) {
        slowmo -= rawDt;
        scale = SLOWMO_SCALE;
      }
      if (state === 'play') {
        acc += rawDt * scale;
        while (acc >= PHYS_DT) {
          game.step();
          acc -= PHYS_DT;
          handleEvents();
          if ((state as State) !== 'play') break;
        }
      }
      renderer.update(rawDt * scale);
      renderer.tickSkin(game.balls, rawDt * scale);
    }
    if (state === 'dying') {
      dyingT += rawDt;
      if (dyingT >= DYING_TIME) finishRun();
    }
  } else {
    renderer.update(rawDt);
  }

  renderer.tickScore(game.score, rawDt);
  if (screens.cosmeticsOpen) renderer.drawSkinPreview(screens.skinCanvas, rawDt);
  syncBackGuard();
  const rmode: Mode = state === 'title' || state === 'boot' ? 'title' : state === 'play' || state === 'paused' || state === 'revive' ? 'play' : 'over';
  const alpha = state === 'play' ? acc / PHYS_DT : 1;
  renderer.draw(game, alpha, rmode, aim, hud);
  audio.tick();

  if (sidesDirty && (state === 'play' || state === 'paused')) {
    sidesDirty = false;
    screens.renderSides(missionViews(true), runLines());
  }
  if (state === 'title') {
    countdownT -= rawDt;
    if (countdownT <= 0) {
      countdownT = 1;
      screens.updateCountdown(formatCountdown(progress.countdownMs), data.daily.best);
    }
  }

  if (fpsEl) {
    fpsFrames++;
    fpsT += rawDt;
    if (fpsT >= 0.5) {
      const u = data.upgrades;
      fpsEl.textContent = `${Math.round(fpsFrames / fpsT)} fps · ${renderer.particles.count}p · ${game.activeBallCount()}b\n` +
        `◆${data.shards} · seed ${game.seed} · ${mode}\n` +
        `up b${u.startBalls} d${u.damage} c${u.comboWindow} s${u.specialRate} g${u.shardGain} r${u.revive} · rev ${game.revivesLeft}\n` +
        `q${renderer.quality}${quality.forced === null ? 'auto' : ''} · tut ${tutStep}`;
      fpsFrames = 0;
      fpsT = 0;
    }
  }
}

// ───────────────────────────── boot ─────────────────────────────

void initPlatform();
hideNativeSplash();
game.reset(progress.todayKey); // populated board behind the title, never simulated
const launch = progress.onLaunch();
// accounts/cloud: local by default; Supabase only when both env vars exist (dynamic import)
const backendReady = createBackend().then(async (b) => {
  account = new Account(b, progress, __APP_VERSION__);
  accountUi = new AccountScreens(uiRoot, account, progress, {
    click: () => audio.click(),
    toast: (m) => screens.toast(m, 2200),
    changed: () => { hud.best = data.best; if (state === 'title') screens.renderTitle(titleView()); },
  });
  account.onChange(() => { if (state === 'title') screens.renderTitle(titleView()); });
  await account.init();
}).catch((e) => console.warn('[prism] account init failed', e));
requestAnimationFrame((n) => {
  last = n;
  requestAnimationFrame(frame);
});
window.setTimeout(() => {
  screens.hideSplash();
  goTitle();
  void backendReady.then(() => { if (state === 'title') screens.renderTitle(titleView()); });
  if (launch.streak === 'shielded') screens.toast(t('shieldUsed'), 2600);
  else if (launch.streak === 'reset') screens.toast(t('streakReset'));
  if (launch.chest > 0) screens.showChest(launch.chest, launch.chestDay);
}, 900);

const FEVER_TXT = t('feverBanner');
const AIM_HINT = t('aimHint');
const AIM_HINT_TURNS = 3;
const COMBO_TXT: string[] = Array.from({ length: COMBO_MAX + 1 }, (_, i) => `${t('combo')} ×${i}`);
/** combo 10+ milestone subtitle: the live point multiplier */
const MULT_TXT: string[] = Array.from({ length: COMBO_MAX + 1 }, (_, i) => t('comboMult', { m: comboMult(i) }));
const MILESTONE_COL = ['#ff6bf0', '#ff4f7b', '#ffb347', '#7ff2ff', '#ffffff'];

/** one line under the LEVEL banner: what this level brings */
function levelNews(lv: number): string {
  if (lv % BOSS_EVERY === 0) return t('lvNew_boss');
  if (lv === 3) return t('lvNew_tough');
  if (lv === MIRROR_LEVEL) return t('lvNew_mirror');
  if (lv === SHIELD_LEVEL) return t('lvNew_shield');
  return lv > BOSS_EVERY ? t('lvNew_hp') : '';
}

/** run-start Lab loadout line (normal runs with at least one upgrade) */
function loadoutText(): string {
  const u = data.upgrades;
  if (UPGRADES.every((x) => (u[x.id] ?? 0) === 0)) return '';
  const parts: string[] = [];
  if (u.startBalls) parts.push(`● ×${1 + u.startBalls}`);
  if (u.damage) parts.push(`⚡ Lv${u.damage}`);
  if (u.comboWindow) parts.push(`⏱ +${(u.comboWindow * COMBO_WINDOW_STEP).toFixed(2)}s`);
  if (u.specialRate) parts.push(`✦ +${Math.round(u.specialRate * SPECIAL_RATE_STEP * 100)}%`);
  if (u.shardGain) parts.push(`◆ +${Math.round(u.shardGain * SHARD_GAIN_STEP * 100)}%`);
  if (u.revive) parts.push('♥');
  return `${t('loadout', { n: totalPurchases(u) })}  ${parts.join(' · ')}`;
}
