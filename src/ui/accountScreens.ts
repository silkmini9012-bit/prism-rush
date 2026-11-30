// Account / profile / leaderboard modals (DOM). Talks to the Account controller only.
import type { LbEntry, LbResult, Period } from '../core/leaderboard';
import { totalPurchases, UPGRADES } from '../core/meta';
import { achievementStates } from '../core/achievements';
import { AuthError } from '../platform/auth';
import type { Account } from './account';
import { StrKey, t } from './i18n';
import { button, el, hide, registerBack, show } from './screens';
import type { Progress } from './progress';

const fmt = (n: number): string => n.toLocaleString();
const MAX_LAB = UPGRADES.reduce((n, u) => n + u.costs.length, 0);

export function errorText(e: unknown): string {
  const code = e instanceof AuthError ? e.code : 'unknown';
  return t(`e_${code.replace(/-/g, '_')}` as StrKey) + (e instanceof AuthError && code === 'unknown' && e.message !== 'unknown' ? ` (${e.message})` : '');
}

function input(type: string, label: string, testid: string, autocomplete: string): HTMLInputElement {
  const i = el('input', 'field');
  i.type = type;
  i.placeholder = label;
  i.setAttribute('aria-label', label);
  i.autocomplete = autocomplete as AutoFill;
  i.dataset.testid = testid;
  i.addEventListener('pointerdown', (e) => e.stopPropagation());
  i.addEventListener('keydown', (e) => e.stopPropagation());
  return i;
}

export class AccountScreens {
  private modal: HTMLElement;
  private body: HTMLElement;
  private lb: HTMLElement;
  private lbBody: HTMLElement;
  private lbTabs: HTMLButtonElement[] = [];
  private period: Period = 'daily';
  private tab: 'signin' | 'signup' = 'signup';
  private confirmDelete = false;

  constructor(root: HTMLElement, private acct: Account, private progress: Progress, private hooks: { click(): void; toast(m: string): void; changed(): void }) {
    this.modal = el('div', 'screen modal account hidden');
    const card = el('div', 'card wide');
    this.body = el('div', 'account-body');
    card.append(this.body, button('ghost', t('close'), () => { hooks.click(); this.close(); }));
    this.modal.append(card);

    this.lb = el('div', 'screen modal leaderboard hidden');
    const lc = el('div', 'card wide');
    const tabs = el('div', 'tabs');
    for (const [p, k] of [['daily', 'lbToday'], ['weekly', 'lbWeek'], ['all', 'lbAll']] as const) {
      const b = button('tab', t(k), () => { hooks.click(); this.period = p; void this.loadLb(); });
      b.dataset.period = p;
      b.dataset.testid = `lb-${p}`;
      this.lbTabs.push(b);
      tabs.append(b);
    }
    this.lbBody = el('div', 'lb-body');
    this.lbBody.dataset.testid = 'lb-body';
    lc.append(el('h2', '', t('leaderboard')), tabs, this.lbBody, el('div', 'over-stats lb-hint', t('lbHint')),
      button('primary', t('close'), () => { hooks.click(); hide(this.lb); }));
    this.lb.append(lc);
    for (const m of [this.modal, this.lb]) {
      m.addEventListener('pointerdown', (e) => e.stopPropagation());
      m.addEventListener('click', (e) => e.stopPropagation());
    }
    root.append(this.modal, this.lb);
    registerBack(this.modal, 'account', () => this.close());
    registerBack(this.lb, 'leaderboard', () => hide(this.lb));
  }

  // ───────────── account / profile ─────────────

  open(): void {
    this.confirmDelete = false;
    this.render();
    show(this.modal);
  }

  close(): void {
    hide(this.modal);
  }

