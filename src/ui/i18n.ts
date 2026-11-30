// Single source of UI strings. Korean if navigator.language starts with "ko", English otherwise.

const en = {
  title: 'PRISM RUSH',
  tagline: 'One finger. Every angle.',
  tapToPlay: 'TAP TO PLAY',
  best: 'BEST',
  level: 'LV',
  settings: 'Settings',
  music: 'Music',
  sfx: 'Sound effects',
  haptics: 'Vibration',
  on: 'ON',
  off: 'OFF',
  close: 'Close',
  paused: 'PAUSED',
  resume: 'Resume',
  restart: 'Restart',
  home: 'Home',
  retry: 'Play again',
  share: 'Share',
  gameOver: 'GAME OVER',
  newBest: 'NEW BEST',
  score: 'SCORE',
  stats: 'Level {level} · Max combo ×{combo} · {blocks} blocks',
  shareText: 'I scored {score} in PRISM RUSH (level {level}). Can you beat it?',
  copied: 'Copied to clipboard',
  aimHint: 'Drag to aim · release to fire',
  combo: 'COMBO',
  levelUp: 'LEVEL {level}',
  rowClear: 'ROW CLEAR',
  boardClear: 'BOARD CLEAR',
  plays: 'Plays',
  destroyed: 'Blocks broken',
  version: 'v{v}',
  speedUp: 'SPEED UP',
};

type Dict = typeof en;

const ko: Dict = {
  title: 'PRISM RUSH',
  tagline: '한 손가락, 모든 각도.',
  tapToPlay: '탭하여 시작',
  best: '최고',
  level: 'LV',
  settings: '설정',
  music: '음악',
  sfx: '효과음',
  haptics: '진동',
  on: '켬',
  off: '끔',
  close: '닫기',
  paused: '일시정지',
  resume: '계속',
  restart: '재시작',
  home: '홈',
  retry: '다시',
  share: '공유',
  gameOver: '게임 오버',
  newBest: '신기록',
  score: '점수',
  stats: '레벨 {level} · 최대 콤보 ×{combo} · 블록 {blocks}개',
  shareText: 'PRISM RUSH에서 {score}점 (레벨 {level}) 달성! 이길 수 있어?',
  copied: '클립보드에 복사했어요',
  aimHint: '드래그로 조준 · 손을 떼면 발사',
  combo: 'COMBO',
  levelUp: '레벨 {level}',
  rowClear: '줄 클리어',
  boardClear: '보드 클리어',
  plays: '플레이',
  destroyed: '부순 블록',
  version: 'v{v}',
  speedUp: '가속',
};

export const lang: 'ko' | 'en' = (navigator.language || 'en').toLowerCase().startsWith('ko') ? 'ko' : 'en';
const dict: Dict = lang === 'ko' ? ko : en;

export function t(key: keyof Dict, vars?: Record<string, string | number>): string {
  let s = dict[key];
  if (vars) for (const k in vars) s = s.replace(`{${k}}`, String(vars[k]));
  return s;
}
