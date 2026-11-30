/** Shared setup for the M10 personalise tests: a booted harness shell + checkout + router + session flow + personalise flow with a fake clock. */
import {
  BrowserHarnessBridgeAdapter,
  LensRouter,
  PocketCapCheckoutSession,
  PocketCapPersonalise,
  PocketCapShellController,
  PocketCapSpendingSession,
  SyntheticSessionState,
  startCheckoutShell,
  type PersonaliseOptions,
} from '../../src/shell/index.ts';
import type { SupportedLocale } from '../../src/contracts/index.ts';
import type { PersonaliseDto } from '../../src/personalise/index.ts';

export { DOUBLE, TAP, TYPELESS_TAP, cardLines, glasses, shutdowns, tick } from './m9Lens.ts';
import { tick } from './m9Lens.ts';
import type { G2CardViewModel } from '../../src/shell/index.ts';

/** A clock the test moves by hand. `skip` moves time without firing timers (a timer that is late). */
export class FakeClock {
  t = 1_000_000;
  private nextId = 1;
  private readonly timers = new Map<number, { at: number; fn: () => void }>();
  readonly now = (): number => this.t;
  readonly setTimer = (fn: () => void, ms: number): number => {
    const id = this.nextId++;
    this.timers.set(id, { at: this.t + ms, fn });
    return id;
  };
  readonly clearTimer = (h: unknown): void => {
    this.timers.delete(h as number);
  };
  pending(): number {
    return this.timers.size;
  }
  skip(ms: number): void {
    this.t += ms;
  }
  advance(ms: number): void {
    this.t += ms;
    for (const [id, tm] of [...this.timers]) {
      if (tm.at <= this.t) {
        this.timers.delete(id);
        tm.fn();
      }
    }
  }
}

/** A model client that records every call; `reply` decides the answer. */
export class FakeModel {
  readonly calls: PersonaliseDto[] = [];
  reply: () => Promise<unknown> = () => Promise.resolve(null);
  readonly client = (dto: PersonaliseDto): Promise<unknown> => {
    this.calls.push(dto);
    return this.reply();
  };
}

export interface Lens10 {
  readonly adapter: BrowserHarnessBridgeAdapter;
  readonly controller: PocketCapShellController;
  readonly state: SyntheticSessionState;
  readonly checkout: PocketCapCheckoutSession;
  readonly router: LensRouter;
  readonly session: PocketCapSpendingSession;
  readonly flow: PocketCapPersonalise;
  readonly clock: FakeClock;
  readonly model: FakeModel;
  readonly replaceCalls: { count: number };
  /** How many transcripts reached checkout. */
  submitCalls(): number;
}

export interface Lens10Options {
  readonly state?: SyntheticSessionState;
  readonly locale?: SupportedLocale;
  /** Give the flow the fake model and an AI mode. */
  readonly ai?: boolean;
  readonly timeoutMs?: number;
  readonly options?: PersonaliseOptions;
}

export async function lens10(o: Lens10Options = {}): Promise<Lens10> {
  const adapter = new BrowserHarnessBridgeAdapter();
  const controller = new PocketCapShellController({ adapter, ...(o.locale !== undefined ? { locale: o.locale } : {}) });
  const state = o.state ?? new SyntheticSessionState();
  const replaceCalls = { count: 0 };
  const realReplace = state.replaceSetup.bind(state);
  state.replaceSetup = ((next: unknown, opts?: { absorbDeposit?: boolean }) => {
    replaceCalls.count += 1;
    return realReplace(next, opts);
  }) as typeof state.replaceSetup;
  const checkout = new PocketCapCheckoutSession(controller, { sharedState: state });
  let submits = 0;
  const realSubmit = checkout.submitTranscript.bind(checkout);
  checkout.submitTranscript = ((...a: Parameters<typeof checkout.submitTranscript>) => {
    submits += 1;
    return realSubmit(...a);
  }) as typeof checkout.submitTranscript;
  const router = new LensRouter(checkout);
  let n = 0;
  const session = new PocketCapSpendingSession(controller, state, { newId: () => `t${(n += 1)}` });
  router.register(session);
  const clock = new FakeClock();
  const model = new FakeModel();
  const flow = new PocketCapPersonalise(controller, state, {
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    passThrough: checkout,
    ...(o.ai === true ? { client: model.client, aiAvailable: () => true } : {}),
    ...(o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}),
    ...(o.options ?? {}),
  });
  router.register(flow);
  router.attach(controller);
  checkout.setLensGuard(() => router.ownsLens());
  await startCheckoutShell(controller, checkout);
  return { adapter, controller, state, checkout, router, session, flow, clock, model, replaceCalls, submitCalls: () => submits };
}

export const lines = (c: G2CardViewModel | null): string[] => (c === null ? [] : c.bodyText.split('\n'));
export const cardNow = (l: Lens10): string[] => lines(l.controller.getSnapshot().card);

export async function say10(l: Lens10, text: string): Promise<void> {
  await l.router.submitTranscript(text, 'typed');
  await tick();
}
