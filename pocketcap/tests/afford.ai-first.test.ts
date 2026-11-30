import { describe, it, expect, vi } from 'vitest';
import { BrowserHarnessBridgeAdapter, PocketCapCheckoutSession, PocketCapShellController, startCheckoutShell } from '../src/shell/index.ts';
import { buildG2CardViewModel, composeAiHeadline, wrapToDisplayLines, measureDisplayUnits } from '../src/shell/layout576x288.ts';
import { MAX_LINE_DISPLAY_UNITS, MAX_TEXT_CONTAINER_BYTES } from '../src/shell/constants.ts';
import { BffClientError, createAffordClient } from '../src/bff/index.ts';
import { validateAffordReplyClient, buildAffordContext } from '../src/app/afford.ts';
import { SYNTHETIC_SESSION_SNAPSHOT as snapshot } from '../src/engine/index.ts';
import { SyntheticSessionState } from '../src/shell/sessionState.ts';
import { utf8ByteLength } from '@evenrealities/even_hub_sdk';

const reply = (over: Record<string, unknown> = {}) => ({
  version: 1 as const, verdict: 'NO' as const, lensLine: 'NO · €150', explanation: 'That is more than you can spend before payday.',
  parsedAmountMinor: 15000, itemLabel: 'headphones', quotedPrice: null as string | null, ...over,
});

async function setup(client: (r: any, s: AbortSignal, hosted: boolean) => Promise<any>, opts: { consent?: boolean; demo?: 'openrouter' | null; timeoutMs?: number; credential?: boolean; state?: SyntheticSessionState } = {}) {
  const controller = new PocketCapShellController({ adapter: new BrowserHarnessBridgeAdapter() });
  const interpret = vi.fn(async () => { throw Error('interpret must not run on the AI path'); });
  const explain = vi.fn(async () => { throw Error('explain must not run'); });
  const session = new PocketCapCheckoutSession(controller, {
    ...(opts.state ? { sharedState: opts.state } : {}),
    interpret: { client: interpret as never, credential: () => (opts.credential === false ? null : { provider: 'openai' }), enabled: true },
    explain: { client: { explain } as never, route: 'openai' },
    afford: { client, note: () => '', ...(opts.demo !== undefined ? { demoSample: () => opts.demo ?? null } : {}), ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}) },
  });
  await startCheckoutShell(controller, session);
  if (opts.consent !== false) session.setPurchaseConsent(true, false);
  return { controller, session, interpret, explain };
}
const lens = (c: PocketCapShellController) => (c.getSnapshot().card?.bodyText ?? '').split('\n');

describe('AI answer is shown as-is', () => {
  it('a YES over safe-to-spend stays YES (no deterministic veto), one call, no interpret/explain', async () => {
    const client = vi.fn(async (_r: any, _s?: AbortSignal) => reply({ verdict: 'YES', lensLine: 'YES · €900', parsedAmountMinor: 90000, explanation: 'Your savings cover it.' }));
    const { controller, session, interpret, explain } = await setup(client);
    const v = await session.submitTranscript('laptop for nine hundred euros');
    expect(client).toHaveBeenCalledTimes(1);
    expect(client.mock.calls[0]![0].question).toBe('laptop for nine hundred euros'); // spelled-out price goes to the model untouched
    expect(interpret).not.toHaveBeenCalled(); expect(explain).not.toHaveBeenCalled();
    expect(v.result).toMatchObject({ decision: 'YES', amountCents: 90000 });
    expect(v.aiAnswer).toMatchObject({ hosted: false, explanation: 'Your savings cover it.' });
    expect(v.canSave).toBe(false);
    const l = lens(controller);
    expect(l[0]).toBe('YES · €900'); expect(l[1]).toBe('Your savings cover it.'); expect(l.at(-1)).toBe('Hold to ask again');
  });
  it('a price mismatch is not turned into CLARIFY and the model decides', async () => {
    const client = vi.fn(async (_r: any, _s?: AbortSignal) => reply({ verdict: 'YES', lensLine: 'YES · €5', parsedAmountMinor: 500, explanation: 'Fine.' }));
    const { session } = await setup(client);
    const v = await session.submitTranscript('coffee €20');
    expect(v.result).toMatchObject({ decision: 'YES', amountCents: 500 });
  });
  it('foreign price: shows both, decided on the converted amount', async () => {
    const client = vi.fn(async (_r: any, _s?: AbortSignal) => reply({ lensLine: 'NO · $150 ≈ €138', parsedAmountMinor: 13800, quotedPrice: '$150', explanation: 'About €138 at today\'s rate.' }));
    const { controller, session } = await setup(client);
    const v = await session.submitTranscript('headphones for $150');
    expect(v.result).toMatchObject({ decision: 'NO', amountCents: 13800 });
    expect(lens(controller)[0]).toBe('NO · $150 ≈ €138');
  });
});

