// Egress relay for the Two Cents Worker. Server-to-server only (no CORS).
// Privacy: nothing is ever logged (no bodies, headers, tokens or secrets).
import { createHash, timingSafeEqual } from 'node:crypto';

const TARGETS = {
  register: 'https://mcp.ether.fi/oauth2/register',
  token: 'https://mcp.ether.fi/oauth2/token',
  mcp: 'https://mcp.ether.fi/mcp',
};
const COMMON_HEADERS = ['content-type', 'accept'];
const MCP_HEADERS = ['authorization', 'mcp-session-id', 'mcp-protocol-version'];
export const MAX_REQUEST_BYTES = 16 * 1024;
export const MAX_RESPONSE_BYTES = 256 * 1024;
export const UPSTREAM_TIMEOUT_MS = 4000;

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
  const given = req.headers?.['x-relay-secret'];
  if (!secretOk(given, expected)) return send(res, 401, { error: 'unauthorized' });

  let parsed;
  try {
    const raw = await readRequest(req, MAX_REQUEST_BYTES);
    if (raw === null) return send(res, 413, { error: 'too_large' });
    parsed = JSON.parse(raw);
  } catch {
    return send(res, 400, { error: 'bad_request' });
  }
  const { target, headers, body } = parsed ?? {};
  if (typeof target !== 'string' || !Object.hasOwn(TARGETS, target)) return send(res, 400, { error: 'unknown_target' });
  if (typeof body !== 'string' || typeof headers !== 'object' || headers === null || Array.isArray(headers)) {
    return send(res, 400, { error: 'bad_request' });
  }

  const allowed = new Set(target === 'mcp' ? [...COMMON_HEADERS, ...MCP_HEADERS] : COMMON_HEADERS);
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    const name = k.toLowerCase();
    if (allowed.has(name) && typeof v === 'string') out[name] = v;
  }

  const signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
  try {
    const up = await fetch(TARGETS[target], { method: 'POST', headers: out, body, redirect: 'manual', signal });
    const text = await readResponse(up, MAX_RESPONSE_BYTES, signal);
    if (text === null) return send(res, 502, { error: 'upstream_error' });
    const h = {};
    const ct = up.headers.get('content-type');
    const sid = up.headers.get('mcp-session-id');
    if (ct) h['content-type'] = ct;
    if (sid) h['mcp-session-id'] = sid;
    return send(res, 200, { status: up.status, headers: h, body: text });
  } catch (e) {
    const n = e?.name;
    if (n === 'TimeoutError' || n === 'AbortError' || signal.aborted) return send(res, 504, { error: 'upstream_timeout' });
    return send(res, 502, { error: 'upstream_error' });
  }
}
