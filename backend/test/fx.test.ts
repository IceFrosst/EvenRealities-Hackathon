import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.ts';
import { ECB_URL, MAX_FX_BYTES, getFxRates, parseEcbXml } from '../src/fx.ts';
import { explainTextAllowed } from '../src/guard.ts';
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

  it('GET only (405 for POST); any origin is served and may read the answer', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => ecbOk());
    const post = await run(new Request('https://w.test/v1/fx/rates', { method: 'POST' }));
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET');
    expect(post.headers.get('access-control-allow-origin')).toBe('*');
    for (const origin of [ORIGIN, 'https://other.example', 'null']) {
      const ok = await run(get({ origin }));
      expect(ok.status).toBe(200);
      expect(ok.headers.get('access-control-allow-origin')).toBe('*');
      expect(ok.headers.get('access-control-allow-credentials')).toBeNull();
    }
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
    expect((await callExplain('EUR', 'That is GBP 18.50 over.')).status).toBe(502);
    expect((await callExplain('EUR', 'That is ￡18.50 over.')).status).toBe(502);
    expect((await callExplain('EUR', 'That is ＄18.50 over.')).status).toBe(502);
    expect((await callExplain('EUR', 'That is ¥18.50 over.')).status).toBe(502);
    expect((await callExplain('USD', 'That is C$18.50 over.')).status).toBe(502);
    expect((await callExplain('USD', 'That is US$18.50 over.')).status).toBe(200);
    expect((await callExplain('EUR', 'That is US$18.50 over.')).status).toBe(502);
  });
});

