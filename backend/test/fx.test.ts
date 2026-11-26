import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.ts';
import { ECB_URL, MAX_FX_BYTES, getFxRates, parseEcbXml } from '../src/fx.ts';
import { validateExplainRequest, validateInterpretRequest } from '../src/validate.ts';
import {
  buildExplainRequest, buildInterpretRequest, explainSystemPrompt, interpretSystemPrompt,
} from '../src/shared/openai.mjs';
import { ORIGIN, explainBody, interpretBody, makeEnv } from './helpers.ts';

const xml = (o: { time?: string; usd?: string; gbp?: string } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gribuser.ru/xml/schema/gesmes-1.0" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
<gesmes:subject>Reference rates</gesmes:subject>
<gesmes:Sender><gesmes:name>European Central Bank</gesmes:name></gesmes:Sender>
<Cube>
<Cube time='${o.time ?? '2026-11-25'}'>
<Cube currency='USD' rate='${o.usd ?? '1.1587'}'/>
<Cube currency='JPY' rate='181.2'/>
<Cube currency='GBP' rate='${o.gbp ?? '0.87725'}'/>
</Cube>
</Cube>
</gesmes:Envelope>`;

const ecbOk = (body = xml()) => new Response(body, { status: 200, headers: { 'content-type': 'text/xml' } });
const get = (headers: Record<string, string> = {}) => new Request('https://w.test/v1/fx/rates', { headers });
const run = (req: Request, env = makeEnv()) => worker.fetch(req, env);

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('GET /v1/fx/rates', () => {
  it('returns the contract and fetches the ECB URL with manual redirect + signal', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ecbOk());
    const res = await run(get({ origin: ORIGIN }));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const b = await res.json() as Record<string, any>;
    expect(b).toMatchObject({
      base: 'EUR', asOfDate: '2026-11-25', publishedAtIso: '2026-11-25T15:00:00Z',
      rates: { EUR: '1', USD: '1.1587', GBP: '0.87725' },
    });
    expect(Object.keys(b.rates)).toEqual(['EUR', 'USD', 'GBP']);
    expect(new Date(b.fetchedAtIso).toISOString()).toBe(b.fetchedAtIso);
    const [url, init] = f.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe(ECB_URL);
    expect(init.redirect).toBe('manual');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ['truncated', xml().slice(0, 300)],
    ['truncated before close', xml().replace('</gesmes:Envelope>', '')],
    ['not xml', 'hello'],
    ['zero USD', xml({ usd: '0' })],
    ['zero decimal GBP', xml({ gbp: '0.000' })],
    ['negative USD', xml({ usd: '-1.1' })],
    ['exponent', xml({ usd: '1e3' })],
    ['empty rate', xml({ gbp: '' })],
    ['non-numeric', xml({ gbp: 'abc' })],
    ['bad date', xml({ time: '2026-13-45' })],
    ['no date format', xml({ time: 'yesterday' })],
    ['missing GBP', xml().replace(/<Cube currency='GBP'[^>]*\/>/, '')],
    ['duplicate USD', xml().replace("<Cube currency='JPY'", "<Cube currency='USD' rate='2'/><Cube currency='JPY'")],
  ])('502 on %s', async (_n, body) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(ecbOk(body));
    const res = await run(get());
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'upstream_error' });
  });

  it('502 on oversize body (stream cancelled at the cap) and on upstream non-200 / redirect', async () => {
    const big = xml() + ' '.repeat(MAX_FX_BYTES);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ecbOk(big));
    expect((await run(get())).status).toBe(502);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://evil.test/' } }));
    expect((await run(get())).status).toBe(502);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('x', { status: 500 }));
    expect((await run(get())).status).toBe(502);
  });

  it('504 on timeout, 502 on network error', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(Object.assign(new Error('t'), { name: 'TimeoutError' }));
    expect((await run(get())).status).toBe(504);
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('net'));
    expect((await run(get())).status).toBe(502);
  });

  it('no hardcoded fallback: failure bodies carry no rates', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('down'));
    const res = await run(get());
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toMatch(/rates|USD|GBP|\d\.\d/);
  });

  it('1h cache via caches.default: a hit skips fetch and the counter', async () => {
    const store = new Map<string, Response>();
    vi.stubGlobal('caches', {
      default: {
        match: async (k: string) => store.get(k)?.clone(),
        put: async (k: string, r: Response) => { store.set(k, r); },
      },
    });
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ecbOk());
    const hits: string[] = [];
    const env = makeEnv({
      DAILY_CAP: { idFromName: () => ({}), get: () => ({ fetch: async (_u: string, i: RequestInit) => { hits.push(JSON.parse(i.body as string).kind); return Response.json({ allowed: true }); } }) } as unknown as DurableObjectNamespace,
    });
    const a = await (await run(get(), env)).json();
    const b = await (await run(get(), env)).json();
    expect(f).toHaveBeenCalledTimes(1);
    expect(hits).toEqual(['fx']);
    expect(b).toEqual(a);
    expect([...store.values()][0]!.headers.get('cache-control')).toBe('public, max-age=3600');
    const again = await run(get(), env);
    expect(again.headers.get('cache-control')).toBe('no-store');
  });

  it('works when caches is absent or throwing', async () => {
    vi.stubGlobal('caches', undefined);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => ecbOk());
    expect((await run(get())).status).toBe(200);
    const r = await getFxRates(async () => null, { match: async () => { throw new Error('x'); }, put: async () => { throw new Error('y'); } } as unknown as Cache);
    expect(r.ok).toBe(true);
  });

  it('ignores a corrupt cache entry', async () => {
    const cache = { match: async () => Response.json({ base: 'EUR', rates: { EUR: '1', USD: '0', GBP: '1' } }), put: async () => {} } as unknown as Cache;
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ecbOk());
    const r = await getFxRates(async () => null, cache);
    expect(r.ok && r.value.rates.USD).toBe('1.1587');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('uses its own daily counter kind "fx" and 429s when exhausted, without fetching', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ecbOk());
    const res = await run(get(), makeEnv({ capAllowed: false }));
    expect(res.status).toBe(429);
    expect(f).not.toHaveBeenCalled();
  });

  it('503 when counter missing; rate limiter enforced', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(ecbOk());
    expect((await run(get(), makeEnv({ DAILY_CAP: undefined }))).status).toBe(503);
    const rl = makeEnv({ RATE_LIMITER: { limit: async () => ({ success: false }) } });
    const res = await run(get(), rl);
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
    expect((await run(get(), makeEnv({ RATE_LIMITER: undefined }))).status).toBe(503);
  });

  it('GET only (405 for POST); CORS for allowed origins only', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(ecbOk());
    const post = await run(new Request('https://w.test/v1/fx/rates', { method: 'POST' }));
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET');
    const ok = await run(get({ origin: ORIGIN }));
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(ok.headers.get('access-control-allow-credentials')).toBeNull();
    const bad = await run(get({ origin: 'https://evil.example' }));
    expect(bad.status).toBe(403);
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    const pre = await run(new Request('https://w.test/v1/fx/rates', { method: 'OPTIONS', headers: { origin: ORIGIN } }));
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-methods')).toContain('GET');
  });
});

describe('parseEcbXml', () => {
  it('parses double-quoted attributes and rejects extra time cubes', () => {
    expect(parseEcbXml(xml().replace(/'/g, '"'))).toEqual({ asOfDate: '2026-11-25', USD: '1.1587', GBP: '0.87725' });
    expect(() => parseEcbXml(xml().replace('</Cube>\n</Cube>', "</Cube><Cube time='2026-11-24'></Cube>\n</Cube>"))).toThrow();
  });
});

describe('currency validation', () => {
  it.each(['EUR', 'USD', 'GBP'])('explain accepts %s', (c) => {
    const b = explainBody() as any;
    b.facts.currency = c;
    expect(validateExplainRequest(b).facts.currency).toBe(c);
  });
  it.each(['CHF', 'JPY', 'eur', '', 'XXX', 1, null])('explain rejects %j', (c) => {
    const b = explainBody() as any;
    b.facts.currency = c;
    expect(() => validateExplainRequest(b)).toThrow();
  });
  it('interpret defaults homeCurrency to EUR and accepts EUR/USD/GBP', () => {
    expect(validateInterpretRequest(interpretBody()).homeCurrency).toBe('EUR');
    for (const c of ['EUR', 'USD', 'GBP']) expect(validateInterpretRequest(interpretBody({ homeCurrency: c })).homeCurrency).toBe(c);
  });
  it.each(['CHF', 'JPY', 'usd', '', 5, null])('interpret rejects homeCurrency %j', (c) => {
    expect(() => validateInterpretRequest(interpretBody({ homeCurrency: c }))).toThrow();
  });
});

describe('prompt currency parameterisation', () => {
  it('interpret prompt names the home currency and states bare $ means USD', () => {
    for (const c of ['EUR', 'USD', 'GBP'] as const) {
      const p = interpretSystemPrompt(c);
      expect(p).toContain(`single ${c} total`);
      expect(p).toMatch(/bare \$ sign.*(dollar|dollars).*ALWAYS mean USD/s);
      for (const other of ['EUR', 'USD', 'GBP'].filter((x) => x !== c)) expect(p).not.toContain(`single ${other} total`);
    }
    expect(interpretSystemPrompt('GBP')).toContain('18.50 GBP');
    const req = buildInterpretRequest(validateInterpretRequest(interpretBody({ homeCurrency: 'GBP' })));
    expect(req.input[0].content).toContain('single GBP total');
    expect(buildInterpretRequest(validateInterpretRequest(interpretBody())).input[0].content).toContain('single EUR total');
  });
  it('explain prompt allows only the home symbol', () => {
    expect(explainSystemPrompt('USD')).toContain('$18.50');
    expect(explainSystemPrompt('USD')).toContain('only in USD');
    expect(explainSystemPrompt('GBP')).toContain('£18.50');
    const f = (explainBody() as any).facts;
    expect(buildExplainRequest('en', { ...f, currency: 'GBP' }).input[0].content).toContain('£18.50');
  });
});

describe('explain symbol guard', () => {
  const callExplain = async (currency: string, text: string) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ output_text: JSON.stringify({ explanationText: text }) }));
    const b = explainBody() as any;
    b.facts.currency = currency;
    return run(new Request('https://w.test/v1/explain', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }));
  };
  it('accepts the home symbol, rejects others', async () => {
    expect((await callExplain('USD', 'That is $18.50 over.')).status).toBe(200);
    expect((await callExplain('USD', 'That is €18.50 over.')).status).toBe(502);
    expect((await callExplain('GBP', 'That is £18.50 over.')).status).toBe(200);
    expect((await callExplain('GBP', 'That is $18.50 over.')).status).toBe(502);
    expect((await callExplain('EUR', 'That is £18.50 over.')).status).toBe(502);
  });
});
