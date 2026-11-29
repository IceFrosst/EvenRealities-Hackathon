/**
 * ether.fi card transactions -> the Spending tab and the budget: category map, defensive
 * classification (only completed outflow card spend counts; pending is marked; top-ups, withdrawals,
 * borrows, repayments and cashback are non-spending; unknowns are listed as Not counted), the
 * currency rule, paging, balances-only grants, limits in "can I afford this", and no egress of
 * transactions or merchants. No network: every fetch is a fake.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createExplainClient, type BffTransport } from '../src/bff/index.ts';
import { runCheckout } from '../src/checkout/index.ts';
import { createEtherfiConnector, createSampleEtherfiConnector, type EtherfiConnector, type Outcome, type TransactionsRead } from '../src/sources/etherfi.ts';
import { CATEGORY_MAP, OTHER_BUCKET, buildCardSpending, mapCategory, monthRange, parseTransactionsResponse, type EtherfiTransaction } from '../src/sources/etherfiSpending.ts';
import { EtherfiSource } from '../src/sources/moneySource.ts';
import type { FxRates } from '../src/fx/convert.ts';
import { buildMonthlySummary } from '../src/phone/derive.ts';
import { SessionPhonePort } from '../src/phone/index.ts';
import { BrowserHarnessBridgeAdapter, PocketCapCheckoutSession, PocketCapShellController, SyntheticSessionState, startCheckoutShell } from '../src/shell/index.ts';

const MONTH = '2026-11';
const NOW = Date.parse('2026-11-24T18:00:00Z');
const ORIGIN = 'https://app.example';
const tx = (over: Partial<EtherfiTransaction> & { id: string }): EtherfiTransaction => ({
  date: '2026-11-10T09:30:00Z',
  type: 'spend',
  direction: 'outflow',
  status: 'completed',
  amount: '10.00',
  currency: 'EUR',
  merchant: 'Corner Market',
  category: 'groceries',
  ...over,
});
const build = (txs: EtherfiTransaction[]) => buildCardSpending(txs, { monthKey: MONTH });
/** 1 EUR = 2 USD = 0.8 GBP (round numbers so every expected figure is checkable by hand). */
const RATES: FxRates = { base: 'EUR', asOfDate: '2026-11-23', publishedAtIso: '2026-11-23T15:00:00Z', fetchedAtIso: '2026-11-24T17:00:00Z', rates: { EUR: '1', USD: '2', GBP: '0.8' } };

describe('category map', () => {
  it('is a small explicit table onto the app category ids', () => {
    expect(CATEGORY_MAP).toEqual({
      food_dining: 'dining',
      rideshare_delivery: 'transport',
      groceries: 'groceries',
      gas_fuel: 'transport',
      travel: 'travel',
      entertainment: 'entertainment',
      retail: 'shopping',
      health_pharmacy: 'health',
    });
  });
  it('null, missing and unknown categories land in the uncategorised bucket', () => {
    for (const c of [null, undefined, '', 'crypto_gambling', 'toString', '__proto__', 42]) expect(mapCategory(c)).toBe(OTHER_BUCKET);
    expect(OTHER_BUCKET).toBe('other');
  });
});

