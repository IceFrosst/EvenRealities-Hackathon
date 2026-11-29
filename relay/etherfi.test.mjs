import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import handler from './api/etherfi.js';

const realFetch = globalThis.fetch;
const realTimeout = AbortSignal.timeout;
beforeEach(() => { process.env.RELAY_SECRET = 's'; });
afterEach(() => { globalThis.fetch = realFetch; AbortSignal.timeout = realTimeout; });

function call(body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.method = 'POST';
  req.headers = { 'x-relay-secret': 's' };
  return new Promise((resolve) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { resolve({ status: this.statusCode, json: JSON.parse(b) }); } };
    handler(req, res);
  });
}
const REQ = { target: 'mcp', headers: {}, body: '{}' };

test('ok response passes through', async () => {
  globalThis.fetch = async () => new Response('{"a":1}', { status: 200 });
  const r = await call(REQ);
  assert.equal(r.status, 200);
  assert.equal(r.json.body, '{"a":1}');
});
test('valid JSON prefix then stalled body until timeout -> 504, no partial body', async () => {
  globalThis.fetch = async () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"a":1}')); } }), { status: 200 });
  AbortSignal.timeout = () => { const c = new AbortController(); setTimeout(() => c.abort(new DOMException('t', 'TimeoutError')), 30); return c.signal; };
  const r = await call(REQ);
  assert.equal(r.status, 504);
  assert.deepEqual(r.json, { error: 'upstream_timeout' });
});
test('already-aborted signal -> 504, no body', async () => {
  globalThis.fetch = async () => new Response('{"a":1}', { status: 200 });
  AbortSignal.timeout = () => { const c = new AbortController(); c.abort(); return c.signal; };
  const r = await call(REQ);
  assert.equal(r.status, 504);
  assert.equal(r.json.body, undefined);
});
