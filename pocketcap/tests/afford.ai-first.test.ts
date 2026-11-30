import { describe, it, expect, vi } from 'vitest';
import { BrowserHarnessBridgeAdapter, PocketCapCheckoutSession, PocketCapShellController, startCheckoutShell } from '../src/shell/index.ts';
import { buildG2CardViewModel, composeAiHeadline, wrapToDisplayLines, measureDisplayUnits } from '../src/shell/layout576x288.ts';
import { MAX_LINE_DISPLAY_UNITS, MAX_TEXT_CONTAINER_BYTES } from '../src/shell/constants.ts';
import { BffClientError, createAffordClient } from '../src/bff/index.ts';
import { validateAffordReplyClient, buildAffordContext } from '../src/app/afford.ts';
import { SYNTHETIC_SESSION_SNAPSHOT as snapshot } from '../src/engine/index.ts';
import { utf8ByteLength } from '@evenrealities/even_hub_sdk';

const reply = (over: Record<string, unknown> = {}) => ({
  version: 1 as const, verdict: 'NO' as const, lensLine: 'NO · €150', explanation: 'That is more than you can spend before payday.',
  parsedAmountMinor: 15000, itemLabel: 'headphones', quotedPrice: null as string | null, ...over,
});

async function setup(client: (r: any, s: AbortSignal) => Promise<any>, opts: { consent?: boolean; demo?: 'openrouter' | null; timeoutMs?: number; credential?: boolean } = {}) {
  const controller = new PocketCapShellController({ adapter: new BrowserHarnessBridgeAdapter() });
  const interpret = vi.fn(async () => { throw Error('interpret must not run on the AI path'); });
  const explain = vi.fn(async () => { throw Error('explain must not run'); });
  const session = new PocketCapCheckoutSession(controller, {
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
  it('is off when the route says so', async () => {
    const client = vi.fn(async (_r: any, _s?: AbortSignal) => reply());
    const { session } = await setup(client, { consent: false, demo: null, credential: false });
    await session.submitTranscript('Headphones for 150 euros');
    expect(client).not.toHaveBeenCalled();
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
  it('the BFF client rejects a reply without quotedPrice and passes the valid one', async () => {
    const ctx = buildAffordContext(snapshot, '2026-11-24T18:05:00Z', false, '');
    const req = { version: 1 as const, provider: 'openrouter', question: 'x', locale: 'en', context: ctx };
    const bad = createAffordClient({ post: async () => ({ status: 200, body: { ...reply(), quotedPrice: undefined } }) }, () => null, () => true);
    await expect(bad(req, new AbortController().signal)).rejects.toThrow();
    const good = createAffordClient({ post: async () => ({ status: 200, body: reply() }) }, () => null, () => true);
    await expect(good(req, new AbortController().signal)).resolves.toMatchObject({ verdict: 'NO' });
  });
});
