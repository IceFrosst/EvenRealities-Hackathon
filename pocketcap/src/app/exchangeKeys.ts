/**
 * Exchange/card credentials: provider ids, strict formats, PEM handling and the masked display. Dependency-free (no
 * network, no crypto calls) so persistence, the connector and the UI can all share it, like byokKeys.ts. A credential
 * is only ever stored inside the ENCRYPTED app document (src/app/persistence.ts) and shown masked.
 */
export type ExchangeRegion = 'eu' | 'global';

export type ExchangeProvider = 'bitpanda' | 'coinbase' | 'bybit';
export const EXCHANGE_PROVIDERS: readonly ExchangeProvider[] = ['bitpanda', 'coinbase', 'bybit'];

export type ExchangeCredential =
  | { readonly provider: 'bitpanda'; readonly apiKey: string }
  | { readonly provider: 'coinbase'; readonly keyName: string; readonly privateKeyPem: string }
  | { readonly provider: 'bybit'; readonly apiKey: string; readonly apiSecret: string; readonly region: ExchangeRegion };

export const BITPANDA_KEY_RE = /^[A-Za-z0-9._~+/=-]{8,512}$/; // = the Worker's x-api-key rule
export const COINBASE_KEY_NAME_RE = /^[A-Za-z0-9/_-]{1,256}$/; // = the Worker's JWT kid rule
export const BYBIT_KEY_RE = /^[A-Za-z0-9]{4,64}$/;
export const BYBIT_SECRET_RE = /^[\x21-\x7e]{8,128}$/;
export const BYBIT_RECV_WINDOW = '5000';
/** The JWT lives for one minute (the Worker accepts up to 120 s). */
export const COINBASE_JWT_LIFETIME_S = 60;

export const PROVIDER_NAME: Readonly<Record<ExchangeProvider, string>> = {
  bitpanda: 'Bitpanda Card',
  coinbase: 'Coinbase',
  bybit: 'Bybit Card',
};
/** Short name for the header pill ("Live · Bitpanda"). */
export const PROVIDER_SHORT: Readonly<Record<ExchangeProvider, string>> = { bitpanda: 'Bitpanda', coinbase: 'Coinbase', bybit: 'Bybit' };

// ------------------------------------------------------------------ DER / PEM (pure)

const OID_EC_PUBLIC_KEY = [0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01];
const OID_P256 = [0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07];

function derLength(n: number): number[] {
  if (n < 0x80) return [n];
  if (n < 0x100) return [0x81, n];
  return [0x82, n >> 8, n & 0xff];
}
const der = (tag: number, body: readonly number[]): number[] => [tag, ...derLength(body.length), ...body];

interface Tlv { readonly tag: number; readonly body: Uint8Array }

/** Reads consecutive TLVs (definite lengths up to 64 KiB). Null when the bytes are not well-formed DER. */
function readTlvs(bytes: Uint8Array): Tlv[] | null {
  const out: Tlv[] = [];
  let i = 0;
  while (i < bytes.length) {
    const tag = bytes[i++]!;
    if (i >= bytes.length) return null;
    let len = bytes[i++]!;
    if (len & 0x80) {
      const n = len & 0x7f;
      if (n < 1 || n > 2 || i + n > bytes.length) return null;
      len = 0;
      for (let k = 0; k < n; k += 1) len = (len << 8) | bytes[i++]!;
    }
    if (i + len > bytes.length) return null;
    out.push({ tag, body: bytes.subarray(i, i + len) });
    i += len;
  }
  return out;
}

const PEM_RE = /^-----BEGIN ([A-Z ]+)-----([A-Za-z0-9+/=\s]+)-----END \1-----$/;

