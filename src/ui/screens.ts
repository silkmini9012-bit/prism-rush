import { lang, t, StrKey } from './i18n';

/** public legal pages (also bundled under dist/, but links open the canonical Pages copy) */
export const LEGAL_BASE = 'https://silkmini9012-bit.github.io/prism-rush/';
import type { Settings } from './storage';
import type { Mission } from '../core/daily';
import type { SkinId, SkinStats, ThemeId, UpgradeId, UpgradeLevels } from '../core/meta';
import {
  COMBO_WINDOW_STEP, DAMAGE_THRESHOLDS, maxLevel, SHARD_GAIN_STEP, SKIN_RULES, skinProgress, SPECIAL_RATE_STEP, THEME_RULES, UPGRADES,
} from '../core/meta';
import { SKINS } from '../render/skins';
import { COMBO_WINDOW } from '../core/constants';
import { THEMES } from '../render/themes';
import { missionProgressText } from './format';

// DOM overlays for menus (crisp text, real buttons, ≥48px targets). The board + HUD are canvas.

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/**
 * Screen/modal transitions (stage 4): 180 ms fade + 8 px slide in; leaving fades out 180 ms and
 * stops taking input immediately. State is the `hidden` class, so logic never waits on animation.
 */
export const TRANSITION_MS = 180;

/**
 * Back-button registry (stage 5): dismissable modals register a closer; show()/hide() keep the
 * open order so the hardware/browser back closes only the top-most one (src/ui/backStack.ts).
 */
interface BackEntry { id: string; close: () => void }
const backable = new Map<HTMLElement, BackEntry>();
const openOrder: HTMLElement[] = [];
export function registerBack(e: HTMLElement, id: string, close: () => void): void {
  backable.set(e, { id, close });
  e.dataset.back = id;
}
/** top-most open dismissable modal, or null */
export function topModal(): BackEntry | null {
  for (let i = openOrder.length - 1; i >= 0; i--) {
    const e = openOrder[i]!;
    if (!e.classList.contains('hidden') && !e.classList.contains('leaving')) return backable.get(e) ?? null;
  }
  return null;
}

export function show(e: HTMLElement): void {
  if (backable.has(e)) {
    const i = openOrder.indexOf(e);
    if (i >= 0) openOrder.splice(i, 1);
    openOrder.push(e);
  }
  if (!e.classList.contains('hidden') && !e.classList.contains('leaving')) return;
  e.classList.remove('hidden', 'leaving');
  e.classList.add('entering');
  window.setTimeout(() => e.classList.remove('entering'), TRANSITION_MS);
}
export function hide(e: HTMLElement): void {
  const oi = openOrder.indexOf(e);
  if (oi >= 0) openOrder.splice(oi, 1);
  if (e.classList.contains('hidden') || e.classList.contains('leaving')) return;
  e.classList.remove('entering');
  e.classList.add('leaving');
  window.setTimeout(() => {
    if (e.classList.contains('leaving')) { e.classList.remove('leaving'); e.classList.add('hidden'); }
  }, TRANSITION_MS);
}

export function button(cls: string, label: string, onClick: (ev: MouseEvent) => void): HTMLButtonElement {
  const b = el('button', `btn ${cls}`, label);
  b.type = 'button';
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!b.disabled) onClick(e);
  });
  // keep taps on buttons from reaching the canvas aim handler
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  return b;
}

const fmt = (n: number): string => n.toLocaleString();

export interface MissionView {
  mission: Mission;
  progress: number;
  done: boolean;
}

export interface TitleView {
  shards: number;
  streak: number;
  shield: boolean;
  best: number;
  plays: number;
  destroyed: number;
  dailyKey: string;
  dailyRecord: number | null;
  dailyBest: number;
  countdown: string;
  missions: MissionView[];
  /** P0-4: just set a new casual best → celebrate on the title */
  newBest: boolean;
  account: { nickname: string | null; guest: boolean; local: boolean };
}

export interface LabView {
  shards: number;
  levels: UpgradeLevels;
}

export interface ThemeView {
  current: ThemeId;
  unlocked: ThemeId[];
  stats: Record<string, number>;
}

export interface SkinView {
  current: SkinId;
  unlocked: SkinId[];
  stats: SkinStats;
  shards: number;
}

export interface UiCallbacks {
  onPlay(): void;
  onDaily(): void;
  onPause(): void;
  onResume(): void;
  onRestart(): void;
  onHome(): void;
  onShare(): void;
  onSettingsChange(s: Settings): void;
  onClick(): void;
  onBuy(id: UpgradeId, ev: MouseEvent): void;
  onClaimChest(ev: MouseEvent): void;
  onRevive(yes: boolean): void;
  onOpenLab(): void;
  onOpenAccount(): void;
  onSkipTutorial(): void;
  onOpenLeaderboard(): void;
  /** cosmetics: current skin state */
  skinView(): SkinView;
  onSelectSkin(id: SkinId): void;
  onBuySkin(id: SkinId, ev: MouseEvent): void;
}

export function missionText(m: Mission): string {
  return t(`m_${m.kind}` as StrKey, { n: fmt(m.target) });
}

