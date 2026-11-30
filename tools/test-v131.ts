// v1.3.1 regression tests: ko dictionary integrity, live blocks-broken counting, save migration.
import { DICTS } from '../src/ui/i18n';
import { Progress } from '../src/ui/progress';
import { Game } from '../src/core/game';
import { migrate } from '../src/core/save';
import { BlockType, Ev, Phase } from '../src/core/types';

let passed = 0;
function check(name: string, cond: boolean, info = ''): void {
  if (!cond) { console.error(`✗ ${name} ${info}`); process.exit(1); }
  console.log(`✓ ${name}`);
  passed++;
}

// ───────────── i18n ─────────────
{
  const { en, ko } = DICTS;
  const enKeys = Object.keys(en).sort(), koKeys = Object.keys(ko).sort();
  check('i18n: ko has exactly the en keys', JSON.stringify(enKeys) === JSON.stringify(koKeys));
  // allowed Latin in ko: the brand, the LV abbreviation shared with the HUD, the version prefix
  const ALLOWED = /PRISM RUSH|PRISM OVERDRIVE|LV|v(?=\{v\})/g;
  const offenders = Object.entries(ko).filter(([, v]) => /[A-Za-z]/.test(v.replace(ALLOWED, '').replace(/\{[a-z]+\}/gi, '')));
  check('i18n: no untranslated English left in the ko dictionary', offenders.length === 0, JSON.stringify(offenders));
  const hangulless = Object.entries(ko).filter(([k, v]) => !/[가-힣]/.test(v) && !['title', 'level', 'version', 'tutStep', 'cost', 'feverBanner', 'mp_level', 'mp_combo'].includes(k));
  check('i18n: every ko string (except brand/number templates) contains Hangul', hangulless.length === 0, JSON.stringify(hangulless));
  const broken = Object.entries(ko).filter(([, v]) => /�|그레퍼|\?\?/.test(v));
  check('i18n: no mojibake / garbled words (e.g. 그레퍼)', broken.length === 0, JSON.stringify(broken));
  check('i18n: quality notice copy (ko) is exact', ko.qualityLowered === '부드러운 플레이를 위해 그래픽 품질을 자동으로 낮췄어요');
  const ph = (s: string) => (s.match(/\{[a-z]+\}/gi) ?? []).sort().join();
  const mismatch = Object.keys(en).filter((k) => ph(en[k as keyof typeof en]) !== ph(ko[k as keyof typeof ko]));
  check('i18n: ko keeps the same {placeholders} as en', mismatch.length === 0, JSON.stringify(mismatch));
}

// ───────────── blocks broken: live counting ─────────────
{
  const p = new Progress(() => Date.UTC(2026, 11, 1, 3));
  const before = p.data.totalDestroyed;
  const play = (): Game => {
    const g = new Game();
    p.beginRun('normal');
    g.reset(`v131-${p.data.plays}`);
    for (let turn = 0; turn < 3 && g.phase !== Phase.Over; turn++) {
      g.fire(Math.cos(1 + turn * 0.4), -Math.sin(1 + turn * 0.4));
      while (g.phase === Phase.Flying) {
        g.step();
        for (let i = 0; i < g.eventCount; i++) if (g.events[i]!.type === Ev.Destroy) p.onBlockDestroyed();
        g.eventCount = 0;
      }
      while (g.descendT > 0) g.step();
    }
    return g;
  };
  const g1 = play();
  check('blocks: counted live during the run', p.data.totalDestroyed === before + g1.destroyed && g1.destroyed > 0);
  p.finishRun(g1, 'normal');
  check('blocks: finishRun does not double-count', p.data.totalDestroyed === before + g1.destroyed);
  check('blocks: best updated at game over', p.data.best === g1.score && g1.score > 0);
  const g2 = play();
  check('blocks: an abandoned run (no finishRun) still counts', p.data.totalDestroyed === before + g1.destroyed + g2.destroyed);
  const g3 = play();
  p.finishRun(g3, 'normal');
  check('blocks: three runs sum exactly', p.data.totalDestroyed === before + g1.destroyed + g2.destroyed + g3.destroyed);
  void BlockType;
}

// ───────────── save migration keeps the counter ─────────────
{
  check('save: v1 / v2 totalDestroyed survives migration to v3', migrate({ totalDestroyed: 321 }).totalDestroyed === 321 &&
    migrate({ v: 2, totalDestroyed: 55, best: 900 }).totalDestroyed === 55 && migrate({ v: 2, best: 900 }).best === 900);
}

console.log(`\n${passed} v1.3.1 checks passed`);