describe('classification: only completed or settled card spend counts', () => {
  it('counts completed and settled outflow spend per category (unknown and null go to other)', () => {
    const s = build([
      tx({ id: 'a', amount: '10.00', category: 'groceries' }),
      tx({ id: 'b', amount: '5.50', category: 'groceries', status: 'settled' }),
      tx({ id: 'c', amount: '20.25', category: 'food_dining' }),
      tx({ id: 'd', amount: '7.00', category: null }),
      tx({ id: 'e', amount: '3.00', category: 'made_up' }),
    ]);
    expect(s.byCategory).toEqual({ groceries: 1550, dining: 2025, other: 1000 });
    expect(s.totalCents).toBe(4575);
    expect(s.rows.every((r) => r.kind === 'counted')).toBe(true);
    expect(s.notCounted).toEqual([]);
  });

  it('pending spend is listed and marked, never counted', () => {
    const s = build([tx({ id: 'p', status: 'pending', amount: '24.00' }), tx({ id: 'q', status: 'authorized', amount: '1.00' }), tx({ id: 'ok', amount: '2.00' })]);
    expect(s.rows.filter((r) => r.kind === 'pending').map((r) => r.id).sort()).toEqual(['p', 'q']);
    expect(s.byCategory).toEqual({ groceries: 200 });
    expect(s.totalCents).toBe(200);
    expect(s.pendingCents).toBe(2500);
  });

  it.each(['top_up', 'topup', 'TOP-UP', 'withdrawal', 'withdraw', 'borrow', 'borrowed', 'repayment', 'repay', 'cashback', 'card_cashback'])(
    '%s is shown as non-spending and never counted',
    (type) => {
      const s = build([tx({ id: 'n', type, direction: 'inflow', amount: '50.00' }), tx({ id: 'o', type, direction: 'outflow', amount: '60.00' })]);
      expect(s.rows.map((r) => r.kind)).toEqual(['nonspending', 'nonspending']);
      expect(s.totalCents).toBe(0);
      expect(s.byCategory).toEqual({});
      expect(s.notCounted).toEqual([]);
    },
  );

  it('anything unrecognised is excluded and listed under Not counted with its raw type', () => {
    const s = build([
      tx({ id: 'u1', type: 'mystery_adjustment' }),
      tx({ id: 'u2', type: 'Refund-X' }),
      tx({ id: 'u3', direction: 'inflow' }), // a spend type, but money came in
      tx({ id: 'u4', direction: 'sideways' }),
      tx({ id: 'u5', status: 'declined' }),
      tx({ id: 'u6', status: 'reversed' }),
      tx({ id: 'u7', status: 'something_new' }),
      tx({ id: 'u8', date: 'not a date' }),
      tx({ id: 'u9', amount: '1.5e3' }),
    ]);
    expect(s.totalCents).toBe(0);
    expect(s.byCategory).toEqual({});
    expect(s.rows).toEqual([]);
    expect(s.notCounted.map((r) => r.id).sort()).toEqual(['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8', 'u9']);
    expect(s.unreadable).toBe(0);
    expect(s.notCounted.find((r) => r.id === 'u1')?.rawType).toBe('mystery_adjustment');
    expect(s.notCounted.find((r) => r.id === 'u2')?.rawType).toBe('Refund-X');
    expect(s.notCounted.every((r) => r.kind === 'notcounted')).toBe(true);
  });

  it('never counts an unknown: every type, direction and status except the known combination adds nothing', () => {
    const types = ['spend', 'card_spend', 'purchase', 'weird', '', ' ', 'SPEND', 'transfer', 'swap', 'fee'];
    const dirs = ['outflow', 'inflow', 'in', 'out', 'unknown', 'OUTFLOW'];
    const stats = ['completed', 'settled', 'pending', 'failed', 'cancelled', 'unknown', 'COMPLETED'];
    let counted = 0;
    for (const type of types) for (const direction of dirs) for (const status of stats) {
      const s = build([tx({ id: `${type}|${direction}|${status}`, type: type || 'x', direction, status })]);
      counted += s.totalCents;
      const known = ['spend', 'card_spend', 'purchase'].includes(type.toLowerCase()) && direction.toLowerCase() === 'outflow' && ['completed', 'settled'].includes(status.toLowerCase());
      expect(s.totalCents, `${type}|${direction}|${status}`).toBe(known ? 1000 : 0);
    }
    expect(counted).toBe(1000 * 4 * 2 * 3); // 4 spelled spend types x 2 spellings of outflow x 3 completed spellings
  });

  it('dedupes by id, ignores other months, rounds spend up to a cent and takes the absolute amount', () => {
    const s = build([
      tx({ id: 'd', amount: '10.00' }),
      tx({ id: 'd', amount: '999.00' }),
      tx({ id: 'oct', date: '2026-10-31T23:59:59Z', amount: '50.00' }),
      tx({ id: 'dec', date: '2026-12-01T00:00:00Z', amount: '50.00' }),
      tx({ id: 'r', amount: '10.001' }),
      tx({ id: 'neg', amount: '-12.00' }),
    ]);
    expect(s.totalCents).toBe(1000 + 1001 + 1200);
  });

  it('the month range is a UTC calendar month in the forms the server accepts', () => {
    expect(monthRange(NOW)).toEqual({ monthKey: '2026-11', from: '2026-11-01T00:00:00Z', to: '2026-11-30T23:59:59Z' });
    expect(monthRange(Date.parse('2028-02-10T00:00:00Z')).to).toBe('2028-02-29T23:59:59Z');
  });
});

