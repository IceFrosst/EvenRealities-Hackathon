import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from 'jose';
import { CallbackAttempt, CallbackDenied, GenerationFence } from './boundary.ts';
import { bounded, json, type Transport } from './transport.ts';
export const AUTH = 'https://auth.openai.com';
export const RESOURCE = 'https://api.openai.com/v1';
const scopes = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
/** Accepted host-ID formats: https://developers.openai.com/siwc/token-sharing-open-source#a-client-vs-an-agent-host */
export const HOST_ID = /^(?:urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|urn:ietf:params:oauth:jwk-thumbprint:[A-Za-z0-9:_-]{16,200}|did:key:[A-Za-z0-9]{8,200})$/;
export function authorizationUrl(a: CallbackAttempt, hostId: string, issuedId = a.issuedClientId): string {
  if (issuedId !== a.issuedClientId) throw new Error('configuration');
  if (!HOST_ID.test(hostId) || (issuedId && !/^oaiapp_[A-Za-z0-9_-]{1,200}$/.test(issuedId))) throw new Error('configuration');
  const url = new URL(AUTH + '/api/accounts/authorize');
  url.search = new URLSearchParams({ client_id: issuedId ?? 'dynamic_agent_client',
    ...(!issuedId ? { agent_name_hint: 'Two Cents' } : {}), ext_agent_host_id: hostId,
    response_type: 'code', redirect_uri: a.redirectUri, scope: scopes, resource: RESOURCE,
    state: a.state, nonce: a.nonce, code_challenge: a.challenge, code_challenge_method: 'S256' }).toString();
  return url.href;
}
export type Capability = { status: 'disconnected' | 'ready' | 'denied' | 'invalid' | 'scope_required'; model?: string };
export class SessionManager {
  private fence = new GenerationFence();
  private session?: { access: string; refresh?: string; clientId: string; expires: number };
  private status: Capability['status'] = 'disconnected';
  constructor(private readonly fetcher: Transport, private readonly now = Date.now) {}
  capability(): Capability { this.expire(); return { status: this.status }; }
  private expire() { if (this.session && this.now() >= this.session.expires) this.clear(); }
  private clear() { this.fence.invalidate(); this.session = undefined; this.status = 'disconnected'; }
  async connect(a: CallbackAttempt, method: string, host: string, target: string): Promise<Capability> {
    const current = this.fence.capture();
    let matched = false;
    try {
      const { code, clientId } = a.consume(method, host, target); matched = true;
      const token = await bounded(async signal => await json(await this.fetcher(AUTH + '/api/accounts/oauth/token', {
        method: 'POST', redirect: 'error', signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code,
          code_verifier: a.verifier, redirect_uri: a.redirectUri, resource: RESOURCE }),
      }))) as Record<string, unknown>;
      if (!current()) return this.capability();
      if (token.token_type !== 'Bearer' || typeof token.access_token !== 'string' || !/^[\x21-\x7e]{1,16384}$/.test(token.access_token)
        || typeof token.id_token !== 'string' || typeof token.expires_in !== 'number' || !Number.isFinite(token.expires_in)
        || token.expires_in <= 0 || token.expires_in > 86400 || typeof token.scope !== 'string'
        || (token.refresh_token !== undefined && (typeof token.refresh_token !== 'string' || !/^[\x21-\x7e]{1,16384}$/.test(token.refresh_token)))) throw new Error('token');
      const expires = this.now() + token.expires_in * 1000;
      const keys = await bounded(async signal => await json(await this.fetcher(AUTH + '/.well-known/jwks.json', { redirect: 'error', signal }))) as JSONWebKeySet;
      const { payload } = await jwtVerify(token.id_token, createLocalJWKSet(keys), { algorithms: ['RS256'], issuer: AUTH,
        audience: clientId, requiredClaims: ['exp', 'sub', 'nonce'], currentDate: new Date(this.now()) });
      if (payload.nonce !== a.nonce || typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 256) throw new Error('identity');
      if (!current()) return this.capability();
      const granted = token.scope.split(' ');
      if (!['resource.invoke', 'chatgpt.tokens.use.direct'].every(s => granted.includes(s))) { this.clear(); this.status = 'scope_required'; return this.capability(); }
      this.session = { access: token.access_token, refresh: token.refresh_token as string | undefined, clientId, expires };
      this.status = 'ready'; this.fence.invalidate();
      return this.capability();
    } catch (e) {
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
