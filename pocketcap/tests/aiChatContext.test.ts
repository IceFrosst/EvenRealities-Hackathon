import { WalletSource } from '../src/sources/walletSource.ts';
import { describe, expect, it, vi } from 'vitest';
import { buildChatContext, type ChatContextInput } from '../src/app/aiChatContext.ts';
import { SYNTHETIC_SESSION_SNAPSHOT } from '../src/engine/index.ts';
import type { CardSpending } from '../src/sources/etherfiSpending.ts';
const now = '2026-11-24T18:05:00.000Z';
function input(): ChatContextInput {
  const snapshot = { ...SYNTHETIC_SESSION_SNAPSHOT, asOfIso: now };
  return { snapshot, setup: snapshot, nowIso: now, realAccountPresent: false, bank: null, card: null, cardFetchedAtIso: null, cashEntries: [] };
}
function card(): { -readonly [K in keyof CardSpending]: CardSpending[K] } {
  return { monthKey: '2026-11', rows: [{ id: 'private-id', dateIso: now, merchant: 'Cafe', categoryId: 'food', kind: 'counted', cents: 123, rawType: 'secret raw', note: 'secret note' }], notCounted: [], byCategory: {}, totalCents: 123, pendingCents: 0, unreadable: 0, incomplete: false, currencyNote: null, homeCurrency: 'EUR', hasExcludedSpend: false, fxMissing: false, convertedFrom: null, fxAsOfDate: null, sample: false };
}
describe('pure chat context', () => {
  it('labels sample and does not invent income or hard limits', () => {
    const c = buildChatContext({ ...input(), allowSyntheticFixtures: true });
    expect(c.coverage.source).toBe('sample');
    expect(c.payday).toBeNull();
    expect(c.limits).toEqual([]);
  });
  it('the sample-fixture opt-in used by hosted chat never overrides a real or ambiguous account', () => {
    const real = { ...input(), allowSyntheticFixtures: true };
    for (const c of [
      buildChatContext({ ...real, realAccountPresent: true }),
      buildChatContext({ ...real, competingSources: true }),
      buildChatContext({ ...real, bank: { ownCents: 987, currency: 'EUR', sample: false, fetchedAtIso: now }, cardFetchedAtIso: now }),
    ]) {
      expect(c.coverage.source).toBe('live');
      expect(c.goals).toEqual([]); expect(c.bills).toEqual([]); expect(c.spending).toEqual([]);
    }
    expect(buildChatContext(real).coverage.source).toBe('sample');
  });
  it('fails closed after failed or disconnected credentials and competing sources', () => {
    for (const realAccountPresent of [false, true]) {
      const c = buildChatContext({ ...input(), realAccountPresent });
      expect(c.balances).toEqual({ balanceMinor: null, cashMinor: null });
      expect(c.spending).toEqual([]); expect(c.goals).toEqual([]); expect(c.bills).toEqual([]);
      expect(c.coverage.missing).toHaveLength(8);
    }
    const c = buildChatContext({ ...input(), competingSources: true, card: card(), cardFetchedAtIso: now,
      bank: { ownCents: 987, currency: 'EUR', sample: false, fetchedAtIso: now } });
    expect(c.spending).toEqual([]); expect(c.balances.balanceMinor).toBeNull();
  });
  it('never overlays sample fields on a real account even without transactions', () => {
    const c = buildChatContext({ ...input(), realAccountPresent: true });
    expect(c.balances).toEqual({ balanceMinor: null, cashMinor: null });
    expect(c.spending).toEqual([]); expect(c.goals).toEqual([]); expect(c.bills).toEqual([]);
    expect(c.coverage.missing).toContain('spending');
  });
  it('projects exact settled spend without identifiers or raw data and deduplicates', () => {
    const data = card(); data.rows = [...data.rows, ...data.rows];
    const c = buildChatContext({ ...input(), realAccountPresent: true, card: data, cardFetchedAtIso: now });
    expect(c.spending).toEqual([{ date: '2026-11-24', merchant: 'Cafe', category: 'food', amountMinor: 123 }]);
    expect(JSON.stringify(c)).not.toMatch(/private-id|secret raw|secret note/);
    expect(c.coverage.truncated).toBe(true);
  });
  it('uses a fresh explicit bank balance and user cash spend, never sample cash balance', () => {
    const c = buildChatContext({ ...input(), realAccountPresent: true,
      bank: { ownCents: 987, currency: 'EUR', sample: false, fetchedAtIso: now },
      cashEntries: [{ schemaVersion: '1', entryId: 'entry-secret', draftId: 'draft-secret', amountCents: 42, currency: 'EUR', categoryId: 'food', confirmedAtIso: now, status: 'POSTED', idempotencyKey: 'private-key', payloadHash: 'private-hash' }],
    });
    expect(c.balances).toEqual({ balanceMinor: 987, cashMinor: null });
    expect(c.spending).toEqual([{ date: '2026-11-24', merchant: 'Cash purchase', category: 'food', amountMinor: 42 }]);
    expect(JSON.stringify(c)).not.toMatch(/private|entry-secret|draft-secret/);
    expect(c.coverage.missing).toContain('spending'); // card history unavailable
  });
  it('fails closed for stale, mixed and missing FX data', () => {
    for (const data of [{ ...card(), sample: true }, { ...card(), fxMissing: true }, { ...card(), convertedFrom: 'USD', fxAsOfDate: '2020-01-01' }]) {
      const c = buildChatContext({ ...input(), realAccountPresent: true, card: data, cardFetchedAtIso: now });
      expect(c.spending).toEqual([]); expect(c.coverage.missing).toContain('spending');
    }
    const c = buildChatContext({ ...input(), realAccountPresent: true, card: card(), cardFetchedAtIso: '2020-01-01', bank: { ownCents: 100, sample: false, currency: 'EUR', fetchedAtIso: '2020-01-01' } });
    expect(c.balances.balanceMinor).toBeNull(); expect(c.spending).toEqual([]);
  });
  it('skips secrets, invalid, future and pending rows; caps length and reports clipping', () => {
    const data = card();
    data.rows = [
      ...Array.from({ length: 110 }, (_, i) => ({ ...data.rows[0]!, id: String(i), merchant: 'x'.repeat(130) })),
      { ...data.rows[0]!, id: 'key', merchant: 'token=private' },
      { ...data.rows[0]!, id: 'fraction', cents: 1.1 },
      { ...data.rows[0]!, id: 'future', dateIso: '2026-11-25' },
      { ...data.rows[0]!, id: 'pending', kind: 'pending' },
    ];
    const c = buildChatContext({ ...input(), card: data, cardFetchedAtIso: now, includeNote: true, note: 'sk-private', realAccountPresent: true });
    expect(c.spending.length).toBeLessThanOrEqual(100);
    expect(c.spending.every(r => r.merchant.length <= 120 && r.amountMinor === 123)).toBe(true);
    expect(c.note).toBe(''); expect(c.coverage.truncated).toBe(true);
    expect(JSON.stringify(c)).not.toContain('private');
  });
});