describe('amounts and currency', () => {
  it('uses localAmount when localCurrency is EUR, even if the card currency is a crypto symbol', () => {
    const s = build([tx({ id: 'l', amount: '25.123', currency: 'USDC', localAmount: '23.40', localCurrency: 'EUR' }), tx({ id: 'm', amount: '0.01', currency: 'weETH', localAmount: '8.00', localCurrency: 'eur' })]);
    expect(s.totalCents).toBe(2340 + 800);
    expect(s.currencyNote).toBeNull();
  });
  it('uses amount when the currency is EUR and the local currency is something else', () => {
    expect(build([tx({ id: 'g', amount: '9.99', localAmount: '8.50', localCurrency: 'GBP' })]).totalCents).toBe(999);
  });
  it('a USDC/USDT card spend is converted as USD (liability, +2%, rounded up); the local home currency still wins', () => {
    const s = buildCardSpending([tx({ id: 'u', amount: '30.00', currency: 'USDC' }), tx({ id: 'v', amount: '5.00', currency: 'USDT' })], { monthKey: MONTH, homeCurrency: 'EUR', fxRates: RATES });
    // 1 EUR = 2 USD. 30 USD = 15 EUR -> +2% = 15.30 ; 5 USD = 2.50 -> 2.55
    expect(s.totalCents).toBe(1530 + 255);
    expect(s.convertedFrom).toBe('USDC');
    expect(s.fxAsOfDate).toBe('2026-11-23');
    expect(s.hasExcludedSpend).toBe(false);
    expect(s.fxMissing).toBe(false);
  });
  it('prefers an exact home-currency match: localAmount (when localCurrency is home), else amount (when currency is home), no margin', () => {
    const usd = (over: Partial<EtherfiTransaction> & { id: string }) => tx({ ...over });
    const local = buildCardSpending([usd({ id: 'a', amount: '99.00', currency: 'GBP', localAmount: '12.345', localCurrency: 'USD' })], { monthKey: MONTH, homeCurrency: 'USD', fxRates: null });
    expect(local.totalCents).toBe(1235); // ceil, no FX needed, no rates
    const direct = buildCardSpending([usd({ id: 'b', amount: '7.001', currency: 'USD', localAmount: '1.00', localCurrency: 'GBP' })], { monthKey: MONTH, homeCurrency: 'USD', fxRates: null });
    expect(direct.totalCents).toBe(701);
    expect(direct.convertedFrom).toBeNull();
  });
  it('converts EUR and GBP card spend into a USD home currency with the 2% margin (ceil)', () => {
    const s = buildCardSpending([tx({ id: 'e', amount: '10.00', currency: 'EUR' }), tx({ id: 'g', amount: '10.00', currency: 'GBP' })], { monthKey: MONTH, homeCurrency: 'USD', fxRates: RATES });
    // EUR->USD x2 x1.02 = 20.40 ; GBP->USD: 10 / 0.8 * 2 = 25.00 -> 25.50
    expect(s.totalCents).toBe(2040 + 2550);
    expect(s.convertedFrom).toBe('EUR');
  });
  it('spend that needs an exchange rate and has none is NOT counted and flagged (fail closed upstream)', () => {
    const s = buildCardSpending([tx({ id: 'u', amount: '30.00', currency: 'USD' })], { monthKey: MONTH, homeCurrency: 'EUR', fxRates: null });
    expect(s.totalCents).toBe(0);
    expect(s.fxMissing).toBe(true);
    expect(s.notCounted.map((r) => r.id)).toEqual(['u']);
  });
  it('any other currency (DAI, ETH, a crypto symbol) is excluded and flagged hasExcludedSpend', () => {
    for (const currency of ['DAI', 'USDE', 'ETH', 'weETHabcde']) {
      const s = buildCardSpending([tx({ id: 'e', amount: '0.01', currency })], { monthKey: MONTH, homeCurrency: 'EUR', fxRates: RATES });
      expect(s.totalCents).toBe(0);
      expect(s.notCounted).toHaveLength(1);
      expect(s.hasExcludedSpend).toBe(true);
      expect(s.currencyNote).toContain(currency.toUpperCase());
    }
    expect(build([tx({ id: 'x' })]).hasExcludedSpend).toBe(false);
  });
});

