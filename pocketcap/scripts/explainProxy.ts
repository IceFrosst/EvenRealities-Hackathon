/**
 * SERVER-ONLY dev/preview proxy for the MOCK BFF. Never imported from src/ (client code).
 * Used by vite.config.ts ONLY when POCKETCAP_BFF_PROXY_TARGET is set.
 *
 * It forwards exactly `POST /v1/explain` and `POST /v1/stt` to a loopback BFF and nothing else.
 * (The file keeps its historical name; the speech path was added later.) `/v1/stt` carries one
 * short PCM clip (application/octet-stream only) plus the explicit consent header; the BFF
 * route behind it may be the MOCK speech route, which returns a scripted transcript.
 *
 * Body caps are enforced HERE, before anything is forwarded: the proxy buffers at most the cap
 * (explain: MAX_EXPLAIN_BODY_BYTES, stt: BFF_MAX_STT_BYTES) and answers 413 otherwise, so an
 * oversized body never reaches the BFF. Only content-type, content-length and (stt only) the
 * consent header are forwarded; Origin, cookies and authorization never are.
 *
 * Why this does not weaken the BFF's cross-site guard: the BFF refuses every request that
 * carries an Origin header (so a foreign web page, which always sends Origin on a cross-site
 * POST, can never use it). A browser also sends Origin on a SAME-origin POST, so a plain
 * proxy would be refused too. This proxy therefore does the cross-site check ITSELF, before
 * the BFF is contacted: it accepts a request only if the Host is loopback AND the Origin is
 * absent or exactly `<scheme>://<the request's own Host>`. A foreign page cannot satisfy that:
 * browsers set Origin themselves, and a cross-site POST carries the foreign page's origin
 * (403), while a DNS-rebinding page arrives with a non-loopback Host (403). Only after that
 * does the proxy drop Origin (and cookies / authorization / everything not allow-listed) and
 * forward.
 * No CORS headers are ever added, so a foreign page cannot read responses either.
 */
import http from 'node:http';
import { MAX_EXPLAIN_BODY_BYTES } from '../src/bff/explainService.ts';
import { BFF_MAX_STT_BYTES, BFF_STT_CONSENT_HEADER } from '../src/bff/index.ts';

export const PROXY_PATH = '/v1/explain' as const;
export const PROXY_STT_PATH = '/v1/stt' as const;

interface RouteRule {
  readonly maxBodyBytes: number;
  /** Exact content-type required for this route, or null (not checked here; the BFF checks). */
  readonly contentType: string | null;
  readonly forwardedHeaders: readonly string[];
}
const ROUTES: Readonly<Record<string, RouteRule>> = {
  [PROXY_PATH]: { maxBodyBytes: MAX_EXPLAIN_BODY_BYTES, contentType: null, forwardedHeaders: ['content-type', 'content-length'] },
  [PROXY_STT_PATH]: {
    maxBodyBytes: BFF_MAX_STT_BYTES,
    contentType: 'application/octet-stream',
    forwardedHeaders: ['content-type', 'content-length', BFF_STT_CONSENT_HEADER],
  },
};
/** Upstream answers are tiny JSON; anything larger is refused. */
const MAX_UPSTREAM_RESPONSE_BYTES = 256 * 1024;
/** Longest the proxy waits for the whole request body (answer 408). */
export const PROXY_BODY_READ_TIMEOUT_MS = 15000;
/** Longest the proxy waits for the BFF to answer (answer 504). */
export const PROXY_UPSTREAM_TIMEOUT_MS = 30000;
export interface ProxyTimeouts {
  readonly bodyReadMs?: number;
  readonly upstreamMs?: number;
}
const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/;
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

export type ProxyDecision =
  | { readonly action: 'forward' }
  | { readonly action: 'forbidden'; readonly reason: 'host' | 'origin' }
  | { readonly action: 'not_found' }
  | { readonly action: 'method_not_allowed' }
  | { readonly action: 'unsupported_media' };

export interface ProxyRequestInfo {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly host: string | undefined;
  readonly origin: string | string[] | undefined;
  readonly encrypted?: boolean;
  /** Request content-type; only checked on routes that require an exact type (/v1/stt). */
  readonly contentType?: string | string[] | undefined;
}