function upgradeFx(id: UpgradeId, lv: number): string {
  switch (id) {
    case 'startBalls': return t('u_startBalls_fx', { n: 1 + lv });
    case 'damage': return lv === 0 ? t('u_damage_off') : t('u_damage_fx', { lv: DAMAGE_THRESHOLDS.slice(0, lv).join('·'), n: lv });
    case 'comboWindow': return t('u_comboWindow_fx', { s: (COMBO_WINDOW + lv * COMBO_WINDOW_STEP).toFixed(2) });
    case 'specialRate': return t('u_specialRate_fx', { p: Math.round(lv * SPECIAL_RATE_STEP * 100) });
    case 'shardGain': return t('u_shardGain_fx', { p: Math.round(lv * SHARD_GAIN_STEP * 100) });
    case 'revive': return lv > 0 ? t('u_revive_fx') : t('u_revive_off');
  }
}

export class Screens {
  readonly root: HTMLElement;
  private splash: HTMLElement;
  private title: HTMLElement;
  private chips: HTMLElement;
  private dailyCard: HTMLElement;
  private missionsBox: HTMLElement;
  private titleBest: HTMLElement;
  private titleStats: HTMLElement;
  private pauseBtn: HTMLButtonElement;
  private pause: HTMLElement;
  private pauseNote: HTMLElement;
  private over: HTMLElement;
  private overTitle: HTMLElement;
  private overScore: HTMLElement;
  private overBadge: HTMLElement;
  private overStats: HTMLElement;
  private overBest: HTMLElement;
  private overShards: HTMLElement;
  private overBreak!: HTMLElement;
  private labRank!: HTMLElement;
  private overNote: HTMLElement;
  private overSubmit: HTMLElement;
  private settings: HTMLElement;
  private settingsBody: HTMLElement;
  private lab: HTMLElement;
  private labBody: HTMLElement;
  private labShards: HTMLElement;
  private chest: HTMLElement;
  private chestAmount: HTMLElement;
  private chestDay: HTMLElement;
  private reviveEl: HTMLElement;
  private shareEl: HTMLElement;
  private sharePre: HTMLPreElement;
  private shareStatus: HTMLElement;
  private sideL: HTMLElement;
  private sideR: HTMLElement;
  private toastEl: HTMLElement;
  private tutorial: HTMLElement;
  private tutText: HTMLElement;
  private tutStep: HTMLElement;
  private retryBtn!: HTMLButtonElement;
  private veil: HTMLElement;
  private noticeEl: HTMLElement;
  private noticeTimer = 0;
  private countRaf = 0;
  private toastTimer = 0;
  private labView: (() => LabView) | null = null;
  private cosmetics!: HTMLElement;
  private cosBody!: HTMLElement;
  private cosShards!: HTMLElement;
  /** preview canvas: Renderer.drawSkinPreview draws into it every frame while the screen is open */
  readonly skinCanvas: HTMLCanvasElement;
  private confirmEl!: HTMLElement;
  private confirmText!: HTMLElement;
  private confirmSkin: SkinId | null = null;
  private feverFx: HTMLElement;

