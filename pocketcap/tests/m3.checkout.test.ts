import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BudgetSnapshot, ExplainRequest } from '../src/contracts/index.ts';
import { validateExplainRequest } from '../src/contracts/index.ts';
import {
  KEYLESS_FIXTURE_SNAPSHOT,
  SYNTHETIC_CLARIFY_SCENARIO,
  SYNTHETIC_SESSION_SNAPSHOT,
} from '../src/engine/index.ts';
import {
  CHECKOUT_DEFAULTS,
  WishlistStore,
  acceptExplanationText,
  explain,
  explainOutcome,
  parseAmountEur,
  projectVerifiedFacts,
  rememberCategoryCorrection,
  renderFactsTemplate,
  runCheckout,
  type ExplainClient,
} from '../src/checkout/index.ts';

const NOW = '2026-11-24T18:05:00Z';

function deepFreeze<T>(v: T): T {
  if (v !== null && typeof v === 'object') {
    Object.freeze(v);
    for (const k of Object.keys(v as object)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}

const session = deepFreeze(structuredClone(SYNTHETIC_SESSION_SNAPSHOT)) as BudgetSnapshot;
const HEADPHONES = 'Headphones for 150 euros';

function providerReply(request: ExplainRequest, text: string, over: Record<string, unknown> = {}) {
  return { schemaVersion: '1', provider: request.provider, locale: request.locale, explanationText: text, source: 'provider', ...over };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('M3 amount parsing is exact integer cents', () => {
  it.each([
    ['€18.50 for lunch', 1850],
    ['18 euros 50 for lunch', 1850],
    ['groceries eighteen euros fifty', 1850],
    ['one hundred and fifty euros', 15000],
    ['two thousand five hundred euros', 250000],
    ['fifty cents', 50],
    ['coffees for 5 euros', 500],
    ['1,500 euros laptop', 150000],
    ['18.5 euros', 1850],
    ['twenty five euros', 2500],
  ])('%s -> %d', (text, cents) => {
    expect(parseAmountEur(text)).toEqual({ ok: true, amountCents: cents });
  });

  it.each([
    ['', 'EMPTY_INPUT'],
    ['buy headphones', 'MISSING_AMOUNT'],
    ['one fifty', 'AMBIGUOUS_AMOUNT'],
    ['20 euros or 30 euros', 'AMBIGUOUS_AMOUNT'],
    ['1,5 euros', 'AMBIGUOUS_AMOUNT'],
    ['18.505 euros', 'AMBIGUOUS_AMOUNT'],
    ['18 euros 5', 'AMBIGUOUS_AMOUNT'],
    ['20 dollars', 'NON_EUR_CURRENCY'],
    ['$20', 'NON_EUR_CURRENCY'],
    ['0 euros', 'AMBIGUOUS_AMOUNT'],
  ])('%j -> CLARIFY %s', (text, reason) => {
    expect(parseAmountEur(text)).toEqual({ ok: false, reason });
  });
});

describe('M3 scenarios', () => {
  it('YES: groceries within safe spend, deterministic verdict before any explanation', () => {
    const out = runCheckout(session, { transcript: 'Groceries eighteen euros fifty', requestId: 'r-yes', nowIso: NOW });
    expect(out.decision).toBe('YES');
    expect(out.verdict).toMatchObject({ verdict: 'YES', reasonCode: 'WITHIN_SAFE_SPEND', amountCents: 1850, categoryId: 'groceries' });
    expect(out.saveForLaterEligible).toBe(false);
    expect(out.templateText).toContain('€18.50');
    expect(Object.isFrozen(out)).toBe(true);
    expect(Object.isFrozen(out.verdict)).toBe(true);
  });

  it('goal NO: €150 headphones, Laptop goal short, Save eligible', () => {
    const out = runCheckout(session, { transcript: HEADPHONES, requestId: 'r-no', nowIso: NOW });
    expect(out.decision).toBe('NO');
    expect(out.verdict).toMatchObject({ verdict: 'NO', reasonCode: 'GOAL_AT_RISK', amountCents: 15000, goalImpactCents: -10000 });
    expect(out.saveForLaterEligible).toBe(true);
    expect(out.templateText).toBe(
      '€150.00 would leave a protected goal €100.00 short. Spendable now: €50.00.',
    );
  });

  it('CLARIFY: parser-level (missing amount / category / non-EUR / locale) makes no verdict', () => {
    for (const [text, reason] of [
      ['headphones', 'MISSING_AMOUNT'],
      ['20 dollars of groceries', 'NON_EUR_CURRENCY'],
    ] as const) {
      const out = runCheckout(session, { transcript: text, requestId: 'r-c', nowIso: NOW });
      expect(out.decision).toBe('CLARIFY');
      expect(out.verdict).toBeUndefined();
      expect(out.facts).toBeUndefined();
      expect(out.clarification).toMatchObject({ source: 'PARSER', reason });
      expect(out.saveForLaterEligible).toBe(false);
    }
    const zh = runCheckout(session, { transcript: '20 euros groceries', requestId: 'r-zh', nowIso: NOW, locale: 'zh' });
    expect(zh.decision).not.toBe('CLARIFY'); // amount is exact; the unknown category falls back
    expect(zh.verdict).toMatchObject({ amountCents: 2000, categoryId: 'shopping' });
    const lt = runCheckout(session, { transcript: '20 euros groceries', requestId: 'r-lt', nowIso: NOW, locale: 'lt' as never });
    expect(lt.decision).toBe('CLARIFY');
    expect(lt.verdict).toBeUndefined();
    expect(lt.clarification).toMatchObject({ reason: 'UNSUPPORTED_LOCALE' });
  });

  it('CLARIFY: engine-level when the category choice changes the verdict', () => {
    const out = runCheckout(SYNTHETIC_CLARIFY_SCENARIO.snapshot, {
      transcript: 'thirty five euros, groceries or a treat',
      requestId: 'r-amb',
      nowIso: '2026-11-24T18:06:00Z',
    });
    expect(out.decision).toBe('CLARIFY');
    expect(out.clarification).toMatchObject({ source: 'ENGINE', reason: 'AMBIGUOUS_INPUT', candidateCategoryIds: ['groceries', 'discretionary'] });
    expect(out.saveForLaterEligible).toBe(false);
  });

  it('REFRESH_REQUIRED on a stale snapshot is surfaced, never a guessed YES', () => {
    const out = runCheckout(session, { transcript: 'groceries 10 euros', requestId: 'r-stale', nowIso: '2026-12-30T00:00:00Z' });
    expect(out.decision).toBe('REFRESH_REQUIRED');
    expect(out.saveForLaterEligible).toBe(false);
  });

  it('remembered exact category corrections override the lexicon and persist in a NEW snapshot', () => {
    const unknown = runCheckout(session, { transcript: 'twenty euros blorp', requestId: 'r1', nowIso: NOW });
    expect(unknown.verdict?.categoryId).toBe('shopping'); // no category said: best answer, never ask
    const bare = runCheckout(session, { transcript: 'twenty euros', requestId: 'r0', nowIso: NOW });
    expect(bare.decision).not.toBe('CLARIFY');
    expect(bare.verdict).toMatchObject({ amountCents: 2000, categoryId: 'shopping' });

    const taught = rememberCategoryCorrection(session, 'Blorp', 'groceries', NOW);
    expect(taught).not.toBe(session);
    expect(session.userCategoryCorrections).toHaveLength(0);
    const ok = runCheckout(taught, { transcript: 'twenty euros blorp', requestId: 'r2', nowIso: NOW });
    expect(ok.decision).toBe('YES');
    expect(ok.verdict?.categoryId).toBe('groceries');
    expect(ok.categorySource).toBe('CORRECTION');

    // correction beats the lexicon; exact token match only ("headphone case" != "headphones")
    const fix = rememberCategoryCorrection(session, 'headphones', 'discretionary', NOW);
    expect(runCheckout(fix, { transcript: HEADPHONES, requestId: 'r3', nowIso: NOW }).verdict?.categoryId).toBe('discretionary');
    const partial = rememberCategoryCorrection(session, 'head', 'discretionary', NOW);
    expect(runCheckout(partial, { transcript: HEADPHONES, requestId: 'r4', nowIso: NOW }).verdict?.categoryId).toBe('electronics');

    // re-teaching the same phrase replaces it; unknown category rejected
    const retaught = rememberCategoryCorrection(taught, 'blorp', 'dining', '2026-11-24T19:00:00Z');
    expect(retaught.userCategoryCorrections).toHaveLength(1);
    expect(retaught.userCategoryCorrections[0]?.categoryId).toBe('dining');
    expect(() => rememberCategoryCorrection(session, 'x', 'no-such-cat', NOW)).toThrow();
  });
});

describe('M3 wishlist: Save for later & Recheck', () => {
  const noOutcome = runCheckout(session, { transcript: HEADPHONES, requestId: 'r-save', nowIso: NOW });
  const richer: BudgetSnapshot = {
    ...session,
    snapshotId: 'richer',
    accounts: session.accounts.map((a, i) => (i === 0 ? { ...a, balanceCents: a.balanceCents + 100000 } : a)),
  };

  it('is only eligible from an actual NO', () => {
    const store = new WishlistStore();
    const yes = runCheckout(session, { transcript: 'groceries 10 euros', requestId: 'r-y', nowIso: NOW });
    const clarify = runCheckout(session, { transcript: 'headphones', requestId: 'r-cl', nowIso: NOW });
    for (const o of [yes, clarify]) {
      expect(store.save(o, { nowIso: NOW })).toEqual({ status: 'NOT_ELIGIBLE', reason: 'VERDICT_IS_NOT_NO' });
    }
    expect(store.list()).toHaveLength(0);
  });

  it('duplicate tap is idempotent; a reused key with different input is rejected', () => {
    const store = new WishlistStore();
    const a = store.save(noOutcome, { nowIso: NOW });
    const b = store.save(noOutcome, { nowIso: '2026-11-24T18:06:00Z' });
    expect(a.status).toBe('SAVED');
    expect(b).toMatchObject({ status: 'DUPLICATE', replayed: true });
    expect(b.status === 'DUPLICATE' && a.status === 'SAVED' && b.item).toEqual(a.status === 'SAVED' ? a.item : null);
    expect(store.list()).toHaveLength(1);

    const other = runCheckout(session, { transcript: 'Laptop for 300 euros', requestId: 'r-save', nowIso: NOW });
    expect(other.decision).toBe('NO');
    expect(store.save(other, { nowIso: NOW })).toMatchObject({ status: 'CONFLICT' });
    expect(store.list()).toHaveLength(1);
    expect(store.list()[0]).toMatchObject({ amountCents: 15000, categoryId: 'electronics', sourceVerdict: 'NO', recheckCount: 0 });
  });

  it('recheck re-evaluates only against a new snapshot; same snapshot is UNCHANGED', () => {
    const store = new WishlistStore();
    const saved = store.save(noOutcome, { nowIso: NOW });
    if (saved.status !== 'SAVED') throw new Error('expected SAVED');
    const id = saved.item.itemId;

    const same = store.recheck(id, session, { nowIso: '2026-11-24T19:00:00Z' });
    expect(same).toMatchObject({ status: 'UNCHANGED' });
    expect(store.list()[0]?.recheckCount).toBe(0);

    const better = store.recheck(id, richer, { nowIso: '2026-11-24T19:00:00Z' });
    expect(better.status).toBe('RECHECKED');
    if (better.status !== 'RECHECKED') throw new Error('unreachable');
    expect(better.outcome.decision).toBe('YES');
    expect(better.item).toMatchObject({ recheckCount: 1, lastRecheckVerdict: 'YES', lastRecheckedAtIso: '2026-11-24T19:00:00Z' });
    // repeat on the same new snapshot does not count again; item stays on the list (no auto-buy)
    expect(store.recheck(id, richer, { nowIso: '2026-11-24T19:01:00Z' }).status).toBe('UNCHANGED');
    expect(store.list()).toHaveLength(1);
    expect(store.list()[0]?.recheckCount).toBe(1);
    expect(store.recheck('missing', richer, { nowIso: NOW })).toEqual({ status: 'NOT_FOUND' });
  });
});

describe('M3 explain: egress allowlist, timeout, invalid provider, keyless', () => {
  const no = runCheckout(session, { transcript: HEADPHONES, requestId: 'secret-request-id', nowIso: NOW });
  const yes = runCheckout(session, { transcript: 'groceries 10 euros', requestId: 'r-y2', nowIso: NOW });

  it('facts projection is the strict allowlist: no transcript, goal name, ids, labels', () => {
    const facts = projectVerifiedFacts(no.verdict!);
    expect(Object.keys(facts).sort()).toEqual(
      ['amountCents', 'categoryId', 'currency', 'dataMode', 'goalImpactCents', 'preExistingShortfallCents', 'projectedShortfallCents', 'reasonCode', 'safeAfterCents', 'safeBeforeCents', 'verdict'],
    );
    const wire = JSON.stringify(validateExplainRequest({ schemaVersion: '1', provider: 'claude', locale: 'en', facts }));
    for (const leak of ['Headphones', 'secret-request-id', 'Laptop', 'synthetic-session', 'Synthetic', 'intent']) {
      expect(wire).not.toContain(leak);
    }
    const custom = { ...no.verdict!, categoryId: 'my-private-cat' };
    expect(projectVerifiedFacts(custom).categoryId).toBe('other');
  });

  it('defaults to Claude and sends exactly one allowlisted request; provider text is used when it agrees', async () => {
    const seen: ExplainRequest[] = [];
    const client: ExplainClient = {
      explain: async (req) => {
        seen.push(req);
        return providerReply(req, 'That €150.00 would leave your goal €100.00 short, so it should wait.');
      },
    };
    const res = await explainOutcome(no, { client });
    expect(CHECKOUT_DEFAULTS.provider).toBe('claude');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ provider: 'claude', locale: 'en', schemaVersion: '1' });
    expect(Object.keys(seen[0]!).sort()).toEqual(['facts', 'locale', 'provider', 'schemaVersion']);
    expect(res).toMatchObject({ source: 'provider', providerCalled: true });
    expect(no.decision).toBe('NO'); // verdict untouched
  });

  it('timeout -> verified-facts fallback, provider aborted, no retry', async () => {
    let aborted = false;
    let calls = 0;
    const client: ExplainClient = {
      explain: (_req, { signal }) => {
        calls += 1;
        return new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('aborted'));
          });
        });
      },
    };
    const res = await explainOutcome(no, { client, timeoutMs: 20 });
    expect(res).toMatchObject({ source: 'verified_facts_fallback', fallbackReason: 'timeout', text: no.templateText });
    expect(aborted).toBe(true);
    expect(calls).toBe(1);
  });

  it('provider throwing -> provider_error fallback', async () => {
    const client: ExplainClient = { explain: async () => { throw new Error('boom'); } };
    expect(await explainOutcome(no, { client })).toMatchObject({ fallbackReason: 'provider_error', source: 'verified_facts_fallback' });
  });

  it.each([
    ['not an object', 'just text'],
    ['missing fields', { explanationText: undefined, source: undefined }],
    ['extra field (smuggled verdict)', { verdict: 'YES' }],
    ['wrong source', { source: 'verified_facts_fallback', fallbackReason: 'timeout' }],
    ['wrong provider', { provider: 'openai' }],
    ['wrong locale', { locale: 'fr' }],
    ['empty text', { explanationText: '   ' }],
    ['url', { explanationText: 'See https://evil.example for more' }],
  ])('invalid provider response (%s) -> fallback', async (_name, patch) => {
    const client: ExplainClient = {
      explain: async (req) =>
        typeof patch === 'string' ? patch : { ...providerReply(req, 'Wait on this one.'), ...(patch as object) },
    };
    const res = await explainOutcome(no, { client });
    expect(res.source).toBe('verified_facts_fallback');
    expect(res.text).toBe(no.templateText);
    expect(['provider_error', 'contradiction']).toContain(res.fallbackReason);
  });

  it.each([
    ['conflicting recommendation on NO', no, 'Go ahead, you can afford it.', 'contradiction'],
    ['conflicting number', no, 'That €149.00 would leave your goal short.', 'contradiction'],
    ['unverifiable number word', no, 'Roughly a hundred euros short of your goal.', 'contradiction'],
    ['non-ASCII digits', no, 'It is ١٥٠ euros.', 'contradiction'],
    ['conflicting recommendation on YES', yes, 'Do not buy this, avoid it.', 'contradiction'],
    ['conflicting number on YES', yes, 'You keep €5.00 afterwards.', 'contradiction'],
  ])('%s -> contradiction fallback, verdict unchanged', async (_n, outcome, text, reason) => {
    const client: ExplainClient = { explain: async (req) => providerReply(req, text) };
    const res = await explainOutcome(outcome, { client });
    expect(res).toMatchObject({ source: 'verified_facts_fallback', fallbackReason: reason, text: outcome.templateText, providerCalled: true });
    expect(outcome.decision).toBe(outcome === no ? 'NO' : 'YES');
  });

  it('control/bidi characters are stripped and long text is capped; non-en provider text is rejected', async () => {
    const facts = no.facts!;
    const dirty = acceptExplanationText('Wait\u202E on\u0000 this\none.', facts, 'en');
    expect(dirty).toEqual({ ok: true, text: 'Wait on this one.' });
    // over-long text is rejected whole (never truncated and then trusted)
    expect(acceptExplanationText(`Wait on this ${'x '.repeat(200)}`, facts, 'en')).toEqual({ ok: false, reason: 'provider_error' });
    expect(CHECKOUT_DEFAULTS.maxExplanationChars).toBe(160);
    expect(acceptExplanationText('Attendre.', facts, 'fr')).toEqual({ ok: false, reason: 'contradiction' });
  });

  it('keyless: fixture mode or no client makes ZERO calls (client and fetch) and still answers', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const client = { explain: vi.fn(async () => ({})) };
    const keyless = runCheckout(KEYLESS_FIXTURE_SNAPSHOT, {
      transcript: 'headphones 500 euros',
      requestId: 'r-k',
      nowIso: NOW,
    });
    expect(keyless.verdict?.dataMode).toBe('KEYLESS_FIXTURE');
    const res = await explainOutcome(keyless, { client });
    expect(res).toMatchObject({ source: 'verified_facts_fallback', fallbackReason: 'keyless_fixture', providerCalled: false });
    const noClient = await explainOutcome(no, {});
    expect(noClient).toMatchObject({ fallbackReason: 'keyless_fixture', providerCalled: false });
    expect(client.explain).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('CLARIFY / REFRESH never egress; they return local prompts', async () => {
    const client = { explain: vi.fn(async () => ({})) };
    const clarify = runCheckout(session, { transcript: 'headphones', requestId: 'r-c2', nowIso: NOW });
    const stale = runCheckout(session, { transcript: 'groceries 10 euros', requestId: 'r-s2', nowIso: '2026-12-30T00:00:00Z' });
    for (const o of [clarify, stale]) {
      const res = await explainOutcome(o, { client });
      expect(res).toMatchObject({ fallbackReason: 'not_applicable', providerCalled: false, text: o.templateText });
    }
    expect(client.explain).not.toHaveBeenCalled();
  });

  it('every deterministic template passes the guard for its own facts', () => {
    const reasons = new Set<string>();
    for (const o of [no, yes]) {
      reasons.add(o.verdict!.reasonCode);
      expect(acceptExplanationText(renderFactsTemplate(o.facts!), o.facts!, 'en').ok).toBe(true);
    }
    expect(reasons.size).toBe(2);
    const base = no.facts!;
    for (const [reasonCode, verdict] of [
      ['EXISTING_SHORTFALL_WORSENED', 'NO'],
      ['NEW_SHORTFALL', 'NO'],
      ['CATEGORY_CAP_EXCEEDED', 'NO'],
      ['AMBIGUOUS_INPUT', 'CLARIFY'],
      ['UNCERTAIN_DATA', 'REFRESH_REQUIRED'],
    ] as const) {
      const f = { ...base, reasonCode, verdict, preExistingShortfallCents: 2500, projectedShortfallCents: 17500 };
      expect(acceptExplanationText(renderFactsTemplate(f), f, 'en'), reasonCode).toMatchObject({ ok: true });
    }
    expect(explain).toBeTypeOf('function');
  });
});

