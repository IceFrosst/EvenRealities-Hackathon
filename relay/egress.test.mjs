import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import handler from './api/egress.js';

const SECRET = 's3cret';
const ADDR = 'EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAd99';
const realFetch = globalThis.fetch;
let calls;
beforeEach(() => { process.env.RELAY_SECRET = SECRET; calls = []; });
afterEach(() => { globalThis.fetch = realFetch; });

function call(body, { secret = SECRET, method = 'POST' } = {}) {
  const req = Readable.from([Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  req.method = method;
  req.headers = secret === null ? {} : { 'x-relay-secret': secret };
  return new Promise((resolve) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { resolve({ status: this.statusCode, json: JSON.parse(b), headers: this.headers }); } };
    handler(req, res);
  });
}
const stub = (fn) => { globalThis.fetch = async (url, init) => { calls.push({ url, init }); return fn(url, init); }; };

test('missing / wrong secret is rejected before any upstream call', async () => {
  stub(() => new Response('{}'));
  assert.equal((await call({ target: 'coingecko' }, { secret: null })).status, 401);
  assert.equal((await call({ target: 'coingecko' }, { secret: 'nope' })).status, 401);
  assert.equal(calls.length, 0);
});
test('missing RELAY_SECRET env fails closed', async () => {
  delete process.env.RELAY_SECRET;
  assert.equal((await call({ target: 'coingecko' })).status, 503);
});
test('unknown target is rejected', async () => {
  stub(() => new Response('{}'));
  for (const t of ['etherfi', 'constructor', '__proto__', 5, undefined]) assert.equal((await call({ target: t })).json.error, 'unknown_target');
  assert.equal(calls.length, 0);
});
test('bad address is rejected and never forwarded', async () => {
  stub(() => new Response('{}'));
  for (const a of [undefined, 5, '', 'x', '0:' + 'a'.repeat(63), '1:' + 'a'.repeat(64), ADDR + 'A', ADDR.slice(0, 47) + '/', `${ADDR.slice(0, 40)}?a=b&c`, '0:' + 'g'.repeat(64)]) {
    const r = await call({ target: 'tonapi', address: a });
    assert.equal(r.status, 400);
  }
  assert.equal((await call({ target: 'coingecko', address: ADDR })).status, 400);
  assert.equal(calls.length, 0);
});
test('coingecko uses the pinned URL, GET, no redirects, fixed headers', async () => {
  stub(() => new Response('{"ok":1}', { status: 200 }));
  const r = await call({ target: 'coingecko', url: 'https://evil.example' });
  assert.deepEqual(r.json, { status: 200, body: '{"ok":1}' });
  assert.equal(calls[0].url, 'https://api.coingecko.com/api/v3/simple/price?ids=ethereum,avalanche-2,solana,the-open-network,usd-coin,global-dollar&vs_currencies=eur,usd,gbp&include_last_updated_at=true');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.redirect, 'manual');
  assert.deepEqual(Object.keys(calls[0].init.headers).sort(), ['accept', 'user-agent']);
  assert.equal(calls[0].init.headers.accept, 'application/json');
});
test('TON targets encode the validated address; raw form too', async () => {
  stub(() => new Response('{}', { status: 429 }));
  const raw = '-1:' + 'ab'.repeat(32);
  const exp = {
    toncenter_v2: (a) => `https://toncenter.com/api/v2/getAddressBalance?address=${a}`,
    toncenter_v3: (a) => `https://toncenter.com/api/v3/account?address=${a}`,
    tonapi: (a) => `https://tonapi.io/v2/accounts/${a}`,
  };
  for (const [t, f] of Object.entries(exp)) {
    for (const a of [ADDR, raw]) {
      const r = await call({ target: t, address: a });
      assert.deepEqual(r.json, { status: 429, body: '{}' }); // upstream status is passed through
      assert.equal(calls.at(-1).url, f(encodeURIComponent(a)));
    }
  }
});
test('upstream redirect is not followed (status relayed, no second fetch)', async () => {
  stub(() => new Response('', { status: 302, headers: { location: 'https://evil.example/' } }));
  const r = await call({ target: 'coingecko' });
  assert.equal(r.json.status, 302);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.redirect, 'manual');
});
test('oversized upstream response is refused', async () => {
  stub(() => new Response('x'.repeat(256 * 1024 + 1)));
  const r = await call({ target: 'coingecko' });
  assert.equal(r.status, 502);
  stub(() => new Response('x'.repeat(256 * 1024)));
  assert.equal((await call({ target: 'coingecko' })).status, 200);
});
test('upstream network error is 502, non-POST is 405', async () => {
  stub(() => { throw new TypeError('net'); });
  assert.equal((await call({ target: 'coingecko' })).status, 502);
  assert.equal((await call({}, { method: 'GET' })).status, 405);
});

const realTimeout = AbortSignal.timeout;
const withTimeout = async (ms, fn) => {
  AbortSignal.timeout = () => AbortSignal.timeout.make(ms);
  AbortSignal.timeout.make = (m) => { const c = new AbortController(); setTimeout(() => c.abort(new DOMException('t', 'TimeoutError')), m); return c.signal; };
  try { return await fn(); } finally { AbortSignal.timeout = realTimeout; }
};
test('valid JSON prefix then stalled body until timeout -> 504, no partial body', async () => {
  stub(() => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"a":1}')); } }), { status: 200 }));
  const r = await withTimeout(30, () => call({ target: 'coingecko' }));
  assert.equal(r.status, 504);
  assert.deepEqual(r.json, { error: 'upstream_timeout' });
});
test('already-aborted signal -> 504, no body', async () => {
  stub(() => new Response('{"a":1}', { status: 200 }));
  AbortSignal.timeout = () => { const c = new AbortController(); c.abort(); return c.signal; };
  try {
    const r = await call({ target: 'coingecko' });
    assert.equal(r.status, 504);
    assert.equal(r.json.body, undefined);
  } finally { AbortSignal.timeout = realTimeout; }
});