describe('response parsing', () => {
  const ok = { transactions: [tx({ id: 'a' })], nextPage: null, incomplete: false, fetchedAt: '2026-11-24T18:00:00Z' };
  it('accepts the server shape (transaction currency may be a crypto symbol)', () => {
    const p = parseTransactionsResponse({ ...ok, transactions: [{ ...ok.transactions[0], currency: 'weETH', localAmount: '3.00', localCurrency: 'EUR' }] });
    expect(p?.transactions[0]?.currency).toBe('weETH');
    expect(p?.unreadable).toBe(0);
  });
  it('counts, never guesses at, items it cannot read', () => {
    const p = parseTransactionsResponse({ ...ok, transactions: [ok.transactions[0], { id: 1 }, null, { ...ok.transactions[0], id: 'b', amount: 'ten' }] });
    expect(p?.transactions).toHaveLength(1);
    expect(p?.unreadable).toBe(3);
  });
  it.each([null, [], { transactions: 'x', nextPage: null, incomplete: false }, { ...ok, nextPage: 0 }, { ...ok, nextPage: 201 }, { ...ok, nextPage: 1.5 }, { ...ok, nextPage: '2' }, { ...ok, incomplete: 'no' }])('rejects the malformed body %#', (body) => {
    expect(parseTransactionsResponse(body)).toBeNull();
  });
});

// ------------------------------------------------------------------ the connector's transaction paging

const TOKEN = 'tok_SECRET_abcdefghijklmnop';
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
class MemStorage {
  readonly map = new Map<string, string>();
  getItem(k: string): string | null { return this.map.get(k) ?? null; }
  setItem(k: string, v: string): void { this.map.set(k, v); }
  removeItem(k: string): void { this.map.delete(k); }
}
const BALANCE = { hasVault: true, currency: 'EUR', totalBalance: '1234.56', availableBalance: '1734.56', creditLimit: '700.00', borrowed: '200.00', tradingPositionsIncluded: false, fetchedAt: '2026-11-24T17:59:00Z' };

/** A connector holding a refresh token, so one call to resume() gives it an access token. */
function rig(opts: { scope?: string; pages?: Record<number, { transactions: unknown[]; nextPage: number | null; incomplete?: boolean }>; txStatus?: number; txError?: string }) {
  const calls: Array<{ url: string; body: unknown; auth: string | null }> = [];
  const connector = createEtherfiConnector({
    origin: ORIGIN,
    storage: new MemStorage(),
    now: () => NOW,
    navigate: () => undefined,
    connection: { clientId: 'client-1', refreshToken: 'refresh-0-abcdefgh', scope: opts.scope ?? 'balances:read transactions:read', connectedAt: '2026-11-01T00:00:00Z' },
    fetch: async (url, init) => {
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : null;
      const auth = new Headers(init?.headers).get('authorization');
      calls.push({ url, body, auth });
      if (url === '/v1/etherfi/refresh') return json(200, { accessToken: TOKEN, expiresIn: 3600, refreshToken: 'refresh-1-abcdefgh', scope: opts.scope ?? 'balances:read transactions:read' });
      if (url === '/v1/etherfi/balance') return json(200, BALANCE);
      if (url === '/v1/etherfi/transactions') {
        if (opts.txStatus) return json(opts.txStatus, { error: opts.txError ?? 'x' });
        const page = (body as { page?: number } | null)?.page ?? 1;
        const p = opts.pages?.[page] ?? { transactions: [], nextPage: null };
        return json(200, { incomplete: false, fetchedAt: '2026-11-24T18:00:00Z', ...p });
      }
      return json(404, {});
    },
  });
  return { connector, calls };
}
const range = monthRange(NOW);
const page = (n: number, next: number | null) => ({ transactions: [tx({ id: `p${n}` })], nextPage: next });

