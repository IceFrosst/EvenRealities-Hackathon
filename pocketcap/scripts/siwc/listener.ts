/** Single-use loopback callback listener. Binds 127.0.0.1 only; serves GET /auth/callback only; never echoes input. */
import http from 'node:http';
import { callbackHeaders, callbackMessage, CALLBACK_PATH } from './boundary.ts';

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
/**
 * `handle` receives the raw request line target; resolving true means the attempt is finished
 * (the listener then closes). An invalid callback (resolves false) leaves it open until `ttlMs`.
 */
export function startCallbackListener(port: number, handle: (method: string, host: string, target: string) => Promise<boolean>,
  ttlMs = 300_000, onClosed: () => void = () => {}): Promise<CallbackListener> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const hosts = req.rawHeaders.filter((_, i) => i % 2 === 0 && _.toLowerCase() === 'host');
      const reply = (status: number, after?: () => void) => { res.writeHead(status, { ...callbackHeaders, Connection: 'close' }); res.end(status === 200 ? callbackMessage : 'Not found', after); };
      const target = req.url ?? '';
      if (req.method !== 'GET' || hosts.length !== 1 || !target.startsWith(CALLBACK_PATH + '?') || target.length > 8192) return reply(404);
      handle('GET', req.headers.host ?? '', target).then(done => reply(200, done ? finish : undefined), () => reply(404));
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
