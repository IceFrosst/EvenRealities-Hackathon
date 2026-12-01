/**
 * Even Hub store-QA / hardware fixes on the glasses side: manifest permission, root double-tap exit,
 * protobuf3 zero-value click, in-place text upgrades vs rebuild, and the honest lens preview.
 */
import fs from 'node:fs';
import path from 'node:path';
import { OsEventTypeList, type EvenHubEvent } from '@evenrealities/even_hub_sdk';
import { describe, expect, it } from 'vitest';
import {
  BrowserHarnessBridgeAdapter,
  CHECKOUT_FIXTURE_PHRASES,
  MAX_TEXT_CONTAINER_BYTES,
  PocketCapCheckoutSession,
  PocketCapShellController,
  buildG2BannerTextUpgrade,
  buildG2BodyTextUpgrade,
  buildG2CardViewModel,
  isGlassesClick,
  resolveGlassesEventType,
  startCheckoutShell,
} from '../src/shell/index.ts';

const root = path.resolve(import.meta.dirname, '..');
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const ev = (e: unknown): EvenHubEvent => e as EvenHubEvent;
const phrase = (id: string): string => CHECKOUT_FIXTURE_PHRASES.find((p) => p.id === id)!.transcript;

async function setup() {
  const adapter = new BrowserHarnessBridgeAdapter();
  const controller = new PocketCapShellController({ adapter });
  const session = new PocketCapCheckoutSession(controller);
  await startCheckoutShell(controller, session);
  return { adapter, controller, session };
}
const count = (a: BrowserHarnessBridgeAdapter, m: string): number => a.callLog.filter((c) => c.method === m).length;

describe('manifest', () => {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')) as {
    permissions: Array<{ name: string; desc: string; whitelist?: string[] }>;
  };
  it('declares the documented g2-microphone permission as a {name, desc} entry', () => {
    const mic = app.permissions.find((p) => p.name === 'g2-microphone')!;
    expect(mic).toEqual({ name: 'g2-microphone', desc: expect.any(String) });
    expect(mic.desc.length).toBeGreaterThanOrEqual(1);
    expect(mic.desc.length).toBeLessThanOrEqual(300);
  });
  it('declares network with a full-origin https whitelist (no wildcard, no path), per the packaging docs', () => {
    expect(app.permissions.map((p) => p.name)).toEqual(['g2-microphone', 'network']);
    const net = app.permissions.find((p) => p.name === 'network')!;
    expect(net.desc.length).toBeGreaterThanOrEqual(1);
    expect(net.desc.length).toBeLessThanOrEqual(300);
    // 1.0.1: the Worker (the only fetch target) plus the three origins an Open link can lead to (ether.fi sign-in, Stripe).
    expect(net.whitelist).toEqual([
      'https://two-cents-backend.two-cents-backend.workers.dev',
      'https://mcp.ether.fi',
      'https://checkout.stripe.com',
      'https://billing.stripe.com',
    ]);
    for (const o of net.whitelist!) expect(o).toMatch(/^https:\/\/[a-z0-9.-]+$/);
  });
});

describe('background lifecycle: the mic closes when the app leaves the foreground', () => {
  for (const type of [OsEventTypeList.SYSTEM_EXIT_EVENT, OsEventTypeList.ABNORMAL_EXIT_EVENT, OsEventTypeList.FOREGROUND_EXIT_EVENT]) {
    it(`event ${OsEventTypeList[type]} stops a capture in progress, discards the clip and never reopens the mic`, async () => {
      const { adapter, controller } = await setup();
      expect(await controller.startPttListening()).toBe(true);
      adapter.emitSyntheticPcmFrame(3200);
      expect(controller.getSnapshot().state).toBe('LISTENING');
      adapter.emitTestEvent(ev({ sysEvent: { eventType: type } }));
      await new Promise((r) => setTimeout(r, 20));
      const snap = controller.getSnapshot();
      expect(snap.state).toBe('PTT_READY');
      expect(snap.lastCapture).toBeNull();
      expect(adapter.callLog.filter((c) => c.method === 'audioControl').map((c) => /isOpen=(\w+)/.exec(c.detail ?? '')![1])).toEqual(['true', 'false']);
      // a later long press opens it again (press-to-talk only)
      expect(await controller.startPttListening()).toBe(true);
      expect(count(adapter, 'audioControl')).toBe(3);
    });
  }
  it('with no capture in progress an exit event does nothing', async () => {
    const { adapter, controller } = await setup();
    adapter.emitTestEvent(ev({ sysEvent: { eventType: OsEventTypeList.FOREGROUND_EXIT_EVENT } }));
    await new Promise((r) => setTimeout(r, 10));
    expect(count(adapter, 'audioControl')).toBe(0);
    expect(controller.getSnapshot().state).toBe('PTT_READY');
  });
});

