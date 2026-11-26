/**
 * Boundary FX conversion: BigInt only, 200 bps safe-direction margin, sign-aware rounding, 96 h
 * staleness from publishedAtIso, USDC/USDT as USD only, nothing else convertible.
 */
import { describe, expect, it } from 'vitest';
import {
  CONVERTIBLE_SOURCE_CURRENCIES,
  FX_MARGIN_BPS,
  FX_MAX_AGE_MS,
  FxError,
  convertDecimalToHomeMinor,
  isFxStale,
  parseFxRates,
  parseRateScaled,
  type FxRates,
} from '../src/fx/convert.ts';
import { fetchFxRates } from '../src/fx/client.ts';

const E18 = 10n ** 18n;
const cents = (c: bigint): bigint => c * 10n ** 16n; // minor units -> 1e-18 units
// Round numbers: 1 EUR = 2 USD = 0.8 GBP, so USD->GBP is x0.4 and GBP->USD x2.5.
const RATES: FxRates = { base: 'EUR', asOfDate: '2026-11-26', publishedAtIso: '2026-11-26T15:00:00Z', fetchedAtIso: '2026-11-26T16:00:00Z', rates: { EUR: '1', USD: '2', GBP: '0.8' } };
const conv = (amount: bigint, from: string, to: 'EUR' | 'USD' | 'GBP', mode: 'ASSET' | 'LIABILITY' = 'ASSET'): number => convertDecimalToHomeMinor(amount, from, to, RATES, mode);

describe('constants', () => {
  it('are exactly the ADR values', () => {
    expect(FX_MARGIN_BPS).toBe(200n);
    expect(FX_MAX_AGE_MS).toBe(96 * 3600 * 1000);
    expect([...CONVERTIBLE_SOURCE_CURRENCIES]).toEqual(['EUR', 'USD', 'GBP', 'USDC', 'USDT']);
  });
});

describe('parseRateScaled', () => {
  it('parses positive decimals exactly at 1e6 scale', () => {
    expect(parseRateScaled('1')).toBe(1_000_000n);
    expect(parseRateScaled('1.0842')).toBe(1_084_200n);
    expect(parseRateScaled('0.000001')).toBe(1n);
  });
  it.each(['0', '0.0', '-1', '1e3', '', ' 1', '1.', '.5', 'NaN', '1.1234567', 'abc'])('rejects %j', (raw) => {
    expect(() => parseRateScaled(raw)).toThrow(FxError);
  });
  it('rejects non-strings', () => {
    for (const v of [1, null, undefined, {}]) expect(() => parseRateScaled(v)).toThrow(FxError);
  });
});

describe('all six directed pairs, ASSET mode (floor of x 0.98)', () => {
  const hundred = 100n * E18;
  it.each([
    ['EUR', 'USD', 19600], // 100 x 2 x 0.98
    ['EUR', 'GBP', 7840], // 100 x 0.8 x 0.98
    ['USD', 'EUR', 4900], // 100 / 2 x 0.98
    ['USD', 'GBP', 3920], // 100 / 2 x 0.8 x 0.98
    ['GBP', 'EUR', 12250], // 100 / 0.8 x 0.98
    ['GBP', 'USD', 24500], // 100 / 0.8 x 2 x 0.98
  ] as const)('%s -> %s', (from, to, want) => {
    expect(conv(hundred, from, to)).toBe(want);
  });
  it.each([
    ['USDC', 'EUR', 4900],
    ['USDT', 'EUR', 4900],
    ['USDC', 'GBP', 3920],
    ['USDT', 'GBP', 3920],
    ['USDC', 'USD', 9800], // still differs from the USD label: 2% margin on a 1:1 rate
    ['USDT', 'USD', 9800],
  ] as const)('%s -> %s', (from, to, want) => {
    expect(conv(100n * E18, from, to)).toBe(want);
  });
});

