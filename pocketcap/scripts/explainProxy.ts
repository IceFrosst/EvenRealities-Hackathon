/**
 * SERVER-ONLY dev/preview proxy for the MOCK BFF. Never imported from src/ (client code).
 * Used by vite.config.ts ONLY when POCKETCAP_BFF_PROXY_TARGET is set.
 *
 * It forwards exactly `POST /v1/explain` to a loopback BFF and nothing else.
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

export const PROXY_PATH = '/v1/explain' as const;
const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/;
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);
/** Only these request headers are forwarded (so Origin, Cookie, Authorization never are). */
const FORWARDED_HEADERS = ['content-type', 'content-length'] as const;

export type ProxyDecision =
  | { readonly action: 'forward' }
  | { readonly action: 'forbidden'; readonly reason: 'host' | 'origin' }
  | { readonly action: 'not_found' }
  | { readonly action: 'method_not_allowed' };

export interface ProxyRequestInfo {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly host: string | undefined;
  readonly origin: string | string[] | undefined;
  readonly encrypted?: boolean;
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
  if (pathOnly !== PROXY_PATH) return { action: 'not_found' };
  if (req.method !== 'POST') return { action: 'method_not_allowed' };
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

function reply(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

type Middlewares = { use(fn: (req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => void): unknown };

function install(middlewares: Middlewares, target: { host: string; port: number }): void {
  middlewares.use((req, res, next) => {
    if (!isProxiedPrefix(req.url)) return next();
    const d = decideProxyRequest({
      method: req.method,
      url: req.url,
      host: req.headers.host,
      origin: req.headers.origin,
      encrypted: Boolean((req.socket as { encrypted?: boolean }).encrypted),
    });
    if (d.action === 'forbidden') return reply(res, 403, { error: `forbidden_${d.reason}` });
    if (d.action === 'not_found') return reply(res, 404, { error: 'not_found' });
    if (d.action === 'method_not_allowed') return reply(res, 405, { error: 'method' });

    const headers: Record<string, string> = {};
    for (const name of FORWARDED_HEADERS) {
      const v = req.headers[name];
      if (typeof v === 'string') headers[name] = v;
    }
    headers.host = `${target.host.includes(':') ? `[${target.host}]` : target.host}:${target.port}`;
    const upstream = http.request(
      { host: target.host, port: target.port, path: PROXY_PATH, method: 'POST', headers },
      (ures) => {
        const chunks: Buffer[] = [];
        ures.on('data', (c: Buffer) => chunks.push(c));
        ures.on('end', () => {
          const body = Buffer.concat(chunks);
          res.writeHead(ures.statusCode ?? 502, {
            'content-type': String(ures.headers['content-type'] ?? 'application/json'),
            'cache-control': 'no-store',
            'content-length': body.byteLength,
          });
          res.end(body);
        });
        ures.on('error', () => {
          if (!res.headersSent) reply(res, 502, { error: 'bad_gateway' });
          else res.destroy();
        });
      },
    );
    upstream.on('error', () => {
      if (!res.headersSent) reply(res, 502, { error: 'bad_gateway' });
    });
    res.on('close', () => {
      if (!res.writableEnded) upstream.destroy();
    });
    req.pipe(upstream);
  });
}

/** Vite plugin for `vite` dev and `vite preview`. Throws at creation for a non-loopback target. */
export function explainProxyPlugin(rawTarget: string): {
  name: string;
  configureServer(server: { middlewares: Middlewares }): void;
  configurePreviewServer(server: { middlewares: Middlewares }): void;
} {
  const target = parseLoopbackTarget(rawTarget);
  return {
    name: 'pocketcap-mock-bff-proxy',
    configureServer(server) {
      install(server.middlewares, target); // registered before Vite's own middlewares
    },
    configurePreviewServer(server) {
      install(server.middlewares, target);
    },
  };
}
