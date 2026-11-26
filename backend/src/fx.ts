// ECB euro foreign-exchange reference rates (keyless). Strictly parsed; no hardcoded fallback rates anywhere.
import { discard, readCapped } from './limits.ts';

export const ECB_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
export const FX_TIMEOUT_MS = 3000;
export const MAX_FX_BYTES = 16 * 1024;
export const FX_CACHE_TTL_S = 3600;
const CACHE_KEY = 'https://fx.cache.internal/v1/fx/rates';

export interface FxRates {
  base: 'EUR';
  asOfDate: string;
  publishedAtIso: string;
  fetchedAtIso: string;
  rates: { EUR: '1'; USD: string; GBP: string };
}

export class FxError extends Error {
  constructor(public status: 502 | 504) { super('fx'); }
}

const RATE_RE = /^(?:[1-9]\d{0,5}|0)(?:\.\d{1,8})?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function positiveRate(s: string): boolean {
  return RATE_RE.test(s) && /[1-9]/.test(s);
}

/** Strict parse of eurofxref-daily.xml. Throws FxError(502) on anything unexpected. */
export function parseEcbXml(xml: string): { asOfDate: string; USD: string; GBP: string } {
  const bad = (): never => { throw new FxError(502); };
  if (!/^\s*(?:<\?xml[^>]*\?>\s*)?<gesmes:Envelope[\s>]/.test(xml)) bad();
  if (!/<\/Cube>\s*<\/Cube>\s*<\/gesmes:Envelope>\s*$/.test(xml)) bad(); // truncated bodies
  const times = [...xml.matchAll(/<Cube\s+time\s*=\s*(['"])([^'"]*)\1\s*>/g)];
  if (times.length !== 1) bad();
  const asOfDate = times[0]![2]!;
  if (!DATE_RE.test(asOfDate)) bad();
  const d = new Date(`${asOfDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== asOfDate) bad();
  const pick = (code: string): string => {
    const re = new RegExp(`<Cube\\s+currency\\s*=\\s*(['"])${code}\\1\\s+rate\\s*=\\s*(['"])([^'"]*)\\2\\s*/>`, 'g');
    const m = [...xml.matchAll(re)];
    if (m.length !== 1) bad();
    const rate = m[0]![3]!;
    if (!positiveRate(rate)) bad();
    return rate;
  };
  return { asOfDate, USD: pick('USD'), GBP: pick('GBP') };
}

export async function fetchEcb(now: Date = new Date()): Promise<FxRates> {
  let res: Response;
  try {
    res = await fetch(ECB_URL, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(FX_TIMEOUT_MS) });
  } catch (e) {
    const name = (e as { name?: string })?.name;
    throw new FxError(name === 'TimeoutError' || name === 'AbortError' ? 504 : 502);
  }
  if (res.status !== 200) { await discard(res); throw new FxError(502); }
  let text: string | null;
  try {
    text = await readCapped(res.body, MAX_FX_BYTES);
  } catch (e) {
    const name = (e as { name?: string })?.name;
    throw new FxError(name === 'TimeoutError' || name === 'AbortError' ? 504 : 502);
  }
  if (text === null) throw new FxError(502);
  const p = parseEcbXml(text);
  return {
    base: 'EUR',
    asOfDate: p.asOfDate,
    publishedAtIso: `${p.asOfDate}T15:00:00Z`,
    fetchedAtIso: now.toISOString(),
    rates: { EUR: '1', USD: p.USD, GBP: p.GBP },
  };
}

function isFxRates(v: unknown): v is FxRates {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, any>;
  return o.base === 'EUR' && typeof o.asOfDate === 'string' && DATE_RE.test(o.asOfDate)
    && o.publishedAtIso === `${o.asOfDate}T15:00:00Z` && typeof o.fetchedAtIso === 'string'
    && o.rates?.EUR === '1' && typeof o.rates.USD === 'string' && positiveRate(o.rates.USD)
    && typeof o.rates.GBP === 'string' && positiveRate(o.rates.GBP);
}

function defaultCache(): Cache | null {
  try {
    return (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default ?? null;
  } catch { return null; }
}

/**
 * Returns cached rates (1h) or fetches. `beforeFetch` runs only on a cache miss (consumes the daily 'fx' counter);
 * if it returns a Response that response is returned instead of fetching.
 */
export async function getFxRates(
  beforeFetch: () => Promise<Response | null>, cache: Cache | null = defaultCache(),
): Promise<{ ok: true; value: FxRates } | { ok: false; res: Response }> {
  if (cache) {
    try {
      const hit = await cache.match(CACHE_KEY);
      if (hit) {
        const v = await hit.json();
        if (isFxRates(v)) return { ok: true, value: v };
      }
    } catch { /* treat as a miss */ }
  }
  const blocked = await beforeFetch();
  if (blocked) return { ok: false, res: blocked };
  const value = await fetchEcb();
  if (cache) {
    try {
      await cache.put(CACHE_KEY, new Response(JSON.stringify(value), {
        headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${FX_CACHE_TTL_S}` },
      }));
    } catch { /* cache is best-effort */ }
  }
  return { ok: true, value };
}