  constructor(
    root: HTMLElement,
    private cb: UiCallbacks,
    private getSettings: () => Settings,
    private getThemes: () => ThemeView,
    version: string,
  ) {
    this.root = root;

    // splash
    this.splash = el('div', 'screen splash');
    const sl = el('div', 'splash-logo');
    sl.append(el('div', 'splash-tri'), el('div', 'splash-word', 'PRISM RUSH'));
    this.splash.append(sl);

    // title hub
    this.title = el('div', 'screen title hidden');
    this.chips = el('div', 'chips');
    const logo = el('h1', 'logo');
    logo.append(el('span', 'logo-a', 'PRISM'), el('span', 'logo-b', 'RUSH'));
    this.titleBest = el('div', 'title-best');
    this.dailyCard = el('div', 'daily-card');
    this.missionsBox = el('div', 'missions');
    const actions = el('div', 'actions');
    const play = button('primary play-btn', t('tapToPlay'), () => cb.onPlay());
    play.dataset.testid = 'play';
    const labBtn = button('lab-btn', t('lab'), () => { cb.onClick(); cb.onOpenLab(); });
    labBtn.dataset.testid = 'lab';
    const lbBtn = button('lb-btn', '🏆', () => { cb.onClick(); cb.onOpenLeaderboard(); });
    lbBtn.setAttribute('aria-label', t('leaderboard'));
    lbBtn.dataset.testid = 'leaderboard';
    actions.append(play, labBtn, lbBtn);
    this.titleStats = el('div', 'title-stats');
    const gear = button('icon gear', '', () => { cb.onClick(); this.openSettings(); });
    gear.setAttribute('aria-label', t('settings'));
    gear.innerHTML = GEAR_SVG;
    const ver = el('div', 'version', t('version', { v: version }));
    const brush = button('icon brush', '', () => { cb.onClick(); this.openCosmetics(); });
    brush.setAttribute('aria-label', t('customize'));
    brush.dataset.testid = 'customize';
    brush.innerHTML = BRUSH_SVG;
    this.title.append(this.chips, logo, this.titleBest, el('div', 'tagline', t('tagline')), this.dailyCard, this.missionsBox,
      actions, this.titleStats, brush, gear, ver);

    // in-game pause button
    this.pauseBtn = button('icon pause-btn hidden', '', () => cb.onPause());
    this.pauseBtn.setAttribute('aria-label', t('paused'));
    this.pauseBtn.innerHTML = PAUSE_SVG;

    // pause
    this.pause = el('div', 'screen modal hidden');
    const pc = el('div', 'card');
    this.pauseNote = el('div', 'over-note pause-note hidden');
    this.pauseNote.dataset.testid = 'pause-note';
    pc.append(
      el('h2', '', t('paused')),
      this.pauseNote,
      button('primary', t('resume'), () => cb.onResume()),
      button('', t('restart'), () => cb.onRestart()),
      button('', t('settings'), () => { cb.onClick(); this.openSettings(); }),
      button('ghost', t('home'), () => cb.onHome()),
    );
    this.pause.append(pc);

    // game over
    this.over = el('div', 'screen modal over hidden');
    const oc = el('div', 'card');
    this.overTitle = el('h2', '', t('gameOver'));
    this.overBadge = el('div', 'badge hidden', t('newBest'));
    this.overScore = el('div', 'big-score', '0');
    this.overShards = el('div', 'over-shards');
    this.overBreak = el('div', 'over-break');
    this.overBreak.dataset.testid = 'shard-breakdown';
    this.overBest = el('div', 'over-best');
    this.overStats = el('div', 'over-stats');
    this.overNote = el('div', 'over-note');
    this.overSubmit = el('div', 'over-submit');
    this.overSubmit.dataset.testid = 'submit-note';
    const row = el('div', 'row');
    const shareBtn = button('', t('share'), () => cb.onShare());
    shareBtn.dataset.testid = 'share';
    row.append(shareBtn, button('ghost', t('home'), () => cb.onHome()));
    oc.append(this.overTitle, this.overBadge, this.overScore, this.overShards, this.overBreak, this.overBest, this.overStats, this.overNote, this.overSubmit,
      (this.retryBtn = button('primary retry-btn', t('retry'), () => cb.onRestart())), row);
    this.retryBtn.dataset.testid = 'retry';
    // first game over: after 0.6 s a tap anywhere on the backdrop also restarts
    this.over.addEventListener('click', (e) => {
      if (e.target === this.over && this.over.classList.contains('quick-retry')) cb.onRestart();
    });
    this.over.append(oc);

    // settings
    this.settings = el('div', 'screen modal settings hidden');
    const sc = el('div', 'card');
    this.settingsBody = el('div', 'settings-body');
    sc.append(el('h2', '', t('settings')), this.settingsBody, button('primary', t('close'), () => { cb.onClick(); this.closeSettings(); }));
    this.settings.append(sc);

    // lab
    this.lab = el('div', 'screen modal lab hidden');
    const lc = el('div', 'card wide');
    this.labShards = el('div', 'lab-shards');
    this.labRank = el('div', 'lab-rank');
    this.labRank.dataset.testid = 'lab-rank';
    this.labBody = el('div', 'lab-grid');
    lc.append(el('h2', '', t('labTitle')), this.labShards, this.labRank, this.labBody, button('primary', t('close'), () => { cb.onClick(); this.closeLab(); }));
    this.lab.append(lc);

    // daily chest
    this.chest = el('div', 'screen modal chest hidden');
    const cc = el('div', 'card');
    this.chestDay = el('div', 'over-best');
    this.chestAmount = el('div', 'big-score chest-amount');
    const claim = button('primary', t('claim'), (e) => cb.onClaimChest(e));
    claim.dataset.testid = 'claim';
    cc.append(el('h2', '', t('chestTitle')), el('div', 'chest-icon'), this.chestDay, this.chestAmount, claim);
    this.chest.append(cc);

    // revive
    this.reviveEl = el('div', 'screen modal hidden');
    const rc = el('div', 'card');
    rc.append(el('h2', '', t('revive')), el('div', 'over-stats', t('reviveText')),
      button('primary', t('reviveYes'), () => cb.onRevive(true)), button('ghost', t('reviveNo'), () => cb.onRevive(false)));
    this.reviveEl.append(rc);

    // share card preview
    this.shareEl = el('div', 'screen modal share hidden');
    const shc = el('div', 'card');
    this.sharePre = el('pre', 'share-card');
    this.sharePre.dataset.testid = 'share-card';
    this.shareStatus = el('div', 'over-stats');
    const copy = button('primary', t('copy'), () => void this.copyShare());
    shc.append(el('h2', '', t('shareCard')), this.sharePre, this.shareStatus, copy, button('ghost', t('close'), () => hide(this.shareEl)));
    this.shareEl.append(shc);

    // customize (themes + ball skins) with a live preview canvas
    this.cosmetics = el('div', 'screen modal cosmetics hidden');
    const cosCard = el('div', 'card wide cos-card');
    this.skinCanvas = el('canvas', 'skin-preview');
    this.skinCanvas.width = 600;
    this.skinCanvas.height = 240;
    this.skinCanvas.dataset.testid = 'skin-preview';
    this.cosShards = el('div', 'lab-shards');
    this.cosBody = el('div', 'cos-body');
    const cosClose = button('primary', t('close'), () => { cb.onClick(); this.closeCosmetics(); });
    cosClose.dataset.testid = 'cos-close';
    cosCard.append(el('h2', '', t('customizeTitle')), this.skinCanvas, this.cosShards, this.cosBody, cosClose);
    this.cosmetics.append(cosCard);
    // GOLD purchase confirm
    this.confirmEl = el('div', 'screen modal skin-confirm hidden');
    const cfc = el('div', 'card');
    this.confirmText = el('div', 'over-stats');
    const yes = button('primary', t('buy'), (e) => {
      const id = this.confirmSkin;
      hide(this.confirmEl);
      if (id) cb.onBuySkin(id, e);
    });
    yes.dataset.testid = 'skin-buy-yes';
    const no = button('ghost', t('cancel'), () => { cb.onClick(); hide(this.confirmEl); });
    no.dataset.testid = 'skin-buy-no';
    cfc.append(el('h2', '', t('skinBuyTitle')), el('div', 'chest-icon gold-icon'), this.confirmText, yes, no);
    this.confirmEl.append(cfc);
    registerBack(this.cosmetics, 'cosmetics', () => this.closeCosmetics());
    registerBack(this.confirmEl, 'skinConfirm', () => hide(this.confirmEl));
    // PRISM OVERDRIVE viewport vignette (spectral glow pulsing in from the screen edges)
    this.feverFx = el('div', 'fever-fx');
    this.feverFx.dataset.testid = 'fever-vignette';
    this.feverFx.setAttribute('aria-hidden', 'true');

    registerBack(this.settings, 'settings', () => this.closeSettings());
    registerBack(this.lab, 'lab', () => this.closeLab());
    registerBack(this.shareEl, 'share', () => hide(this.shareEl));
    // back on the daily chest = claim it (the reward is never lost to a stray back press)
    registerBack(this.chest, 'chest', () => claim.click());

    // desktop side panels (CSS shows them only on wide screens)
    this.sideL = el('div', 'side side-l hidden');
    this.sideR = el('div', 'side side-r hidden');

    for (const m of [this.settings, this.pause, this.over, this.lab, this.chest, this.reviveEl, this.shareEl, this.cosmetics, this.confirmEl]) {
      m.addEventListener('pointerdown', (e) => e.stopPropagation());
      m.addEventListener('click', (e) => e.stopPropagation());
    }

    this.toastEl = el('div', 'toast hidden');

    // FTUE tutorial card (non-blocking: taps go through to the board)
    this.tutorial = el('div', 'tutorial hidden');
    this.tutorial.dataset.testid = 'tutorial';
    this.tutStep = el('span', 'tut-step');
    this.tutText = el('span', 'tut-text');
    this.tutText.dataset.testid = 'tut-text';
    const skip = button('ghost tut-skip', t('tutSkip'), () => cb.onSkipTutorial());
    skip.dataset.testid = 'tut-skip';
    this.tutorial.append(this.tutStep, this.tutText, skip);

    // "rotate to portrait" (CSS shows it on touch devices in landscape)
    const rot = el('div', 'rotate-overlay');
    rot.dataset.testid = 'rotate';
    rot.append(el('div', 'rotate-icon'), el('div', 'rotate-text', t('rotate')));

    this.noticeEl = el('div', 'screen notice hidden');
    this.noticeEl.dataset.testid = 'notice';

    // canvas mode-switch veil: 180 ms fade
    this.veil = el('div', 'veil');
    root.append(this.feverFx, this.veil, this.tutorial, this.noticeEl, rot, this.splash, this.title, this.sideL, this.sideR, this.pauseBtn, this.pause, this.over,
      this.reviveEl, this.lab, this.chest, this.shareEl, this.settings, this.cosmetics, this.confirmEl, this.toastEl);
  }