describe('strict ECB tokenizer', () => {
  const NOW = new Date('2026-11-26T12:00:00Z');
  const base = xml();
  const withCube = (c: string) => base.replace("<Cube currency='JPY'", `${c}<Cube currency='JPY'`);
  it('accepts mixed quotes, any attribute order and whitespace', () => {
    const b = base.replace("<Cube currency='USD' rate='1.1587'/>", `<Cube  rate="1.1587"   currency='USD' />`);
    expect(parseEcbXml(b, NOW)).toEqual({ asOfDate: '2026-11-25', USD: '1.1587', GBP: '0.87725' });
  });
  it.each([
    ['reordered duplicate USD', withCube("<Cube rate='2' currency='USD'/>")],
    ['duplicate with double quotes', withCube('<Cube rate="2" currency="USD"/>')],
    ['duplicate GBP reordered', withCube("<Cube rate='0.9' currency='GBP'/>")],
    ['duplicate attribute', base.replace("currency='USD'", "currency='USD' currency='USD'")],
    ['extra attribute', base.replace("currency='JPY'", "currency='JPY' x='1'")],
    ['any comment', withCube('<!-- c -->')],
    ['comment splitting a rate', base.replace("rate='1.1587'", "rate='1.<!--x-->1587'")],
    ['comment splitting a tag name', base.replace("<Cube currency='JPY' rate='181.2'/>", "<Cu<!--x-->be currency='JPY' rate='181.2'/>")],
    ['comment with inner --', withCube('<!-- a -- b -->')],
    ['comment inside a tag', base.replace("<Cube currency='JPY'", "<Cube <!--x--> currency='JPY'")],
    ['no XML declaration', base.replace(/^<\?xml[^>]*\?>\n/, '')],
    ['nonsense declaration', base.replace('<?xml version="1.0" encoding="UTF-8"?>', '<?xml nonsense?>')],
    ['wrong encoding', base.replace('UTF-8', 'UTF-16')],
    ['wrong version', base.replace('version="1.0"', 'version="1.1"')],
    ['standalone in declaration', base.replace('?>', ' standalone="yes"?>')],
    ['leading whitespace before declaration', ' ' + base],
    ['comment-only USD', base.replace(/<Cube currency='USD'[^>]*\/>/, "<!-- <Cube currency='USD' rate='1.1'/> -->")],
    ['unclosed comment', base.replace('<Cube currency=\'JPY\'', '<!-- <Cube currency=\'JPY\'')],
    ['second dated cube', base.replace('</Cube>\n</Cube>', "</Cube><Cube time='2026-11-24'><Cube currency='USD' rate='1.1'/></Cube>\n</Cube>")],
    ['empty dated cube', base.replace(/<Cube time='2026-11-25'>[\s\S]*<\/Cube>\n<\/Cube>/, "<Cube time='2026-11-25'></Cube></Cube>")],
    ['currency cube nested', withCube("<Cube currency='CHF' rate='1'><Cube currency='USD' rate='1.1'/></Cube>")],
    ['unknown element', withCube("<Foo currency='CHF' rate='1'/>")],
    ['misnested tags', base.replace('</Cube>\n</Cube>', '</gesmes:Sender></Cube>\n</Cube>')],
    ['extra closing tag', base.replace('</gesmes:Envelope>', '</Cube></gesmes:Envelope>')],
    ['unbalanced open', base.replace('</Cube>\n</Cube>', '</Cube>')],
    ['CDATA', withCube('<![CDATA[x]]>')],
    ['DOCTYPE', base.replace('<gesmes:Envelope', '<!DOCTYPE x><gesmes:Envelope')],
    ['entity', base.replace('Reference rates', '&amp;')],
    ['entity in attr', base.replace("rate='181.2'", "rate='1&#8;'")],
    ['text in cube', withCube('junk')],
    ['trailing content', base + '<x/>'],
    ['second PI', base.replace('<gesmes:subject>', '<?pi x?><gesmes:subject>')],
    ['bad currency code', withCube("<Cube currency='usd' rate='1'/>")],
  ])('rejects %s', (_n, body) => {
    expect(() => parseEcbXml(body, NOW)).toThrow();
  });
  it('accepts the ECB declaration with single quotes', () => {
    const b = base.replace('<?xml version="1.0" encoding="UTF-8"?>', "<?xml version='1.0' encoding='UTF-8'?>");
    expect(parseEcbXml(b, NOW).USD).toBe('1.1587');
  });
  it('cache validation is key-order-insensitive', async () => {
    const reordered = {
      base: 'EUR', asOfDate: '2026-11-25', publishedAtIso: '2026-11-25T15:00:00Z', fetchedAtIso: new Date().toISOString(),
      rates: { GBP: '0.9', USD: '1.2', EUR: '1' },
    };
    const cache = { match: async () => Response.json(reordered), put: async () => {} } as unknown as Cache;
    const f = vi.spyOn(globalThis, 'fetch');
    const r = await getFxRates(async () => { throw new Error('counter consumed'); }, cache);
    expect(r.ok && r.value.rates.GBP).toBe('0.9');
    expect(f).not.toHaveBeenCalled();
  });
});

