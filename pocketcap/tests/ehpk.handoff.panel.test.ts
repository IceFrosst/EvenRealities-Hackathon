/**
 * The handoff panel (src/app/handoffPanel.ts; spec D5), mounted on a small stand-in DOM (tests/helpers/fakeDom.ts) and
 * driven by the REAL controller with a faked server. The rendered look (sizes, themes, contrast) is checked in a real
 * browser; this covers what the panel is made of and how it behaves: a real link, no secret anywhere in the tree, the
 * match code, the read-only link field, Copy link, Escape, focus in and back, and the page behind made inert.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ETHERFI_POLL_MS, ETHERFI_TTL_MS, HANDOFF_COPY, HandoffController, SUCCESS_CLOSE_MS, makeSha256, type HandoffStore } from '../src/app/handoff.ts';
import { formatTimeLeft, mountHandoffPanel } from '../src/app/handoffPanel.ts';
import { PHONE_CSS } from '../src/phone/styles.ts';
import { FakeElement, fakePage } from './helpers/fakeDom.ts';
import { stripComments } from './helpers/source.ts';

const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const HANDOFF_ID = 'AbCdEfGhIjKlMnOpQrStUv';
const MATCH = 'K7QW3N';
const AUTHORIZE = 'https://mcp.ether.fi/oauth2/authorize?response_type=code&client_id=client-1&code_challenge=abc&state=st4te';
const SESSION = 'cs_test_a1B2c3D4e5F6g7H8';
const SUB = 'sub_1AbCdEfGhIjKlMnO';
const CHECKOUT_URL = `https://checkout.stripe.com/c/pay/${SESSION}#fidkdWxOYHwnPyd1blpxYHZxWjA0`;
const PORTAL_URL = 'https://billing.stripe.com/p/session/portal_1';
const TOKENS = { accessToken: 'access-token-abcdefgh', expiresIn: 3600, refreshToken: 'refresh-token-abcdefgh', scope: 'balances:read', clientId: 'client-1' };
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r));
};

function rig(options: { copy?: ((text: string) => Promise<void>) | null } = {}) {
  const clock = { now: T0 };
  const timers: Array<{ fn: () => void; at: number; done: boolean }> = [];
  const intervals: Array<{ fn: () => void; ms: number; done: boolean }> = [];
  const saved = { value: null as string | null };
  const claims: Array<() => Response> = [];
  const ended: Array<string | null> = [];
  const calls: string[] = [];
  const store: HandoffStore = {
    get: async () => saved.value,
    set: async (j) => {
      saved.value = j;
      return true;
    },
    clear: async () => {
      saved.value = null;
    },
  };
  let seed = 0;
  const controller = new HandoffController({
    fetch: async (url) => {
      calls.push(url);
      if (url === '/v1/etherfi/handoff/start') return json(200, { handoffId: HANDOFF_ID, authorizeUrl: AUTHORIZE, matchCode: MATCH, expiresAtIso: new Date(clock.now + ETHERFI_TTL_MS).toISOString() });
      if (url === '/v1/etherfi/handoff/claim') return (claims.shift() ?? (() => json(202, { status: 'pending' })))();
      if (url === '/v1/billing/checkout') return json(200, { url: CHECKOUT_URL, sessionId: SESSION });
      if (url === '/v1/billing/confirm') return json(409, { error: 'session_incomplete' });
      if (url === '/v1/billing/portal') return json(200, { url: PORTAL_URL });
      return json(404, {});
    },
    now: () => clock.now,
    setTimer: (fn, ms) => {
      const t = { fn, at: clock.now + ms, done: false };
      timers.push(t);
      return t;
    },
    clearTimer: (h) => {
      (h as { done: boolean }).done = true;
    },
    randomBytes: (n) => {
      seed += 1;
      return Uint8Array.from({ length: n }, (_, i) => (i * 11 + seed * 53) & 0xff);
    },
    sha256: makeSha256(null),
    store,
    visible: () => true,
    hooks: {
      etherfiTokens: async () => null,
      etherfiEnded: (m) => void ended.push(m),
      planConfirmed: async () => undefined,
      checkoutEnded: () => undefined,
      portalReturned: async () => undefined,
    },
  });
  const page = fakePage();
  const copied: string[] = [];
  let fallbackFocused = 0;
  const mount = mountHandoffPanel(page.root as unknown as HTMLElement, controller, {
    doc: page.doc as unknown as Document,
    now: () => clock.now,
    copy: options.copy === undefined ? async (text) => void copied.push(text) : options.copy,
    setInterval: (fn, ms) => {
      const t = { fn, ms, done: false };
      intervals.push(t);
      return t;
    },
    clearInterval: (h) => {
      (h as { done: boolean }).done = true;
    },
    fallbackFocus: () => {
      fallbackFocused += 1;
    },
  });
  const panel = mount.element as unknown as FakeElement;
  const scrim = mount.scrim as unknown as FakeElement;
  const get = (id: string): FakeElement => {
    const node = panel.getAttribute('data-testid') === id ? panel : panel.querySelector(`[data-testid="${id}"]`);
    if (!node) throw new Error(`no ${id}`);
    return node;
  };
  const advance = async (ms: number): Promise<void> => {
    const target = clock.now + ms;
    for (;;) {
      const due = timers.filter((t) => !t.done && t.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      clock.now = Math.max(clock.now, due.at);
      due.done = true;
      due.fn();
      await flush();
    }
    clock.now = target;
    await flush();
  };
  return {
    controller, page, panel, scrim, get, advance, saved, claims, ended, calls, copied, clock, intervals, mount,
    fallbackFocused: () => fallbackFocused,
    visible: (id: string): boolean => get(id).shown,
    text: (id: string): string => get(id).textContent,
  };
}

describe('the handoff panel: ether.fi', () => {
  it('is closed until a handoff is pending, then is a labelled modal dialog with the page behind it out of reach', async () => {
    const r = rig();
    expect(r.panel.hidden).toBe(true);
    expect(r.scrim.hidden).toBe(true);
    expect(r.page.screen.hasAttribute('inert')).toBe(false);
    r.page.opener.focus();
    await r.controller.startEtherfi();
    expect(r.panel.hidden).toBe(false);
    expect(r.scrim.hidden).toBe(false);
    expect(r.panel.getAttribute('role')).toBe('dialog');
    expect(r.panel.getAttribute('aria-modal')).toBe('true');
    expect(r.panel.getAttribute('aria-labelledby')).toBe(r.get('handoff-title').id);
    expect(r.panel.getAttribute('aria-describedby')).toBe(r.get('handoff-lede').id);
    expect(r.panel.dataset.kind).toBe('etherfi');
    expect(r.panel.dataset.phase).toBe('waiting');
    expect(r.text('handoff-title')).toBe('Connect ether.fi');
    expect(r.text('handoff-lede')).toBe('Sign in to ether.fi in your browser, then come back here.');
    // Focus moved into the dialog; everything else in the app root is inert.
    expect(r.page.doc.activeElement).toBe(r.get('handoff-title'));
    expect(r.page.screen.hasAttribute('inert')).toBe(true);
    expect(r.panel.hasAttribute('inert')).toBe(false);
    expect(r.scrim.hasAttribute('inert')).toBe(false);
    // It reuses the sheet and the button styles of the app.
    expect(r.panel.className).toBe('pc-sheet pc-handoff');
    expect(r.scrim.className).toBe('pc-scrim pc-handoff-scrim');
  });

  it('the primary control is a real link that opens outside the app', async () => {
    const r = rig();
    await r.controller.startEtherfi();
    const open = r.get('handoff-open');
    expect(open.tagName).toBe('a');
    expect(open.getAttribute('href')).toBe(AUTHORIZE);
    expect(open.getAttribute('target')).toBe('_blank');
    expect(open.getAttribute('rel')).toBe('noopener noreferrer');
    expect(open.textContent).toBe('Open sign-in');
    expect(open.className).toBe('pc-handoff-open');
  });

  it('shows the match code in large type with what to check, and the time left outside the live region', async () => {
    const r = rig();
    await r.controller.startEtherfi();
    expect(r.visible('handoff-code-block')).toBe(true);
    expect(r.text('handoff-code')).toBe(MATCH);
    expect(r.get('handoff-code').className).toContain('pc-big');
    expect(r.text('handoff-code-note')).toBe('Check that the page shows this code before you press Connect.');
    const status = r.get('handoff-status');
    expect(status.textContent).toBe('Waiting…');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.getAttribute('role')).toBe('status');
    const time = r.get('handoff-timeleft');
    expect(time.textContent).toBe('Time left: 10:00');
    expect(time.hasAttribute('aria-live')).toBe(false);
    expect(status.contains(time)).toBe(false);
    // It counts down once a second.
    expect(r.intervals.filter((t) => !t.done).map((t) => t.ms)).toEqual([1000]);
    r.clock.now += 19_000;
    r.intervals.find((t) => !t.done)!.fn();
    expect(time.textContent).toBe('Time left: 9:41');
    expect(formatTimeLeft(0)).toBe('0:00');
    expect(formatTimeLeft(-5)).toBe('0:00');
    expect(formatTimeLeft(59_001)).toBe('1:00');
  });

  it('holds no claim secret, verifier or token anywhere in the tree', async () => {
    const r = rig();
    await r.controller.startEtherfi();
    const record = JSON.parse(r.saved.value!) as { claimSecret: string; codeVerifier: string };
    expect(record.claimSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const during = r.page.root.serialize();
    expect(during).toContain(MATCH);
    expect(during).toContain(AUTHORIZE);
    for (const secret of [record.claimSecret, record.codeVerifier, HANDOFF_ID]) expect(during).not.toContain(secret);
    r.claims.push(() => json(200, TOKENS));
    await r.advance(ETHERFI_POLL_MS);
    const after = r.page.root.serialize();
    for (const secret of [record.claimSecret, record.codeVerifier, HANDOFF_ID, TOKENS.accessToken, TOKENS.refreshToken]) expect(after).not.toContain(secret);
  });

  it('the link is also in a read-only field that selects itself on focus', async () => {
    const r = rig();
    await r.controller.startEtherfi();
    const field = r.get('handoff-link');
    expect(field.tagName).toBe('input');
    expect(field.type).toBe('text');
    expect(field.readOnly).toBe(true);
    expect(field.value).toBe(AUTHORIZE);
    expect(field.getAttribute('aria-label')).toBe('Link');
    field.focus();
    expect(field.selections).toBe(1);
    expect(field.selection).toEqual([0, AUTHORIZE.length]);
    field.click();
    expect(field.selections).toBe(2);
  });

  it('Copy link uses the clipboard when there is one', async () => {
    const r = rig();
    await r.controller.startEtherfi();
    expect(r.text('handoff-copy')).toBe('Copy link');
    r.get('handoff-copy').click();
    await flush();
    expect(r.copied).toEqual([AUTHORIZE]);
    expect(r.text('handoff-copy-status')).toBe('Link copied.');
    expect(r.get('handoff-copy-status').getAttribute('aria-live')).toBe('polite');
  });

  it('without a clipboard, or when it refuses, the link field is focused and selected instead', async () => {
    for (const copy of [null, async () => { throw new Error('NotAllowedError'); }, () => { throw new Error('sync'); }] as Array<((t: string) => Promise<void>) | null>) {
      const r = rig({ copy });
      await r.controller.startEtherfi();
      r.get('handoff-copy').click();
      await flush();
      expect(r.page.doc.activeElement).toBe(r.get('handoff-link'));
      expect(r.get('handoff-link').selections).toBeGreaterThanOrEqual(1);
      expect(r.text('handoff-copy-status')).toBe('Could not copy. The link is selected below.');
    }
  });

  it('after the first tap on the link it says what to do if nothing opened, and remembers the tap', async () => {
    const r = rig();
    await r.controller.startEtherfi();
    expect(r.visible('handoff-opened-hint')).toBe(false);
    const link = r.get('handoff-open');
    link.click();
    await flush();
    expect(r.visible('handoff-opened-hint')).toBe(true);
    expect(r.text('handoff-opened-hint')).toBe('If nothing opened, copy the link into your browser.');
    expect(JSON.parse(r.saved.value!)).toMatchObject({ opened: true });
    // The link itself was not rebuilt (a tap in progress is never lost).
    expect(r.get('handoff-open')).toBe(link);
    expect(link.getAttribute('href')).toBe(AUTHORIZE);
  });

  it('Check now asks the server once and says so; Cancel closes, clears the record and gives focus back', async () => {
    const r = rig();
    r.page.opener.focus();
    await r.controller.startEtherfi();
    expect(r.text('handoff-check')).toBe('Check now');
    expect(r.text('handoff-cancel')).toBe('Cancel');
    expect(r.get('handoff-cancel').className).toBe('pc-quiet');
    r.get('handoff-check').click();
    expect(r.text('handoff-status')).toBe('Checking…');
    expect(r.get('handoff-check').getAttribute('aria-disabled')).toBe('true');
    r.get('handoff-check').click(); // a second press while it is asking does nothing
    await flush();
    expect(r.calls.filter((u) => u === '/v1/etherfi/handoff/claim')).toHaveLength(1);
    expect(r.text('handoff-status')).toBe('Waiting…');
    expect(r.get('handoff-check').hasAttribute('aria-disabled')).toBe(false);

    r.get('handoff-cancel').click();
    await flush();
    expect(r.panel.hidden).toBe(true);
    expect(r.scrim.hidden).toBe(true);
    expect(r.saved.value).toBeNull();
    expect(r.ended).toEqual([null]);
    expect(r.page.screen.hasAttribute('inert')).toBe(false);
    expect(r.page.doc.activeElement).toBe(r.page.opener);
    // Nothing of the finished handoff stays in the hidden dialog.
    expect(r.get('handoff-open').hasAttribute('href')).toBe(false);
    expect(r.get('handoff-link').value).toBe('');
    expect(r.get('handoff-code').textContent).toBe('');
    expect(r.intervals.every((t) => t.done)).toBe(true);
  });

  it('Escape closes like Cancel', async () => {
    const r = rig();
    r.page.opener.focus();
    await r.controller.startEtherfi();
    const e = r.panel.dispatch('keydown', { key: 'Escape' });
    await flush();
    expect(e.defaultPrevented).toBe(true);
    expect(r.panel.hidden).toBe(true);
    expect(r.saved.value).toBeNull();
    expect(r.ended).toEqual([null]);
    expect(r.page.doc.activeElement).toBe(r.page.opener);
    // Another key does nothing.
    await r.controller.startEtherfi();
    expect(r.panel.dispatch('keydown', { key: 'Enter' }).defaultPrevented).toBe(false);
    expect(r.panel.hidden).toBe(false);
  });

  it('when the control that opened it was redrawn, focus goes to the one now in its place; with none, to the fallback', async () => {
    const a = rig();
    a.page.opener.focus();
    await a.controller.startEtherfi();
    a.page.opener.remove();
    const redrawn = a.page.doc.createElement('button');
    redrawn.setAttribute('data-testid', 'etherfi-connect');
    a.page.screen.append(redrawn);
    await a.controller.cancel();
    expect(a.page.doc.activeElement).toBe(redrawn);

    const b = rig(); // opened with nothing focused (a record restored when the app starts)
    await b.controller.startEtherfi();
    await b.controller.cancel();
    expect(b.fallbackFocused()).toBe(1);
  });

  it('success: one sentence, the link is gone, then it closes itself', async () => {
    const r = rig();
    r.page.opener.focus();
    await r.controller.startEtherfi();
    r.get('handoff-check').focus();
    r.claims.push(() => json(200, TOKENS));
    await r.advance(ETHERFI_POLL_MS);
    expect(r.panel.dataset.phase).toBe('success');
    expect(r.text('handoff-status')).toBe('ether.fi connected.');
    expect(r.get('handoff-status').dataset.state).toBe('success');
    for (const id of ['handoff-lede', 'handoff-code-block', 'handoff-open', 'handoff-link-row', 'handoff-timeleft', 'handoff-check']) expect(r.visible(id), id).toBe(false);
    expect(r.get('handoff-open').hasAttribute('href')).toBe(false);
    expect(r.text('handoff-cancel')).toBe('Close');
    // The button that had focus is gone: focus stays in the dialog.
    expect(r.page.doc.activeElement).toBe(r.get('handoff-title'));
    await r.advance(SUCCESS_CLOSE_MS);
    expect(r.panel.hidden).toBe(true);
    expect(r.page.doc.activeElement).toBe(r.page.opener);
  });

  it('a handoff that ended says why and offers Close (Escape closes it too)', async () => {
    const r = rig();
    await r.controller.startEtherfi();
    r.claims.push(() => json(410, { error: 'expired' }));
    await r.advance(ETHERFI_POLL_MS);
    expect(r.panel.hidden).toBe(false);
    expect(r.panel.dataset.phase).toBe('failed');
    expect(r.text('handoff-status')).toBe('That sign-in link expired. Start again.');
    expect(r.get('handoff-status').dataset.state).toBe('failed');
    expect(r.panel.getAttribute('aria-describedby')).toBe(r.get('handoff-status').id); // described by its one sentence now
    expect(r.visible('handoff-open')).toBe(false);
    expect(r.visible('handoff-check')).toBe(false);
    expect(r.text('handoff-cancel')).toBe('Close');
    expect(r.get('handoff-cancel').className).toBe(''); // the only control left: a plain bordered button
    await r.advance(60_000);
    expect(r.panel.hidden).toBe(false); // it does not close on its own
    r.panel.dispatch('keydown', { key: 'Escape' });
    expect(r.panel.hidden).toBe(true);
    // And the same through the button.
    await r.controller.startEtherfi();
    expect(r.panel.getAttribute('aria-describedby')).toBe(r.get('handoff-lede').id);
    r.claims.push(() => json(410, { error: 'expired' }));
    await r.advance(ETHERFI_POLL_MS);
    r.get('handoff-cancel').click();
    expect(r.panel.hidden).toBe(true);
  });

  it('a record restored at start shows the panel as soon as it is mounted', async () => {
    const first = rig();
    await first.controller.startEtherfi();
    const saved = first.saved.value;
    const again = rig();
    again.saved.value = saved;
    expect(await again.controller.restore()).toBe('etherfi');
    expect(again.panel.hidden).toBe(false);
    expect(again.text('handoff-code')).toBe(MATCH);
    expect(again.get('handoff-open').getAttribute('href')).toBe(AUTHORIZE);
  });
});

describe('the handoff panel: Stripe', () => {
  it('checkout: its own words, no code, no countdown, the same link, field and buttons', async () => {
    const r = rig();
    await r.controller.startCheckout('settings');
    expect(r.panel.dataset.kind).toBe('checkout');
    expect(r.text('handoff-title')).toBe('Start your plan');
    expect(r.text('handoff-lede')).toBe('Start your plan on Stripe, then come back here.');
    expect(r.text('handoff-open')).toBe('Open checkout');
    expect(r.get('handoff-open').getAttribute('href')).toBe(CHECKOUT_URL);
    expect(r.get('handoff-open').getAttribute('target')).toBe('_blank');
    expect(r.get('handoff-link').value).toBe(CHECKOUT_URL);
    expect(r.visible('handoff-code-block')).toBe(false);
    expect(r.text('handoff-code')).toBe('');
    expect(r.visible('handoff-timeleft')).toBe(false);
    expect(r.intervals).toEqual([]);
    expect(r.text('handoff-status')).toBe('Waiting…');
    expect(r.text('handoff-check')).toBe('Check now');
    r.get('handoff-check').click();
    await flush();
    expect(r.calls.filter((u) => u === '/v1/billing/confirm')).toHaveLength(1);
  });

  it('portal: Done instead of Check now; Done closes the panel', async () => {
    const r = rig();
    await r.controller.startPortal(SUB);
    expect(r.text('handoff-title')).toBe('Manage your plan');
    expect(r.text('handoff-lede')).toBe('Manage your plan on Stripe, then come back here.');
    expect(r.text('handoff-open')).toBe('Open plan settings');
    expect(r.get('handoff-open').getAttribute('href')).toBe(PORTAL_URL);
    expect(r.text('handoff-check')).toBe('Done');
    expect(r.visible('handoff-code-block')).toBe(false);
    r.get('handoff-check').click();
    await flush();
    expect(r.panel.hidden).toBe(true);
    expect(r.saved.value).toBeNull();
  });

  it('one panel for all three: a new handoff redraws the same nodes', async () => {
    const r = rig();
    await r.controller.startEtherfi();
    const link = r.get('handoff-open');
    await r.controller.startCheckout('settings');
    expect(r.get('handoff-open')).toBe(link);
    expect(link.getAttribute('href')).toBe(CHECKOUT_URL);
    expect(r.visible('handoff-code-block')).toBe(false);
    expect(r.page.root.children.filter((c) => c.getAttribute('data-testid') === 'handoff-panel')).toHaveLength(1);
    r.mount.destroy();
    expect(r.page.root.children.map((c) => c.getAttribute('data-testid'))).toEqual([null]);
    expect(r.page.screen.hasAttribute('inert')).toBe(false);
  });
});

describe('the handoff panel: how it is written and styled', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const source = stripComments(fs.readFileSync(path.join(root, 'src/app/handoffPanel.ts'), 'utf8'));

  it('draws with textContent and attributes only, and never navigates', () => {
    expect(source).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    expect(source).not.toMatch(/\blocation\b|window\.open|\bhistory\b|sessionStorage|localStorage|console\./);
    expect(source).toContain("open.target = '_blank';");
    expect(source).toContain("open.rel = 'noopener noreferrer';");
    expect(source).toContain("panel.setAttribute('role', 'dialog');");
  });

  it('the words are the agreed ones', () => {
    expect(HANDOFF_COPY.etherfi).toMatchObject({ lede: 'Sign in to ether.fi in your browser, then come back here.', open: 'Open sign-in' });
    expect(HANDOFF_COPY.checkout).toMatchObject({ lede: 'Start your plan on Stripe, then come back here.', open: 'Open checkout' });
    expect(HANDOFF_COPY.portal).toMatchObject({ lede: 'Manage your plan on Stripe, then come back here.', open: 'Open plan settings' });
    expect(HANDOFF_COPY.codeCheck).toBe('Check that the page shows this code before you press Connect.');
    expect(HANDOFF_COPY.opened).toBe('If nothing opened, copy the link into your browser.');
    expect([HANDOFF_COPY.copy, HANDOFF_COPY.waiting, HANDOFF_COPY.checkNow, HANDOFF_COPY.cancel]).toEqual(['Copy link', 'Waiting…', 'Check now', 'Cancel']);
  });

  it('uses the app tokens and sheet, sits above every other layer, and keeps 44px targets', () => {
    const rule = (selector: string): string => {
      const at = PHONE_CSS.indexOf(`${selector} {`);
      expect(at, selector).toBeGreaterThanOrEqual(0);
      return PHONE_CSS.slice(at, PHONE_CSS.indexOf('}', at));
    };
    const link = rule('.pc-phone a.pc-handoff-open');
    expect(link).toContain('background: var(--pc-primary)');
    expect(link).toContain('color: var(--pc-on-primary)');
    expect(link).toMatch(/min-height: (4[4-9]|[5-9]\d)px/);
    expect(link).toContain('border-radius: 999px');
    expect(rule('.pc-phone a.pc-handoff-open:focus-visible')).toContain('outline-offset: 3px');
    // The link field is one of the app's read-only inputs (48px, muted on the ground colour) with a control-grade border.
    const field = rule('.pc-phone input.pc-handoff-link');
    expect(field).toContain('border-color: var(--pc-control-border)');
    expect(field).toContain('text-overflow: ellipsis');
    expect(PHONE_CSS).toContain('.pc-phone input[readonly] { color: var(--pc-muted); background: var(--pc-ground);');
    const zOf = (selector: string): number => Number(/z-index: (\d+)/.exec(rule(selector))![1]);
    const others = [...PHONE_CSS.matchAll(/z-index: (\d+)/g)].map((m) => Number(m[1])).filter((z) => z < 8);
    expect(zOf('.pc-phone .pc-handoff-scrim')).toBeGreaterThan(Math.max(...others));
    expect(zOf('.pc-phone .pc-sheet.pc-handoff')).toBeGreaterThan(zOf('.pc-phone .pc-handoff-scrim'));
    // No colour of its own: every colour in the handoff rules is a token.
    const handoffCss = PHONE_CSS.slice(PHONE_CSS.indexOf('/* Handoff panel'), PHONE_CSS.indexOf('.pc-phone .pc-cash-form > button'));
    expect(handoffCss.length).toBeGreaterThan(500);
    expect(handoffCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    // Buttons in the app are at least 44px tall (the panel's buttons are plain app buttons).
    expect(PHONE_CSS).toMatch(/\.pc-phone button \{\s*min-height: 44px;/);
  });
});