  hideSplash(): void {
    this.splash.classList.add('fade');
    window.setTimeout(() => this.splash.remove(), 400);
  }

  // ───────────── title hub ─────────────

  showTitle(v: TitleView): void {
    this.renderTitle(v);
    show(this.title);
    this.pauseBtn.classList.add('hidden');
    hide(this.over);
    hide(this.pause);
    hide(this.reviveEl);
    this.showSides(false);
  }

  renderTitle(v: TitleView): void {
    this.chips.textContent = '';
    const shard = el('div', 'chip shard-chip', `◆ ${fmt(v.shards)}`);
    shard.dataset.testid = 'shards';
    const streak = el('div', 'chip', `🔥 ${t('streak', { n: v.streak })}${v.shield ? ' · 🛡' : ''}`);
    streak.title = v.shield ? t('shield') : '';
    const acc = button('chip acct-chip', '', () => { this.cb.onClick(); this.cb.onOpenAccount(); });
    acc.dataset.testid = 'account';
    acc.append(el('span', '', `👤 ${v.account.nickname ?? t('signIn')}`));
    if (v.account.local) acc.append(el('span', 'badge-mode local', t('deviceAccount')));
    this.chips.append(shard, acc, streak);
    // P0-4: casual best, big, right under the logo (+ celebration after a new record)
    this.titleBest.textContent = '';
    this.titleBest.classList.toggle('celebrate', v.newBest);
    if (v.best > 0) {
      const lab = el('div', 'best-label', v.newBest ? t('newBestTitle') : t('bestLabel'));
      const num = el('div', 'best-num', fmt(v.best));
      num.dataset.testid = 'title-best';
      this.titleBest.append(lab, num);
    }

    this.dailyCard.textContent = '';
    const head = el('div', 'daily-head');
    head.append(el('span', 'daily-title', t('daily')), el('span', 'daily-key', `#${v.dailyKey}`));
    const status = el('div', 'daily-status', v.dailyRecord === null ? t('dailyNone') : t('dailyDone', { score: fmt(v.dailyRecord) }));
    const meta = el('div', 'daily-meta', `${t('dailyLeft', { t: v.countdown })}${v.dailyBest > 0 ? ` · ${t('dailyBest', { n: fmt(v.dailyBest) })}` : ''}`);
    meta.dataset.role = 'countdown';
    const go = button(v.dailyRecord === null ? 'primary daily-go' : 'daily-go', v.dailyRecord === null ? t('dailyGo') : t('dailyPractice'), () => this.cb.onDaily());
    go.dataset.testid = 'daily';
    const txt = el('div', 'daily-text');
    txt.append(head, status, meta);
    this.dailyCard.append(txt, go);

    this.missionsBox.textContent = '';
    this.missionsBox.append(el('div', 'missions-title', t('missions')));
    for (const m of v.missions) this.missionsBox.append(this.missionRow(m));
    this.titleStats.textContent = v.plays > 0 ? `${t('plays')} ${v.plays} · ${t('destroyed')} ${fmt(v.destroyed)}` : '';
  }

