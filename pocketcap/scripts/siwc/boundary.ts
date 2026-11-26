import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Server-only primitives. No listener, outbound transport or credential persistence. */
export class CallbackDenied extends Error { constructor() { super('Authorization denied'); } }
export const CALLBACK_PATH = '/auth/callback';
export function localOrigin(port: number): string {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid local port');
  return `http://127.0.0.1:${port}`;
}
export function trustedMutation(request: {
  method?: string; host?: string; origin?: string; marker?: string;
  contentType?: string; bytes: number;
}, origin: string): boolean {
  const parsed = new URL(origin);
  if (origin !== localOrigin(Number(parsed.port))) return false;
  return request.method === 'POST' && request.host === parsed.host
    && request.origin === origin && request.marker === '1'
    && request.contentType === 'application/json'
    && Number.isInteger(request.bytes) && request.bytes >= 0 && request.bytes <= 4096;
}
const random = () => randomBytes(32).toString('base64url');
export class CallbackAttempt {
  readonly state = random();
  readonly nonce = random();
  readonly verifier = random();
  readonly challenge = createHash('sha256').update(this.verifier).digest('base64url');
  readonly redirectUri: string;
  private consumed = false;
  private readonly expires: number;
  constructor(port: number, readonly issuedClientId?: string, private readonly now = Date.now) {
    this.redirectUri = localOrigin(port) + CALLBACK_PATH;
    this.expires = now() + 300_000;
  }
  cancel(): void { this.consumed = true; }
  /** True once the attempt can no longer be used (consumed, cancelled or expired). */
  get spent(): boolean { return this.consumed || this.now() >= this.expires; }
  consume(method: string, host: string, target: string): { code: string; clientId: string } {
    if (this.consumed || this.now() >= this.expires) throw new Error('Invalid callback');
    if (method !== 'GET' || target.length > 8192 || !target.startsWith(CALLBACK_PATH + '?')) throw new Error('Invalid callback');
    const url = new URL(target, this.redirectUri);
    const expected = new URL(this.redirectUri);
    if (host !== expected.host || url.origin !== expected.origin || url.pathname !== expected.pathname || url.hash) throw new Error('Invalid callback');
    const allowed = new Set(['code', 'state', 'client_id', 'scope', 'error']);
    for (const key of url.searchParams.keys()) {
      if (!allowed.has(key) || url.searchParams.getAll(key).length !== 1) throw new Error('Invalid callback');
    }
    const state = Buffer.from(url.searchParams.get('state') ?? '');
    const expectedState = Buffer.from(this.state);
    if (state.length !== expectedState.length || !timingSafeEqual(state, expectedState)) throw new Error('Invalid callback');
    const code = url.searchParams.get('code');
    const suppliedId = url.searchParams.get('client_id');
    const clientId = suppliedId ?? this.issuedClientId;
    if (url.searchParams.has('error') && !code && !suppliedId) {
      this.consumed = true;
      throw new CallbackDenied();
    }
    if (url.searchParams.has('error') || !code || code.length > 4096
      || !clientId || !/^oaiapp_[A-Za-z0-9_-]{1,200}$/.test(clientId)
      || (this.issuedClientId && clientId !== this.issuedClientId)) throw new Error('Invalid callback');
    this.consumed = true;
    return { code, clientId };
  }
}
export const callbackHeaders = Object.freeze({
  'Content-Type': 'text/plain; charset=utf-8',
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
});
export const callbackMessage = 'Return to the local terminal. This page does not report connection status.';

/** Generation fence: disconnect and every new decision invalidate all pending publications. */
export class GenerationFence {
  private generation = 0;
  invalidate(): void { this.generation++; }
  capture(): () => boolean {
    const generation = this.generation;
    return () => generation === this.generation;
  }
}
