import { OsEventTypeList, type EvenHubEvent } from '@evenrealities/even_hub_sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserHarnessBridgeAdapter,
  CHECKOUT_FIXTURE_PHRASES,
  MAX_LINE_DISPLAY_UNITS,
  PocketCapCheckoutSession,
  PocketCapShellController,
  SIMULATED_TRANSCRIPT_LABEL,
  SYNTHETIC_SESSION_BANNER,
  measureDisplayUnits,
  startCheckoutShell,
} from '../src/shell/index.ts';

/** Mimics EvenHubSdkBridgeAdapter: event subscriptions throw until connect() has completed. */
class StrictBridgeAdapter extends BrowserHarnessBridgeAdapter {
  private ready = false;
  failConnect = false;
  override async connect(): Promise<void> {
    if (this.failConnect) throw new Error('bridge timeout');
    await super.connect();
    this.ready = true;
  }
  override onEvenHubEvent(handler: (event: EvenHubEvent) => void): () => void {
    if (!this.ready) throw new Error('EvenAppBridge is not connected');
    return super.onEvenHubEvent(handler);
  }
  override onLaunchSource(handler: Parameters<BrowserHarnessBridgeAdapter['onLaunchSource']>[0]): () => void {
    if (!this.ready) throw new Error('EvenAppBridge is not connected');
    return super.onLaunchSource(handler);
  }
}

/** Harness whose rebuildPageContainer calls can be held and released manually (after startup). */
class DeferredRebuildAdapter extends StrictBridgeAdapter {
  hold = false;
  readonly pending: Array<() => void> = [];
  override async rebuildPageContainer(container: Parameters<BrowserHarnessBridgeAdapter['rebuildPageContainer']>[0]): Promise<boolean> {
    const ok = await super.rebuildPageContainer(container);
    if (!this.hold) return ok;
    await new Promise<void>((resolve) => this.pending.push(resolve));
    return ok;
  }
  override async textContainerUpgrade(upgrade: Parameters<BrowserHarnessBridgeAdapter['textContainerUpgrade']>[0]): Promise<boolean> {
    const ok = await super.textContainerUpgrade(upgrade);
    if (!this.hold) return ok;
    await new Promise<void>((resolve) => this.pending.push(resolve));
    return ok;
  }
  releaseAll(): void {
    for (const r of this.pending.splice(0)) r();
  }
}

/** Harness whose audioControl calls can be held and released manually (after startup). */
class DeferredAudioAdapter extends StrictBridgeAdapter {
  holdOpen = false;
  holdClose = false;
  readonly pending: Array<() => void> = [];
  override async audioControl(open: boolean, ...rest: unknown[]): Promise<boolean> {
    const ok = await (super.audioControl as (o: boolean, ...r: unknown[]) => Promise<boolean>)(open, ...rest);
    if (open ? this.holdOpen : this.holdClose) {
      await new Promise<void>((resolve) => this.pending.push(resolve));
    }
    return ok;
  }
  releaseAll(): void {
    for (const r of this.pending.splice(0)) r();
  }
}

async function setup(adapter: BrowserHarnessBridgeAdapter = new StrictBridgeAdapter()) {
  const controller = new PocketCapShellController({ adapter });
  const session = new PocketCapCheckoutSession(controller);
  await startCheckoutShell(controller, session); // production initialization path
  return { adapter, controller, session };
}
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

const phrase = (id: string): string => CHECKOUT_FIXTURE_PHRASES.find((p) => p.id === id)!.transcript;
const clickEvent = (): EvenHubEvent => ({ sysEvent: { eventType: OsEventTypeList.CLICK_EVENT } }) as EvenHubEvent;