/** True for any URL this proxy owns (the whole /v1 prefix is answered here, never by the SPA). */
export function isProxiedPrefix(url: string | undefined): boolean {
  const p = (url ?? '').split('?')[0] ?? '';
  return p === '/v1' || p.startsWith('/v1/');
}

/** Pure request filter: decides, without any I/O, what to do with a request under /v1. */
export function decideProxyRequest(req: ProxyRequestInfo): ProxyDecision {
  const host = req.host ?? '';
  if (!LOOPBACK_HOST.test(host)) return { action: 'forbidden', reason: 'host' };
  if (req.origin !== undefined) {
    const own = `${req.encrypted ? 'https' : 'http'}://${host}`;
    if (typeof req.origin !== 'string' || req.origin !== own) return { action: 'forbidden', reason: 'origin' };
  }
  const pathOnly = (req.url ?? '').split('?')[0];
  const rule = Object.hasOwn(ROUTES, pathOnly ?? '') ? ROUTES[pathOnly as string] : undefined;
  if (!rule) return { action: 'not_found' };
  if (req.method !== 'POST') return { action: 'method_not_allowed' };
  if (rule.contentType !== null && req.contentType !== rule.contentType) return { action: 'unsupported_media' };
  return { action: 'forward' };
}

/** Parses and validates the proxy target at config time; throws unless it is plain-http loopback. */
export function parseLoopbackTarget(raw: string): { host: string; port: number } {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('POCKETCAP_BFF_PROXY_TARGET is not a valid URL');
  }
  if (u.protocol !== 'http:' || u.username !== '' || u.password !== '') {
    throw new Error('POCKETCAP_BFF_PROXY_TARGET must be a plain http://<loopback>:<port> URL');
  }
  if (!LOOPBACK_HOSTNAMES.has(u.hostname)) {
    throw new Error('POCKETCAP_BFF_PROXY_TARGET must be a loopback host (127.0.0.1, localhost or [::1])');
  }
  const port = u.port === '' ? 80 : Number(u.port);
  return { host: u.hostname === '[::1]' ? '::1' : u.hostname, port };
}

/** Writes a JSON answer at most once; never touches headers that were already sent. */
function reply(res: http.ServerResponse, status: number, body: unknown, close = false): void {
  if (res.headersSent || res.writableEnded) {
    if (!res.writableEnded) res.destroy();
    return;
  }
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
    ...(close ? { connection: 'close' } : {}),
  });
  res.end(payload);
}

