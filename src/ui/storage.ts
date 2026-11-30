export interface Settings {
  music: boolean;
  sfx: boolean;
  haptics: boolean;
}

export interface SaveData {
  best: number;
  totalDestroyed: number;
  plays: number;
  settings: Settings;
}

const KEY = 'prismrush.v1';

const defaults = (): SaveData => ({
  best: 0,
  totalDestroyed: 0,
  plays: 0,
  settings: { music: true, sfx: true, haptics: true },
});

export function load(): SaveData {
  const d = defaults();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return d;
    const p = JSON.parse(raw) as Partial<SaveData>;
    // field-by-field merge so a corrupt or older save never crashes boot
    return {
      best: Number.isFinite(p.best) ? Number(p.best) : 0,
      totalDestroyed: Number.isFinite(p.totalDestroyed) ? Number(p.totalDestroyed) : 0,
      plays: Number.isFinite(p.plays) ? Number(p.plays) : 0,
      settings: { ...d.settings, ...(p.settings ?? {}) },
    };
  } catch {
    return d;
  }
}

export function save(data: SaveData): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* storage full / private mode — progress is simply not persisted */
  }
}