describe('identity is exact 1:1 with 0% margin and needs no rates', () => {
  it('same currency, any mode, null rates', () => {
    for (const c of ['EUR', 'USD', 'GBP'] as const) {
      expect(convertDecimalToHomeMinor(cents(12345n), c, c, null, 'ASSET')).toBe(12345);
      expect(convertDecimalToHomeMinor(cents(12345n), c, c, null, 'LIABILITY')).toBe(12345);
    }
  });
  it('a fraction of a minor unit rounds safely: asset down, liability up, debt magnitude up', () => {
    const x = cents(100n) + 1n; // 1.00 + 1e-18
    expect(convertDecimalToHomeMinor(x, 'EUR', 'EUR', null, 'ASSET')).toBe(100);
    expect(convertDecimalToHomeMinor(x, 'EUR', 'EUR', null, 'LIABILITY')).toBe(101);
    expect(convertDecimalToHomeMinor(-x, 'EUR', 'EUR', null, 'ASSET')).toBe(-101);
  });
  it('a different currency without rates is refused (MISSING_RATES), never guessed', () => {
    expect(() => convertDecimalToHomeMinor(E18, 'USD', 'EUR', null, 'ASSET')).toThrow(expect.objectContaining({ code: 'MISSING_RATES' }));
    expect(() => convertDecimalToHomeMinor(E18, 'USDC', 'USD', null, 'ASSET')).toThrow(expect.objectContaining({ code: 'MISSING_RATES' }));
  });
});

describe('+1 minor-unit floor / ceil boundaries', () => {
  // 1 USD = 0.5 EUR. 1 cent of USD = 0.5 cent -> x0.98 = 0.49 cent (floor 0); x1.02 = 0.51 cent (ceil 1).
  it('ASSET floors: 1 cent -> 0, and the boundary where the floor first reaches 1 cent', () => {
    expect(conv(cents(1n), 'USD', 'EUR')).toBe(0);
    // n cents USD -> n x 0.49 cents: n = 3 -> 1.47 -> 1 ; n = 2 -> 0.98 -> 0 ; n = 102 -> 49.98 -> 49 ; n = 103 -> 50.47 -> 50
    expect(conv(cents(2n), 'USD', 'EUR')).toBe(0);
    expect(conv(cents(3n), 'USD', 'EUR')).toBe(1);
    expect(conv(cents(102n), 'USD', 'EUR')).toBe(49);
    expect(conv(cents(103n), 'USD', 'EUR')).toBe(50);
  });
  it('LIABILITY ceils: any positive amount costs at least 1 cent; exact multiples are not bumped', () => {
    expect(conv(1n, 'USD', 'EUR', 'LIABILITY')).toBe(1); // 1e-18 USD
    expect(conv(cents(1n), 'USD', 'EUR', 'LIABILITY')).toBe(1); // 0.51
    expect(conv(0n, 'USD', 'EUR', 'LIABILITY')).toBe(0);
    // 50 USD = 25.00 EUR x 1.02 = 25.50 exactly: no extra cent.
    expect(conv(50n * E18, 'USD', 'EUR', 'LIABILITY')).toBe(2550);
    // 50.01 USD = 25.005 EUR x 1.02 = 25.5051 -> 25.51
    expect(conv(5001n * 10n ** 16n, 'USD', 'EUR', 'LIABILITY')).toBe(2551);
  });
  it('safe direction for many amounts, checked against the exact rational: ASSET = floor(x 0.98), LIABILITY = ceil(x 1.02)', () => {
    // EUR -> GBP: exact minor units = amount x 0.8 / 1e16 = amount x 8 / (10 x 1e16)
    const den = 10n * 10n ** 16n;
    for (let n = 0n; n < 800n; n += 7n) {
      const amount = cents(n) + n * 1234567n + (n % 3n);
      const num = amount * 8n;
      const asset = BigInt(conv(amount, 'EUR', 'GBP', 'ASSET'));
      const liability = BigInt(conv(amount, 'EUR', 'GBP', 'LIABILITY'));
      expect(asset * den * 100n).toBeLessThanOrEqual(num * 98n);
      expect((asset + 1n) * den * 100n).toBeGreaterThan(num * 98n);
      expect(liability * den * 100n).toBeGreaterThanOrEqual(num * 102n);
      expect((liability - 1n) * den * 100n).toBeLessThan(num * 102n);
      expect(liability).toBeGreaterThanOrEqual(asset);
    }
  });
});

describe('negative balances (overdraft) grow in magnitude by 2%', () => {
  it('-100 USD -> EUR is -(ceil(50 x 1.02)) = -51.00', () => {
    expect(conv(-100n * E18, 'USD', 'EUR', 'ASSET')).toBe(-5100);
  });
  it('rounds the magnitude UP: -0.01 USD -> -1 cent, never 0', () => {
    expect(conv(-cents(1n), 'USD', 'EUR', 'ASSET')).toBe(-1);
  });
  it('a negative liability is refused', () => {
    expect(() => conv(-E18, 'USD', 'EUR', 'LIABILITY')).toThrow(expect.objectContaining({ code: 'INVALID_AMOUNT' }));
  });
});