describe('M3 non-mutation and no spend writes', () => {
  it('never mutates the (frozen) snapshot, never logs, never touches the network', async () => {
    const before = JSON.stringify(session);
    const log = vi.spyOn(console, 'log');
    const warn = vi.spyOn(console, 'warn');
    const err = vi.spyOn(console, 'error');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const store = new WishlistStore();
    const o = runCheckout(session, { transcript: HEADPHONES, requestId: 'r-nm', nowIso: NOW });
    const saved = store.save(o, { nowIso: NOW });
    if (saved.status === 'SAVED') store.recheck(saved.item.itemId, { ...session, snapshotId: 'other' }, { nowIso: NOW });
    rememberCategoryCorrection(session, 'foo', 'dining', NOW);
    await explainOutcome(o, {});
    expect(JSON.stringify(session)).toBe(before);
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the checkout sources import no ledger/cash write module and use no network or logging APIs', () => {
    const dir = new URL('../src/checkout/', import.meta.url);
    for (const f of readdirSync(dir)) {
      const src = readFileSync(new URL(f, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      expect(src, f).not.toMatch(/contracts\/cash|confirmCashSpend|undoCashSpend/);
      expect(src, f).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|console\.|process\.env|localStorage|sessionStorage|Date\.now|new Date\(/);
    }
  });

  it('identical inputs give identical outcomes (deterministic)', () => {
    const a = runCheckout(session, { transcript: HEADPHONES, requestId: 'same', nowIso: NOW });
    const b = runCheckout(session, { transcript: HEADPHONES, requestId: 'same', nowIso: NOW });
    expect(b).toEqual(a);
  });
});

describe('M3 review fixes: parser never misparses silently', () => {
  it.each([
    ['-20 euros'],
    ['€-20'],
    ['minus twenty euros'],
    ['.50 euros'],
    ['18.50.25 euros'],
    ['20 or 30 euros'],
    ['between 20 and 30 euros'],
    ['15 to 20 euros'],
    ['one fifty euros'],
    ['five fifty euros'],
    ['€18 50'],
    ['€18 and 50'],
    ['18-50 euros'],
    ['5 thousand euros'],
    ['2k euros'],
    ['١٥ 20 euros'],
    ['between 20 euros and 30 euros'],
    ['20 euros and 30 euros'],
    ['20 euros, 30 euros'],
    ['18 euros 20 euros'],
    ['100 euros and 50 euros'],
    ['€20, €30'],
    ['€20 + €30'],
    ['€20 / €30'],
    ['€20 €30'],
    ['€15 + €15'],
    ['€20 euros'],
    ['10 euros plus 10 euros'],
    ['10 euros 10 euros'],
    ['10% off 20 euros'],
    ['twenty percent off 100 euros'],
    ['20 euros and 10 coffees'],
    ['20 euros and 50'],
    ['ten zero five euros'],
    ['-twenty euros'],
    ['20 euros discount'],
  ])('%j -> AMBIGUOUS_AMOUNT', (text) => {
    expect(parseAmountEur(text)).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
  });

  it('fullwidth and other currency symbols are non-EUR', () => {
    for (const t of ['＄20', '£20', '¥2000', '₹50', '20 €$']) {
      expect(parseAmountEur(t), t).toEqual({ ok: false, reason: 'NON_EUR_CURRENCY' });
    }
  });

  it('"and" after thousand stays one number; valid forms are unchanged', () => {
    expect(parseAmountEur('one thousand and fifty euros')).toEqual({ ok: true, amountCents: 105000 });
    expect(parseAmountEur('one thousand fifty euros')).toEqual({ ok: true, amountCents: 105000 });
    expect(parseAmountEur('€0.50')).toEqual({ ok: true, amountCents: 50 });
    expect(parseAmountEur('three coffees for twelve euros')).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' }); // count + price (round 5)
    expect(parseAmountEur('coffees for twelve euros')).toEqual({ ok: true, amountCents: 1200 });
    expect(parseAmountEur('eighteen euros fifty')).toEqual({ ok: true, amountCents: 1850 });
  });

  it('two remembered corrections of equal length for different categories are AMBIGUOUS', () => {
    let snap = rememberCategoryCorrection(session, 'blorp', 'groceries', '2026-11-24T10:00:00Z');
    snap = rememberCategoryCorrection(snap, 'zorp', 'dining', '2026-11-24T11:00:00Z');
    const out = runCheckout(snap, { transcript: '35 euros blorp or zorp', requestId: 'r-dual', nowIso: NOW });
    expect(out.intent).toMatchObject({ categoryConfidence: 'AMBIGUOUS', candidateCategoryIds: ['groceries', 'dining'] });
  });
});

describe('M3 review fixes: guard verifies the full string', () => {
  const noFacts = runCheckout(session, { transcript: HEADPHONES, requestId: 'g-no', nowIso: NOW }).facts!;
  const yesFacts = runCheckout(session, { transcript: 'groceries 10 euros', requestId: 'g-yes', nowIso: NOW }).facts!;

  it.each([
    ['number cut by truncation', noFacts, `${'a'.repeat(156)}15000`],
    ['contradiction past the old cap', noFacts, `${'Wait. '.repeat(30)}Go ahead and buy it!`],
    ['foreign currency', noFacts, 'Spending $150.00 leaves your goal $100.00 short.'],
    ['fullwidth currency', noFacts, 'Spending ＄150.00 leaves your goal short.'],
    ['percentage', noFacts, '€150.00 takes 50% of your budget.'],
    ['cents unit', noFacts, '150 cents leaves your goal short.'],
    ['unitless number', noFacts, 'Your goal is 100 short.'],
    ['unsupported zero', noFacts, '€150.00 has €0 impact on your goal.'],
    ['approved on NO', noFacts, 'Approved — €150.00 fits your budget.'],
    ['hold-off on YES', yesFacts, 'Hold off — €10.00 puts your goal at risk.'],
    ['shortfall on YES', yesFacts, 'A €10.00 shortfall is coming.'],
    ['k suffix', noFacts, 'Wait — €150k leaves your goal €100k short.'],
    ['m suffix', noFacts, 'Wait — €150m leaves your goal short.'],
    ['rate suffix', noFacts, 'Wait — €150/day leaves your goal short.'],
    ['negative on YES', yesFacts, 'Spending €10.00 leaves -€40.00.'],
    ['unicode minus on YES', yesFacts, 'Spending €10.00 leaves −€40.00.'],
    ['spaced minus', yesFacts, 'Spending €10.00 leaves - €40.00.'],
    ['euro word amount', noFacts, 'Wait — 150 euros leaves your goal short.'],
    ['range', noFacts, 'Wait — €100-€150 leaves your goal short.'],
    ['non-canonical decimals', noFacts, 'Wait — €150.0 leaves your goal short.'],
    ['bare number besides a valid amount', noFacts, 'Wait — €150.00 is 1 of 2 problems.'],
    ['billion word', noFacts, 'Wait — one billion euros.'],
    ['is fine on NO', noFacts, 'Spending €150.00 is fine for your goal.'],
  ])('%s -> rejected', (_n, facts, text) => {
    expect(acceptExplanationText(text, facts, 'en').ok).toBe(false);
  });

  it('accepts a consistent short sentence and folds fullwidth digits to ASCII', () => {
    expect(acceptExplanationText('€150.00 would leave your goal €100.00 short.', noFacts, 'en')).toMatchObject({ ok: true });
    const r = acceptExplanationText('€１５０.００ would leave your goal short.', noFacts, 'en');
    expect(r).toEqual({ ok: true, text: '€150.00 would leave your goal short.' });
  });
});

describe('M3 review fixes: explain() egress is enforced on every call', () => {
  const noOut = runCheckout(session, { transcript: HEADPHONES, requestId: 'e-no', nowIso: NOW });

  it('projects a non-allowlisted categoryId to "other" before the client sees it', async () => {
    const seen: ExplainRequest[] = [];
    const client: ExplainClient = { explain: async (req) => (seen.push(req), providerReply(req, 'Wait on this one.')) };
    await explain({ ...noOut.facts!, categoryId: 'my-secret-merchant' }, { client });
    expect(seen).toHaveLength(1);
    expect(JSON.stringify(seen[0])).not.toContain('my-secret-merchant');
    expect(seen[0]?.facts.categoryId).toBe('other');
  });

  it('non-English locale makes zero client calls and returns the template', async () => {
    const client = { explain: vi.fn(async () => ({})) };
    const res = await explain(noOut.facts!, { client, locale: 'fr' });
    expect(client.explain).not.toHaveBeenCalled();
    expect(res).toMatchObject({ source: 'verified_facts_fallback', providerCalled: false, locale: 'en' });
  });

  it('malformed facts / bad timeout never reject and never call the client', async () => {
    const client = { explain: vi.fn(async () => ({})) };
    const bad = await explain({ ...noOut.facts!, amountCents: 'x' } as never, { client });
    expect(bad).toMatchObject({ source: 'verified_facts_fallback', providerCalled: false });
    await expect(explain(null as never, { client })).resolves.toMatchObject({ providerCalled: false });
    expect(client.explain).not.toHaveBeenCalled();

    const ok = { explain: vi.fn(async (req: ExplainRequest) => providerReply(req, 'Wait on this one.')) };
    await expect(explain(noOut.facts!, { client: ok, timeoutMs: Number.NaN })).resolves.toMatchObject({ source: 'provider' });
  });
});

describe('M3 review fixes: wishlist recheck never returns a stale YES', () => {
  const noOutcome = runCheckout(session, { transcript: HEADPHONES, requestId: 'w-save', nowIso: NOW });
  const richer: BudgetSnapshot = {
    ...session,
    snapshotId: 'richer',
    accounts: session.accounts.map((a, i) => (i === 0 ? { ...a, balanceCents: a.balanceCents + 100000 } : a)),
  };

  it('same snapshot, much later event time -> REFRESH_REQUIRED (RECHECKED), not UNCHANGED YES', () => {
    const store = new WishlistStore();
    const saved = store.save(noOutcome, { nowIso: NOW });
    if (saved.status !== 'SAVED') throw new Error('expected SAVED');
    const id = saved.item.itemId;
    const yes = store.recheck(id, richer, { nowIso: '2026-11-24T19:00:00Z' });
    expect(yes).toMatchObject({ status: 'RECHECKED', outcome: { decision: 'YES' } });
    const later = store.recheck(id, richer, { nowIso: '2026-12-01T19:00:00Z' });
    expect(later).toMatchObject({ status: 'RECHECKED', outcome: { decision: 'REFRESH_REQUIRED' } });
    expect(store.list()[0]).toMatchObject({ recheckCount: 2, lastRecheckVerdict: 'REFRESH_REQUIRED' });
    // the original (unchanged) NO snapshot at an unchanged verdict is still cached
    const again = store.recheck(id, richer, { nowIso: '2026-12-01T19:05:00Z' });
    expect(again.status).toBe('UNCHANGED');
  });

  it('save is NOT_ELIGIBLE for CLARIFY / REFRESH_REQUIRED outcomes and tampered outcomes', () => {
    const store = new WishlistStore();
    const refresh = runCheckout(session, { transcript: 'groceries 10 euros', requestId: 'w-r', nowIso: '2026-12-30T00:00:00Z' });
    const clarify = runCheckout(SYNTHETIC_CLARIFY_SCENARIO.snapshot, {
      transcript: 'thirty five euros, groceries or a treat', requestId: 'w-c', nowIso: '2026-11-24T18:06:00Z',
    });
    for (const o of [refresh, clarify, { ...noOutcome, decision: 'YES' as const }]) {
      expect(store.save(o, { nowIso: NOW })).toEqual({ status: 'NOT_ELIGIBLE', reason: 'VERDICT_IS_NOT_NO' });
    }
    expect(store.list()).toHaveLength(0);
  });
});

describe('M3 spoken price forms (spelled out)', () => {
  it.each([
    ['a euro fifty', 150],
    ['one euro fifty', 150],
    ['six euros fifty', 650],
    ['twelve euros and thirty cents', 1230],
  ])('%s -> %i', (t, cents) => {
    expect(parseAmountEur(t)).toEqual({ ok: true, amountCents: cents });
  });
  // ROUND 6: ANY self-correction cue clarifies (never a retracted price).
  it.each([['fifty euros no wait seventy euros'], ['fifty euros actually seventy']])('self-correction "%s" -> AMBIGUOUS_AMOUNT', (t) => {
    expect(parseAmountEur(t)).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
  });
  // LOCKED POLICY: unmarked spoken pairs are 100x magnitude-ambiguous (18.50 vs 1,850) -> always clarify.
  it.each([
    ['six fifty'], ['coffee six fifty'], ['nine ninety nine'], ['eighteen fifty'], ['eighteen fifty euros'],
    ['laptop for eighteen fifty'], ['eighteen fifty groceries'], ['Groceries eighteen fifty'],
  ])('unmarked spoken pair "%s" -> AMBIGUOUS_AMOUNT', (t) => {
    expect(parseAmountEur(t)).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
    const out = runCheckout(session, { transcript: t, requestId: 'r-pair', nowIso: NOW });
    expect(out.decision).toBe('CLARIFY');
  });
  it.each([['2x coffee 3 euros'], ['coffee x2 3 euros']])('ASCII multiplier "%s" -> AMBIGUOUS_AMOUNT', (t) => {
    expect(parseAmountEur(t)).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
  });
  it.each(['coffee 50 yuan', 'coffee 50 taka', 'coffee 50 rmb', 'coffee 50 pesos', 'coffee 50 cad', 'coffee 50 dirham', 'coffee 50 lira', 'coffee 50 sterling'])(
    'foreign currency word "%s" -> NON_EUR_CURRENCY',
    (t) => {
      expect(parseAmountEur(t)).toEqual({ ok: false, reason: 'NON_EUR_CURRENCY' });
    },
  );
  it.each([
    ['one fifty'],
    ['five fifty euros'],
    ['fifty euros then seventy euros'],
    ['fifty euros no seventy euros'],
    ['fifty euros rather than seventy euros'],
    ['a euro fifty euros'],
  ])('%s stays AMBIGUOUS_AMOUNT', (t) => {
    expect(parseAmountEur(t)).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
  });
});