  updateCountdown(text: string, best: number): void {
    const m = this.dailyCard.querySelector('[data-role="countdown"]');
    if (m) m.textContent = `${t('dailyLeft', { t: text })}${best > 0 ? ` · ${t('dailyBest', { n: fmt(best) })}` : ''}`;
  }

  private missionRow(m: MissionView): HTMLElement {
    const r = el('div', `mission ${m.done ? 'done' : ''}`);
    const label = el('div', 'mission-label');
    label.append(el('span', '', `${m.done ? '✓ ' : ''}${missionText(m.mission)}`), el('span', 'mission-reward', `◆${m.mission.reward}`));
    const bar = el('div', 'bar');
    const fill = el('div', 'fill');
    fill.style.width = `${Math.round((Math.min(m.progress, m.mission.target) / m.mission.target) * 100)}%`;
    bar.append(fill);
    r.append(label, bar, el('div', 'mission-num', missionProgressText(m.mission.kind, m.progress, m.mission.target)));
    return r;
  }

  // ───────────── in game ─────────────

  showGame(): void {
    hide(this.title);
    hide(this.over);
    hide(this.pause);
    hide(this.reviveEl);
    this.pauseBtn.classList.remove('hidden');
    this.showSides(true);
  }

  private showSides(on: boolean): void {
    this.sideL.classList.toggle('hidden', !on);
    this.sideR.classList.toggle('hidden', !on);
  }

  /** desktop margin panels: missions on the left, run info on the right */
  renderSides(missions: MissionView[], runLines: string[]): void {
    this.sideL.textContent = '';
    this.sideL.append(el('div', 'missions-title', t('missions')));
    for (const m of missions) this.sideL.append(this.missionRow(m));
    this.sideR.textContent = '';
    this.sideR.append(el('div', 'missions-title', t('sideRun')));
    for (const l of runLines) this.sideR.append(el('div', 'side-line', l));
  }

  showPause(on: boolean, note = ''): void {
    this.pauseNote.textContent = note;
    this.pauseNote.classList.toggle('hidden', !note);
    if (on) show(this.pause); else hide(this.pause);
    if (!on) this.closeSettings();
  }

  showRevive(on: boolean): void {
    if (on) show(this.reviveEl); else hide(this.reviveEl);
    this.pauseBtn.classList.toggle('hidden', on);
  }