function fromBase64(text: string): Uint8Array | null {
  try {
    const s = atob(text);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Tidies a pasted PEM: a JSON-escaped one (`\n` as two characters, as in the CDP key file) and stray spaces/CRs. */
export function normalizePem(raw: string): string {
  const unescaped = raw.replace(/\\r/g, '').replace(/\\n/g, '\n').replace(/\r/g, '').trim();
  const m = /^(-----BEGIN [A-Z ]+-----)([\s\S]*?)(-----END [A-Z ]+-----)$/.exec(unescaped);
  if (!m) return unescaped;
  return `${m[1]}\n${m[2]!.replace(/\s+/g, '')}\n${m[3]}`;
}

/**
 * PEM text -> PKCS#8 DER bytes for an EC P-256 private key, or null.
 * Accepts "EC PRIVATE KEY" (SEC1, what Coinbase CDP gives) and "PRIVATE KEY" (PKCS#8). A SEC1 key is wrapped in a
 * PKCS#8 PrivateKeyInfo with the id-ecPublicKey / prime256v1 algorithm; a SEC1 key that names another curve is refused.
 */
export function pemToPkcs8(pem: string): Uint8Array | null {
  const m = PEM_RE.exec(normalizePem(pem));
  if (!m) return null;
  const label = m[1]!;
  const raw = fromBase64(m[2]!.replace(/\s+/g, ''));
  if (!raw || raw.length < 16 || raw.length > 2048) return null;
  const top = readTlvs(raw);
  if (!top || top.length !== 1 || top[0]!.tag !== 0x30) return null;
  if (label === 'PRIVATE KEY') {
    // Shape check only (SEQUENCE { INTEGER, SEQUENCE, OCTET STRING }); WebCrypto verifies the curve on import.
    const parts = readTlvs(top[0]!.body);
    return parts && parts.length >= 3 && parts[0]!.tag === 0x02 && parts[1]!.tag === 0x30 && parts[2]!.tag === 0x04 ? raw : null;
  }
  if (label !== 'EC PRIVATE KEY') return null;
  const parts = readTlvs(top[0]!.body);
  if (!parts || parts.length < 2 || parts[0]!.tag !== 0x02 || parts[1]!.tag !== 0x04) return null;
  if (parts[0]!.body.length !== 1 || parts[0]!.body[0] !== 1 || parts[1]!.body.length !== 32) return null;
  const inner: number[] = [];
  for (const p of parts) {
    if (p.tag === 0xa0) {
      // Curve parameters: only P-256 is acceptable.
      const oid = readTlvs(p.body);
      const same = oid && oid.length === 1 && oid[0]!.tag === 0x06 && oid[0]!.body.length === OID_P256.length - 2 && OID_P256.slice(2).every((b, k) => oid[0]!.body[k] === b);
      if (!same) return null;
      continue; // dropped: the PKCS#8 algorithm identifier carries the curve
    }
    if (p.tag !== 0x02 && p.tag !== 0x04 && p.tag !== 0xa1) return null;
    inner.push(...der(p.tag, Array.from(p.body)));
  }
  const ecPrivateKey = der(0x30, inner);
  const algorithm = der(0x30, [...OID_EC_PUBLIC_KEY, ...OID_P256]);
  return Uint8Array.from(der(0x30, [...der(0x02, [0]), ...algorithm, ...der(0x04, ecPrivateKey)]));
}

// ------------------------------------------------------------------ stored form

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Validates a stored or typed credential; returns a clean copy or null. The private key is kept as a normalised PEM. */
export function parseExchangeCredential(v: unknown): ExchangeCredential | null {
  if (!isObj(v)) return null;
  if (v.provider === 'bitpanda') {
    return typeof v.apiKey === 'string' && BITPANDA_KEY_RE.test(v.apiKey) ? { provider: 'bitpanda', apiKey: v.apiKey } : null;
  }
  if (v.provider === 'coinbase') {
    if (typeof v.keyName !== 'string' || !COINBASE_KEY_NAME_RE.test(v.keyName) || typeof v.privateKeyPem !== 'string') return null;
    const pem = normalizePem(v.privateKeyPem);
    return pemToPkcs8(pem) ? { provider: 'coinbase', keyName: v.keyName, privateKeyPem: pem } : null;
  }
  if (v.provider === 'bybit') {
    if (typeof v.apiKey !== 'string' || !BYBIT_KEY_RE.test(v.apiKey) || typeof v.apiSecret !== 'string' || !BYBIT_SECRET_RE.test(v.apiSecret)) return null;
    if (v.region !== 'eu' && v.region !== 'global') return null;
    return { provider: 'bybit', apiKey: v.apiKey, apiSecret: v.apiSecret, region: v.region };
  }
  return null;
}

/** The only form in which a saved credential is ever shown. */
export function maskCredential(cred: ExchangeCredential): string {
  const tail = (s: string): string => `…${s.slice(-4)}`;
  if (cred.provider === 'coinbase') return `Key ${tail(cred.keyName)}`;
  return `Key ${tail(cred.apiKey)}`;
}