describe('connector: transactions', () => {
  it('asks for the budget month, with only from / to / page, and a bearer token', async () => {
    const { connector, calls } = rig({ pages: { 1: page(1, null) } });
    await connector.resume();
    const r = await connector.readTransactions(range);
    expect(r.ok && r.value.transactions.map((t) => t.id)).toEqual(['p1']);
    const t = calls.filter((c) => c.url === '/v1/etherfi/transactions');
    expect(t).toHaveLength(1);
    expect(t[0]!.body).toEqual({ from: '2026-11-01T00:00:00Z', to: '2026-11-30T23:59:59Z' });
    expect(t[0]!.auth).toBe(`Bearer ${TOKEN}`);
    expect(calls.every((c) => c.url.startsWith('/v1/etherfi/'))).toBe(true);
  });

  it('follows nextPage up to 5 pages, then stops and says it is incomplete', async () => {
    const pages: Record<number, ReturnType<typeof page>> = {};
    for (let i = 1; i <= 9; i += 1) pages[i] = page(i, i + 1);
    const { connector, calls } = rig({ pages });
    await connector.resume();
    const r = await connector.readTransactions(range);
    expect(r.ok && r.value.transactions).toHaveLength(5);
    expect(r.ok && r.value.incomplete).toBe(true);
    expect(calls.filter((c) => c.url === '/v1/etherfi/transactions').map((c) => (c.body as { page?: number }).page ?? 1)).toEqual([1, 2, 3, 4, 5]);
  });

  it('a nextPage that does not move forward is a hard stop (no loop)', async () => {
    for (const next of [1, 2]) {
      const { connector, calls } = rig({ pages: { 1: page(1, 2), 2: page(2, next) } });
      await connector.resume();
      const r = await connector.readTransactions(range);
      expect(r.ok && r.value.transactions.map((t) => t.id)).toEqual(['p1', 'p2']);
      expect(calls.filter((c) => c.url === '/v1/etherfi/transactions')).toHaveLength(2);
    }
  });

  it('stops when nextPage is null and reads a single page once', async () => {
    const { connector, calls } = rig({ pages: { 1: { ...page(1, null), incomplete: true } } });
    await connector.resume();
    const r = await connector.readTransactions(range);
    expect(r.ok && r.value.incomplete).toBe(true);
    expect(calls.filter((c) => c.url === '/v1/etherfi/transactions')).toHaveLength(1);
  });

  it('a balances-only grant never calls /transactions and says so', async () => {
    const { connector, calls } = rig({ scope: 'balances:read' });
    await connector.resume();
    const r = await connector.readTransactions(range);
    expect(r).toEqual({ ok: false, failure: { kind: 'spending_scope', message: 'Card spending not shared. Reconnect to include it.' } });
    expect(calls.some((c) => c.url === '/v1/etherfi/transactions')).toBe(false);
    // The balance still works.
    expect((await connector.readBalance()).ok).toBe(true);
  });

  it('403 scope_not_allowed on /transactions is the same balances-only answer; the balance and token stay', async () => {
    const { connector } = rig({ txStatus: 403, txError: 'scope_not_allowed' });
    await connector.resume();
    const r = await connector.readTransactions(range);
    expect(r).toEqual({ ok: false, failure: { kind: 'spending_scope', message: 'Card spending not shared. Reconnect to include it.' } });
    expect(connector.hasToken()).toBe(true);
    expect(connector.hasStoredConnection()).toBe(true);
  });

  it('401 token_rejected on /transactions means reconnect (and the kept sign-in is deleted)', async () => {
    const { connector } = rig({ txStatus: 401, txError: 'token_rejected' });
    await connector.resume();
    const r = await connector.readTransactions(range);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.failure.kind).toBe('reconnect');
    expect(connector.hasStoredConnection()).toBe(false);
  });

  it('an unreadable body is an invalid failure, not partial data', async () => {
    const { connector } = rig({ pages: { 1: { transactions: [tx({ id: 'a' })], nextPage: 'x' as never } } });
    await connector.resume();
    const r = await connector.readTransactions(range);
    expect(!r.ok && r.failure.kind).toBe('invalid');
  });
});

// ------------------------------------------------------------------ the source and the budget