  showOver(o: { score: number; best: number; isBest: boolean; stats: string; shards: number; title: string; note: string; breakdown?: [string, number][] }, onCountTick: () => void): void {
    // v1.5.0: where this run's shards came from (rows fade in one by one)
    this.overBreak.textContent = '';
    (o.breakdown ?? []).forEach(([label, n], i) => {
      const r = el('div', 'sb-row');
      r.style.animationDelay = `${0.35 + i * 0.12}s`;
      r.append(el('span', '', label), el('span', 'sb-n', `+${fmt(n)} ◆`));
      this.overBreak.append(r);
    });
    this.pauseBtn.classList.add('hidden');
    this.showSides(false);
    show(this.over);
    this.overTitle.textContent = o.title;
    this.overBadge.classList.toggle('hidden', !o.isBest);
    this.overBest.textContent = `${t('best')} ${fmt(o.best)}`;
    this.overStats.textContent = o.stats;
    this.overNote.textContent = o.note;
    this.overSubmit.textContent = '';
    this.retryBtn.classList.remove('focus-pulse');
    this.over.classList.remove('quick-retry');
    this.overShards.textContent = '';
    cancelAnimationFrame(this.countRaf);
    const start = performance.now();
    const dur = Math.min(1400, 500 + o.score / 40);
    let lastShown = -1;
    let lastBucket = -1;
    const step = (now: number): void => {
      const k = Math.min(1, (now - start) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      const v = Math.round(o.score * e);
      if (v !== lastShown) {
        this.overScore.textContent = fmt(v);
        this.overShards.textContent = t('earned', { n: fmt(Math.round(o.shards * e)) });
        const bucket = ((v / Math.max(1, o.score)) * 16) | 0; // ~16 ticks per count-up
        if (bucket !== lastBucket) { lastBucket = bucket; onCountTick(); }
        lastShown = v;
      }
      if (k < 1) this.countRaf = requestAnimationFrame(step);
      else {
        this.overShards.textContent = t('earned', { n: fmt(o.shards) });
        this.overShards.dataset.final = String(o.shards);
        if (o.isBest) this.overBadge.classList.add('pop');
      }
    };
    this.overBadge.classList.remove('pop');
    delete this.overShards.dataset.final;
    this.countRaf = requestAnimationFrame(step);
  }

  /** leaderboard submission outcome under the game-over stats */
  setSubmitNote(text: string): void {
    this.overSubmit.textContent = text;
  }

  /** First game over: focus "Play again" 0.6 s in, so one tap / Enter restarts. */
  focusRetry(delay = 600): void {
    this.over.classList.remove('quick-retry');
    window.setTimeout(() => {
      if (this.over.classList.contains('hidden')) return;
      this.retryBtn.focus({ preventScroll: true });
      this.retryBtn.classList.add('focus-pulse');
      this.over.classList.add('quick-retry');
    }, delay);
  }

  // ───────────── tutorial ─────────────

  showTutorial(step: number, text: string): void {
    this.tutStep.textContent = t('tutStep', { n: step });
    this.tutText.textContent = text;
    this.tutorial.dataset.step = String(step);
    show(this.tutorial);
  }

  hideTutorial(): void {
    hide(this.tutorial);
  }

  /** brief veil fade for canvas-side mode switches (title ↔ board) */
  fadeVeil(): void {
    this.veil.classList.remove('fading');
    void this.veil.offsetWidth; // restart the animation
    this.veil.classList.add('fading');
  }

  hideOver(): void {
    hide(this.over);
  }

  // ───────────── lab ─────────────

  openLab(view: () => LabView): void {
    this.labView = view;
    this.renderLab();
    show(this.lab);
  }

  closeLab(): void {
    hide(this.lab);
  }

  /** id of the card to pulse after a purchase */
  bought: UpgradeId | null = null;

  renderLab(): void {
    if (!this.labView) return;
    const v = this.labView();
    this.labShards.textContent = `◆ ${t('owned', { n: fmt(v.shards) })}`;
    this.labShards.dataset.testid = 'lab-shards';
    // v1.5.0 Lab rank: total upgrade levels bought / all levels, with a bar
    const rank = UPGRADES.reduce((n, u) => n + v.levels[u.id], 0), rankMax = UPGRADES.reduce((n, u) => n + u.costs.length, 0);
    this.labRank.textContent = '';
    const rb = el('div', 'bar'); const rf = el('div', 'fill'); rf.style.width = `${Math.round((rank / rankMax) * 100)}%`; rb.append(rf);
    this.labRank.append(el('span', '', t('labRank', { n: rank, max: rankMax })), rb);
    this.labBody.textContent = '';
    for (const u of UPGRADES) {
      const lv = v.levels[u.id];
      const max = maxLevel(u.id);
      const cost = lv < max ? u.costs[lv]! : null;
      const card = el('div', `up-card ${cost === null ? 'maxed' : ''} ${this.bought === u.id ? 'bought' : ''}`);
      const pips = el('div', 'pips');
      const justBought = this.bought === u.id;
      for (let i = 0; i < max; i++) pips.append(el('span', i < lv ? (justBought && i === lv - 1 ? 'on new' : 'on') : ''));
      const fx = el('div', 'up-fx', upgradeFx(u.id, lv));
      const next = cost === null ? null : el('div', 'up-next', `→ ${upgradeFx(u.id, lv + 1)}`);
      const btn = button(cost !== null && v.shards >= cost ? 'primary up-buy' : 'up-buy',
        cost === null ? t('maxed') : `◆ ${fmt(cost)}`, (e) => this.cb.onBuy(u.id, e));
      btn.disabled = cost === null || v.shards < cost;
      btn.dataset.testid = `buy-${u.id}`;
      if (justBought) {
        // purchase payoff: ribbon + "Lv a → b" on the card that just levelled
        const rib = el('div', 'up-ribbon', `${t('labLevelUp')} Lv${lv - 1} → Lv${lv}`);
        rib.dataset.testid = 'up-ribbon';
        card.append(rib);
      }
      card.append(el('div', 'up-name', t(`u_${u.id}` as StrKey)), pips, fx);
      if (next) card.append(next);
      card.append(btn);
      this.labBody.append(card);
    }
    this.bought = null;
  }

  // ───────────── chest ─────────────

  showChest(amount: number, day: number): void {
    this.chestAmount.textContent = `◆ ${fmt(amount)}`;
    this.chestDay.textContent = t('chestDay', { d: day });
    show(this.chest);
  }

  hideChest(): void {
    hide(this.chest);
  }

  // ───────────── share ─────────────

  showShareCard(text: string, status: string): void {
    this.sharePre.textContent = text;
    this.shareStatus.textContent = status;
    show(this.shareEl);
  }

  private async copyShare(): Promise<void> {
    this.cb.onClick();
    try {
      await navigator.clipboard.writeText(this.sharePre.textContent ?? '');
      this.shareStatus.textContent = t('copied');
    } catch {
      const r = document.createRange();
      r.selectNodeContents(this.sharePre);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(r);
      this.shareStatus.textContent = t('copyFail');
    }
  }

  // ───────────── settings ─────────────

  openSettings(): void {
    this.renderSettings();
    show(this.settings);
  }

  closeSettings(): void {
    hide(this.settings);
  }

  get settingsOpen(): boolean {
    return !this.settings.classList.contains('hidden');
  }

  private renderSettings(): void {
    const s = this.getSettings();
    this.settingsBody.textContent = '';
    const toggle = (key: 'music' | 'sfx' | 'preview' | 'reduceShake', label: string): void => {
      const r = el('div', 'set-row');
      const tg = button(`toggle ${s[key] ? 'on' : ''}`, s[key] ? t('on') : t('off'), () => {
        const next = { ...this.getSettings(), [key]: !this.getSettings()[key] };
        this.cb.onSettingsChange(next);
        this.cb.onClick();
        this.renderSettings();
      });
      tg.setAttribute('role', 'switch');
      tg.setAttribute('aria-checked', String(s[key]));
      tg.dataset.testid = `set-${key}`;
      r.append(el('span', '', label), tg);
      this.settingsBody.append(r);
    };
    const segmented = <V extends string | number>(label: string, id: string, cur: V, opts: [V, string][], set: (v: V) => void): void => {
      const r = el('div', 'set-row seg-row');
      const seg = el('div', 'seg');
      seg.setAttribute('role', 'radiogroup');
      for (const [v, name] of opts) {
        const b = button(`seg-btn ${cur === v ? 'on' : ''}`, name, () => { set(v); this.cb.onClick(); this.renderSettings(); });
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(cur === v));
        b.dataset.testid = `${id}-${v}`;
        seg.append(b);
      }
      r.append(el('span', '', label), seg);
      this.settingsBody.append(r);
    };
    toggle('music', t('music'));
    toggle('sfx', t('sfx'));
    toggle('preview', t('preview'));
    segmented(t('quality'), 'quality', s.quality, [['auto', t('q_auto')], ['high', t('q_high')], ['medium', t('q_medium')], ['low', t('q_low')]],
      (v) => this.cb.onSettingsChange({ ...this.getSettings(), quality: v }));
    this.settingsBody.append(el('div', 'set-label', t('accessibility')));
    segmented(t('haptics'), 'haptics', s.haptics, [[0, t('h_0')], [1, t('h_1')], [2, t('h_2')]],
      (v) => this.cb.onSettingsChange({ ...this.getSettings(), haptics: v }));
    toggle('reduceShake', t('reduceShake'));
    // legal (store requirement: privacy policy reachable in-app)
    const legal = el('div', 'legal');
    for (const [slug, label] of [['privacy', t('privacy')], ['terms', t('terms')]] as const) {
      const a = el('a', 'legal-link', label);
      a.href = `${LEGAL_BASE}${slug}/?lang=${lang}`;
      a.target = '_blank';
      a.rel = 'noopener';
      a.dataset.testid = `legal-${slug}`;
      legal.append(a);
    }
    this.settingsBody.append(legal);
    // v1.4.0: themes + ball skins moved to the Customize screen
    const cos = button('cos-open', `🎨 ${t('customize')}`, () => { this.cb.onClick(); this.openCosmetics(); });
    cos.dataset.testid = 'open-cosmetics';
    this.settingsBody.append(cos);
  }