describe('protobuf3 zero-value click', () => {
  it('treats a missing or 0 eventType on sys/text/list envelopes as CLICK_EVENT', () => {
    for (const env of ['sysEvent', 'textEvent', 'listEvent']) {
      expect(resolveGlassesEventType(ev({ [env]: {} }))).toBe(OsEventTypeList.CLICK_EVENT);
      expect(resolveGlassesEventType(ev({ [env]: { eventType: undefined } }))).toBe(OsEventTypeList.CLICK_EVENT);
      expect(resolveGlassesEventType(ev({ [env]: { eventType: 0 } }))).toBe(OsEventTypeList.CLICK_EVENT);
      expect(isGlassesClick(ev({ [env]: { eventSource: 1 } }))).toBe(true);
    }
  });

  it('keeps explicit ids and never invents a click for events without an envelope', () => {
    expect(resolveGlassesEventType(ev({ sysEvent: { eventType: 3 } }))).toBe(OsEventTypeList.DOUBLE_CLICK_EVENT);
    expect(isGlassesClick(ev({ sysEvent: { eventType: 3 } }))).toBe(false);
    expect(isGlassesClick(ev({ textEvent: { eventType: 1 } }))).toBe(false);
    expect(isGlassesClick(ev({ audioEvent: {} }))).toBe(false);
    expect(isGlassesClick(ev({}))).toBe(false);
  });

  it('a typeless lens tap saves the active NO card (checkoutSession)', async () => {
    for (const tap of [{ sysEvent: {} }, { sysEvent: { eventType: 0 } }, { textEvent: {} }, { listEvent: {} }]) {
      const { adapter, session } = await setup();
      await session.submitTranscript(phrase('no'), 'fixture');
      expect(session.getView().canSave).toBe(true);
      adapter.emitTestEvent(ev(tap));
      await tick();
      expect(session.getView()).toMatchObject({ saveStatus: 'SAVED', savedCount: 1 });
    }
  });

  it('a double-tap or an audio frame is not a save tap', async () => {
    const { adapter, session } = await setup();
    await session.submitTranscript(phrase('no'), 'fixture');
    adapter.emitTestEvent(ev({ sysEvent: { eventType: OsEventTypeList.DOUBLE_CLICK_EVENT } }));
    adapter.emitTestEvent(ev({ audioEvent: {} }));
    await tick();
    expect(session.getView().savedCount).toBe(0);
  });
});

describe('root double-tap exit', () => {
  const dbl = ev({ sysEvent: { eventType: OsEventTypeList.DOUBLE_CLICK_EVENT } });
  const shutdowns = (a: BrowserHarnessBridgeAdapter): string[] =>
    a.callLog.filter((c) => c.method === 'shutDownPageContainer').map((c) => c.detail ?? '');

  it('calls shutDownPageContainer(1) on the ready screen only', async () => {
    const { adapter, controller } = await setup();
    expect(controller.getSnapshot().state).toBe('PTT_READY');
    adapter.emitTestEvent(dbl);
    await tick();
    expect(shutdowns(adapter)).toEqual(['exitMode=1']);
  });

  it('does nothing on checkout, listening or captured screens', async () => {
    const { adapter, controller, session } = await setup();
    await session.submitTranscript(phrase('no'), 'fixture');
    expect(controller.getSnapshot().state).toBe('CHECKOUT');
    adapter.emitTestEvent(dbl);
    await controller.startPttListening();
    expect(controller.getSnapshot().state).toBe('LISTENING');
    adapter.emitTestEvent(dbl);
    adapter.emitSyntheticPcmFrame(3200);
    await controller.stopPttListening();
    expect(controller.getSnapshot().state).toBe('CAPTURED');
    adapter.emitTestEvent(dbl);
    await tick();
    expect(shutdowns(adapter)).toEqual([]);
  });

  it('a typeless tap or a long press never exits', async () => {
    const { adapter } = await setup();
    adapter.emitTestEvent(ev({ sysEvent: {} }));
    adapter.emitTestEvent(ev({ sysEvent: { eventType: OsEventTypeList.LONG_PRESS_EVENT } }));
    await tick();
    expect(shutdowns(adapter)).toEqual([]);
  });
});