describe('silent on-device fallback', () => {
  const failures: Array<[string, () => Promise<never> | Promise<unknown>, number?]> = [
    ['network error', async () => { throw new TypeError('Failed to fetch'); }],
    ['429', async () => { throw new BffClientError('afford', 429); }],
    ['402', async () => { throw new BffClientError('afford', 402); }],
    ['502', async () => { throw new BffClientError('afford', 502); }],
    ['invalid reply', async () => ({ version: 1, verdict: 'MAYBE' })],
    ['reply with a secret', async () => reply({ explanation: 'use password=abc' })],
    ['timeout', () => new Promise(() => undefined), 20],
  ];
  it.each(failures)('%s -> engine answer, no error card, labelled on-device', async (_n, fn, timeoutMs) => {
    const client = vi.fn(fn as (r: any, s: AbortSignal) => Promise<any>);
    const { controller, session, explain } = await setup(client, timeoutMs ? { timeoutMs } : {});
    const v = await session.submitTranscript('Headphones for 150 euros');
    expect(client).toHaveBeenCalledTimes(1);
    expect(v.aiAnswer).toBeNull();
    expect(v.result).toMatchObject({ decision: 'NO', amountCents: 15000 });
    expect(v.interpretation).toMatchObject({ mode: 'LOCAL_FALLBACK' });
    expect(explain).not.toHaveBeenCalled(); // no second AI call after a failed one
    expect(v.canSave).toBe(true);
    expect(JSON.stringify(controller.getSnapshot().card)).not.toMatch(/error|unavailable|failed/i);
  });
  it('no AI route (no consent) answers on-device without calling the AI', async () => {
    const client = vi.fn(async (_r: any, _s?: AbortSignal) => reply());
    const { session } = await setup(client, { consent: false });
    const v = await session.submitTranscript('Headphones for 150 euros');
    expect(client).not.toHaveBeenCalled();
    expect(v.result?.decision).toBe('NO');
  });
});