function fakeConnector(read: () => Outcome<TransactionsRead>): EtherfiConnector & { reads: number } {
  let connected = false;
  const c = {
    reads: 0,
    sample: false,
    probe: async () => true,
    begin: async () => {
      connected = true;
      return { ok: true as const, value: 'connected' as const };
    },
    completeCallback: async () => ({ ok: true as const, value: true as const }),
    hasStoredConnection: () => false,
    resume: async () => ({ ok: true as const, value: true as const }),
    renew: async () => ({ ok: true as const, value: true as const }),
    msUntilRenewal: () => null,
    readBalance: async (): Promise<Outcome<never>> =>
      connected
        ? ({ ok: true, value: { ownDecimal1e18: 5000n * 10n ** 18n, currency: 'EUR', fetchedAtIso: new Date(NOW).toISOString(), tradingPositionsIncluded: false, sample: false } } as never)
        : { ok: false, failure: { kind: 'reconnect', message: 'x' } },
    readTransactions: async () => {
      c.reads += 1;
      return read();
    },
    hasToken: () => connected,
    pause: () => {
      connected = false;
    },
    disconnect: () => {
      connected = false;
    },
  };
  return c as unknown as EtherfiConnector & { reads: number };
}
const ok = (transactions: EtherfiTransaction[], extra: Partial<TransactionsRead> = {}): Outcome<TransactionsRead> => ({ ok: true, value: { transactions, unreadable: 0, incomplete: false, ...extra } });
const connectSrc = async (src: EtherfiSource): Promise<void> => {
  await src.start();
  src.connect();
  await tick();
};
const tick = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0));
};