describe('M3 shell checkout integration (simulated transcript, keyless, read-only)', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('makes no network call at boot or during the whole loop, and never opens the mic', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden')));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const { adapter, session } = await setup();
    await session.submitTranscript(phrase('no'), 'fixture');
    await session.save();
    session.applySyntheticChange('ADD_CASH');
    await session.recheck();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(adapter.callLog.filter((c) => c.method === 'audioControl')).toEqual([]);
  });

  it('keeps the startup invariant: one startup page first, later cards only via in-place text upgrade', async () => {
    const { adapter, session } = await setup();
    await session.submitTranscript(phrase('yes'), 'fixture');
    const methods = adapter.callLog.map((c) => c.method);
    expect(methods).toEqual(['connect', 'createStartUpPageContainer', 'textContainerUpgrade']);
  });

  it('displays the authoritative NO with exact amount, simulated label and read-only notice', async () => {
    const { controller, session } = await setup();
    const view = await session.submitTranscript(phrase('no'), 'fixture');
    expect(view.inputLabel).toBe(SIMULATED_TRANSCRIPT_LABEL);
    expect(view.inputLabel).toMatch(/no live speech recognition/i);
    expect(view.inputSource).toBe('fixture');
    expect(view.result).toMatchObject({ kind: 'CHECKOUT', decision: 'NO', amountCents: 15000, amountText: '€150.00' });
    expect(view.canSave).toBe(true);
    expect(view.notice).toMatch(/nothing was spent/i);
    const card = controller.getSnapshot().card!;
    expect(card.bannerLine).toBe(SYNTHETIC_SESSION_BANNER);
    expect(card.headlineLine).toContain('NO');
    expect(card.headlineLine).toContain('€150.00');
    // The lens hint names the next action only; the simulated-input label lives in the view model.
    expect(card.actionHintLine).toBe('Tap: Save for later');
    expect(controller.getSnapshot().state).toBe('CHECKOUT');
  });

  it('displays YES, CLARIFY (parser) and REFRESH_REQUIRED; only NO is saveable', async () => {
    const { session } = await setup();
    const yes = await session.submitTranscript(phrase('yes'), 'fixture');
    expect(yes.result).toMatchObject({ decision: 'YES', amountCents: 1850 });
    expect(yes.canSave).toBe(false);
    expect((await session.save()).saveStatus).toBe('NONE');
    expect(session.getView().savedCount).toBe(0);

    const clarify = await session.submitTranscript(phrase('clarify'), 'fixture');
    expect(clarify.result?.decision).toBe('CLARIFY');
    expect(clarify.canSave).toBe(false);

    session.applySyntheticChange('GO_STALE');
    const stale = await session.submitTranscript(phrase('yes'), 'fixture');
    expect(stale.result?.decision).toBe('REFRESH_REQUIRED');
    expect(stale.canSave).toBe(false);
  });

  it('typed transcripts go through the same path and are labeled typed', async () => {
    const { session } = await setup();
    const view = await session.submitTranscript('  Coffee 4.50 euros ', 'typed');
    expect(view.inputSource).toBe('typed');
    expect(view.transcript).toBe('Coffee 4.50 euros');
    expect(view.result?.amountCents).toBe(450);
  });

  it('Save is explicit, creates exactly one item and duplicate taps are safe', async () => {
    const { session } = await setup();
    await session.submitTranscript(phrase('no'), 'fixture');
    expect(session.getView().savedCount).toBe(0); // checkout alone never saves
    const first = await session.save();
    expect(first.saveStatus).toBe('SAVED');
    const second = await session.save();
    expect(second.saveStatus).toBe('DUPLICATE');
    expect(second.savedCount).toBe(1);
    expect(second.notice).toMatch(/no duplicate/i);
    // Re-running the same checkout on the same state must not allow a second item.
    const again = await session.submitTranscript(phrase('no'), 'fixture');
    expect(again.saveStatus).toBe('DUPLICATE');
    expect((await session.save()).savedCount).toBe(1);
  });

  it('a glasses tap saves once; repeated taps and taps on non-NO results do nothing', async () => {
    const { adapter, session } = await setup();
    await session.submitTranscript(phrase('yes'), 'fixture');
    adapter.emitTestEvent(clickEvent());
    await Promise.resolve();
    expect(session.getView().savedCount).toBe(0);

    await session.submitTranscript(phrase('no'), 'fixture');
    adapter.emitTestEvent(clickEvent());
    adapter.emitTestEvent(clickEvent());
    await new Promise((r) => setTimeout(r, 0));
    expect(session.getView().savedCount).toBe(1);
  });

  it('Recheck is read-only: unchanged -> UNCHANGED, +cash -> new verdict, stale -> REFRESH_REQUIRED; item kept', async () => {
    const { session } = await setup();
    await session.submitTranscript(phrase('no'), 'fixture');
    expect((await session.recheck()).recheckStatus).toBe('NONE'); // nothing saved yet
    await session.save();

    const unchanged = await session.recheck();
    expect(unchanged.recheckStatus).toBe('UNCHANGED');
    expect(unchanged.savedItem?.recheckCount).toBe(0);
    expect(unchanged.result?.kind).toBe('RECHECK');
    expect(unchanged.result?.decision).toBe('NO');

    const changed = session.applySyntheticChange('ADD_CASH');
    expect(changed.result?.kind).toBe('RECHECK'); // applying a change alone re-evaluates nothing
    expect(changed.syntheticState.addedCashCents).toBe(20000);
    const rechecked = await session.recheck();
    expect(rechecked.recheckStatus).toBe('RECHECKED');
    expect(rechecked.result?.decision).not.toBe('NO');
    expect(rechecked.savedItem?.recheckCount).toBe(1);
    expect(rechecked.canSave).toBe(false); // a recheck result can never create a second item
    expect(rechecked.savedCount).toBe(1);
    expect((await session.save()).savedCount).toBe(1);

    session.applySyntheticChange('GO_STALE');
    const stale = await session.recheck();
    expect(stale.result?.decision).toBe('REFRESH_REQUIRED');
    expect(stale.savedCount).toBe(1);
    expect(stale.notice).toMatch(/nothing was bought/i);

    session.applySyntheticChange('RESET');
    const reset = await session.recheck();
    expect(reset.result?.decision).toBe('NO');
    expect(reset.savedCount).toBe(1);
  });

  it('never mutates the base snapshot or reports spend', async () => {
    const { session } = await setup();
    const before = JSON.stringify((await import('../src/engine/index.ts')).SYNTHETIC_SESSION_SNAPSHOT);
    await session.submitTranscript(phrase('no'), 'fixture');
    await session.save();
    session.applySyntheticChange('ADD_CASH');
    await session.recheck();
    expect(JSON.stringify((await import('../src/engine/index.ts')).SYNTHETIC_SESSION_SNAPSHOT)).toBe(before);
  });

  it('keeps banner and viewport limits on every rendered card', async () => {
    const { controller, session } = await setup();
    const seen: string[] = [];
    controller.subscribe((s) => {
      if (s.card) seen.push(s.card.bannerLine, s.card.headlineLine, s.card.reasonLine, s.card.actionHintLine);
      if (s.card) {
        expect(s.card.bannerLine).toBe(SYNTHETIC_SESSION_BANNER);
        expect(s.card.totalUtf8Bytes).toBeLessThanOrEqual(999 * 2);
      }
    });
    await session.submitTranscript(phrase('no'), 'fixture');
    await session.save();
    session.applySyntheticChange('GO_STALE');
    await session.recheck();
    await session.submitTranscript(phrase('clarify'), 'fixture');
    expect(seen.length).toBeGreaterThan(8);
    for (const line of seen) {
      expect(measureDisplayUnits(line)).toBeLessThanOrEqual(MAX_LINE_DISPLAY_UNITS);
    }
  });

  it('does not disturb PTT/PCM capture: listening blocks card renders and PCM still counts', async () => {
    const { adapter, controller, session } = await setup();
    expect(await controller.startPttListening()).toBe(true);
    adapter.emitSyntheticPcmFrame(3200);
    await session.submitTranscript(phrase('no'), 'fixture'); // must not rebuild mid-capture
    expect(controller.getSnapshot().state).toBe('LISTENING');
    const capture = await controller.stopPttListening();
    expect(capture?.totalBytes).toBe(3200);
    expect(adapter.isMicOpen).toBe(false);
    // transcript is not invented from audio: the captured card makes no transcription claim
    expect(controller.getSnapshot().card?.actionHintLine).not.toMatch(/transcri/i);
  });

  describe('initialization order (production path, strict adapter)', () => {
    it('boots and connects before attaching SDK events, without throwing', async () => {
      const adapter = new StrictBridgeAdapter();
      const controller = new PocketCapShellController({ adapter });
      const session = new PocketCapCheckoutSession(controller);
      // Attaching before boot is the reviewed crash on the real bridge.
      expect(() => session.attach()).toThrow(/not connected/);
      const snap = await startCheckoutShell(controller, session);
      expect(snap.state).toBe('PTT_READY');
      await session.submitTranscript(phrase('no'), 'fixture');
      adapter.emitTestEvent(clickEvent());
      await tick();
      expect(session.getView().savedCount).toBe(1);
    });

    it('attaches nothing and reports the error when boot fails', async () => {
      const adapter = new StrictBridgeAdapter();
      adapter.failConnect = true;
      const controller = new PocketCapShellController({ adapter });
      const session = new PocketCapCheckoutSession(controller);
      const snap = await startCheckoutShell(controller, session);
      expect(snap.state).toBe('ERROR');
      expect(snap.errorMessage).toMatch(/bridge timeout/);
    });
  });

  describe('blocked card writes never disturb in-flight audio control', () => {
    it('submit during a deferred audioControl(true) cannot abort start', async () => {
      const adapter = new DeferredAudioAdapter();
      const { controller, session } = await setup(adapter);
      adapter.holdOpen = true;
      const starting = controller.startPttListening();
      await tick();
      const view = await session.submitTranscript(phrase('no'), 'fixture'); // blocked: mic is listening
      expect(view.canSave).toBe(false);
      adapter.holdOpen = false;
      adapter.releaseAll();
      expect(await starting).toBe(true);
      expect(controller.getSnapshot().state).toBe('LISTENING');
      expect(adapter.isMicOpen).toBe(true);
      await controller.stopPttListening();
      expect(adapter.isMicOpen).toBe(false);
    });

    it('submit during a deferred audioControl(false) cannot stop the CAPTURED transition', async () => {
      const adapter = new DeferredAudioAdapter();
      const { controller, session } = await setup(adapter);
      expect(await controller.startPttListening()).toBe(true);
      adapter.holdClose = true;
      const stopping = controller.stopPttListening();
      await tick();
      await session.submitTranscript(phrase('no'), 'fixture'); // blocked: still listening
      adapter.holdClose = false;
      adapter.releaseAll();
      const capture = await stopping;
      expect(capture).not.toBeNull();
      expect(controller.getSnapshot().state).toBe('CAPTURED');
      expect(adapter.isMicOpen).toBe(false);
    });

    it('a blocked presentCard returns false without changing state', async () => {
      const { controller } = await setup();
      await controller.startPttListening();
      const card = controller.getSnapshot().card!;
      expect(await controller.presentCard(card)).toBe(false);
      expect(controller.getSnapshot().state).toBe('LISTENING');
      await controller.stopPttListening();
    });
  });

  describe('async card writes never clobber newer state', () => {
    it('a card write resolving after PTT started does not overwrite LISTENING', async () => {
      const adapter = new DeferredRebuildAdapter();
      const { controller, session } = await setup(adapter);
      adapter.hold = true;
      const pending = session.submitTranscript(phrase('no'), 'fixture');
      await tick();
      adapter.hold = false;
      // Bridge calls are serialized: the PTT card queues behind the held card write.
      const started = controller.startPttListening();
      await tick();
      adapter.releaseAll();
      expect(await started).toBe(true);
      expect(controller.getSnapshot().state).toBe('LISTENING');
      const view = await pending;
      expect(controller.getSnapshot().state).toBe('LISTENING');
      expect(controller.getSnapshot().card?.headlineLine).not.toContain('NO');
      expect(view.canSave).toBe(false);
      await controller.stopPttListening();
    });

    it('a card write resolving after CAPTURED or dispose is dropped', async () => {
      const adapter = new DeferredRebuildAdapter();
      const { controller, session } = await setup(adapter);
      adapter.hold = true;
      const pending = session.submitTranscript(phrase('yes'), 'fixture');
      await tick();
      adapter.hold = false;
      const started = controller.startPttListening();
      await tick();
      adapter.releaseAll(); // serialized: the held write resolves before the PTT card is sent
      await started;
      adapter.emitSyntheticPcmFrame(3200);
      await controller.stopPttListening();
      expect(controller.getSnapshot().state).toBe('CAPTURED');
      await pending;
      expect(controller.getSnapshot().state).toBe('CAPTURED');

      adapter.hold = true;
      const late = controller.presentCard(controller.getSnapshot().card!, 'CHECKOUT');
      await tick();
      await controller.dispose();
      adapter.releaseAll();
      expect(await late).toBe(false);
      expect(controller.getSnapshot().state).toBe('CAPTURED');
    });

    it('the newest card wins when older writes resolve late; older NO cannot be saved', async () => {
      const adapter = new DeferredRebuildAdapter();
      const { controller, session } = await setup(adapter);
      adapter.hold = true;
      const first = session.submitTranscript(phrase('no'), 'fixture');
      await tick();
      const second = session.submitTranscript(phrase('yes'), 'fixture');
      await tick();
      expect(adapter.pending.length).toBeGreaterThan(0);
      expect(session.getView().canSave).toBe(false); // pending result is not active yet
      adapter.releaseAll();
      await tick();
      adapter.releaseAll();
      await Promise.all([first, second]);
      expect(controller.getSnapshot().card?.headlineLine).toContain('YES');
      expect(session.getView().result?.decision).toBe('YES');
      expect(session.getView().canSave).toBe(false);
      expect((await session.save()).savedCount).toBe(0);
    });

    it('a card write resolving after an error state does not clear the error', async () => {
      const adapter = new DeferredRebuildAdapter();
      const { controller, session } = await setup(adapter);
      adapter.hold = true;
      const pending = session.submitTranscript(phrase('no'), 'fixture');
      await tick();
      // Failed mic open puts the shell into ERROR while the card write is still pending.
      adapter.hold = false;
      vi.spyOn(adapter, 'audioControl').mockResolvedValue(false);
      await controller.startPttListening();
      expect(controller.getSnapshot().state).toBe('ERROR');
      adapter.releaseAll();
      await pending;
      expect(controller.getSnapshot().state).toBe('ERROR');
      expect(controller.getSnapshot().errorMessage).toMatch(/audioControl/);
    });
  });

  describe('Save only for the active NO card', () => {
    it('valid one-tap save from the lens saves exactly once and shows Saved', async () => {
      const { adapter, controller, session } = await setup();
      await session.submitTranscript(phrase('no'), 'fixture');
      expect(session.getView().canSave).toBe(true);
      adapter.emitTestEvent(clickEvent());
      await tick();
      expect(session.getView()).toMatchObject({ saveStatus: 'SAVED', savedCount: 1 });
      expect(controller.getSnapshot().card?.actionHintLine).toMatch(/Saved/);
      // duplicate lens taps are ignored: no state change, no extra render
      const renders = adapter.callLog.filter((c) => c.method === 'textContainerUpgrade').length;
      adapter.emitTestEvent(clickEvent());
      adapter.emitTestEvent(clickEvent());
      await tick();
      expect(session.getView()).toMatchObject({ saveStatus: 'SAVED', savedCount: 1 });
      expect(adapter.callLog.filter((c) => c.method === 'textContainerUpgrade').length).toBe(renders);
    });

    it('rejects save and lens taps while LISTENING / CAPTURED / SPIKE_PREVIEW after an old NO', async () => {
      const { adapter, controller, session } = await setup();
      await session.submitTranscript(phrase('no'), 'fixture');
      await controller.startPttListening();
      expect(session.getView().canSave).toBe(false);
      adapter.emitTestEvent(clickEvent());
      await tick();
      expect((await session.save()).savedCount).toBe(0);
      expect(controller.getSnapshot().state).toBe('LISTENING');
      adapter.emitSyntheticPcmFrame(3200);
      await controller.stopPttListening();
      expect(controller.getSnapshot().state).toBe('CAPTURED');
      adapter.emitTestEvent(clickEvent());
      await tick();
      expect(session.getView().savedCount).toBe(0);
      expect(controller.getSnapshot().state).toBe('CAPTURED');
      await controller.renderSevenScriptSpike('en');
      adapter.emitTestEvent(clickEvent());
      await tick();
      expect(session.getView().savedCount).toBe(0);
      expect(controller.getSnapshot().state).toBe('SPIKE_PREVIEW');
      const view = await session.save();
      expect(view.savedCount).toBe(0);
      expect(view.notice).toMatch(/no longer the active card/i);
    });

    it('rejects save after a synthetic state change makes the NO card stale', async () => {
      const { session } = await setup();
      await session.submitTranscript(phrase('no'), 'fixture');
      session.applySyntheticChange('ADD_CASH');
      expect(session.getView().canSave).toBe(false);
      expect((await session.save()).savedCount).toBe(0);
    });

    it('a glasses tap on non-checkout screens does not touch the notice', async () => {
      const { adapter, session } = await setup();
      const before = session.getView().notice;
      adapter.emitTestEvent(clickEvent());
      await tick();
      expect(session.getView().notice).toBe(before);
    });

    it('does not write to the wishlist when the NO card was never shown (listening)', async () => {
      const { controller, session } = await setup();
      await controller.startPttListening();
      const view = await session.submitTranscript(phrase('no'), 'fixture');
      expect(view.canSave).toBe(false);
      expect(view.notice).toMatch(/not shown on the glasses/i);
      expect((await session.save()).savedCount).toBe(0);
      await controller.stopPttListening();
    });
  });

  it('copy: uncertain-data reason is not stale-only, captured hint does not mention milestones', async () => {
    const { controller, session } = await setup();
    session.applySyntheticChange('GO_STALE');
    await session.submitTranscript(phrase('yes'), 'fixture');
    expect(controller.getSnapshot().card?.reasonLine).toMatch(/uncertain/i);
    session.applySyntheticChange('RESET');
    await controller.startPttListening();
    await controller.stopPttListening();
    expect(controller.getSnapshot().card?.actionHintLine).toBe('Audio captured · no STT');
  });
});