  private render(): void {
    const s = this.acct.session;
    this.body.textContent = '';
    const head = el('div', 'acct-head');
    head.append(el('h2', '', s && !s.guest ? t('profile') : t('account')),
      el('span', `badge-mode ${this.acct.mode}`, this.acct.mode === 'local' ? t('deviceAccount') : t('cloudAccount')));
    this.body.append(head);
    if (s) this.body.append(this.profileBlock());
    if (!s || s.guest) {
      this.body.append(el('div', 'over-stats', s ? t('guestNote') : t('signedOutNote')));
      this.body.append(this.authForm());
      if (!s) {
        const g = button('', t('playAsGuest'), () => void this.run(async () => { await this.acct.startGuest(); }));
        g.dataset.testid = 'guest';
        this.body.append(g);
      }
    } else {
      const out = button('', t('signOut'), () => void this.run(async () => { await this.acct.signOut(); this.hooks.toast(t('signedOutToast')); }));
      out.dataset.testid = 'signout';
      this.body.append(out);
      if (!this.confirmDelete) {
        const del = button('ghost danger', t('deleteAccount'), () => { this.confirmDelete = true; this.render(); });
        del.dataset.testid = 'delete';
        this.body.append(del);
      } else {
        const box = el('div', 'confirm');
        const yes = button('danger-solid', t('deleteYes'), () => void this.run(async () => { await this.acct.deleteAccount(); this.hooks.toast(t('deletedToast')); }));
        yes.dataset.testid = 'delete-yes';
        const row = el('div', 'row');
        row.append(button('', t('cancel'), () => { this.confirmDelete = false; this.render(); }), yes);
        box.append(el('div', 'over-stats', t('deleteConfirm')), row);
        this.body.append(box);
      }
    }
    if (this.acct.mode === 'local') this.body.append(el('div', 'over-note', t('deviceNote')));
  }

  private profileBlock(): HTMLElement {
    const s = this.acct.session!;
    const d = this.progress.data;
    const box = el('div', 'profile');
    const nickRow = el('div', 'nick-row');
    const nick = input('text', t('nickname'), 'nick-edit', 'nickname');
    nick.value = s.nickname;
    nick.maxLength = 16;
    const save = button('', t('save'), () => void this.run(async () => { await this.acct.rename(nick.value); }));
    save.dataset.testid = 'nick-save';
    nickRow.append(nick, save);
    const stats = el('div', 'stat-grid');
    const stat = (k: StrKey, v: string, id: string): void => {
      const c = el('div', 'stat');
      const val = el('div', 'stat-v', v);
      val.dataset.testid = id;
      c.append(val, el('div', 'stat-k', t(k)));
      stats.append(c);
    };
    stat('totalPlays', fmt(d.plays), 'stat-plays');
    stat('bestScore', fmt(d.best), 'stat-best');
    stat('streakStat', `🔥 ${d.streak.current}`, 'stat-streak');
    stat('labSummary', `${totalPurchases(d.upgrades)}/${MAX_LAB}`, 'stat-lab');
    const ups = el('div', 'up-summary');
    for (const u of UPGRADES) {
      const lv = d.upgrades[u.id];
      ups.append(el('span', lv > 0 ? 'on' : '', `${t(`u_${u.id}` as StrKey)} ${lv}/${u.costs.length}`));
    }
    // achievements (12, derived from lifetime records)
    const achWrap = el('div', 'ach');
    achWrap.append(el('div', 'missions-title', t('achievements')));
    const grid = el('div', 'ach-grid');
    grid.dataset.testid = 'achievements';
    for (const a of achievementStates(d)) {
      const c = el('div', `ach-item ${a.done ? 'done' : ''}`);
      c.title = t(`ad_${a.id}` as StrKey);
      c.append(el('div', 'ach-icon', a.done ? '◆' : '◇'), el('div', 'ach-name', t(`a_${a.id}` as StrKey)),
        el('div', 'ach-desc', t(`ad_${a.id}` as StrKey)));
      const bar = el('div', 'bar');
      const fill = el('div', 'fill');
      fill.style.width = `${Math.round((a.value / a.target) * 100)}%`;
      bar.append(fill);
      c.append(bar);
      grid.append(c);
    }
    achWrap.append(grid);
    box.append(nickRow, stats, ups, achWrap);
    if (s.email) box.append(el('div', 'over-note', s.email));
    return box;
  }