describe('textContainerUpgrade versus rebuildPageContainer', () => {
  it('updates cards in place; startup is the only full layout call and no rebuild is needed', async () => {
    const { adapter, controller, session } = await setup();
    await session.submitTranscript(phrase('no'), 'fixture');
    await controller.startPttListening();
    adapter.emitSyntheticPcmFrame(3200);
    await controller.stopPttListening();
    expect(count(adapter, 'createStartUpPageContainer')).toBe(1);
    expect(count(adapter, 'rebuildPageContainer')).toBe(0);
    expect(count(adapter, 'textContainerUpgrade')).toBe(3);
    expect(adapter.lastTextUpgrade?.containerName).toBe('pc-card');
  });

  it('serializes bridge calls: one upgrade in flight at a time, last request lands last', async () => {
    const { adapter, controller } = await setup();
    let inflight = 0;
    let maxInflight = 0;
    const orig = adapter.textContainerUpgrade.bind(adapter);
    adapter.textContainerUpgrade = async (u) => {
      inflight += 1;
      maxInflight = Math.max(maxInflight, inflight);
      await tick();
      const ok = await orig(u);
      inflight -= 1;
      return ok;
    };
    const mk = (t: string) => buildG2CardViewModel({ locale: 'en', dataMode: 'SYNTHETIC_SESSION', categoryLabel: t, reasonLine: t });
    await Promise.all([controller.presentCard(mk('A')), controller.presentCard(mk('B')), controller.presentCard(mk('C'))]);
    expect(maxInflight).toBe(1);
    expect(adapter.lastTextUpgrade?.content).toContain('C');
  });

  it('upgrade payloads fully replace the text and stay within the documented 2000-char limit', () => {
    const card = buildG2CardViewModel({
      locale: 'en',
      dataMode: 'SYNTHETIC_SESSION',
      categoryLabel: 'x'.repeat(500),
      reasonLine: 'y'.repeat(2500),
      actionHint: 'z'.repeat(500),
    });
    const body = buildG2BodyTextUpgrade(card);
    expect(body).toMatchObject({ containerID: 2, containerName: 'pc-card', contentOffset: 0, contentLength: 0 });
    expect(Buffer.byteLength(body.content ?? '')).toBeLessThanOrEqual(MAX_TEXT_CONTAINER_BYTES);
    expect((body.content ?? '').length).toBeLessThanOrEqual(2000);
    expect(buildG2BannerTextUpgrade(card)).toMatchObject({ containerID: 1, containerName: 'pc-banner', contentOffset: 0, contentLength: 0 });
  });
});

describe('index.html WebView guards and honest lens preview', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const css = (html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');

  it('has the official template guards', () => {
    const viewport = html.match(/<meta name="viewport" content="([^"]*)"/)?.[1] ?? '';
    expect(viewport).toContain('maximum-scale=1.0');
    expect(viewport).toContain('user-scalable=no');
    expect(css).toMatch(/touch-action:\s*manipulation/);
    expect(css).toMatch(/-webkit-text-size-adjust:\s*100%/);
    expect(css).toMatch(/overscroll-behavior:\s*none/);
  });

  it('renders the lens in one non-monospace, non-bold size', () => {
    const lens = css.slice(css.indexOf('.g2-lens {'), css.indexOf('}', css.indexOf('.g2-lens {')));
    expect(lens).not.toMatch(/monospace/);
    expect(lens).toMatch(/font-size:\s*16px/);
    expect(lens).toMatch(/color:\s*#7dff9b/);
    expect(lens).toMatch(/background:\s*#020503/);
    const lensRules = css.split('}').filter((r) => /\.g2-(banner|headline|reason|hint|body)\b/.test(r));
    for (const r of lensRules) {
      expect(r).not.toMatch(/font-weight:\s*(?!400\b)\S/);
      expect(r).not.toMatch(/font-size:\s*(?!1em)\S/);
      expect(r).not.toMatch(/monospace/);
    }
  });
});