  // ───────────── customize (themes + ball skins) ─────────────

  openCosmetics(): void {
    this.renderCosmetics();
    show(this.cosmetics);
  }

  closeCosmetics(): void {
    hide(this.confirmEl);
    hide(this.cosmetics);
  }

  /** true while the preview canvas should animate */
  get cosmeticsOpen(): boolean {
    return !this.cosmetics.classList.contains('hidden');
  }

  renderCosmetics(): void {
    const tv = this.getThemes();
    const sv = this.cb.skinView();
    this.cosShards.textContent = `◆ ${t('owned', { n: fmt(sv.shards) })}`;
    this.cosBody.textContent = '';
    // themes
    this.cosBody.append(el('div', 'set-label', t('themes')));
    const grid = el('div', 'cos-grid');
    for (const th of THEMES) {
      const unlocked = tv.unlocked.includes(th.id);
      const rule = THEME_RULES.find((r) => r.id === th.id)!;
      const b = button(`cos-item ${tv.current === th.id ? 'on' : ''} ${unlocked ? '' : 'locked'}`, '', () => {
        this.cb.onSettingsChange({ ...this.getSettings(), theme: th.id });
        this.cb.onClick();
        this.renderCosmetics();
      });
      b.disabled = !unlocked;
      b.dataset.testid = `theme-${th.id}`;
      const sw = el('div', 'swatch');
      sw.style.background = `linear-gradient(135deg, ${th.swatch[0]}, ${th.swatch[1]} 55%, ${th.swatch[2]})`;
      sw.style.boxShadow = `inset 0 0 0 3px ${th.bg}`;
      const txt = el('div', 'cos-txt');
      txt.append(el('div', 'theme-name', t(`t_${th.id}` as StrKey)));
      if (tv.current === th.id) txt.append(el('div', 'cos-state', t('selected')));
      else if (!unlocked && rule.need) {
        const v = Math.min(rule.need.value, tv.stats[rule.need.kind] ?? 0);
        txt.append(el('div', 'theme-lock', `🔒 ${t(`lock_${rule.need.kind}` as StrKey, { n: rule.need.value })} (${fmt(v)}/${fmt(rule.need.value)})`),
          progressBar(v, rule.need.value));
      }
      b.append(sw, txt);
      grid.append(b);
    }
    this.cosBody.append(grid);
    // ball skins
    this.cosBody.append(el('div', 'set-label', t('ballSkins')));
    const sg = el('div', 'cos-grid');
    for (const r of SKIN_RULES) {
      const look = SKINS.find((k) => k.id === r.id)!;
      const unlocked = sv.unlocked.includes(r.id);
      const shop = r.price !== undefined && !unlocked;
      const afford = shop && sv.shards >= r.price!;
      const b = button(`cos-item skin ${sv.current === r.id ? 'on' : ''} ${unlocked ? '' : 'locked'}`, '', () => {
        this.cb.onClick();
        if (unlocked) { this.cb.onSelectSkin(r.id); this.renderCosmetics(); return; }
        if (afford) {
          this.confirmSkin = r.id;
          this.confirmText.textContent = t('skinBuyText', { n: fmt(r.price!) });
          show(this.confirmEl);
        }
      });
      b.disabled = !unlocked && !afford;
      b.dataset.testid = `skin-${r.id}`;
      const sw = el('div', 'swatch skin-swatch');
      sw.style.background = look.swatch;
      const txt = el('div', 'cos-txt');
      txt.append(el('div', 'theme-name', t(`s_${r.id}` as StrKey)));
      if (sv.current === r.id) txt.append(el('div', 'cos-state', t('selected')));
      else if (shop) txt.append(el('div', `cos-price ${afford ? 'ok' : ''}`, t('skinPrice', { n: fmt(r.price!) })));
      else if (!unlocked && r.need) {
        const p = skinProgress(r.id, sv.stats);
        txt.append(el('div', 'theme-lock', `🔒 ${t(`sk_${r.need.kind}` as StrKey, { n: fmt(r.need.value) })} (${fmt(p.value)}/${fmt(p.goal)})`), progressBar(p.value, p.goal));
      }
      b.append(sw, txt);
      sg.append(b);
    }
    this.cosBody.append(sg);
  }

