// localStorage I/O for the save. Schema + migration live in src/core/save.ts (pure, tested).
import { migrate, SaveV2 } from '../core/save';

export type { SaveV2, Settings } from '../core/save';

const KEY_V5 = 'prismrush.v5';
const KEY_V4 = 'prismrush.v4';
const KEY_V3 = 'prismrush.v3';
const KEY_V2 = 'prismrush.v2';
const KEY_V1 = 'prismrush.v1';

/** false once a write failed (private mode / quota): the game keeps running from memory. */
export let storageOk = true;

export function load(): SaveV2 {
  try {
    const v5 = localStorage.getItem(KEY_V5);
    if (v5) return migrate(JSON.parse(v5));
    // v4 → v5 (adds ball skin + bought skins + lifetime splits). v4 key kept as backup.
    const v4 = localStorage.getItem(KEY_V4);
    if (v4) return migrate(JSON.parse(v4));
    // v3 → v4 (adds the once-only tips list). v3 key kept as backup.
    const v3 = localStorage.getItem(KEY_V3);
    if (v3) return migrate(JSON.parse(v3));
    // v2 → v3 (adds tutorial/records/achievements, haptics boolean → level). v2 key kept as backup.
    const v2 = localStorage.getItem(KEY_V2);
    if (v2) return migrate(JSON.parse(v2));
    const v1 = localStorage.getItem(KEY_V1);
    // v1 → v2: keep best/plays/totalDestroyed/settings. The v1 key is left in place as a backup.
    if (v1) return migrate(JSON.parse(v1));
  } catch {
    /* corrupt JSON or storage blocked → fresh save */
  }
  return migrate(null);
}

export function save(data: SaveV2): void {
  try {
    localStorage.setItem(KEY_V5, JSON.stringify(data));
    storageOk = true;
  } catch {
    storageOk = false;
  }
}
