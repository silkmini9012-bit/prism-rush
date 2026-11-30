// Hardware back button / browser back — pure state machine (no DOM), unit-tested in Node.
// main.ts feeds it the app state + the top open modal and performs the returned action.

export type BackState = 'boot' | 'title' | 'play' | 'paused' | 'revive' | 'dying' | 'over';

export interface BackCtx {
  state: BackState;
  /** id of the top-most dismissable modal (settings, lab, leaderboard, account, share, chest …), or null */
  modal: string | null;
  /** native app (Capacitor) — false in the browser */
  native: boolean;
  /** ms timestamp */
  now: number;
}

export type BackAction =
  | { kind: 'close'; modal: string }
  | { kind: 'pause' }
  | { kind: 'resume' }
  | { kind: 'home' }
  | { kind: 'armExit' }
  | { kind: 'exit' }
  | { kind: 'pass' }
  | { kind: 'ignore' };

/** "press back again to exit" window */
export const EXIT_WINDOW_MS = 2000;

export class BackStack {
  private armedAt = -Infinity;

  /**
   * Would a back press be handled in-app (→ the web build must keep a history guard entry)?
   * Positional args: called every frame, so no context object is allocated.
   */
  static handles(state: BackState, modal: string | null, native: boolean): boolean {
    if (modal) return true;
    if (state === 'title' || state === 'boot') return native;
    return true;
  }

  decide(ctx: BackCtx): BackAction {
    if (ctx.state !== 'title') this.armedAt = -Infinity;
    // 1) a dismissable modal on top → close only that one (settings over the pause card closes settings)
    if (ctx.modal) return { kind: 'close', modal: ctx.modal };
    switch (ctx.state) {
      case 'play': return { kind: 'pause' };
      case 'paused': return { kind: 'resume' };
      case 'over': return { kind: 'home' };
      case 'revive':
      case 'dying':
      case 'boot': return { kind: 'ignore' };
      case 'title':
        if (!ctx.native) return { kind: 'pass' };
        if (ctx.now - this.armedAt <= EXIT_WINDOW_MS) { this.armedAt = -Infinity; return { kind: 'exit' }; }
        this.armedAt = ctx.now;
        return { kind: 'armExit' };
    }
  }
}
