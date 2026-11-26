/**
 * Client for the Two Cents server's `GET /v1/fx/rates` (ECB reference rates, public, no account data).
 * Same-origin relative URL, GET without a body or custom headers, a short timeout. Anything wrong (network, status, body not
 * exactly the contract) resolves to null: callers fail closed (REFRESH_REQUIRED), there is no fallback rate.
 */
import { parseFxRates, type FxRates } from './convert.ts';

export const FX_RATES_PATH = '/v1/fx/rates';
const FX_TIMEOUT_MS = 8_000;

export type FxFetch = (input: string, init?: RequestInit) => Promise<Response>;

export async function fetchFxRates(fetchFn: FxFetch, timeoutMs = FX_TIMEOUT_MS): Promise<FxRates | null> {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  try {
    const res = await fetchFn(FX_RATES_PATH, { method: 'GET', ...(ctl ? { signal: ctl.signal } : {}) });
    if (!res.ok) return null;
    return parseFxRates(await res.json());
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
