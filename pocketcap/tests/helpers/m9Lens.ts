/** Shared setup for the M9 spending-session tests: a booted harness shell + checkout + router + session flow. */
import { OsEventTypeList, type EvenHubEvent } from '@evenrealities/even_hub_sdk';
import {
  BrowserHarnessBridgeAdapter,
  LensRouter,
  PocketCapCheckoutSession,
  PocketCapShellController,
  PocketCapSpendingSession,
  SyntheticSessionState,
  startCheckoutShell,
  type G2CardViewModel,
} from '../../src/shell/index.ts';

export const ev = (e: unknown): EvenHubEvent => e as EvenHubEvent;
export const TAP = ev({ sysEvent: { eventType: OsEventTypeList.CLICK_EVENT } });
export const TYPELESS_TAP = ev({ sysEvent: {} });
export const DOUBLE = ev({ sysEvent: { eventType: OsEventTypeList.DOUBLE_CLICK_EVENT } });
export const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface Lens {
  readonly adapter: BrowserHarnessBridgeAdapter;
  readonly controller: PocketCapShellController;
  readonly state: SyntheticSessionState;
  readonly checkout: PocketCapCheckoutSession;
  readonly router: LensRouter;
  readonly flow: PocketCapSpendingSession;
  readonly submitSpy: { calls: string[] };
}

export interface LensOptions {
  readonly state?: SyntheticSessionState;
  /** Do not boot the shell (for the re-present test). */
  readonly noBoot?: boolean;
}

export async function lens(options: LensOptions = {}): Promise<Lens> {
  const adapter = new BrowserHarnessBridgeAdapter();
  const controller = new PocketCapShellController({ adapter });
  const state = options.state ?? new SyntheticSessionState();
  const checkout = new PocketCapCheckoutSession(controller, { sharedState: state });
  const submitSpy = { calls: [] as string[] };
  const real = checkout.submitTranscript.bind(checkout);
  checkout.submitTranscript = (async (t: string, ...rest: unknown[]) => {
    submitSpy.calls.push(t);
    return (real as (...a: unknown[]) => unknown)(t, ...rest);
  }) as typeof checkout.submitTranscript;
  const router = new LensRouter(checkout);
  let n = 0;
  const flow = new PocketCapSpendingSession(controller, state, { newId: () => `t${(n += 1)}` });
  router.register(flow);
  router.attach(controller);
  checkout.setLensGuard(() => router.ownsLens());
  if (!options.noBoot) await startCheckoutShell(controller, checkout);
  return { adapter, controller, state, checkout, router, flow, submitSpy };
}

export const cardLines = (c: G2CardViewModel | null): string[] => (c === null ? [] : c.bodyText.split('\n'));
export const lensText = (l: Lens): string => cardLines(l.controller.getSnapshot().card).join(' | ');
export const shutdowns = (a: BrowserHarnessBridgeAdapter): string[] => a.callLog.filter((c) => c.method === 'shutDownPageContainer').map((c) => c.detail ?? '');

/** Sends a transcript through the router and lets the lens settle. */
export async function say(l: Lens, text: string): Promise<void> {
  await l.router.submitTranscript(text, 'typed');
  await tick();
}
export async function glasses(l: Lens, e: EvenHubEvent): Promise<void> {
  l.adapter.emitTestEvent(e);
  await tick(5);
}