describe('only EUR, USD, GBP, USDC and USDT convert', () => {
  it.each(['DAI', 'USDE', 'ETH', 'BTC', 'CHF', 'usd', 'USDS', 'PYUSD', '', 'EURO'])('%j is rejected', (from) => {
    expect(() => conv(E18, from, 'EUR')).toThrow(expect.objectContaining({ code: 'UNSUPPORTED_SOURCE_CURRENCY' }));
  });
  it('an unsupported target is rejected', () => {
    expect(() => convertDecimalToHomeMinor(E18, 'USD', 'CHF' as never, RATES, 'ASSET')).toThrow(FxError);
  });
  it('a non-bigint amount is rejected (no floats)', () => {
    expect(() => convertDecimalToHomeMinor(1.5 as never, 'USD', 'EUR', RATES, 'ASSET')).toThrow(expect.objectContaining({ code: 'INVALID_AMOUNT' }));
  });
});

describe('large amounts stay exact (BigInt end to end)', () => {
  it('one billion USD converts without float drift', () => {
    // 1,000,000,000.00 USD / 2 x 0.98 = 490,000,000.00 EUR
    expect(conv(1_000_000_000n * E18, 'USD', 'EUR')).toBe(49_000_000_000);
  });
  it('a result beyond the safe integer range is refused', () => {
    expect(() => conv(10n ** 36n, 'EUR', 'USD')).toThrow(expect.objectContaining({ code: 'INVALID_AMOUNT' }));
  });
});

describe('staleness: 96 h from publishedAtIso', () => {
  const published = '2026-11-23T15:00:00Z';
  const at = (h: number, m: number): number => Date.parse(published) + (h * 60 + m) * 60_000;
  it('95 h 59 m is fresh, exactly 96 h is fresh, 96 h 01 m is stale', () => {
    expect(isFxStale(published, at(95, 59))).toBe(false);
    expect(isFxStale(published, at(96, 0))).toBe(false);
    expect(isFxStale(published, at(96, 1))).toBe(true);
  });
  it('an unparseable date or clock is stale (fail closed)', () => {
    expect(isFxStale('not a date', Date.now())).toBe(true);
    expect(isFxStale(published, Number.NaN)).toBe(true);
  });
});

describe('parseFxRates (the /v1/fx/rates contract)', () => {
  const ok = { ...RATES };
  it('accepts exactly the contract', () => {
    expect(parseFxRates(ok)).toEqual(ok);
  });
  it.each([
    ['not an object', null],
    ['wrong base', { ...ok, base: 'USD' }],
    ['missing GBP', { ...ok, rates: { EUR: '1', USD: '2' } }],
    ['zero rate', { ...ok, rates: { ...ok.rates, USD: '0' } }],
    ['negative rate', { ...ok, rates: { ...ok.rates, USD: '-2' } }],
    ['numeric rate', { ...ok, rates: { ...ok.rates, USD: 2 } }],
    ['EUR not 1', { ...ok, rates: { ...ok.rates, EUR: '1.1' } }],
    ['bad date', { ...ok, asOfDate: 'yesterday' }],
    ['bad publishedAt', { ...ok, publishedAtIso: 'x' }],
    ['bad fetchedAt', { ...ok, fetchedAtIso: 'x' }],
  ])('rejects %s', (_label, body) => {
    expect(parseFxRates(body)).toBeNull();
  });
});

describe('fetchFxRates (client)', () => {
  const res = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });
  it('GETs the relative path (no body, no headers) and validates the body', async () => {
    const seen: Array<{ url: string; init?: RequestInit }> = [];
    const r = await fetchFxRates(async (url, init) => {
      seen.push({ url, ...(init ? { init } : {}) });
      return res(RATES);
    });
    expect(r).toEqual(RATES);
    expect(seen[0]!.url).toBe('/v1/fx/rates');
    expect(seen[0]!.init?.method).toBe('GET');
    expect(seen[0]!.init?.body).toBeUndefined();
    expect(seen[0]!.init?.headers).toBeUndefined();
  });
  it('resolves null (never a fallback rate) for a failing status, a bad body or a network error', async () => {
    expect(await fetchFxRates(async () => res({}, 502))).toBeNull();
    expect(await fetchFxRates(async () => res({ nope: 1 }))).toBeNull();
    expect(await fetchFxRates(async () => { throw new Error('offline'); })).toBeNull();
  });
});
