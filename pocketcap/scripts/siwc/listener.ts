/** Single-use loopback callback listener. Binds 127.0.0.1 only; serves GET /auth/callback only; never echoes input. */
import http from 'node:http';
import { callbackHeaders, callbackMessage, CALLBACK_PATH, safeNames } from './boundary.ts';

export const DEFAULT_CALLBACK_PORT = 1455;
export const LOOPBACK = '127.0.0.1';

/** Harmless reachability check: bind, then release. No network call, no public binding. */
export function preflightBind(port: number): Promise<{ ok: true } | { ok: false; code: string }> {
  return new Promise(resolve => {
    const s = http.createServer();
    s.once('error', (e: NodeJS.ErrnoException) => resolve({ ok: false, code: e.code ?? 'ERROR' }));
    s.listen({ port, host: LOOPBACK, exclusive: true }, () => s.close(() => resolve({ ok: true })));
  });
}

export interface CallbackListener { readonly port: number; close(): void }
const REJECTED = 'Callback ignored (invalid or stale attempt). Return to the local terminal for details.';
const FAILED = 'Sign-in handling failed. Return to the local terminal for details.';
/**
 * `handle` receives the raw request line target; resolving true means the attempt is finished (200, then the listener
 * closes). Resolving false = rejected/stale callback: reply 400 and keep listening until `ttlMs`. A throw replies 500 and closes.
 * `log` receives only method, path label and query parameter NAMES, never values.
 */
export function startCallbackListener(port: number, handle: (method: string, host: string, target: string) => Promise<boolean>,
  ttlMs = 300_000, onClosed: () => void = () => {}, log: (line: string) => void = () => {}): Promise<CallbackListener> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const hosts = req.rawHeaders.filter((_, i) => i % 2 === 0 && _.toLowerCase() === 'host');
      const reply = (status: number, after?: () => void) => {
        res.writeHead(status, { ...callbackHeaders, Connection: 'close' });
        res.end(status === 200 ? callbackMessage : status === 400 ? REJECTED : status === 500 ? FAILED : 'Not found', after);
      };
      const target = req.url ?? '';
      const method = /^[A-Z]{3,10}$/.test(req.method ?? '') ? req.method! : '(odd)';
      let path = '(other)', names: string[] = [];
      try {
        const u = new URL(target, 'http://127.0.0.1');
        if (/^\/[A-Za-z0-9_./-]{0,63}$/.test(u.pathname)) path = u.pathname;
        names = safeNames(u.searchParams.keys());
      } catch { /* unparsable target: logged as (other) */ }
      if (req.method !== 'GET' || hosts.length !== 1 || !target.startsWith(CALLBACK_PATH + '?') || target.length > 8192) {
        log(`Ignored HTTP request: ${method} ${path} -> 404`);
        return reply(404);
      }
      log(`Callback request received: ${method} ${path} params=[${names.join(',')}]`);
      handle('GET', req.headers.host ?? '', target).then(done => {
        if (done) { res.once('close', finish); if (res.destroyed) finish(); reply(200, finish); }
        else { log('Callback rejected -> 400; still waiting for a valid callback.'); reply(400); }
      }, () => { log('Callback handler failed -> 500; sign-in attempt closed.'); reply(500, finish); res.once('close', finish); });
    });
    server.maxHeadersCount = 40;
    server.headersTimeout = 5000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const finish = () => { if (closed) return; closed = true; clearTimeout(timer); server.close(() => onClosed()); server.closeAllConnections?.(); };
    server.once('error', reject);
    server.listen({ port, host: LOOPBACK, exclusive: true }, () => {
      server.off('error', reject);
      timer = setTimeout(finish, ttlMs);
      timer.unref?.();
      resolve({ port, close: finish });
    });
  });
}