type Middlewares = { use(fn: (req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => void): unknown };

function install(middlewares: Middlewares, target: { host: string; port: number }, timeouts: ProxyTimeouts = {}): void {
  const bodyReadMs = timeouts.bodyReadMs ?? PROXY_BODY_READ_TIMEOUT_MS;
  const upstreamMs = timeouts.upstreamMs ?? PROXY_UPSTREAM_TIMEOUT_MS;
  middlewares.use((req, res, next) => {
    if (!isProxiedPrefix(req.url)) return next();
    let finished = false;
    let upstream: http.ClientRequest | null = null;
    let bodyTimer: NodeJS.Timeout | undefined;
    // Attached before any answer (including the early 403/404/405/415): a client reset must never become an unhandled error.
    req.on('error', () => {
      finished = true;
      clearTimeout(bodyTimer);
      upstream?.destroy();
      reply(res, 400, { error: 'bad_request' }, true);
    });
    const d = decideProxyRequest({
      method: req.method,
      url: req.url,
      host: req.headers.host,
      origin: req.headers.origin,
      encrypted: Boolean((req.socket as { encrypted?: boolean }).encrypted),
      contentType: req.headers['content-type'],
    });
    if (d.action === 'forbidden') return reply(res, 403, { error: `forbidden_${d.reason}` });
    if (d.action === 'not_found') return reply(res, 404, { error: 'not_found' });
    if (d.action === 'method_not_allowed') return reply(res, 405, { error: 'method' });
    if (d.action === 'unsupported_media') return reply(res, 415, { error: 'content_type' });

    const routePath = (req.url ?? '').split('?')[0] as string;
    const rule = ROUTES[routePath] as RouteRule;

    const stopReading = (): void => {
      // Once the answer is out, stop reading: a client cannot keep streaming after it.
      const cut = (): void => {
        req.removeAllListeners('data');
        req.on('data', () => undefined);
        req.destroy();
      };
      if (res.writableFinished) cut();
      else res.once('finish', cut);
    };
    const tooBig = (): void => {
      // Nothing of the excess is forwarded: the upstream request is never created.
      reply(res, 413, { error: 'body_size' }, true);
      stopReading();
    };
    const declared = req.headers['content-length'];
    if (declared !== undefined && (!/^\d+$/.test(declared) || Number(declared) > rule.maxBodyBytes)) {
      finished = true;
      return tooBig();
    }

    // Buffer at most the cap, then forward the whole body in one piece.
    const chunks: Buffer[] = [];
    let total = 0;
    bodyTimer = setTimeout(() => {
      if (finished) return;
      finished = true;
      chunks.length = 0;
      reply(res, 408, { error: 'request_timeout' }, true);
      stopReading();
    }, bodyReadMs);
    res.on('close', () => {
      clearTimeout(bodyTimer);
      if (!res.writableEnded) upstream?.destroy();
    });
    req.on('aborted', () => {
      finished = true;
      clearTimeout(bodyTimer);
      upstream?.destroy();
    });
    req.on('data', (c: Buffer) => {
      if (finished) return;
      total += c.byteLength;
      if (total > rule.maxBodyBytes) {
        finished = true;
        clearTimeout(bodyTimer);
        chunks.length = 0;
        tooBig();
      } else {
        chunks.push(c);
      }
    });
    req.on('end', () => {
      if (finished) return;
      finished = true;
      clearTimeout(bodyTimer);
      const body = Buffer.concat(chunks);
      const headers: Record<string, string> = {};
      for (const name of rule.forwardedHeaders) {
        const v = req.headers[name];
        if (typeof v === 'string') headers[name] = v;
      }
      headers['content-length'] = String(body.byteLength);
      headers.host = `${target.host.includes(':') ? `[${target.host}]` : target.host}:${target.port}`;
      const up = http.request({ host: target.host, port: target.port, path: routePath, method: 'POST', headers }, (ures) => {
        const parts: Buffer[] = [];
        let size = 0;
        let over = false;
        ures.on('data', (c: Buffer) => {
          size += c.byteLength;
          if (size > MAX_UPSTREAM_RESPONSE_BYTES) {
            over = true;
            ures.destroy();
          } else {
            parts.push(c);
          }
        });
        ures.on('end', () => {
          if (over || res.headersSent || res.writableEnded) return reply(res, 502, { error: 'bad_gateway' });
          const out = Buffer.concat(parts);
          res.writeHead(ures.statusCode ?? 502, {
            'content-type': String(ures.headers['content-type'] ?? 'application/json'),
            'cache-control': 'no-store',
            'content-length': out.byteLength,
          });
          res.end(out);
        });
        // A truncated upstream answer (reset mid-body) surfaces as 'error' and/or 'close' without 'end'.
        ures.on('error', () => reply(res, 502, { error: 'bad_gateway' }));
        ures.on('close', () => {
          if (!ures.complete) reply(res, 502, { error: 'bad_gateway' });
        });
      });
      upstream = up;
      up.on('error', () => reply(res, 502, { error: 'bad_gateway' }));
      up.setTimeout(upstreamMs, () => {
        reply(res, 504, { error: 'gateway_timeout' });
        up.destroy();
      });
      up.end(body);
    });
  });
}

/** Vite plugin for `vite` dev and `vite preview`. Throws at creation for a non-loopback target. */
export function explainProxyPlugin(rawTarget: string, timeouts: ProxyTimeouts = {}): {
  name: string;
  configureServer(server: { middlewares: Middlewares }): void;
  configurePreviewServer(server: { middlewares: Middlewares }): void;
} {
  const target = parseLoopbackTarget(rawTarget);
  return {
    name: 'pocketcap-mock-bff-proxy',
    configureServer(server) {
      install(server.middlewares, target, timeouts); // registered before Vite's own middlewares
    },
    configurePreviewServer(server) {
      install(server.middlewares, target, timeouts);
    },
  };
}
