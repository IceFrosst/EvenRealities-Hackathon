export type EnvironmentMode = 'evenhub_bridge' | 'browser_harness';

export interface ColdStartMetrics {
  readonly appEntryMs: number;
  readonly bridgeReadyMs: number;
  readonly startupPageCreatedMs: number;
  readonly pttReadyMs: number;
  readonly bridgeWaitMs: number;
  readonly pageCreateMs: number;
  readonly menuToPttMs: number;
  readonly environmentMode: EnvironmentMode;
  readonly deviceLabel: 'simulator_or_webview' | 'browser_harness';
}

export class ColdStartTracker {
  private readonly appEntryMs: number;
  private bridgeReadyMs: number | null = null;
  private startupPageCreatedMs: number | null = null;
  private environmentMode: EnvironmentMode | null = null;
  private readonly now: () => number;

  constructor(now: () => number = () => performance.now()) {
    this.now = now;
    this.appEntryMs = this.now();
  }

  markBridgeReady(environmentMode: EnvironmentMode): number {
    this.environmentMode = environmentMode;
    this.bridgeReadyMs = this.now();
    return this.bridgeReadyMs;
  }

  markStartupPageCreated(): number {
    this.startupPageCreatedMs = this.now();
    return this.startupPageCreatedMs;
  }

  markPttReady(): ColdStartMetrics {
    const t = this.now();
    const bridgeReadyMs = this.bridgeReadyMs ?? t;
    const startupPageCreatedMs = this.startupPageCreatedMs ?? t;
    const mode = this.environmentMode ?? 'browser_harness';
    return {
      appEntryMs: this.appEntryMs,
      bridgeReadyMs,
      startupPageCreatedMs,
      pttReadyMs: t,
      bridgeWaitMs: Math.max(0, bridgeReadyMs - this.appEntryMs),
      pageCreateMs: Math.max(0, startupPageCreatedMs - bridgeReadyMs),
      menuToPttMs: Math.max(0, t - this.appEntryMs),
      environmentMode: mode,
      deviceLabel: mode === 'evenhub_bridge' ? 'simulator_or_webview' : 'browser_harness',
    };
  }
}