describe('save for later on an AI NO, recheck through the AI', () => {
  it('saves the model amount and label (shopping category fallback), rechecks via the AI', async () => {
    const client = vi.fn(async (_r: any, _s?: AbortSignal) => reply({ explanation: 'Wait until payday.' }));
    const { controller, session } = await setup(client);
    let v = await session.submitTranscript('some thingamajig for one hundred fifty euros');
    expect(v.canSave).toBe(true);
    expect(lens(controller).at(-1)).toBe('Tap: Save for later');
    v = await session.save();
    expect(v.saveStatus).toBe('SAVED');
    expect(v.savedItem).toMatchObject({ amountCents: 15000, categoryId: 'shopping', sourceVerdict: 'NO' });
    expect(v.notice).toContain('headphones');
    expect(lens(controller).at(-1)).toBe('Saved for later');
    // after payday the AI says YES: recheck asks the AI with the saved item and shows its answer
    client.mockImplementationOnce(async () => reply({ verdict: 'YES', lensLine: 'YES · €150', explanation: 'Payday landed, it fits.' }));
    session.applySyntheticChange('RESET');
    v = await session.recheck();
    expect(client).toHaveBeenCalledTimes(2);
    expect(client.mock.calls[1]![0].question).toBe('Can I buy headphones for €150.00?');
    expect(v.result).toMatchObject({ kind: 'RECHECK', decision: 'YES' });
    expect(v.savedItem?.lastRecheckVerdict).toBe('YES');
    expect(lens(controller)[0]).toBe('YES · €150');
    expect(lens(controller).at(-1)).toBe('Recheck · read-only');
  });
  it('recheck falls back to the engine silently when the AI fails', async () => {
    const client = vi.fn(async (_r: any, _s?: AbortSignal) => reply());
    const { session } = await setup(client);
    await session.submitTranscript('headphones for 150 euros'); await session.save();
    client.mockImplementationOnce(async () => { throw new BffClientError('afford', 429); });
    const v = await session.recheck();
    expect(v.aiAnswer).toBeNull();
    expect(v.result?.kind).toBe('RECHECK');
    expect(v.recheckStatus === 'RECHECKED' || v.recheckStatus === 'UNCHANGED').toBe(true);
  });
  it('a clarify answer has nothing to save', async () => {
    const client = vi.fn(async (_r: any, _s?: AbortSignal) => reply({ verdict: 'CLARIFY', lensLine: 'CLARIFY · price?', parsedAmountMinor: null, itemLabel: null, explanation: 'What price did you see?' }));
    const { session } = await setup(client);
    const v = await session.submitTranscript('new headphones');
    expect(v.result).toMatchObject({ decision: 'CLARIFY', amountCents: null }); expect(v.canSave).toBe(false);
  });
});

