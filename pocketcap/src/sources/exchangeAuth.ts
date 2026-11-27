/**
 * Phone-side request signing for the read-only exchange/card connectors (Bitpanda, Coinbase, Bybit).
 *
 * The Two Cents Worker never sees a Coinbase or Bybit secret: THIS module signs on the phone and the Worker only
 * forwards the headers. Both sides build the exact request from the same module (backend/src/shared/connectors.mjs),
 * so what is signed here is byte-for-byte what the Worker sends upstream.
 *
 *  - Bitpanda: the API key is the header `x-api-key` (the Worker passes it through).
 *  - Coinbase: a CDP API key name (kid) and an EC P-256 private key (PEM). The key is imported with WebCrypto as a
 *    NON-EXTRACTABLE ECDSA key; a fresh ES256 JWT (exactly the claims the Worker accepts) is signed per request.
 *  - Bybit: API key + secret + region. HMAC-SHA256 (hex) over `bybitSignPayload`, fresh per request.
 *
 * Nothing here stores, logs or returns a secret. Callers keep credentials only in memory and in the encrypted
 * document (src/app/persistence.ts).
 */
import { bybitSignPayload, coinbaseJwtUri } from '../../../backend/src/shared/connectors.mjs';
import type { CanonicalRequest } from '../../../backend/src/shared/connectors.mjs';
import {
  BITPANDA_KEY_RE, BYBIT_KEY_RE, BYBIT_RECV_WINDOW, BYBIT_SECRET_RE, COINBASE_JWT_LIFETIME_S, COINBASE_KEY_NAME_RE, pemToPkcs8,
  type ExchangeCredential,
} from '../app/exchangeKeys.ts';

export {
  BYBIT_RECV_WINDOW, COINBASE_JWT_LIFETIME_S, EXCHANGE_PROVIDERS, PROVIDER_NAME, PROVIDER_SHORT, maskCredential, normalizePem, parseExchangeCredential, pemToPkcs8,
} from '../app/exchangeKeys.ts';
export type { ExchangeCredential, ExchangeProvider } from '../app/exchangeKeys.ts';

// ------------------------------------------------------------------ encoding helpers

const textBytes = (s: string): Uint8Array => new TextEncoder().encode(s);

export function base64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const b64urlJson = (v: unknown): string => base64Url(textBytes(JSON.stringify(v)));
const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

// ------------------------------------------------------------------ crypto

export interface AuthCrypto {
  getRandomValues<T extends ArrayBufferView>(array: T): T;
  readonly subtle: Pick<SubtleCrypto, 'importKey' | 'sign'>;
}

/**
 * Imports a pasted EC P-256 private key (SEC1 or PKCS#8 PEM) as a NON-EXTRACTABLE ECDSA signing key.
 * Null when the text is not such a key; never throws.
 */
export async function importCoinbaseKey(pem: string, crypto: AuthCrypto = globalThis.crypto): Promise<CryptoKey | null> {
  const pkcs8 = pemToPkcs8(pem);
  if (!pkcs8) return null;
  try {
    return await crypto.subtle.importKey('pkcs8', pkcs8 as BufferSource, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  } catch {
    return null;
  }
}

/** Authorization header value for a Coinbase request: a fresh ES256 JWT with exactly the claims the Worker validates. */
export async function signCoinbaseJwt(
  key: CryptoKey,
  keyName: string,
  req: CanonicalRequest,
  nowMs: number,
  crypto: AuthCrypto = globalThis.crypto,
): Promise<string> {
  const nbf = Math.floor(nowMs / 1000);
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
  const header = { alg: 'ES256', kid: keyName, nonce, typ: 'JWT' };
  const payload = { iss: 'cdp', sub: keyName, nbf, exp: nbf + COINBASE_JWT_LIFETIME_S, uri: coinbaseJwtUri(req) };
  const signingInput = `${b64urlJson(header)}.${b64urlJson(payload)}`;
  // WebCrypto ECDSA already returns the raw r||s (IEEE P1363) form that JWS ES256 requires.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, textBytes(signingInput) as BufferSource));
  return `Bearer ${signingInput}.${base64Url(sig)}`;
}

/** Bybit V5 signature: lowercase hex HMAC-SHA256 over `bybitSignPayload`. */
export async function signBybit(
  secret: string,
  req: CanonicalRequest,
  timestamp: string,
  apiKey: string,
  recvWindow: string = BYBIT_RECV_WINDOW,
  crypto: Pick<AuthCrypto, 'subtle'> = globalThis.crypto,
): Promise<string> {
  const key = await crypto.subtle.importKey('raw', textBytes(secret) as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, textBytes(bybitSignPayload(req, timestamp, apiKey, recvWindow)) as BufferSource);
  return hex(new Uint8Array(mac));
}

// ------------------------------------------------------------------ signer

export interface RequestSigner {
  /** Headers for THE request `req` (from canonicalRequest), signed now. Fresh on every call. */
  sign(req: CanonicalRequest): Promise<Record<string, string>>;
}

/** A signer for a credential. Coinbase imports its key once here (non-extractable). Null when the key cannot be used. */
export async function createSigner(
  cred: ExchangeCredential,
  env: { readonly now?: () => number; readonly crypto?: AuthCrypto } = {},
): Promise<RequestSigner | null> {
  const now = env.now ?? (() => Date.now());
  const crypto = env.crypto ?? globalThis.crypto;
  if (cred.provider === 'bitpanda') {
    if (!BITPANDA_KEY_RE.test(cred.apiKey)) return null;
    return { sign: async () => ({ 'x-api-key': cred.apiKey }) };
  }
  if (cred.provider === 'coinbase') {
    if (!COINBASE_KEY_NAME_RE.test(cred.keyName)) return null;
    const key = await importCoinbaseKey(cred.privateKeyPem, crypto);
    if (!key) return null;
    return { sign: async (req) => ({ authorization: await signCoinbaseJwt(key, cred.keyName, req, now(), crypto) }) };
  }
  if (!BYBIT_KEY_RE.test(cred.apiKey) || !BYBIT_SECRET_RE.test(cred.apiSecret)) return null;
  return {
    sign: async (req) => {
      const timestamp = String(now());
      return {
        'x-bapi-api-key': cred.apiKey,
        'x-bapi-sign': await signBybit(cred.apiSecret, req, timestamp, cred.apiKey, BYBIT_RECV_WINDOW, crypto),
        'x-bapi-timestamp': timestamp,
        'x-bapi-recv-window': BYBIT_RECV_WINDOW,
      };
    },
  };
}

