// Thin Capacitor abstraction. Everything degrades gracefully on the web.
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { Share } from '@capacitor/share';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';

import { Buzz, HapticGate, softenBuzz } from '../core/haptics';

export const isNative = Capacitor.isNativePlatform();

/** 0 = off, 1 = light (everything one notch softer, no heavy), 2 = strong */
let hapticLevel = 2;
const gate = new HapticGate();

export function setHaptics(level: number): void {
  hapticLevel = Math.max(0, Math.min(2, level | 0));
}

export type { Buzz };

/**
 * Throttled (≥60 ms apart) and capped (≤8 per rolling second, src/core/haptics.ts) so a 30-ball
 * volley never turns into a motor drone. `force` skips the gate (settings preview only).
 */
export function buzz(kind0: Buzz, force = false): void {
  if (hapticLevel === 0) return;
  const kind = softenBuzz(kind0, hapticLevel);
  if (!force && !gate.allow(performance.now())) return;
  buzzCount++;
  lastBuzz = kind;
  if (isNative) {
    const p =
      kind === 'success'
        ? Haptics.notification({ type: NotificationType.Success })
        : Haptics.impact({ style: kind === 'light' ? ImpactStyle.Light : kind === 'medium' ? ImpactStyle.Medium : ImpactStyle.Heavy });
    p.catch(() => undefined);
  } else if (typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(kind === 'light' ? (hapticLevel === 1 ? 5 : 8) : kind === 'medium' ? 16 : kind === 'heavy' ? 40 : [10, 40, 10]);
    } catch {
      /* some browsers throw without user activation */
    }
  }
}

/** debug/e2e counters */
export let buzzCount = 0;
export let lastBuzz: Buzz | '' = '';

/** settings: picking a vibration level plays one short sample of it right away */
export function previewHaptics(level: number): void {
  setHaptics(level);
  if (level > 0) buzz('medium', true);
}

// ───────────── Android back button / app lifecycle (native only; the web uses history/visibility) ─────────────

export function onBackButton(cb: () => void): void {
  if (!isNative) return;
  App.addListener('backButton', () => cb()).catch(() => undefined);
}

/** app sent to background (home button / screen off) → false; foreground again → true */
export function onAppState(cb: (active: boolean) => void): void {
  if (!isNative) return;
  App.addListener('appStateChange', (s) => cb(s.isActive)).catch(() => undefined);
}

export function exitApp(): void {
  if (isNative) App.exitApp().catch(() => undefined);
}

/** native share sheet → Web Share → clipboard; the caller shows a preview modal unless 'shared'. */
export async function shareText(title: string, text: string): Promise<'shared' | 'copied' | 'failed'> {
  try {
    if (isNative) {
      await Share.share({ title, text, dialogTitle: title });
      return 'shared';
    }
  } catch {
    /* fall through */
  }
  try {
    if (typeof navigator.share === 'function') {
      await navigator.share({ title, text });
      return 'shared';
    }
  } catch {
    /* cancelled / not allowed → fall through to clipboard */
  }
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}

export async function initPlatform(): Promise<void> {
  if (!isNative) return;
  try {
    await StatusBar.setStyle({ style: Style.Dark });
    await StatusBar.setBackgroundColor({ color: '#070b1e' });
    await StatusBar.setOverlaysWebView({ overlay: true });
    await StatusBar.hide();
  } catch {
    /* not fatal */
  }
}

export function hideNativeSplash(): void {
  if (isNative) SplashScreen.hide().catch(() => undefined);
}