describe('demo page: hosted AI on sample data without consent or key', () => {
  it('asks the hosted provider without the purchase consent step, even for a fixture phrase', async () => {
    const client = vi.fn(async (_r: any, _s?: AbortSignal) => reply());
    const { session } = await setup(client, { consent: false, demo: 'openrouter', credential: false });
    const v = await session.submitTranscript('Headphones for 150 euros', 'fixture');
    expect(client).toHaveBeenCalledTimes(1);
    expect(client.mock.calls[0]![0]).toMatchObject({ provider: 'openrouter', context: { source: 'sample' } });
    expect(v.aiAnswer).toMatchObject({ hosted: true });
  });
  it('the hosted target is used even with an own key saved and consent off (own key never rides along)', async () => {
    const client = vi.fn(async (_r: any, _s?: AbortSignal, _h?: boolean) => reply());
    const { session } = await setup(client, { consent: false, demo: 'openrouter', credential: true });
    const v = await session.submitTranscript('Headphones for 150 euros', 'fixture');
    expect(client.mock.calls[0]![0].provider).toBe('openrouter');
    expect(client.mock.calls[0]![2]).toBe(true);
    expect(v.aiAnswer).toMatchObject({ hosted: true });
  });
  it('an edited setup (phone edit / voice change / restored) needs the consent, even on the demo page', async () => {
    const state = new SyntheticSessionState();
    const client = vi.fn(async (_r: any, _s?: AbortSignal, _h?: boolean) => reply());
    const { session } = await setup(client, { consent: false, demo: 'openrouter', credential: true, state });
    await session.submitTranscript('Headphones for 150 euros');
    expect(client).toHaveBeenCalledTimes(1); // untouched sample: demo AI
    // scenario chips are not edits
    state.applySyntheticChange('ADD_BANK_DEPOSIT'); state.applySyntheticChange('GO_STALE'); state.applySyntheticChange('RESET');
    await session.submitTranscript('Headphones for 151 euros');
    expect(client).toHaveBeenCalledTimes(2);
    const setupNow = structuredClone(state.getSetup()) as any;
    setupNow.recurringBills = setupNow.recurringBills.map((b: any, i: number) => (i === 0 ? { ...b, label: 'My landlord' } : b));
    expect(state.replaceSetup(setupNow).ok).toBe(true);
    const v = await session.submitTranscript('Headphones for 152 euros');
    expect(client).toHaveBeenCalledTimes(2); // nothing sent without consent
    expect(v.aiAnswer).toBeNull();
    session.setPurchaseConsent(true, false);
    await session.submitTranscript('Headphones for 153 euros');
    expect(client).toHaveBeenCalledTimes(3);
  });
  const cashAndGroceries = (state: SyntheticSessionState) => {
    const d = { schemaVersion: '1', draftId: 'draft-0001', amountCents: 1850, currency: 'EUR', categoryId: 'groceries', locale: 'en', createdAtIso: state.nowIso() };
    const staged = state.stageCashDraft(d) as any;
    expect(staged.ok).toBe(true);
    const done = state.confirmCash({ schemaVersion: '1', draftId: d.draftId, idempotencyKey: 'key-confirm-0001', payloadHash: staged.payloadHash }) as any;
    expect(done.ok).toBe(true);
    return done.entry.entryId as string;
  };
  const hold = { id: 'session-hold:a1', label: 'Trip', amountCents: 4500, currency: 'EUR', createdAtIso: '2026-11-24T18:05:00Z' };
  it.each([
    ['a confirmed cash entry', (st: SyntheticSessionState) => { cashAndGroceries(st); }],
    ['an undone cash entry (once touched, it stays personal)', (st: SyntheticSessionState) => {
      const id = cashAndGroceries(st);
      expect(st.undoCash({ schemaVersion: '1', entryId: id, idempotencyKey: 'key-undo-00001', reason: 'USER_UNDO' }).ok).toBe(true);
    }],
    ['a spending-session hold', (st: SyntheticSessionState) => { expect(st.addSessionHold(hold).ok).toBe(true); }],
    ['a removed spending-session hold', (st: SyntheticSessionState) => { st.addSessionHold(hold); st.removeSessionHold(hold.id); }],
    ['restored session holds', (st: SyntheticSessionState) => { expect(st.restoreSessionHolds([hold])).toBe(true); }],
  ])('%s needs the consent, even on the demo page; consent then permits the normal route', async (_n, touch) => {
    const state = new SyntheticSessionState();
    const client = vi.fn(async (_r: any, _s?: AbortSignal, _h?: boolean) => reply());
    const { session } = await setup(client, { consent: false, demo: 'openrouter', credential: true, state });
    expect(state.hasPersonalData()).toBe(false);
    touch(state);
    expect(state.hasPersonalData()).toBe(true);
    const v = await session.submitTranscript('Headphones for 150 euros');
    await session.submitTranscript('Headphones for 150 euros'); // repeat / recheck
    expect(client).not.toHaveBeenCalled();
    expect(v.aiAnswer).toBeNull();
    expect(v.result).toMatchObject({ amountCents: 15000 }); // the on-device engine answered
    session.setPurchaseConsent(true, false);
    await session.submitTranscript('Headphones for 153 euros');
    expect(client).toHaveBeenCalledTimes(1);
    expect(client.mock.calls[0]![0].provider).toBe('openai'); // configured route, not the demo AI
    expect(client.mock.calls[0]![2]).toBe(false);
  });
  it('a restored saved state with cash needs the consent; scenario chips alone never mark the profile personal', async () => {
    const fresh = new SyntheticSessionState();
    fresh.applySyntheticChange('ADD_BANK_DEPOSIT'); fresh.applySyntheticChange('GO_STALE'); fresh.applySyntheticChange('RESET');
    expect(fresh.hasPersonalData()).toBe(false);
    const { restoreSaved } = await import('../src/app/persistence.ts');
    const state = new SyntheticSessionState();
    const client = vi.fn(async (_r: any, _s?: AbortSignal, _h?: boolean) => reply());
    const { session } = await setup(client, { consent: false, demo: 'openrouter', credential: false, state });
    const saved = { v: 1, onboarding: null, setup: null, cash: [{ draftId: 'draft-0001', amountCents: 1850, currency: 'EUR', categoryId: 'groceries', idempotencyKey: 'key-confirm-0001', undone: false }], saved: [] } as any;
    expect(restoreSaved(state, saved)).toBe(true);
    expect(state.hasPersonalData()).toBe(true);
    await session.submitTranscript('Headphones for 150 euros');
    expect(client).not.toHaveBeenCalled();
  });
  it('is off when the route says so', async () => {
    const client = vi.fn(async (_r: any, _s?: AbortSignal) => reply());
    const { session } = await setup(client, { consent: false, demo: null, credential: false });
    await session.submitTranscript('Headphones for 150 euros');
    expect(client).not.toHaveBeenCalled();
  });
});

