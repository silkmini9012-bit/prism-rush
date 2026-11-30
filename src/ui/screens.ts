import { t } from './i18n';
import type { Settings } from './storage';

// DOM overlays for menus (crisp text, real buttons, ≥48px targets). The board + HUD are canvas.

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(cls: string, label: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', `btn ${cls}`, label);
  b.type = 'button';
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  // keep taps on buttons from reaching the canvas aim handler
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  return b;
}

export interface UiCallbacks {
  onPlay(): void;
  onPause(): void;
  onResume(): void;
  onRestart(): void;
  onHome(): void;
  onShare(): void;
  onSettingsChange(s: Settings): void;
  onClick(): void;
}

export class Screens {
  readonly root: HTMLElement;
  private splash: HTMLElement;
  private title: HTMLElement;
  private titleBest: HTMLElement;
  private titleStats: HTMLElement;
  private pauseBtn: HTMLButtonElement;
  private pause: HTMLElement;
  private over: HTMLElement;
  private overScore: HTMLElement;
  private overBadge: HTMLElement;
  private overStats: HTMLElement;
  private overBest: HTMLElement;
  private settings: HTMLElement;
  private settingsBody: HTMLElement;
  private toastEl: HTMLElement;
  private countRaf = 0;
  private toastTimer = 0;

  constructor(root: HTMLElement, private cb: UiCallbacks, private getSettings: () => Settings, version: string) {
    this.root = root;

    // splash
    this.splash = el('div', 'screen splash');
    const sl = el('div', 'splash-logo');
    sl.append(el('div', 'splash-tri'), el('div', 'splash-word', 'PRISM RUSH'));
    this.splash.append(sl);

    // title
    this.title = el('div', 'screen title hidden');
    const logo = el('h1', 'logo');
    logo.append(el('span', 'logo-a', 'PRISM'), el('span', 'logo-b', 'RUSH'));
    this.titleBest = el('div', 'title-best');
    const tap = el('div', 'tap', t('tapToPlay'));
    this.titleStats = el('div', 'title-stats');
    const gear = button('icon gear', '', () => {
      cb.onClick();
      this.openSettings();
    });
    gear.setAttribute('aria-label', t('settings'));
    gear.innerHTML = GEAR_SVG;
    const ver = el('div', 'version', t('version', { v: version }));
    const tag = el('div', 'tagline', t('tagline'));
    this.title.append(logo, tag, this.titleBest, tap, this.titleStats, gear, ver);
    this.title.addEventListener('click', () => cb.onPlay());

    // in-game pause button
    this.pauseBtn = button('icon pause-btn hidden', '', () => cb.onPause());
    this.pauseBtn.setAttribute('aria-label', t('paused'));
    this.pauseBtn.innerHTML = PAUSE_SVG;

    // pause
    this.pause = el('div', 'screen modal hidden');
    const pc = el('div', 'card');
    pc.append(
      el('h2', '', t('paused')),
      button('primary', t('resume'), () => cb.onResume()),
      button('', t('restart'), () => cb.onRestart()),
      button('', t('settings'), () => { cb.onClick(); this.openSettings(); }),
      button('ghost', t('home'), () => cb.onHome()),
    );
    this.pause.append(pc);

    // game over
    this.over = el('div', 'screen modal over hidden');
    const oc = el('div', 'card');
    this.overBadge = el('div', 'badge hidden', t('newBest'));
    this.overScore = el('div', 'big-score', '0');
    this.overBest = el('div', 'over-best');
    this.overStats = el('div', 'over-stats');
    const row = el('div', 'row');
    row.append(button('', t('share'), () => cb.onShare()), button('ghost', t('home'), () => cb.onHome()));
    oc.append(el('h2', '', t('gameOver')), this.overBadge, this.overScore, this.overBest, this.overStats,
      button('primary', t('retry'), () => cb.onRestart()), row);
    this.over.append(oc);

    // settings
    this.settings = el('div', 'screen modal settings hidden');
    const sc = el('div', 'card');
    this.settingsBody = el('div', 'settings-body');
    sc.append(el('h2', '', t('settings')), this.settingsBody, button('primary', t('close'), () => { cb.onClick(); this.closeSettings(); }));
    this.settings.append(sc);
    this.settings.addEventListener('click', (e) => e.stopPropagation());
    this.settings.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.pause.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.over.addEventListener('pointerdown', (e) => e.stopPropagation());

    this.toastEl = el('div', 'toast hidden');

    root.append(this.splash, this.title, this.pauseBtn, this.pause, this.over, this.settings, this.toastEl);
  }