it('projects attributed wallet balance into chat without addresses or fixture fallback', async () => {
  const current = new Date().toISOString();
  let bank: ChatContextInput['bank'] = null;
  const wallet = new WalletSource({ setLiveBank: value => { bank = value; } }, () => 'EUR', () => {});
  vi.stubGlobal('fetch', async () => Response.json({ chain: 'base', currency: 'EUR', balanceMinor: 12345, nativeSymbol: 'ETH', nativeAmount: '1.000000000000000000', usdcAmount: '0.000000', stableSymbol: 'USDC', asOfIso: current }));
  try {
    await wallet.connect('base', '0x1111111111111111111111111111111111111111');
    const context = buildChatContext({ ...input(), nowIso: current, realAccountPresent: true, allowSyntheticFixtures: true, bank: wallet.matches(bank) ? bank : null });
    expect(context.balances.balanceMinor).toBe(12345);
    expect(context.bills).toEqual([]); expect(context.goals).toEqual([]);
    expect(JSON.stringify(context)).not.toContain('0x1111');
    wallet.invalidate();
    const unavailable = buildChatContext({ ...input(), nowIso: current, realAccountPresent: true, allowSyntheticFixtures: true, bank: wallet.matches(bank) ? bank : null });
    expect(unavailable.balances.balanceMinor).toBeNull();
  } finally { vi.unstubAllGlobals(); }
});