describe('review fixes', () => {
  it('a failed call is never followed by a second AI call when the state moves meanwhile', async () => {
    const state = new SyntheticSessionState();
    let rejectIt!: (e: unknown) => void;
    const client = vi.fn(() => new Promise<any>((_res, rej) => { rejectIt = rej; }));
    const { session } = await setup(client as never, { state });
    const p = session.submitTranscript('Headphones for 150 euros');
    await Promise.resolve(); await Promise.resolve();
    state.applySyntheticChange('ADD_BANK_DEPOSIT');
    rejectIt(new BffClientError('afford', 502));
    const v = await p;
    expect(client).toHaveBeenCalledTimes(1);
    expect(v.result).toMatchObject({ amountCents: 15000 });
  });
  it('the same question asked again with a different AI amount shows no CONFLICT', async () => {
    const client = vi.fn(async (_r: any, _s?: AbortSignal) => reply());
    const { session } = await setup(client);
    await session.submitTranscript('Headphones for 150 euros'); await session.save();
    client.mockImplementationOnce(async () => reply({ parsedAmountMinor: 14900, lensLine: 'NO · €149' }));
    let v = await session.submitTranscript('Headphones for 150 euros');
    v = await session.save();
    expect(v.saveStatus).not.toBe('CONFLICT');
    expect(['SAVED', 'DUPLICATE']).toContain(v.saveStatus);
  });
  it('the BFF client sends key headers only to the chosen target', async () => {
    const ctx = buildAffordContext(snapshot, '2026-11-24T18:05:00Z', false, '');
    const req = { version: 1 as const, provider: 'openrouter', question: 'x', locale: 'en', context: ctx };
    const post = vi.fn(async (_p: string, _b: any) => ({ status: 200, body: reply() }));
    const cred = () => ({ provider: 'openrouter' as const, key: 'sk-or-secret' });
    const c = createAffordClient({ post } as never, cred as never, () => true);
    await c(req, new AbortController().signal, true);
    expect(post.mock.calls[0]![1].headers).toBeUndefined();
    await c(req, new AbortController().signal, false);
    expect(Object.keys(post.mock.calls[1]![1].headers)).toEqual(['x-user-ai-provider', 'x-user-ai-key']);
    const none = createAffordClient({ post } as never, () => null, () => true);
    await expect(none(req, new AbortController().signal, false)).rejects.toThrow();
    const noHosted = createAffordClient({ post } as never, cred as never, () => false);
    await expect(noHosted(req, new AbortController().signal, true)).rejects.toThrow();
  });
});