  hideSplash(): void {
    this.splash.classList.add('fade');
    window.setTimeout(() => this.splash.remove(), 400);
  }

  showTitle(best: number, plays: number, destroyed: number): void {
    this.titleBest.textContent = best > 0 ? `${t('best')} ${best.toLocaleString()}` : '';
    this.titleStats.textContent = plays > 0 ? `${t('plays')} ${plays} · ${t('destroyed')} ${destroyed.toLocaleString()}` : '';
    this.title.classList.remove('hidden');
    this.pauseBtn.classList.add('hidden');
    this.over.classList.add('hidden');
    this.pause.classList.add('hidden');
  }

  showGame(): void {
    this.title.classList.add('hidden');
    this.over.classList.add('hidden');
    this.pause.classList.add('hidden');
    this.pauseBtn.classList.remove('hidden');
  }

  showPause(show: boolean): void {
    this.pause.classList.toggle('hidden', !show);
    if (!show) this.closeSettings();
  }

  showOver(score: number, best: number, isBest: boolean, stats: string, onCountTick: () => void): void {
    this.pauseBtn.classList.add('hidden');
    this.over.classList.remove('hidden');
    this.overBadge.classList.toggle('hidden', !isBest);
    this.overBest.textContent = `${t('best')} ${best.toLocaleString()}`;
    this.overStats.textContent = stats;
    cancelAnimationFrame(this.countRaf);
    const start = performance.now();
    const dur = Math.min(1400, 500 + score / 40);
    let lastShown = -1;
    let lastBucket = -1;
    const step = (now: number): void => {
      const k = Math.min(1, (now - start) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      const v = Math.round(score * e);
      if (v !== lastShown) {
        this.overScore.textContent = v.toLocaleString();
        const bucket = ((v / Math.max(1, score)) * 16) | 0; // ~16 ticks per count-up
        if (bucket !== lastBucket) { lastBucket = bucket; onCountTick(); }
        lastShown = v;
      }
      if (k < 1) this.countRaf = requestAnimationFrame(step);
      else if (isBest) this.overBadge.classList.add('pop');
    };
    this.overBadge.classList.remove('pop');
    this.countRaf = requestAnimationFrame(step);
  }

  hideOver(): void {
    this.over.classList.add('hidden');
  }

  openSettings(): void {
    this.renderSettings();
    this.settings.classList.remove('hidden');
  }

  closeSettings(): void {
    this.settings.classList.add('hidden');
  }

  get settingsOpen(): boolean {
    return !this.settings.classList.contains('hidden');
  }

  private renderSettings(): void {
    const s = this.getSettings();
    this.settingsBody.textContent = '';
    const rows: [keyof Settings, string][] = [['music', t('music')], ['sfx', t('sfx')], ['haptics', t('haptics')]];
    for (const [key, label] of rows) {
      const r = el('div', 'set-row');
      const tg = button(`toggle ${s[key] ? 'on' : ''}`, s[key] ? t('on') : t('off'), () => {
        const next = { ...this.getSettings(), [key]: !this.getSettings()[key] };
        this.cb.onSettingsChange(next);
        this.cb.onClick();
        this.renderSettings();
      });
      tg.setAttribute('role', 'switch');
      tg.setAttribute('aria-checked', String(s[key]));
      r.append(el('span', '', label), tg);
      this.settingsBody.append(r);
    }
  }

  toast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.add('hidden'), 1800);
  }
}

const GEAR_SVG =
  '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
const PAUSE_SVG =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>';
