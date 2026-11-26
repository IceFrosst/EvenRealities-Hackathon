/**
 * Which surface the page shows. Pure (no DOM, no storage) so it can be unit-tested.
 *
 *  - 'app'  : the production phone app only. This is what the Even app WebView loads.
 *  - 'demo' : Demo mode for the browser preview: lens preview, typed "Say" input, scenarios and
 *             Advanced tools next to a phone frame that renders exactly the same app.
 *
 * Precedence: an explicit hash (#/demo, #/app) wins, then ?demo=1 / ?demo=0, then the host:
 * Demo mode is the default only in the browser harness, never inside the native Even Hub WebView.
 */
export type AppMode = 'app' | 'demo';

export interface ModeInput {
  readonly search: string;
  readonly hash: string;
  /** True when the shell runs on the browser harness adapter (no native Even Hub bridge). */
  readonly browserHarness: boolean;
}

export const DEMO_HASH = '#/demo';
export const APP_HASH = '#/app';

export function resolveAppMode(input: ModeInput): AppMode {
  const hash = input.hash.trim().toLowerCase();
  if (hash === DEMO_HASH) return 'demo';
  if (hash === APP_HASH) return 'app';
  const demo = new URLSearchParams(input.search).get('demo');
  if (demo === '1' || demo === 'true') return 'demo';
  if (demo === '0' || demo === 'false') return 'app';
  return input.browserHarness ? 'demo' : 'app';
}

/** The hash that switches to a mode (used by Settings > Demo mode and the Exit button). */
export function hashForMode(mode: AppMode): string {
  return mode === 'demo' ? DEMO_HASH : APP_HASH;
}