describe('lens card: verdict, wrapped explanation, hint', () => {
  const base = { locale: 'en' as const, dataMode: 'SYNTHETIC_SESSION' as const, verdict: 'NO' as const, amountCents: 15000, reasonLine: '' };
  it('verdict first, explanation wrapped over free lines, hint last', () => {
    const c = buildG2CardViewModel({ ...base, actionHint: 'Tap: Save for later', ai: { lensLine: 'NO · €150', explanation: 'This would take you below what you need for rent and the laptop goal before payday.', quotedPrice: null } });
    const lines = c.bodyText.split('\n');
    expect(lines[0]).toBe('NO · €150'); expect(lines.at(-1)).toBe('Tap: Save for later');
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const l of lines) expect(measureDisplayUnits(l)).toBeLessThanOrEqual(MAX_LINE_DISPLAY_UNITS);
    expect(lines.slice(1, -1).join(' ')).toContain('This would take you below');
  });
  it('a long explanation is truncated with an ellipsis; verdict and hint stay intact', () => {
    const long = 'word '.repeat(120);
    const c = buildG2CardViewModel({ ...base, actionHint: 'Tap: Save for later', ai: { lensLine: 'NO · €150', explanation: long, quotedPrice: null } });
    const lines = c.bodyText.split('\n');
    expect(lines[0]).toBe('NO · €150'); expect(lines.at(-1)).toBe('Tap: Save for later');
    expect(lines.length).toBe(5); expect(lines[3]!.endsWith('…')).toBe(true);
    expect(utf8ByteLength(c.bodyText)).toBeLessThanOrEqual(MAX_TEXT_CONTAINER_BYTES);
  });
  it('keeps verdict and hint when wide characters would blow the byte ceiling', () => {
    const wide = '预算不足，这笔支出会让你在发薪日之前低于需要保留的金额，建议先把它存起来以后再看。'.repeat(8);
    const c = buildG2CardViewModel({ ...base, actionHint: 'Tap: Save for later', ai: { lensLine: 'NO · €150', explanation: wide, quotedPrice: null } });
    const lines = c.bodyText.split('\n');
    expect(lines[0]).toBe('NO · €150'); expect(lines.at(-1)).toBe('Tap: Save for later');
    expect(utf8ByteLength(c.bodyText)).toBeLessThanOrEqual(MAX_TEXT_CONTAINER_BYTES);
    for (const l of lines) expect(measureDisplayUnits(l)).toBeLessThanOrEqual(MAX_LINE_DISPLAY_UNITS);
  });
  it('sanitises the model text (controls, bidi)', () => {
    const c = buildG2CardViewModel({ ...base, actionHint: 'Hold to ask again', ai: { lensLine: 'NO · €150', explanation: 'a\u0000b\u202ec\nd', quotedPrice: null } });
    expect(c.bodyText).not.toMatch(/[\u0000\u202e]/);
  });
  it('headline: model line when it starts with the verdict and fits, else composed, never cut', () => {
    const h = (lensLine: string, quotedPrice: string | null = null, amountCents = 13800) => composeAiHeadline({ locale: 'en', verdict: 'NO', amountCents, currency: 'EUR', lensLine, quotedPrice });
    expect(h('NO · $150 ≈ €138', '$150')).toBe('NO · $150 ≈ €138');
    expect(h('Too expensive right now, sorry', '$150')).toBe('NO · $150 ≈ €138.00');
    expect(h('NO · this is way too long to fit one line of the lens', null)).toBe('NO · €138.00');
    for (const t of [h('x'.repeat(42), '$'.repeat(24))]) expect(measureDisplayUnits(t)).toBeLessThanOrEqual(MAX_LINE_DISPLAY_UNITS);
  });
  it('wrap helper splits over-long words and respects the line count', () => {
    expect(wrapToDisplayLines('a'.repeat(80), 3).length).toBe(3);
    expect(wrapToDisplayLines('', 3)).toEqual([]);
    expect(wrapToDisplayLines('one two three', 3)).toEqual(['one two three']);
  });
});