describe('EtherfiSource: card spending', () => {
  const sample = () => [
    tx({ id: 'g1', amount: '240.00', category: 'groceries' }),
    tx({ id: 'd1', amount: '30.00', category: 'food_dining', merchant: 'Pasta Place' }),
    tx({ id: 'p1', status: 'pending', amount: '99.00', category: 'retail' }),
    tx({ id: 't1', type: 'top_up', direction: 'inflow', amount: '500.00', category: null, merchant: 'Top up' }),
    tx({ id: 'x1', type: 'mystery', amount: '77.00' }),
  ];

  it('connect loads the month, applies only per-category totals, and Refresh re-reads', async () => {
    const state = new SyntheticSessionState({ realNow: () => NOW });
    const conn = fakeConnector(() => ok(sample()));
    const src = new EtherfiSource(conn, state, { now: () => NOW });
    await connectSrc(src);
    expect(src.status()).toMatchObject({ phase: 'connected', spending: 'ready', spendingMessage: null });
    expect(conn.reads).toBe(1);
    expect(state.liveSpending()).toEqual({ groceries: 24000, dining: 3000 });
    const card = src.cardSpending()!;
    expect(card.totalCents).toBe(27000);
    expect(card.pendingCents).toBe(9900);
    expect(card.notCounted.map((r) => [r.id, r.rawType])).toEqual([['x1', 'mystery']]);
    expect(card.rows.map((r) => r.kind).sort()).toEqual(['counted', 'counted', 'nonspending', 'pending']);
    src.refresh();
    await tick();
    expect(conn.reads).toBe(2);
    src.disconnect();
    expect(state.liveSpending()).toBeNull();
    expect(src.cardSpending()).toBeNull();
    expect(src.status().spending).toBe('none');
  });

  it('the category limits use the live totals (not the sample numbers) and cash is added on top', async () => {
    const state = new SyntheticSessionState({ realNow: () => NOW });
    const sampleGroceries = state.snapshot().categoryCaps.find((c) => c.categoryId === 'groceries')!.spentCents;
    expect(sampleGroceries).toBe(17000);
    const src = new EtherfiSource(fakeConnector(() => ok(sample())), state, { now: () => NOW });
    await connectSrc(src);
    const caps = Object.fromEntries(state.snapshot().categoryCaps.map((c) => [c.categoryId, c.spentCents]));
    expect(caps).toMatchObject({ groceries: 24000, dining: 3000, discretionary: 0, electronics: 0 });
    expect(state.getSetup().categoryCaps.find((c) => c.categoryId === 'groceries')!.spentCents).toBe(17000); // the saved setup is untouched
    src.disconnect();
    expect(state.snapshot().categoryCaps.find((c) => c.categoryId === 'groceries')!.spentCents).toBe(17000);
  });

  it('"can I afford this" respects the category limit against real spending', async () => {
    const ask = (state: SyntheticSessionState) => runCheckout(state.snapshot(), { transcript: 'groceries 30 euros', requestId: 'live-cap', nowIso: state.nowIso() });
    const under = new SyntheticSessionState({ realNow: () => NOW });
    await connectSrc(new EtherfiSource(fakeConnector(() => ok([tx({ id: 'a', amount: '40.00', category: 'groceries' })])), under, { now: () => NOW }));
    expect(ask(under).decision).toBe('YES');
    const over = new SyntheticSessionState({ realNow: () => NOW });
    await connectSrc(new EtherfiSource(fakeConnector(() => ok([tx({ id: 'a', amount: '240.00', category: 'groceries' })])), over, { now: () => NOW }));
    const verdict = ask(over);
    expect(verdict.decision).toBe('NO');
    expect(JSON.stringify(verdict.verdict)).toContain('CATEGORY_CAP_EXCEEDED');
    // Pending and unknown spend do not push a limit over.
    const pendingOnly = new SyntheticSessionState({ realNow: () => NOW });
    await connectSrc(new EtherfiSource(fakeConnector(() => ok([tx({ id: 'a', amount: '900.00', status: 'pending' }), tx({ id: 'b', amount: '900.00', type: 'mystery' })])), pendingOnly, { now: () => NOW }));
    expect(ask(pendingOnly).decision).toBe('YES');
  });

  it('a balances-only grant keeps the live balance and shows the not-shared line', async () => {
    const state = new SyntheticSessionState({ realNow: () => NOW });
    const src = new EtherfiSource(fakeConnector(() => ({ ok: false, failure: { kind: 'spending_scope', message: 'Card spending not shared. Reconnect to include it.' } })), state, { now: () => NOW });
    await connectSrc(src);
    const st = src.status();
    expect(st).toMatchObject({ phase: 'connected', spending: 'not_shared', spendingMessage: 'Card spending not shared. Reconnect to include it.' });
    expect(state.liveBank()?.ownCents).toBe(500000);
    expect(state.liveSpending()).toBeNull();
    expect(src.cardSpending()).toBeNull();
    // The sample spending is still what the limits show, untouched.
    expect(state.snapshot().categoryCaps.find((c) => c.categoryId === 'groceries')!.spentCents).toBe(17000);
  });

  it('a failed transactions read keeps the balance (and the last spending when there is one)', async () => {
    let fail = false;
    const state = new SyntheticSessionState({ realNow: () => NOW });
    const src = new EtherfiSource(
      fakeConnector(() => (fail ? { ok: false, failure: { kind: 'timeout', message: 'ether.fi took too long to answer. Try again.' } } : ok(sample()))),
      state,
      { now: () => NOW },
    );
    await connectSrc(src);
    fail = true;
    src.refresh();
    await tick();
    expect(src.status()).toMatchObject({ phase: 'connected', spending: 'ready', spendingMessage: 'ether.fi took too long to answer. Try again.' });
    expect(state.liveSpending()).toEqual({ groceries: 24000, dining: 3000 });
  });

  it('a live spending value is refused without a live balance and when invalid', () => {
    const state = new SyntheticSessionState({ realNow: () => NOW });
    expect(state.setLiveSpending({ groceries: 1 }).ok).toBe(false);
    state.setLiveBank({ ownCents: 100, fetchedAtIso: new Date().toISOString(), sample: false });
    expect(state.setLiveSpending({ groceries: -1 }).ok).toBe(false);
    expect(state.setLiveSpending({ 'Bad Id': 1 }).ok).toBe(false);
    expect(state.setLiveSpending({ groceries: 1.5 }).ok).toBe(false);
    expect(state.setLiveSpending({ groceries: 100 }).ok).toBe(true);
    state.setLiveBank(null);
    expect(state.liveSpending()).toBeNull();
  });
});

