/**
 * SERVER-ONLY loopback HTTP entry. Not started by anything automatically: a host must call
 * startBffServer(). Binds 127.0.0.1/::1 only (anything else throws), no CORS headers, no
 * cookies, no request/body logging, Host and Origin checked (DNS-rebinding/cross-site guard).
 * Not a public deployment: put nothing in front of it.
 */
import http from 'node:http';
import {
  MAX_EXPLAIN_BODY_BYTES,
  handleExplain,
  type BffEnv,
  type BffFetch,
  type ServiceResult,
} from './explainService.ts';
import { MAX_STT_PCM_BYTES, STT_CONSENT_HEADER, handleStt } from './stt.ts';

export interface BffServerOptions {
  readonly env: BffEnv;
  readonly fetch?: BffFetch;
  readonly host?: '127.0.0.1' | '::1';
  readonly port?: number;
}

const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/;

async function readBody(req: http.IncomingMessage, max: number): Promise<Uint8Array | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    total += (c as Buffer).byteLength;
    if (total > max) return null;
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

function send(res: http.ServerResponse, r: ServiceResult): void {
  const payload = JSON.stringify(r.body);
  res.writeHead(r.status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

export function createBffServer(options: BffServerOptions): http.Server {
  const host = options.host ?? '127.0.0.1';
  if (host !== '127.0.0.1' && host !== '::1') throw new Error('BFF binds loopback only');
  const fetchImpl: BffFetch = options.fetch ?? ((u, i) => fetch(u, i));

  return http.createServer(async (req, res) => {
    const ctl = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) ctl.abort();
    });
    try {
      if (!LOOPBACK_HOST.test(req.headers.host ?? '')) return send(res, { status: 403, body: { error: 'forbidden_host' } });
      if (req.headers.origin !== undefined) return send(res, { status: 403, body: { error: 'forbidden_origin' } });
      if (req.method !== 'POST') return send(res, { status: 405, body: { error: 'method' } });
      const url = req.url ?? '';
      if (url === '/v1/explain') {
        if (!(req.headers['content-type'] ?? '').startsWith('application/json')) {
          return send(res, { status: 415, body: { error: 'content_type' } });
        }
        const body = await readBody(req, MAX_EXPLAIN_BODY_BYTES);
        if (body === null) return send(res, { status: 413, body: { error: 'body_size' } });
        return send(res, await handleExplain(body, { env: options.env, fetch: fetchImpl }, ctl.signal));
      }
      if (url === '/v1/stt') {
        if (req.headers['content-type'] !== 'application/octet-stream') {
          return send(res, { status: 415, body: { error: 'content_type' } });
        }
        const body = await readBody(req, MAX_STT_PCM_BYTES);
        if (body === null) return send(res, { status: 413, body: { error: 'body_size' } });
        const consent = req.headers[STT_CONSENT_HEADER];
        return send(
          res,
          await handleStt(body, typeof consent === 'string' ? consent : undefined, { env: options.env, fetch: fetchImpl }, ctl.signal),
        );
      }
      return send(res, { status: 404, body: { error: 'not_found' } });
    } catch {
      if (!res.headersSent) send(res, { status: 500, body: { error: 'internal' } });
    }
  });
}

export function startBffServer(options: BffServerOptions): Promise<http.Server> {
  const server = createBffServer(options);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 8787, options.host ?? '127.0.0.1', () => resolve(server));
  });
}