describe('client reply validation', () => {
  it('requires exactly the schema keys incl. quotedPrice and scrubs secrets', () => {
    expect(validateAffordReplyClient(reply())).not.toBeNull();
    expect(validateAffordReplyClient(reply({ quotedPrice: '$150' }))).not.toBeNull();
    const { quotedPrice: _q, ...without } = reply();
    for (const bad of [without, reply({ quotedPrice: 'x'.repeat(25) }), reply({ quotedPrice: 5 }), reply({ extra: 1 }), reply({ explanation: 'bearer abcdefgh' }), reply({ parsedAmountMinor: 0 }), reply({ parsedAmountMinor: 1.5 })]) expect(validateAffordReplyClient(bad)).toBeNull();
  });
  // The same table runs against the Worker's validateAffordReply (backend/test/afford.test.ts): both must agree.
  it.each([
    ['valid', {}, true], ['newline in explanation', { explanation: 'a\nb' }, false], ['tab in lensLine', { lensLine: 'NO\t€5' }, false],
    ['empty itemLabel', { itemLabel: '' }, false], ['blank itemLabel', { itemLabel: '  ' }, false], ['null itemLabel', { itemLabel: null }, true],
    ['newline in itemLabel', { itemLabel: 'a\nb' }, false], ['tab in quotedPrice', { quotedPrice: '$1\t' }, false], ['blank explanation', { explanation: ' ' }, false],
  ] as Array<[string, Record<string, unknown>, boolean]>)('shared reply rule: %s', (_n, over, ok) => {
    expect(validateAffordReplyClient(reply(over)) !== null).toBe(ok);
  });
  it('the BFF client rejects a reply without quotedPrice and passes the valid one', async () => {
    const ctx = buildAffordContext(snapshot, '2026-11-24T18:05:00Z', false, '');
    const req = { version: 1 as const, provider: 'openrouter', question: 'x', locale: 'en', context: ctx };
    const bad = createAffordClient({ post: async () => ({ status: 200, body: { ...reply(), quotedPrice: undefined } }) }, () => null, () => true);
    await expect(bad(req, new AbortController().signal, true)).rejects.toThrow();
    const good = createAffordClient({ post: async () => ({ status: 200, body: reply() }) }, () => null, () => true);
    await expect(good(req, new AbortController().signal, true)).resolves.toMatchObject({ verdict: 'NO' });
  });
});

describe('limits are scoped to the purchase category; stale data never reaches the model', () => {
  it('headphones: itemCategory electronics and every limit carries label + covers', async () => {
    const client = vi.fn(async (_r: any, _s?: AbortSignal) => reply());
    const { session } = await setup(client);
    await session.submitTranscript('headphones for 150 euros');
    const ctx = client.mock.calls[0]![0].context;
    expect(ctx.itemCategory).toBe('electronics');
    const d = ctx.limits.find((l: any) => l.category === 'discretionary');
    expect(d).toMatchObject({ label: 'Treats & fun', remainingMinor: 2000 });
    expect(d.covers).toEqual(expect.arrayContaining(['gift', 'treat', 'fun', 'snack']));
    for (const l of ctx.limits) expect(Object.keys(l).sort()).toEqual(['category', 'covers', 'label', 'period', 'remainingMinor']);
  });
  it('a gift is read as discretionary; an unknown item is null', async () => {
    const client = vi.fn(async (_r: any, _s?: AbortSignal) => reply());
    const { session } = await setup(client);
    await session.submitTranscript('birthday gift 25 euros');
    expect(client.mock.calls[0]![0].context.itemCategory).toBe('discretionary');
    await session.submitTranscript('a zorblax for 30 euros');
    expect(client.mock.calls[1]![0].context.itemCategory).toBeNull();
  });
  it('a stale snapshot makes no /v1/afford call and shows the engine REFRESH card', async () => {
    const client = vi.fn(async (_r: any, _s?: AbortSignal) => reply());
    const state = new SyntheticSessionState();
    const { controller, session, interpret } = await setup(client, { state });
    state.applySyntheticChange('GO_STALE');
    const v = await session.submitTranscript('coffee for 3 euros');
    expect(client).not.toHaveBeenCalled();
    expect(interpret).not.toHaveBeenCalled();
    expect(v.result?.decision).toBe('REFRESH_REQUIRED');
    expect(v.aiAnswer).toBeFalsy();
    expect(lens(controller)[0]).toMatch(/^REFRESH/);
  });
});
