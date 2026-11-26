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

const RATE_RE = /^(?:[1-9]\d{0,5}|0)(?:\.\d{1,6})?$/; // at most 6 fractional digits (10^6 rate scale)
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const BOUNDS: Record<'USD' | 'GBP', [number, number]> = { USD: [0.5, 2.5], GBP: [0.4, 2.0] }; // per EUR

function rateOk(code: 'USD' | 'GBP', s: string): boolean {
  if (typeof s !== 'string' || !RATE_RE.test(s)) return false;
  const n = Number(s);
  return n >= BOUNDS[code][0] && n <= BOUNDS[code][1];
}

/** Valid calendar date, at most 1 day after `now`. */
function dateOk(s: unknown, now: Date): s is string {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return false;
  return d.getTime() <= now.getTime() + DAY_MS;
}

interface XNode { name: string; attrs: Map<string, string>; children: XNode[]; text: string }

const TAG_RE = /<(\/?)([A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"<&]*"|'[^'<&]*'))*)\s*(\/?)>/y;
const ATTR_RE = /([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const XML_DECL_RE = /^<\?xml version=(?:"1\.0"|'1\.0') encoding=(?:"UTF-8"|'UTF-8')\?>/;

/** Tokenise the document into a tree. Throws on anything but plain well-formed elements. */
function buildTree(src: string): XNode {
  let i = 0;
  const prolog = XML_DECL_RE.exec(src);
  if (!prolog) throw new FxError(502);
  i = prolog[0].length;
  const root: XNode = { name: '#root', attrs: new Map(), children: [], text: '' };
  const stack: XNode[] = [root];
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    const text = src.slice(i, lt === -1 ? src.length : lt);
    stack[stack.length - 1]!.text += text;
    if (lt === -1) break;
    TAG_RE.lastIndex = lt;
    const m = TAG_RE.exec(src);
    if (!m) throw new FxError(502);
    i = TAG_RE.lastIndex;
    const [, closing, name, attrSrc, selfClose] = m as unknown as [string, string, string, string, string];
    if (closing) {
      if (selfClose || attrSrc.trim() !== '') throw new FxError(502);
      const top = stack.pop()!;
      if (top.name !== name || stack.length === 0) throw new FxError(502);
      continue;
    }
    const attrs = new Map<string, string>();
    for (const a of attrSrc.matchAll(ATTR_RE)) {
      if (attrs.has(a[1]!)) throw new FxError(502);
      attrs.set(a[1]!, a[2] ?? a[3] ?? '');
    }
    const node: XNode = { name, attrs, children: [], text: '' };
    stack[stack.length - 1]!.children.push(node);
    if (!selfClose) stack.push(node);
  }
  if (stack.length !== 1 || root.children.length !== 1 || root.text.trim() !== '') throw new FxError(502);
  return root.children[0]!;
}

const onlyAttrs = (n: XNode, ...names: string[]): boolean =>
  n.attrs.size === names.length && names.every((k) => n.attrs.has(k));

/**
 * Strict parse of eurofxref-daily.xml: comments, CDATA, DOCTYPE, entities, unknown nesting, a non-ECB XML
 * declaration, unbalanced tags and duplicate currencies are all rejected. Throws FxError(502).
 */
export function parseEcbXml(xml: string, now: Date = new Date()): { asOfDate: string; USD: string; GBP: string } {
  const bad = (): never => { throw new FxError(502); };
  if (typeof xml !== 'string') bad();
  const src = xml;
  if (src.includes('<!') || src.includes('&')) bad(); // comments, CDATA, DOCTYPE, entities
  if (/<\?/.test(src.replace(XML_DECL_RE, ''))) bad();
  const env = buildTree(src);
  if (env.name !== 'gesmes:Envelope' || env.text.trim() !== '') bad();
  let outer: XNode | undefined;
  for (const c of env.children) {
    if (c.name === 'gesmes:subject') {
      if (c.children.length) bad();
    } else if (c.name === 'gesmes:Sender') {
      if (c.text.trim() !== '' || c.children.length !== 1 || c.children[0]!.name !== 'gesmes:name'
        || c.children[0]!.children.length) bad();
    } else if (c.name === 'Cube') {
      if (outer || c.attrs.size !== 0 || c.text.trim() !== '') bad();
      outer = c;
    } else bad();
  }
  if (!outer || outer.children.length !== 1) bad();
  const dated = outer!.children[0]!;
  if (dated.name !== 'Cube' || !onlyAttrs(dated, 'time') || dated.text.trim() !== '' || dated.children.length === 0) bad();
  const asOfDate = dated.attrs.get('time')!;
  if (!dateOk(asOfDate, now)) bad();
  const seen = new Map<string, string>();
  for (const c of dated.children) {
    if (c.name !== 'Cube' || !onlyAttrs(c, 'currency', 'rate') || c.children.length || c.text.trim() !== '') bad();
    const cur = c.attrs.get('currency')!;
    if (!/^[A-Z]{3}$/.test(cur) || seen.has(cur)) bad();
    seen.set(cur, c.attrs.get('rate')!);
  }
  const USD = seen.get('USD');
  const GBP = seen.get('GBP');
  if (USD === undefined || GBP === undefined || !rateOk('USD', USD) || !rateOk('GBP', GBP)) bad();
  return { asOfDate, USD: USD!, GBP: GBP! };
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
  const p = parseEcbXml(text, now);
  return {
    base: 'EUR',
    asOfDate: p.asOfDate,
    publishedAtIso: `${p.asOfDate}T15:00:00Z`,
    fetchedAtIso: now.toISOString(),
    rates: { EUR: '1', USD: p.USD, GBP: p.GBP },
  };
}

function isFxRates(v: unknown, now: Date = new Date()): v is FxRates {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, any>;
  if (o.base !== 'EUR' || !dateOk(o.asOfDate, now) || o.publishedAtIso !== `${o.asOfDate}T15:00:00Z`) return false;
  const f = o.fetchedAtIso;
  if (typeof f !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(f)) return false;
  const t = new Date(f);
  if (Number.isNaN(t.getTime()) || t.toISOString() !== f || t.getTime() > now.getTime() + 60_000) return false;
  const r = o.rates;
  return typeof r === 'object' && r !== null && Object.keys(r).sort().join() === 'EUR,GBP,USD'
    && r.EUR === '1' && rateOk('USD', r.USD) && rateOk('GBP', r.GBP);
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
