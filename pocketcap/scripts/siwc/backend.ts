/**
 * Same-origin control surface of the local ChatGPT-plan demo mode (server-only).
 * Exact Host (single header) and Origin checks, a non-simple marker header, bounded JSON bodies,
 * fixed route table, never CORS headers, never redirects, never echoes request data.
 */
import type http from 'node:http';
import { trustedMutation } from './boundary.ts';
import type { Responses } from './responses.ts';
import type { SessionManager } from './session.ts';
import type { SignIn } from './signin.ts';

export const SIWC_PREFIX = '/__siwc/';
export const SIWC_MARKER_HEADER = 'x-two-cents-siwc';
const MAX_BODY = 4096;

export interface BackendDeps {
  sessions: SessionManager; responses: Responses; signIn: SignIn;
  /** Exact origin of the served app, e.g. http://127.0.0.1:5173 (known once the server listens). */
  origin: () => string;
  log: (line: string) => void;
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer', 'Content-Length': Buffer.byteLength(payload) });
  res.end(payload);
}

/** Reads at most MAX_BODY bytes (counted while reading, not trusted from headers). */
function readBody(req: http.IncomingMessage): Promise<Buffer | undefined> {
  return new Promise(resolve => {
    const chunks: Buffer[] = []; let size = 0, over = false;
    req.on('data', (c: Buffer) => { if (over) return; size += c.byteLength; if (size > MAX_BODY) { over = true; chunks.length = 0; req.destroy(); resolve(undefined); } else chunks.push(c); });
    req.on('end', () => { if (!over) resolve(Buffer.concat(chunks)); });
    req.on('error', () => resolve(undefined));
  });
}
const single = (v: string | string[] | undefined): string | undefined => typeof v === 'string' ? v : undefined;
const plainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/** Returns true when the request belonged to this surface (and was answered). */
export function createSiwcHandler(deps: BackendDeps) {
  return async (req: http.IncomingMessage, res: http.ServerResponse): Promise<boolean> => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (!path.startsWith(SIWC_PREFIX)) return false;
    const origin = deps.origin();
    const hosts = req.rawHeaders.filter((_, i) => i % 2 === 0 && _.toLowerCase() === 'host');
    const originHeaders = req.rawHeaders.filter((_, i) => i % 2 === 0 && _.toLowerCase() === 'origin');
    const markers = req.rawHeaders.filter((_, i) => i % 2 === 0 && _.toLowerCase() === SIWC_MARKER_HEADER);
    const host = single(req.headers.host), reqOrigin = single(req.headers.origin), marker = single(req.headers[SIWC_MARKER_HEADER]);
    if (req.url !== path || hosts.length !== 1 || originHeaders.length > 1 || markers.length !== 1
      || host !== new URL(origin).host || marker !== '1' || (reqOrigin !== undefined && reqOrigin !== origin)) { send(res, 403, { error: 'forbidden' }); return true; }
    const route = path.slice(SIWC_PREFIX.length);
    if (req.method === 'GET' && route === 'status') {
      send(res, 200, { mode: 'chatgpt-local', status: deps.sessions.capability().status, signInPending: deps.signIn.pending });
      return true;
    }
    if (req.method !== 'POST' || !['signin', 'explain', 'disconnect'].includes(route)) { send(res, 404, { error: 'not_found' }); return true; }
    const declared = single(req.headers['content-length']);
    if (declared !== undefined && (!/^\d+$/.test(declared) || Number(declared) > MAX_BODY)) { send(res, 413, { error: 'too_large' }); return true; }
    const body = await readBody(req);
    if (!body) { if (!res.writableEnded) send(res, 413, { error: 'too_large' }); return true; }
    if (!trustedMutation({ method: req.method, host, origin: reqOrigin, marker, contentType: single(req.headers['content-type']), bytes: body.byteLength }, origin)) {
      send(res, 403, { error: 'forbidden' }); return true;
    }
    let parsed: unknown;
    try { parsed = JSON.parse(body.toString('utf8')); } catch { send(res, 400, { error: 'bad_request' }); return true; }
    if (!plainObject(parsed)) { send(res, 400, { error: 'bad_request' }); return true; }
    const keys = Object.keys(parsed);
    if (route === 'explain') {
      if (keys.length !== 2 || parsed.consent !== true || !('facts' in parsed)) { send(res, 400, { error: 'bad_request' }); return true; }
      const result = await deps.responses.explain(parsed.facts, 'en');
      send(res, 200, result.status === 'completed' ? { status: 'completed', text: result.text } : { status: result.status });
      return true;
    }
    if (keys.length !== 0) { send(res, 400, { error: 'bad_request' }); return true; }
    if (route === 'signin') {
      if (deps.sessions.capability().status === 'ready') { send(res, 200, { status: 'ready' }); return true; }
      if (deps.signIn.pending) { send(res, 200, { status: 'waiting' }); return true; }
      try { void (await deps.signIn.start()).done; send(res, 200, { status: 'link_in_terminal' }); }
      catch { deps.log('Could not start sign-in (is the callback port free? try --preflight).'); send(res, 200, { status: 'unavailable' }); }
      return true;
    }
    send(res, 200, { status: 'disconnected', revocation: await disconnect(deps) });
    return true;
  };
}

/** Drops local access first, then attempts documented revocation; honest about the outcome. */
export async function disconnect(deps: Pick<BackendDeps, 'sessions' | 'responses' | 'signIn' | 'log'>): Promise<'confirmed' | 'unknown'> {
  deps.signIn.cancel(); deps.responses.invalidate();
  const revocation = await deps.sessions.disconnect();
  deps.log(revocation === 'confirmed' ? 'Disconnected. Remote revocation confirmed.'
    : 'Disconnected locally. Remote revocation was NOT confirmed: disconnect the app in ChatGPT Settings to be sure.');
  return revocation;
}
