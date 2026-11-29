// Egress relay (GET reads) for the Two Cents Worker: CoinGecko prices and TON balances, last resort when
// Cloudflare's shared egress is throttled. Server-to-server only (no CORS).
// Privacy: nothing is ever logged (no bodies, headers, addresses or secrets).
import { createHash, timingSafeEqual } from 'node:crypto';

const COINGECKO = 'https://api.coingecko.com/api/v3/simple/price?ids=ethereum,avalanche-2,solana,the-open-network,usd-coin,global-dollar&vs_currencies=eur,usd,gbp&include_last_updated_at=true';
const TARGETS = {
  coingecko: () => COINGECKO,
  toncenter_v2: (a) => `https://toncenter.com/api/v2/getAddressBalance?address=${encodeURIComponent(a)}`,
  toncenter_v3: (a) => `https://toncenter.com/api/v3/account?address=${encodeURIComponent(a)}`,
  tonapi: (a) => `https://tonapi.io/v2/accounts/${encodeURIComponent(a)}`,
};
const USER_AGENT = 'two-cents-backend/1.0 (+https://github.com/IceFrosst/EvenRealities-Hackathon)';
export const MAX_REQUEST_BYTES = 16 * 1024;
export const MAX_RESPONSE_BYTES = 256 * 1024;
export const UPSTREAM_TIMEOUT_MS = 4000;
// Raw `0:`/`-1:` + 64 hex, or the 48-char base64url user-friendly form.
const TON_ADDRESS = /^(?:(?:0|-1):[0-9a-fA-F]{64}|[A-Za-z0-9_-]{48})$/;

const send = (res, status, obj) => {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(obj));
};

const sha = (s) => createHash('sha256').update(s).digest();
const secretOk = (given, expected) =>
  typeof given === 'string' && timingSafeEqual(sha(given), sha(expected));

async function readRequest(req, max) {
  const len = Number(req.headers?.['content-length']);
  if (Number.isFinite(len) && len > max) return null;
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    const b = typeof c === 'string' ? Buffer.from(c) : c;
    total += b.length;
    if (total > max) return null;
    chunks.push(b);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readResponse(res, max, signal) {
  if (signal.aborted) throw new Error('aborted');
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  const onAbort = () => { reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new Error('aborted');
      if (done) break;
      total += value.byteLength;
      if (total > max) { await reader.cancel().catch(() => {}); return null; }
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
  // reader.cancel() on timeout can surface as a clean EOF; never return a partial body as success.
  if (signal.aborted) throw new Error('aborted');
  return Buffer.concat(chunks).toString('utf8');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader?.('allow', 'POST'); return send(res, 405, { error: 'method_not_allowed' }); }
  const expected = process.env.RELAY_SECRET;
  if (!expected) return send(res, 503, { error: 'unavailable' });
  if (!secretOk(req.headers?.['x-relay-secret'], expected)) return send(res, 401, { error: 'unauthorized' });

  let parsed;
  try {
    const raw = await readRequest(req, MAX_REQUEST_BYTES);
    if (raw === null) return send(res, 413, { error: 'too_large' });
    parsed = JSON.parse(raw);
  } catch {
    return send(res, 400, { error: 'bad_request' });
  }
  const { target, address } = parsed ?? {};
  if (typeof target !== 'string' || !Object.hasOwn(TARGETS, target)) return send(res, 400, { error: 'unknown_target' });
  let url;
  if (target === 'coingecko') {
    if (address !== undefined) return send(res, 400, { error: 'bad_request' });
    url = TARGETS.coingecko();
  } else {
    if (typeof address !== 'string' || !TON_ADDRESS.test(address)) return send(res, 400, { error: 'bad_address' });
    url = TARGETS[target](address);
  }

  const signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
  try {
    const up = await fetch(url, { method: 'GET', headers: { 'user-agent': USER_AGENT, accept: 'application/json' }, redirect: 'manual', signal });
    const text = await readResponse(up, MAX_RESPONSE_BYTES, signal);
    if (text === null) return send(res, 502, { error: 'upstream_error' });
    return send(res, 200, { status: up.status, body: text });
  } catch (e) {
    const n = e?.name;
    if (n === 'TimeoutError' || n === 'AbortError' || signal.aborted) return send(res, 504, { error: 'upstream_timeout' });
    return send(res, 502, { error: 'upstream_error' });
  }
}