  /** PRISM OVERDRIVE viewport vignette on/off (class only; CSS fades it 0.15 s in / 0.3 s out) */
  setFever(on: boolean): void {
    this.feverFx.classList.toggle('on', on);
  }

  /** small notice in the HUD corner (top-left of the board's HUD band): never covers board/launcher */
  notice(msg: string, ms = 3000): void {
    this.noticeEl.textContent = msg;
    show(this.noticeEl);
    window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => hide(this.noticeEl), ms);
  }

  /** one-time gimmick tip: same toast, placed in the strip above the launcher (never over the board) */
  tip(msg: string, ms = 3600): void {
    this.toast(msg, ms);
    this.toastEl.classList.add('tip');
    this.toastEl.dataset.testid = 'tip';
    // two lines max in the HUD strip; if it still overflows, one font step down (full text, no "…")
    const e = this.toastEl;
    if (e.scrollHeight > e.clientHeight + 1) e.classList.add('tip-sm');
  }

  toast(msg: string, ms = 1800): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('tip', 'tip-sm');
    delete this.toastEl.dataset.testid;
    this.toastEl.classList.remove('hidden');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.add('hidden'), ms);
  }
}

function progressBar(v: number, goal: number): HTMLElement {
  const bar = el('div', 'bar cos-bar');
  const fill = el('div', 'fill');
  fill.style.width = `${Math.round((Math.min(v, goal) / Math.max(1, goal)) * 100)}%`;
  bar.append(fill);
  return bar;
}

const BRUSH_SVG =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18.4 2.6a2 2 0 0 1 2.9 2.9L12 14.8 9.2 12z"/><path d="M9 12.5c-2.4 0-4 1.7-4 4 0 1.6-1 2.6-2 3 1 .9 2.6 1.5 4.3 1.5 3 0 5.2-2.1 5.2-4.8"/></svg>';

const GEAR_SVG =
  '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
const PAUSE_SVG =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>';
