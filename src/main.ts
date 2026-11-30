import './style.css';
import { Game } from './core/game';
import { assistAim } from './core/aim';
import { FLOOR_Y, LAUNCH_X, LAUNCH_Y, PHYS_DT, WORLD_W, COMBO_MAX } from './core/constants';
import { makeSeed } from './core/rng';
import { BlockType, Ev } from './core/types';
import { Renderer, AimState, HudInfo, Mode } from './render/renderer';
import { TYPE_CSS } from './render/palette';
import { Audio } from './audio/audio';
import { Screens } from './ui/screens';
import { t } from './ui/i18n';
import { load, save, SaveData, Settings } from './ui/storage';
import { buzz, hideNativeSplash, initPlatform, setHaptics, shareScore } from './platform/platform';

declare const __APP_VERSION__: string;

type State = 'boot' | 'title' | 'play' | 'paused' | 'dying' | 'over';

const MAX_FRAME_DT = 0.033;
const SLOWMO_TIME = 0.25;
const SLOWMO_SCALE = 0.35;
const HITSTOP_MIN = 0.035;
const HITSTOP_MAX = 0.09;
const HITSTOP_COOLDOWN = 0.12; // real seconds between hitstops so big volleys don't stutter
const DYING_TIME = 1.15;
const debug = new URLSearchParams(location.search).get('debug') === '1';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui') as HTMLElement;
const insetProbe = document.getElementById('safe') as HTMLElement;

const data: SaveData = load();
const game = new Game();
const renderer = new Renderer(canvas);
const audio = new Audio();
audio.setMusic(data.settings.music);
audio.setSfx(data.settings.sfx);
setHaptics(data.settings.haptics);

let state: State = 'boot';
let acc = 0;
let last = performance.now();
let hitstop = 0;
let hitstopCool = 0;
let slowmo = 0;
let dyingT = 0;
let firstShot = true;
let pointerId = -1;
const aim: AimState = { active: false, dx: 0, dy: -1 };
const tmp = { x: 0, y: 0 };
const hud: HudInfo = { best: data.best, levelLabel: t('level'), bestLabel: t('best'), hint: '' };

const screens = new Screens(uiRoot, {
  onPlay: () => startRun(),
  onPause: () => setPaused(true),
  onResume: () => setPaused(false),
  onRestart: () => startRun(),
  onHome: () => goTitle(),
  onShare: () => void doShare(),
  onSettingsChange: (s: Settings) => applySettings(s),
  onClick: () => audio.click(),
}, () => data.settings, __APP_VERSION__);

// ───────────────────────────── layout ─────────────────────────────

function readInsets(): void {
  const cs = getComputedStyle(insetProbe);
  renderer.setInsets(parseFloat(cs.paddingTop) || 0, parseFloat(cs.paddingRight) || 0,
    parseFloat(cs.paddingBottom) || 0, parseFloat(cs.paddingLeft) || 0);
}
window.addEventListener('resize', readInsets);
readInsets();

// ───────────────────────────── state transitions ─────────────────────────────

function goTitle(): void {
  state = 'title';
  audio.stopMusic();
  renderer.particles.clear();
  renderer.hideBlocks = false;
  screens.showTitle(data.best, data.plays, data.totalDestroyed);
}

function startRun(): void {
  audio.unlock();
  audio.click();
  data.plays++;
  save(data);
  game.reset(makeSeed(new Date(), data.plays));
  renderer.particles.clear();
  renderer.hideBlocks = false;
  renderer.displayScore = 0;
  acc = 0;
  hitstop = 0;
  slowmo = 0;
  aim.active = false;
  hud.best = data.best;
  hud.hint = firstShot ? t('aimHint') : '';
  state = 'play';
  screens.showGame();
  audio.setIntensity(1, 0);
  audio.startMusic();
}

function setPaused(p: boolean): void {
  if (p && state === 'play') {
    state = 'paused';
    aim.active = false;
    screens.showPause(true);
    audio.stopMusic();
  } else if (!p && state === 'paused') {
    state = 'play';
    screens.showPause(false);
    last = performance.now();
    audio.startMusic();
  }
}

function finishRun(): void {
  state = 'over';
  const isBest = game.score > data.best;
  if (isBest) data.best = game.score;
  data.totalDestroyed += game.destroyed;
  save(data);
  hud.best = data.best;
  if (isBest) buzz('success');
  screens.showOver(game.score, data.best, isBest,
    t('stats', { level: game.level, combo: game.maxCombo, blocks: game.destroyed }), () => audio.hit(12));
}

function applySettings(s: Settings): void {
  data.settings = s;
  audio.setMusic(s.music);
  audio.setSfx(s.sfx);
  setHaptics(s.haptics);
  save(data);
}

async function doShare(): Promise<void> {
  audio.click();
  const r = await shareScore('PRISM RUSH', t('shareText', { score: game.score, level: game.level }));
  if (r === 'copied') screens.toast(t('copied'));
}

// ───────────────────────────── input ─────────────────────────────

