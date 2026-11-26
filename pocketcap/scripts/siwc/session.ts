import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from 'jose';
import { CallbackAttempt, CallbackDenied, CallbackRejection, GenerationFence, validClientId } from './boundary.ts';
import { bounded, json, DeadlineError, HttpStatusError, type Transport } from './transport.ts';
export const AUTH = 'https://auth.openai.com';
export const RESOURCE = 'https://api.openai.com/v1';
const scopes = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
/** Accepted host-ID formats: https://developers.openai.com/siwc/token-sharing-open-source#a-client-vs-an-agent-host */
export const HOST_ID = /^(?:urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|urn:ietf:params:oauth:jwk-thumbprint:[A-Za-z0-9:_-]{16,200}|did:key:[A-Za-z0-9]{8,200})$/;
export function authorizationUrl(a: CallbackAttempt, hostId: string, issuedId = a.issuedClientId): string {
  if (issuedId !== a.issuedClientId) throw new Error('configuration');
  if (!HOST_ID.test(hostId) || (issuedId && !validClientId(issuedId))) throw new Error('configuration');
  const url = new URL(AUTH + '/api/accounts/authorize');
  url.search = new URLSearchParams({ client_id: issuedId ?? 'dynamic_agent_client',
    ...(!issuedId ? { agent_name_hint: 'Two Cents' } : {}), ext_agent_host_id: hostId,
    response_type: 'code', redirect_uri: a.redirectUri, scope: scopes, resource: RESOURCE,
    state: a.state, nonce: a.nonce, code_challenge: a.challenge, code_challenge_method: 'S256' }).toString();
  return url.href;
}
const SAFE_JOSE = /^ERR_[A-Z0-9_]{1,60}$/;
/** Secret-free description of a failure: fixed reasons, status codes, request ids, error codes only. Never e.message of unknown errors. */
export function describeFailure(e: unknown): string {
  if (e instanceof CallbackRejection) return `callback rejected (${e.reason})`;
  if (e instanceof CallbackDenied) return `authorization denied (${e.oauthError})`;
  if (e instanceof DeadlineError) return e.message;
  if (e instanceof HttpStatusError) return `HTTP ${e.status}${e.errorCode ? ` error=${e.errorCode}` : ''}${e.requestId ? ` request-id=${e.requestId}` : ''}`;
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && SAFE_JOSE.test(code)) return `ID token check failed (${code})`;
  const m = e instanceof Error ? e.message : '';
  return /^(token field: [a-z_]{1,24}|identity check failed|transport: [a-zA-Z ]{1,20}|limit)$/.test(m) ? m : 'unexpected error';
}
const tokenProblem = (t: Record<string, unknown>): string | undefined => {
  const printable = /^[\x21-\x7e]{1,16384}$/;
  if (typeof t.token_type !== 'string' || t.token_type.toLowerCase() !== 'bearer') return 'token_type';
  if (typeof t.access_token !== 'string' || !printable.test(t.access_token)) return 'access_token';
  if (typeof t.id_token !== 'string') return 'id_token';
  if (typeof t.expires_in !== 'number' || !Number.isFinite(t.expires_in) || t.expires_in <= 0 || t.expires_in > 86400) return 'expires_in';
  if (typeof t.scope !== 'string') return 'scope';
  if (t.refresh_token !== undefined && (typeof t.refresh_token !== 'string' || !printable.test(t.refresh_token))) return 'refresh_token';
  return undefined;
};
export type Capability = { status: 'disconnected' | 'ready' | 'denied' | 'invalid' | 'scope_required'; model?: string };
export class SessionManager {
  private fence = new GenerationFence();
  private session?: { access: string; refresh?: string; clientId: string; expires: number };
  private status: Capability['status'] = 'disconnected';
  /** Safe reason of the last rejected (not consumed) callback, for the sign-in log. */
  lastRejection: string | undefined;
  constructor(private readonly fetcher: Transport, private readonly now = Date.now, private readonly log: (line: string) => void = () => {}) {}
  capability(): Capability { this.expire(); return { status: this.status }; }
  private expire() { if (this.session && this.now() >= this.session.expires) this.clear(); }
  private clear() { this.fence.invalidate(); this.session = undefined; this.status = 'disconnected'; }
  async connect(a: CallbackAttempt, method: string, host: string, target: string): Promise<Capability> {
    const current = this.fence.capture();
    let matched = false;
    let stage = 'callback validation';
    this.lastRejection = undefined;
    try {
      const { code, clientId } = a.consume(method, host, target); matched = true;
      this.log(`Callback validated (state ok, client_id=${a.issuedClientId ? 'reused' : 'new'}).${a.ignoredParams.length ? ` Ignored extra params=[${a.ignoredParams.join(',')}].` : ''}`);
      stage = 'token exchange';
      this.log('Exchanging authorization code (timeout 15000 ms)...');
      const token = await bounded(async signal => await json(await this.fetcher(AUTH + '/api/accounts/oauth/token', {
        method: 'POST', redirect: 'error', signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code,
          code_verifier: a.verifier, redirect_uri: a.redirectUri, resource: RESOURCE }),
      })), 15_000) as Record<string, unknown>;
      if (!current()) return this.capability();
      const problem = tokenProblem(token);
      if (problem) throw new Error(`token field: ${problem}`);
      const expiresIn = token.expires_in as number, scope = token.scope as string;
      this.log(`Token exchange ok (expires_in=${Math.round(expiresIn)}s, refresh=${token.refresh_token !== undefined ? 'yes' : 'no'}).`);
      const expires = this.now() + expiresIn * 1000;
      stage = 'ID token verification';
      this.log('Fetching JWKS and verifying ID token (timeout 15000 ms)...');
      const keys = await bounded(async signal => await json(await this.fetcher(AUTH + '/.well-known/jwks.json', { redirect: 'error', signal, headers: { Accept: 'application/json' } })), 15_000) as JSONWebKeySet;
      const { payload } = await jwtVerify(token.id_token as string, createLocalJWKSet(keys), { algorithms: ['RS256'], issuer: AUTH,
        audience: clientId, requiredClaims: ['exp', 'sub', 'nonce'], currentDate: new Date(this.now()), clockTolerance: 30 });
      if (payload.nonce !== a.nonce || typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 256) throw new Error('identity check failed');
      this.log('ID token verified.');
      if (!current()) return this.capability();
      stage = 'scope check';
      const granted = scope.split(' ');
      if (!['resource.invoke', 'chatgpt.tokens.use.direct'].every(s => granted.includes(s))) {
        this.log(`Granted scopes: [${granted.filter(g => /^[A-Za-z0-9_.:-]{1,64}$/.test(g)).slice(0, 12).join(' ')}]; plan scopes missing.`);
        this.clear(); this.status = 'scope_required'; return this.capability();
      }
      this.log('Granted scopes ok.');
      this.session = { access: token.access_token as string, refresh: token.refresh_token as string | undefined, clientId, expires };
      this.status = 'ready'; this.fence.invalidate();
      return this.capability();
    } catch (e) {
      if (e instanceof CallbackRejection) this.lastRejection = e.reason;
      this.log(`Sign-in failed at stage "${stage}": ${describeFailure(e)}.`);
      if (current() && (matched || e instanceof CallbackDenied)) { this.clear(); this.status = e instanceof CallbackDenied ? 'denied' : 'invalid'; }
      return { status: current() ? 'invalid' : this.status };
    }
  }
  /** Server-only lease, never serialize. Fence includes expiry and disconnect. */
  lease() {
    this.expire();
    if (!this.session) return undefined;
    const access = this.session.access, fence = this.fence.capture();
    return { access, current: () => { this.expire(); return fence(); } };
  }
  /** Noncredential issued client ID of the live session (safe to persist), if connected. */
  registeredClientId(): string | undefined { this.expire(); return this.session?.clientId; }
  /**
   * Drops local access first, then attempts documented revocation: the endpoint comes from
   * https://auth.openai.com/.well-known/openid-configuration (`revocation_endpoint`), never a guess.
   * Form POST: token, token_type_hint=refresh_token, client_id. An empty HTTP 200 is success.
   * No retry/backoff is attempted: anything else is reported as 'unknown' (unconfirmed).
   */
  async disconnect(): Promise<'confirmed' | 'unknown'> {
    const old = this.session; this.clear();
    if (!old?.refresh) return 'unknown';
    try { return await bounded(async signal => {
      const config = await json(await this.fetcher(AUTH + '/.well-known/openid-configuration', { redirect: 'error', signal })) as { issuer?: unknown; revocation_endpoint?: unknown };
      if (config.issuer !== AUTH || typeof config.revocation_endpoint !== 'string') return 'unknown' as const;
      const endpoint = new URL(config.revocation_endpoint);
      if (endpoint.origin !== AUTH || endpoint.username || endpoint.password || endpoint.hash) return 'unknown' as const;
      const r = await this.fetcher(endpoint.href, { method: 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: old.refresh!, token_type_hint: 'refresh_token', client_id: old.clientId }) });
      return r.status === 200 && !r.redirected ? 'confirmed' as const : 'unknown' as const;
    }); } catch { return 'unknown'; }
  }
}