describe('the Month summary with live spending', () => {
  it('shows real per-category totals (including the uncapped and other buckets) and drops the sample debits', async () => {
    const state = new SyntheticSessionState({ realNow: () => NOW });
    const src = new EtherfiSource(
      fakeConnector(() => ok([tx({ id: 'a', amount: '12.00', category: 'rideshare_delivery' }), tx({ id: 'b', amount: '4.00', category: null }), tx({ id: 'c', amount: '40.00', category: 'groceries' })])),
      state,
      { now: () => NOW },
    );
    await connectSrc(src);
    const data = (await new SessionPhonePort(state).readData());
    expect(data.ok && data.data.liveSpending).toEqual({ transport: 1200, other: 400, groceries: 4000 });
    if (!data.ok) throw new Error('read');
    const s = buildMonthlySummary(data.data.snapshot, data.data.cashEntries, data.data.liveSpending);
    const by = Object.fromEntries(s.rows.map((r) => [r.categoryId, r.spentCents]));
    expect(by).toMatchObject({ groceries: 4000, transport: 1200, other: 400, dining: 0 });
    expect(s.totalSpentCents).toBe(4000 + 1200 + 400);
    expect(s.ownTransfersCents).toBe(0);
  });
});

describe('transactions and merchants never go to a model or the explain route', () => {
  it('a live session with card spending sends at most the allowlisted verdict facts and carries no merchant anywhere', async () => {
    const posts: unknown[] = [];
    const transport: BffTransport = {
      post: async (p, payload) => {
        posts.push({ p, payload });
        return { status: 500, body: null };
      },
    };
    const state = new SyntheticSessionState({ realNow: () => NOW });
    const merchants = ['Zeta Bakery 9000', 'Qwerty Cafe'];
    const src = new EtherfiSource(
      fakeConnector(() => ok([tx({ id: 'tx-id-777', amount: '12.00', merchant: merchants[0]! }), tx({ id: 'tx-id-778', amount: '3.00', merchant: merchants[1]!, category: 'food_dining' })])),
      state,
      { now: () => NOW },
    );
    await connectSrc(src);
    expect(src.cardSpending()!.rows.map((r) => r.merchant).sort()).toEqual([...merchants].sort());

    const controller = new PocketCapShellController({ adapter: new BrowserHarnessBridgeAdapter() });
    const session = new PocketCapCheckoutSession(controller, { sharedState: state, explain: { client: createExplainClient(transport), route: 'claude' } });
    await startCheckoutShell(controller, session);
    await session.submitTranscript('headphones for 150 euros', 'typed');
    for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 5));
    expect(session.getView().result).not.toBeNull();
    // At most one explanation request (derived verdict facts only); no merchant or transaction id is in it.
    expect(posts.length).toBeLessThanOrEqual(1);
    for (const x of posts) expect((x as { p: string }).p).toBe('/v1/explain');
    for (const needle of [...merchants, 'tx-id-777', 'tx-id-778', 'mystery']) expect(JSON.stringify(posts), needle).not.toContain(needle);

    // Nothing in the shared state (what the checkout, the facts and the explain payload are built from) names a merchant or a transaction.
    const everything = JSON.stringify([state.snapshot(), state.describe(), state.liveSpending(), session.getView()]);
    for (const needle of [...merchants, 'tx-id-777', 'tx-id-778', 'mystery']) expect(everything, needle).not.toContain(needle);
  });

  it('the sample connector never calls the network, and the source modules reach no model or explain route', () => {
    const dir = path.resolve(import.meta.dirname, '../src/sources');
    for (const f of fs.readdirSync(dir)) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      expect(src, f).not.toMatch(/from '\.\.\/(bff|checkout|shell)\//);
      expect(src, f).not.toMatch(/\/v1\/(explain|stt)/);
    }
    // And the model-facing modules never import the sources or the transaction types.
    for (const d of ['checkout', 'bff', 'contracts', 'engine', 'cash']) {
      for (const f of fs.readdirSync(path.resolve(import.meta.dirname, '../src', d))) {
        const src = fs.readFileSync(path.resolve(import.meta.dirname, '../src', d, f), 'utf8');
        expect(src, `${d}/${f}`).not.toMatch(/sources\/|etherfiSpending|SpendingRow|CardSpending/);
      }
    }
    // The session state takes totals only.
    const stateSrc = fs.readFileSync(path.resolve(import.meta.dirname, '../src/shell/sessionState.ts'), 'utf8');
    expect(stateSrc).not.toMatch(/import .*etherfiSpending/);
  });

  it('the sample account offers a labelled sample list (preview only)', async () => {
    const c = createSampleEtherfiConnector();
    await c.begin();
    const r = await c.readTransactions(range);
    expect(r.ok && r.value.transactions.every((t) => t.id.startsWith('sample-'))).toBe(true);
    expect(c.sample).toBe(true);
  });
});