function updateAim(clientX: number, clientY: number): void {
  renderer.toWorld(clientX, clientY, tmp);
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
  pointerId = e.pointerId;
  canvas.setPointerCapture(e.pointerId);
  updateAim(e.clientX, e.clientY);
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerId !== pointerId || state !== 'play') return;
  updateAim(e.clientX, e.clientY);
});
const release = (e: PointerEvent, cancel: boolean): void => {
  if (e.pointerId !== pointerId) return;
  pointerId = -1;
  if (state !== 'play' || cancel) { aim.active = false; return; }
  updateAim(e.clientX, e.clientY);
  if (aim.active && game.fire(aim.dx, aim.dy)) {
    firstShot = false;
    hud.hint = '';
  }
  aim.active = false;
};
canvas.addEventListener('pointerup', (e) => release(e, false));
canvas.addEventListener('pointercancel', (e) => release(e, true));
window.addEventListener('pointerdown', () => audio.unlock(), { capture: true });
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || e.key === 'p') setPaused(state === 'play');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    setPaused(true);
    audio.suspend();
  } else {
    audio.resume();
    last = performance.now();
  }
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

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
        audio.hit(Math.min(12, game.combo * 2));
        renderer.sparks(e.x, e.y, e.kind, 3);
        renderer.addTrauma(0.04);
        break;
      case Ev.Destroy: {
        const combo = Math.max(1, game.combo);
        audio.destroy(false);
        buzz('light');
        renderer.burst(e.x, e.y, e.kind, 0.8 + combo * 0.06);
        renderer.addTrauma(0.1 + combo * 0.02);
        renderer.popup(e.x, e.y - 10, `+${e.v}`, TYPE_CSS[e.kind], 26, 0.6);
        if (hitstopCool <= 0) {
          hitstop = Math.max(hitstop, HITSTOP_MIN + ((combo - 1) / (COMBO_MAX - 1)) * (HITSTOP_MAX - HITSTOP_MIN));
          hitstopCool = HITSTOP_COOLDOWN;
        }
        break;
      }
      case Ev.Combo:
        audio.combo(e.v);
        if (e.v === 3 || e.v === 5 || e.v === 7 || e.v === COMBO_MAX) {
          renderer.punch();
          renderer.addTrauma(0.15);
          renderer.popup(WORLD_W / 2, 300, `${t('combo')} ×${e.v}`, e.v >= 7 ? '#ff6bf0' : '#fff275', 54, 0.8, true);
        }
        audio.setIntensity(game.level, e.v);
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
        audio.prism();
        renderer.prismFlare(e.x, e.y);
        break;
      case Ev.SplitGain:
        audio.gain();
        renderer.popup(e.x, e.y - 40, '+1 ●', TYPE_CSS[BlockType.Split], 34, 0.9);
        break;
      case Ev.RowClear:
        slowmo = SLOWMO_TIME;
        renderer.flash(0.6);
        renderer.popup(WORLD_W / 2, e.y, `${t('rowClear')} +${e.v}`, '#ffffff', 40, 0.9, true);
        buzz('medium');
        break;
      case Ev.BoardClear:
        renderer.popup(WORLD_W / 2, e.y, `${t('boardClear')} +${e.v}`, '#7dff8c', 50, 1.3, true);
        renderer.punch();
        buzz('success');
        break;
      case Ev.LevelUp:
        audio.levelUp();
        renderer.levelPulse = 1;
        renderer.popup(WORLD_W / 2, 420, t('levelUp', { level: e.v }), '#40ecff', 60, 1.2, true);
        audio.setIntensity(e.v, game.combo);
        break;
      case Ev.Descend:
        renderer.addTrauma(0.12);
        break;
      case Ev.FastForward:
        renderer.popup(WORLD_W / 2, FLOOR_Y - 80, `▶▶ ${t('speedUp')}`, '#9fb8ff', 28, 1.0);
        break;
      case Ev.BallReturn:
        if (e.v === 0) renderer.sparks(e.x, FLOOR_Y, BlockType.Normal, 2);
        break;
      case Ev.TurnEnd:
        audio.setIntensity(game.level, 0);
        break;
      case Ev.GameOver:
        state = 'dying';
        dyingT = 0;
        aim.active = false;
        audio.gameOver();
        audio.stopMusic();
        buzz('heavy');
        renderer.addTrauma(0.9);
        renderer.flash(1);
        renderer.shatterAll(game);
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
  };
}

function frame(now: number): void {
  requestAnimationFrame(frame);
  const rawDt = Math.min(MAX_FRAME_DT, Math.max(0, (now - last) / 1000));
  last = now;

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
    }
    if (state === 'dying') {
      dyingT += rawDt;
      if (dyingT >= DYING_TIME) finishRun();
    }
  } else {
    renderer.update(rawDt);
  }

  const mode: Mode = state === 'title' || state === 'boot' ? 'title' : state === 'play' || state === 'paused' ? 'play' : 'over';
  const alpha = state === 'play' ? acc / PHYS_DT : 1;
  renderer.draw(game, alpha, mode, aim, hud);
  audio.tick();

  if (fpsEl) {
    fpsFrames++;
    fpsT += rawDt;
    if (fpsT >= 0.5) {
      fpsEl.textContent = `${Math.round(fpsFrames / fpsT)} fps · ${renderer.particles.count}p · ${game.activeBallCount()}b`;
      fpsFrames = 0;
      fpsT = 0;
    }
  }
}

// ───────────────────────────── boot ─────────────────────────────

void initPlatform();
hideNativeSplash();
game.reset(makeSeed(new Date(), 0)); // populated board behind the title, never simulated
requestAnimationFrame((n) => {
  last = n;
  requestAnimationFrame(frame);
});
window.setTimeout(() => {
  screens.hideSplash();
  goTitle();
}, 900);
