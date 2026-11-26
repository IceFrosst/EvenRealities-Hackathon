import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Server-only primitives. No listener, outbound transport or credential persistence. */
export type RejectionReason = 'expired' | 'bad_method_or_path' | 'bad_host' | 'duplicate_param' | 'state_mismatch'
  | 'missing_code' | 'bad_client_id' | 'client_id_mismatch';
/** A callback that is not usable (stale tab, wrong shape...). Carries only a fixed, safe reason. */
export class CallbackRejection extends Error {
  constructor(readonly reason: RejectionReason) { super(`Invalid callback (${reason})`); }
}
/** OAuth error redirect. `oauthError` is sanitised to a short machine code, never free text. */
export class CallbackDenied extends Error {
  constructor(readonly oauthError = 'access_denied') { super('Authorization denied'); }
}
/** Issued client IDs are "typically" oaiapp_...; only the dynamic placeholder is forbidden. */
export const validClientId = (v: unknown): v is string =>
  typeof v === 'string' && v !== 'dynamic_agent_client' && /^[A-Za-z0-9._-]{4,200}$/.test(v);
const SAFE_CODE = /^[A-Za-z0-9_.:-]{1,64}$/;
/** Query parameter NAMES only (values never), restricted to a safe charset and bounded. */
export const safeNames = (names: Iterable<string>): string[] =>
  [...new Set(names)].slice(0, 20).map(n => (/^[A-Za-z0-9_.-]{1,40}$/.test(n) ? n : '(odd)'));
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
  /** Names (never values) of query parameters we do not use, from the last accepted callback. */
  ignoredParams: string[] = [];
  constructor(port: number, readonly issuedClientId?: string, private readonly now = Date.now, ttlMs = 300_000) {
    this.redirectUri = localOrigin(port) + CALLBACK_PATH;
    this.expires = now() + ttlMs;
  }
  cancel(): void { this.consumed = true; }
  /** True once the attempt can no longer be used (consumed, cancelled or expired). */
  get spent(): boolean { return this.consumed || this.now() >= this.expires; }
  consume(method: string, host: string, target: string): { code: string; clientId: string } {
    if (this.consumed || this.now() >= this.expires) throw new CallbackRejection('expired');
    if (method !== 'GET' || target.length > 8192 || !target.startsWith(CALLBACK_PATH + '?')) throw new CallbackRejection('bad_method_or_path');
    const url = new URL(target, this.redirectUri);
    const expected = new URL(this.redirectUri);
    if (url.origin !== expected.origin || url.pathname !== expected.pathname || url.hash) throw new CallbackRejection('bad_method_or_path');
    if (host !== expected.host) throw new CallbackRejection('bad_host');
    const used = ['code', 'state', 'client_id', 'scope', 'error'];
    for (const key of used) if (url.searchParams.getAll(key).length > 1) throw new CallbackRejection('duplicate_param');
    const state = Buffer.from(url.searchParams.get('state') ?? '');
    const expectedState = Buffer.from(this.state);
    if (state.length !== expectedState.length || !timingSafeEqual(state, expectedState)) throw new CallbackRejection('state_mismatch');
    if (url.searchParams.has('error')) {
      this.consumed = true;
      const e = url.searchParams.get('error') ?? '';
      throw new CallbackDenied(SAFE_CODE.test(e) ? e : 'access_denied');
    }
    const code = url.searchParams.get('code');
    if (!code || code.length > 4096) throw new CallbackRejection('missing_code');
    const clientId = url.searchParams.get('client_id') ?? this.issuedClientId;
    if (!validClientId(clientId)) throw new CallbackRejection('bad_client_id');
    if (this.issuedClientId && clientId !== this.issuedClientId) throw new CallbackRejection('client_id_mismatch');
    this.ignoredParams = safeNames([...url.searchParams.keys()].filter(k => !used.includes(k)));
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
