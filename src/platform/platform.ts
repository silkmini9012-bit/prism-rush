// Thin Capacitor abstraction. Everything degrades gracefully on the web.
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { Share } from '@capacitor/share';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';

export const isNative = Capacitor.isNativePlatform();

/** 0 = off, 1 = light (everything one notch softer, no heavy), 2 = strong */
let hapticLevel = 2;
let lastHaptic = 0;

export function setHaptics(level: number): void {
  hapticLevel = Math.max(0, Math.min(2, level | 0));
}

export type Buzz = 'light' | 'medium' | 'heavy' | 'success';

/** Throttled (≥60ms apart, except heavy) so a 30-ball volley doesn't turn into a motor drone. */
export function buzz(kind0: Buzz): void {
  if (hapticLevel === 0) return;
  // light mode: heavy→medium, medium→light, light stays light
  const kind: Buzz = hapticLevel === 1 ? (kind0 === 'heavy' ? 'medium' : kind0 === 'medium' ? 'light' : kind0) : kind0;
  const now = performance.now();
  if (kind !== 'heavy' && now - lastHaptic < 60) return;
  lastHaptic = now;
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