describe('date and rate policy', () => {
  const NOW = new Date('2026-11-26T12:00:00Z');
  it('allows at most 1 day in the future', () => {
    expect(parseEcbXml(xml({ time: '2026-11-27' }), NOW).asOfDate).toBe('2026-11-27');
    expect(() => parseEcbXml(xml({ time: '2026-11-28' }), NOW)).toThrow();
    expect(() => parseEcbXml(xml({ time: '2099-01-01' }), NOW)).toThrow();
  });
  it('502 on far-future date via the route', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(ecbOk(xml({ time: '2099-01-01' })));
    expect((await run(get())).status).toBe(502);
  });
  it.each([
    ['7 fractional digits', { usd: '1.1234567' }],
    ['tiny', { usd: '0.00000001' }],
    ['huge', { usd: '999999.99' }],
    ['USD below 0.5', { usd: '0.4999' }],
    ['USD above 2.5', { usd: '2.5001' }],
    ['GBP below 0.4', { gbp: '0.3999' }],
    ['GBP above 2', { gbp: '2.0001' }],
  ])('rejects rate: %s', (_n, o) => {
    expect(() => parseEcbXml(xml(o), NOW)).toThrow();
  });
  it('accepts 6 fractional digits and bounds', () => {
    expect(parseEcbXml(xml({ usd: '1.123456', gbp: '0.4' }), NOW)).toMatchObject({ USD: '1.123456', GBP: '0.4' });
    expect(parseEcbXml(xml({ usd: '2.5', gbp: '2' }), NOW)).toMatchObject({ USD: '2.5', GBP: '2' });
  });
  const good = (over: Record<string, unknown> = {}) => ({
    base: 'EUR', asOfDate: '2026-11-25', publishedAtIso: '2026-11-25T15:00:00Z', fetchedAtIso: new Date().toISOString(),
    rates: { EUR: '1', USD: '1.2', GBP: '0.9' }, ...over,
  });
  it.each([
    ['impossible date', { asOfDate: '2026-02-31', publishedAtIso: '2026-02-31T15:00:00Z' }],
    ['future date', { asOfDate: '2099-01-01', publishedAtIso: '2099-01-01T15:00:00Z' }],
    ['arbitrary fetchedAtIso', { fetchedAtIso: 'whenever' }],
    ['non-canonical fetchedAtIso', { fetchedAtIso: '2026-11-25T10:00:00Z' }],
    ['future fetchedAtIso', { fetchedAtIso: '2099-01-01T00:00:00.000Z' }],
    ['implausible USD', { rates: { EUR: '1', USD: '9', GBP: '0.9' } }],
    ['7-digit rate', { rates: { EUR: '1', USD: '1.1234567', GBP: '0.9' } }],
    ['extra rate key', { rates: { EUR: '1', USD: '1.2', GBP: '0.9', JPY: '1' } }],
  ])('cache rejects %s and refetches', async (_n, over) => {
    const cache = { match: async () => Response.json(good(over)), put: async () => {} } as unknown as Cache;
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ecbOk());
    const r = await getFxRates(async () => null, cache);
    expect(r.ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('cache accepts a valid payload without fetching', async () => {
    const cache = { match: async () => Response.json(good()), put: async () => {} } as unknown as Cache;
    const f = vi.spyOn(globalThis, 'fetch');
    const r = await getFxRates(async () => null, cache);
    expect(r.ok && r.value.rates.USD).toBe('1.2');
    expect(f).not.toHaveBeenCalled();
  });
});

describe('explainTextAllowed', () => {
  it.each([
    ['EUR', 'That is €18.50 over.'], ['EUR', 'About 18.50 EUR, or 18 euros.'],
    ['USD', 'That is $18.50 or US$18.50 or 18 dollars.'], ['USD', 'Bus$ is not here, but US$5 is fine.'.replace('Bus$ is not here, but ', '')],
    ['GBP', 'That is £18.50, 18 pounds sterling, 5 GBP.'],
    ['EUR', 'Your budget is on track; try the eurozone ring tone.'],
    ['EUR', 'Currency words inside others: eurozone, dollarize, yenta? Nope.'.replace(/ Nope\./, '').replace('dollarize', 'Dollarama').replace('yenta?', 'Yentl')],
  ])('%s accepts %j', (home, text) => {
    expect(explainTextAllowed(text, home)).toBe(true);
  });
  it.each([
    ['EUR', 'GBP 18.50'], ['EUR', '￡18.50'], ['EUR', '＄18.50'], ['EUR', '¥18.50'], ['EUR', '£18.50'], ['EUR', '$18'],
    ['EUR', 'US$18.50'], ['EUR', '18 USD'], ['EUR', 'CHF 5'], ['EUR', 'JPY 500'], ['EUR', 'CAD 5'], ['EUR', 'AUD 5'],
    ['EUR', 'CNY 5'], ['EUR', 'INR 5'], ['EUR', '₹5'], ['EUR', '₩5'], ['EUR', '5 dollars'], ['EUR', '5 Pounds Sterling'],
    ['EUR', '500 yen'], ['EUR', '5 francs'], ['EUR', '5 Franc'],
    ['USD', 'C$18.50'], ['USD', 'A$18.50'], ['USD', 'NZ$5'], ['USD', 'HK$5'], ['USD', 'S$5'], ['USD', 'MX$5'],
    ['USD', 'R$5'], ['USD', 'NT$5'], ['USD', 'ABC$5'], ['USD', '€5'], ['USD', '5 EUR'], ['USD', '5 euros'],
    ['USD', '5 Canadian dollars'], ['USD', '£5'], ['USD', 'GBP 5'],
    ['GBP', '$5'], ['GBP', '5 dollars'], ['GBP', '5 euro'], ['GBP', '5 EUR'], ['GBP', '€5'],
  ])('%s rejects %j', (home, text) => {
    expect(explainTextAllowed(text, home)).toBe(false);
  });
  it.each([
    ['EUR', 'USD18.50'], ['EUR', '18GBP'], ['EUR', 'usd 18.50'], ['EUR', 'TWD 500'], ['EUR', '500 twd'], ['EUR', 'xyz5'],
    ['EUR', 'Gbp18'], ['EUR', 'about 5 mph'],
    ['USD', 'C $18.50'], ['USD', 'Jamaican dollars'], ['USD', 'about 5 Jamaican dollars'], ['USD', 'Canadian dollar'],
    ['USD', 'Hong Kong dollars'], ['USD', 'Mexican $5'], ['USD', 'Jamaican-dollars'], ['USD', 'S $5'],
    ['USD', 'US dollars and 5 GBP'], ['USD', 'us$5 and nz$5'],
    ['GBP', 'Egyptian pounds'], ['GBP', 'about 5 Egyptian pound'], ['GBP', '5 cents'], ['EUR', '5 pennies'], ['USD', '5 pence'],
    ['EUR', 'twd'], ['EUR', 'ZAR'], ['EUR', 'zar'], ['EUR', 'TRY'], ['EUR', 'Kč'], ['EUR', '5 reais'], ['EUR', 'a rand'],
    ['EUR', '5 Renminbi'], ['EUR', 'kwacha'], ['EUR', 'dólares'], ['EUR', '5 美元'], ['EUR', '5 डॉलर'],
    ['USD', '加拿大美元 5'.replace(' 5', '')], ['USD', '加元'], ['GBP', '5 sterling'.replace('5 ', 'euro ')],
    ['EUR', '5\u00adEUR\u202e'.replace('EUR', 'EU\u200bR')], ['EUR', '5 euros\u2060'],
    ['EUR', 'ＵＳＤ 5'], ['EUR', 'Ｇ\uFF22Ｐ 5'], ['EUR', 'ｕｓｄ５'],
  ])('fail-closed: %s rejects %j', (home, text) => {
    expect(explainTextAllowed(text, home)).toBe(false);
  });
  it.each([
    ['EUR', 'You spent €18.50, about 18 euros, which is 5 euro cents over your EUR budget.'],
    ['EUR', "You're 18.50 EUR over: 12 euros left."],
    ['EUR', 'Mark the budget; Your purchase of 4,50 € is fine.'],
    ['USD', 'You spent $18.50 or US$18.50, about 18 dollars, 50 cents.'],
    ['USD', 'That is 18 US dollars, or 18 American dollars, or 18 U.S. dollars.'],
    ['USD', 'The USD total of $18.50 is fine; spent $5 more.'],
    ['USD', 'Fueron 18 dólares; 18 美元 y 18 डॉलर 18 ডলার 18 دولار'],
    ['GBP', 'You spent £18.50, about 18 pounds sterling, 50 pence, or 5 quid.'],
    ['GBP', 'That is 18 pounds, or 18 British pounds, or GBP 5.'],
    ['GBP', 'About 5 GBP over; 3 pennies left, one penny short.'],
  ])('accepts legitimate home-currency text: %s %j', (home, text) => {
    expect(explainTextAllowed(text, home)).toBe(true);
  });
  const ALL = ['EUR', 'USD', 'GBP'];
  const bypass: Array<[string, string[]]> = [
    ['18dollars', ['EUR', 'GBP']], ['18euros', ['USD', 'GBP']], ['18pounds', ['EUR', 'USD']],
    ['BOB', ALL], ['twenty BOB', ALL], ['twenty try', ALL], ['Canadian 20 dollars', ['USD']],
    ['20 dollars canadiens', ['USD']], ['20 pounds Egyptian', ['GBP']], ['vingt roupies', ALL], ['20 جنيه', ALL],
    ['बीस पाउण्ड', ['EUR', 'USD']], ['UЅD', ALL], ['ＵЅＤ', ALL], ['twenty ＢＯＢ', ALL],
    // generalisations of the same classes
    ['18dollar', ['EUR', 'GBP']], ['18euro', ['USD', 'GBP']], ['18 dólares', ['EUR', 'GBP']], ['vingt euros', ['USD', 'GBP']],
    ['veinte libras', ['EUR', 'USD']], ['twenty NOK', ALL], ['twenty Try', ALL], ['20 try', ALL], ['try 20', ALL],
    ['dollars 20 Canadian', ['USD']], ['20 libras egipcias', ['GBP']], ['20 euros suisses', ['EUR']],
    ['20 dollars australiens', ['USD']], ['20 pounds Egyptian', ['GBP']], ['20 جنيهات', ALL], ['बीस पौंड', ['EUR', 'USD']],
    ['vingt roupie', ALL], ['veinte rupias', ALL], ['20 pesos', ALL], ['20 couronnes', ALL], ['20 dirhams', ALL],
    ['Аpple', ALL], ['Ѕ', ALL], ['Ελλάδα 5', ALL], ['EUR\u0405', ALL], ['5 евро', ALL],
  ];
  it.each(bypass.flatMap(([txt, homes]) => homes.map((h) => [h, txt] as const)))(
    'review bypass: %s rejects %j', (home, text) => {
      expect(explainTextAllowed(text, home)).toBe(false);
    });
  it.each(['BOB', 'twenty try', 'UЅD', 'Привет', 'Ελλάδα'].flatMap((x) => ['en', 'fr', 'es', 'hi', 'bn', 'ar', 'zh'].map((l) => [l, x] as const)))(
    'locale %s rejects Cyrillic/Greek/code text %j', (locale, text) => {
      expect(explainTextAllowed(text, 'EUR', locale)).toBe(false);
    });
  it('every standalone uppercase ISO code rejects; lowercase ordinary-word codes only near numbers', () => {
    for (const c of ['AED', 'BOB', 'TRY', 'ZWL', 'XOF', 'PLN', 'KZT', 'MAD', 'ALL']) {
      expect(explainTextAllowed(c, 'EUR')).toBe(false);
      expect(explainTextAllowed(`over ${c} here`, 'USD')).toBe(false);
    }
    expect(explainTextAllowed('Please try again, you are on track.', 'EUR')).toBe(true);
    expect(explainTextAllowed('Ils sont dans le budget.', 'EUR')).toBe(true);
    expect(explainTextAllowed('twenty try', 'EUR')).toBe(false);
    expect(explainTextAllowed('try twenty', 'EUR')).toBe(false);
  });
  it.each([
    ['EUR', 'Vous avez dépensé 18,50 €, soit 18 euros et 50 centimes de plus que prévu.'],
    ['EUR', 'Gastaste 18,50 €, unos 18 euros y 50 céntimos, dentro de tu presupuesto.'],
    ['EUR', 'You are €18.50 over, about 18 euros and 50 cents; that is 18.50 EUR.'],
    ['USD', 'Vous avez dépensé 18,50 $, soit 18 dollars américains et 50 cents.'],
    ['USD', 'Gastaste $18.50, unos 18 dólares estadounidenses y 50 centavos.'],
    ['USD', 'You spent 18 US dollars and 50 cents, about 18.50 USD.'],
    ['GBP', 'Vous avez dépensé 18,50 £, soit 18 livres sterling et 50 pence.'],
    ['GBP', 'Gastaste £18.50, unos 18 libras esterlinas y 50 peniques.'],
    ['GBP', 'You spent £18.50, about 18 pounds sterling and 50 pence, or 18.50 GBP.'],
  ])('legitimate multilingual home-currency text: %s %j', (home, text) => {
    expect(explainTextAllowed(text, home, text.startsWith('Vous') ? 'fr' : text.startsWith('Gastaste') ? 'es' : 'en')).toBe(true);
  });
  it('rejects zero-width-obfuscated symbols', () => {
    expect(explainTextAllowed('€\u200b5 and G\u200bBP 5'.replace('€', '£'), 'EUR')).toBe(false);
  });
});