  private authForm(): HTMLElement {
    const f = el('form', 'auth-form');
    const tabs = el('div', 'tabs');
    const tUp = button(`tab ${this.tab === 'signup' ? 'on' : ''}`, t('signUp'), () => { this.tab = 'signup'; this.render(); });
    tUp.dataset.testid = 'tab-signup';
    const tIn = button(`tab ${this.tab === 'signin' ? 'on' : ''}`, t('signIn'), () => { this.tab = 'signin'; this.render(); });
    tIn.dataset.testid = 'tab-signin';
    tabs.append(tUp, tIn);
    const email = input('email', t('email'), 'email', 'email');
    const pw = input('password', t('password'), 'password', this.tab === 'signup' ? 'new-password' : 'current-password');
    const nick = input('text', t('nickname'), 'nickname', 'nickname');
    nick.maxLength = 16;
    const err = el('div', 'form-error');
    err.dataset.testid = 'auth-error';
    const submit = button('primary', this.tab === 'signup' ? t('signUp') : t('signIn'), () => void go());
    submit.dataset.testid = 'auth-submit';
    const go = async (): Promise<void> => {
      err.textContent = '';
      submit.disabled = true;
      try {
        if (this.tab === 'signup') await this.acct.signUp(email.value, pw.value, nick.value);
        else await this.acct.signIn(email.value, pw.value);
        this.hooks.toast(t('welcome', { n: this.acct.session?.nickname ?? '' }));
        this.hooks.changed();
        this.render();
      } catch (e) {
        err.textContent = errorText(e);
        submit.disabled = false;
      }
    };
    f.addEventListener('submit', (e) => { e.preventDefault(); void go(); });
    f.append(tabs, email, pw);
    if (this.tab === 'signup') f.append(nick);
    f.append(err, submit);
    return f;
  }

  private async run(fn: () => Promise<void>): Promise<void> {
    this.hooks.click();
    try {
      await fn();
    } catch (e) {
      this.hooks.toast(errorText(e));
    }
    this.hooks.changed();
    this.render();
  }

  // ───────────── leaderboard ─────────────

  openLeaderboard(period: Period = 'daily'): void {
    this.period = period;
    show(this.lb);
    void this.loadLb();
  }

  private async loadLb(): Promise<void> {
    for (const b of this.lbTabs) b.classList.toggle('on', b.dataset.period === this.period);
    this.lbBody.textContent = '';
    this.lbBody.dataset.state = 'loading';
    this.lbBody.append(el('div', 'lb-state', t('lbLoading')));
    const want = this.period;
    let res: LbResult | null = null;
    try {
      res = await this.acct.leaderboard(want);
    } catch {
      res = null;
    }
    if (want !== this.period) return; // tab switched meanwhile
    this.lbBody.textContent = '';
    if (!res) {
      this.lbBody.dataset.state = 'offline';
      this.lbBody.append(el('div', 'lb-state', t('lbOffline')));
      return;
    }
    if (res.top.length === 0) {
      this.lbBody.dataset.state = 'empty';
      this.lbBody.append(el('div', 'lb-state', t('lbEmpty')));
      return;
    }
    this.lbBody.dataset.state = 'ready';
    const list = el('ol', 'lb-list');
    for (const e of res.top) list.append(this.row(e));
    if (res.around.length) {
      list.append(el('li', 'lb-gap', '⋯'));
      for (const e of res.around) list.append(this.row(e));
    }
    this.lbBody.append(list, el('div', 'over-note', t('lbTotal', { n: res.total })));
  }

  private row(e: LbEntry): HTMLElement {
    const li = el('li', `lb-row ${e.me ? 'me' : ''} ${e.rank <= 3 ? `top${e.rank}` : ''}`);
    li.append(el('span', 'lb-rank', `#${e.rank}`), el('span', 'lb-name', e.nickname + (e.me ? ` · ${t('lbYou')}` : '')),
      el('span', 'lb-lv', `LV ${e.level}`), el('span', 'lb-score', fmt(e.score)));
    if (e.me) li.dataset.testid = 'lb-me';
    return li;
  }
}
