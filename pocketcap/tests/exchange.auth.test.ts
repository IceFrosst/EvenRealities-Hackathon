/**
 * Phone-side signing for the exchange/card connectors: PEM import (SEC1 and PKCS#8, non-extractable), the Coinbase ES256
 * JWT checked by the Worker's OWN validator (coinbaseJwtKeyId from the shared module), the Bybit HMAC-SHA256 signature,
 * the Bitpanda header, and the credential format/mask rules. Keys are generated here (nothing literal), no network.
 */
import { createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, verify as nodeVerify, webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bybitSignPayload, canonicalRequest, checkSignedHeaders, coinbaseJwtKeyId, coinbaseJwtUri } from '../../backend/src/shared/connectors.mjs';
import type { CanonicalRequest } from '../../backend/src/shared/connectors.mjs';
import {
  createSigner, importCoinbaseKey, maskCredential, normalizePem, parseExchangeCredential, pemToPkcs8, signBybit, signCoinbaseJwt, type AuthCrypto,
} from '../src/sources/exchangeAuth.ts';

const CRYPTO = webcrypto as unknown as AuthCrypto;
const NOW = Date.parse('2026-11-24T18:00:00Z');
const KID = 'organizations/11111111-2222-3333-4444-555555555555/apiKeys/66666666-7777-8888-9999-000000000000';
const p256 = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const sec1 = p256.privateKey.export({ type: 'sec1', format: 'pem' }) as string;
const pkcs8 = p256.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const p384 = generateKeyPairSync('ec', { namedCurve: 'secp384r1' });
const join = (...p: string[]): string => p.join('');
const b64u = (s: string): Buffer => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const decode = (jwt: string): { h: Record<string, unknown>; p: Record<string, unknown>; signed: string; sig: Buffer } => {
  const [h, p, s] = jwt.replace(/^Bearer /, '').split('.') as [string, string, string];
  return { h: JSON.parse(b64u(h).toString()), p: JSON.parse(b64u(p).toString()), signed: `${h}.${p}`, sig: b64u(s) };
};

describe('Coinbase private key import', () => {
  it('imports a SEC1 "EC PRIVATE KEY" PEM (what Coinbase CDP gives) as a non-extractable ECDSA P-256 signing key', async () => {
    expect(sec1).toContain('BEGIN EC PRIVATE KEY');
    const key = await importCoinbaseKey(sec1, CRYPTO);
    expect(key).not.toBeNull();
    expect(key!.extractable).toBe(false);
    expect(key!.type).toBe('private');
    expect(key!.algorithm).toMatchObject({ name: 'ECDSA', namedCurve: 'P-256' });
    expect(key!.usages).toEqual(['sign']);
    await expect(webcrypto.subtle.exportKey('pkcs8', key!)).rejects.toThrow();
  });
  it('imports a PKCS#8 "PRIVATE KEY" PEM the same way', async () => {
    expect(pkcs8).toContain('BEGIN PRIVATE KEY');
    const key = await importCoinbaseKey(pkcs8, CRYPTO);
    expect(key!.extractable).toBe(false);
    expect(key!.algorithm).toMatchObject({ namedCurve: 'P-256' });
  });
  it('the SEC1 and the PKCS#8 form are the same key: both sign what the public key verifies', async () => {
    const data = new TextEncoder().encode('same key');
    for (const pem of [sec1, pkcs8]) {
      const key = (await importCoinbaseKey(pem, CRYPTO))!;
      const sig = Buffer.from(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, data));
      expect(sig.length).toBe(64); // raw r||s, as JWS ES256 needs
      expect(nodeVerify('sha256', data, { key: createPublicKey(p256.privateKey), dsaEncoding: 'ieee-p1363' }, sig)).toBe(true);
    }
  });
  it('the wrapped SEC1 is a plain PKCS#8 structure (pure function, deterministic)', () => {
    const der = pemToPkcs8(sec1)!;
    expect(der[0]).toBe(0x30);
    expect(Buffer.from(der).includes(Buffer.from([0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07]))).toBe(true); // prime256v1
    expect(Buffer.from(pemToPkcs8(sec1)!).equals(Buffer.from(der))).toBe(true);
    // Node accepts the DER we built.
    expect(() => createPrivateKey({ key: Buffer.from(der), format: 'der', type: 'pkcs8' })).not.toThrow();
  });
  it('accepts a JSON-escaped PEM (backslash-n, as pasted from the CDP key file) and stray spaces', async () => {
    const escaped = sec1.trim().replace(/\n/g, '\\n');
    expect(normalizePem(escaped)).toBe(normalizePem(sec1));
    expect(await importCoinbaseKey(`  ${escaped}  `, CRYPTO)).not.toBeNull();
    expect(await importCoinbaseKey(sec1.replace(/\n/g, '\r\n'), CRYPTO)).not.toBeNull();
  });
  it('refuses another curve, public keys, garbage and truncated keys (null, never a throw)', async () => {
    const other = p384.privateKey.export({ type: 'sec1', format: 'pem' }) as string;
    const otherP8 = p384.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    const pub = p256.publicKey.export({ type: 'spki', format: 'pem' }) as string;
    for (const bad of [other, otherP8, pub, '', 'not a pem', 'BEGIN EC PRIVATE KEY', sec1.slice(0, 60), sec1.replace('\n', '\n!!!!')]) {
      expect(await importCoinbaseKey(bad, CRYPTO), JSON.stringify(bad)).toBeNull();
    }
    expect(pemToPkcs8(other)).toBeNull();
  });
});

describe('Coinbase JWT: exactly what the Worker validates', () => {
  const req = canonicalRequest('coinbase', 'balances', { query: { limit: 100 } });
  const verifyReq = canonicalRequest('coinbase', 'verify');

  it('the Worker\'s own coinbaseJwtKeyId accepts the phone-produced JWT and returns the key name', async () => {
    const key = (await importCoinbaseKey(sec1, CRYPTO))!;
    for (const r of [req, verifyReq, canonicalRequest('coinbase', 'transactions', { query: { accountId: '11111111-2222-3333-4444-555555555555', limit: 100 } })]) {
      const auth = await signCoinbaseJwt(key, KID, r, NOW, CRYPTO);
      expect(coinbaseJwtKeyId(auth, r, NOW)).toBe(KID);
    }
  });
  it('has ES256, exact allowlisted claims, kid===sub, uri===coinbaseJwtUri(req) (no query), lifetime <= 120 s and a nonce', async () => {
    const key = (await importCoinbaseKey(pkcs8, CRYPTO))!;
    const { h, p } = decode(await signCoinbaseJwt(key, KID, req, NOW, CRYPTO));
    expect(Object.keys(h).sort()).toEqual(['alg', 'kid', 'nonce', 'typ']);
    expect(h).toMatchObject({ alg: 'ES256', typ: 'JWT', kid: KID });
    expect(h.nonce).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(Object.keys(p).sort()).toEqual(['exp', 'iss', 'nbf', 'sub', 'uri']);
    expect(p).toMatchObject({ iss: 'cdp', sub: KID, uri: coinbaseJwtUri(req), nbf: NOW / 1000 });
    expect(p.uri).toBe('GET api.coinbase.com/v2/accounts');
    expect(String(p.uri)).not.toContain('?');
    expect((p.exp as number) - (p.nbf as number)).toBeLessThanOrEqual(120);
    expect((p.exp as number) - (p.nbf as number)).toBeGreaterThan(0);
  });
  it('the signature verifies against the public key (JWS ES256, raw r||s)', async () => {
    const key = (await importCoinbaseKey(sec1, CRYPTO))!;
    const { signed, sig } = decode(await signCoinbaseJwt(key, KID, req, NOW, CRYPTO));
    expect(sig.length).toBe(64);
    expect(nodeVerify('sha256', Buffer.from(signed), { key: p256.publicKey, dsaEncoding: 'ieee-p1363' }, sig)).toBe(true);
  });
  it('is fresh on every call (new nonce) and bound to its request: the Worker rejects it for another path', async () => {
    const key = (await importCoinbaseKey(sec1, CRYPTO))!;
    const a = await signCoinbaseJwt(key, KID, req, NOW, CRYPTO);
    const b = await signCoinbaseJwt(key, KID, req, NOW, CRYPTO);
    expect(a).not.toBe(b);
    expect(decode(a).h.nonce).not.toBe(decode(b).h.nonce);
    expect(coinbaseJwtKeyId(a, verifyReq, NOW)).toBeNull();
    expect(coinbaseJwtKeyId(a, req, NOW + 200_000)).toBeNull(); // expired
  });
  it('the signer\'s headers pass the Worker\'s full header check (data and verify) with the same key id', async () => {
    const signer = (await createSigner({ provider: 'coinbase', keyName: KID, privateKeyPem: sec1 }, { now: () => NOW, crypto: CRYPTO }))!;
    const data = checkSignedHeaders('coinbase', await signer.sign(req), req, NOW);
    const ver = checkSignedHeaders('coinbase', await signer.sign(verifyReq), verifyReq, NOW);
    expect(data?.keyId).toBe(KID);
    expect(ver?.keyId).toBe(KID);
  });
  it('a credential with an unusable private key or key name gives no signer', async () => {
    expect(await createSigner({ provider: 'coinbase', keyName: KID, privateKeyPem: 'nope' }, { crypto: CRYPTO })).toBeNull();
    expect(await createSigner({ provider: 'coinbase', keyName: 'has space', privateKeyPem: sec1 }, { crypto: CRYPTO })).toBeNull();
  });
});

describe('Bybit signature', () => {
  const ts = '1700000000000';
  const apiKey = 'AbCdEf123456';
  const secret = join('s3cr3t', 'Secret', 'Value-0123');
  const balances = canonicalRequest('bybit', 'balances', { region: 'eu' });
  const history = canonicalRequest('bybit', 'transactions', { region: 'global', query: { page: 1, limit: 100 } });

  it('GET: HMAC-SHA256 hex over timestamp + apiKey + recvWindow + queryString (fixed fixture, computed with Node crypto)', async () => {
    expect(bybitSignPayload(balances, ts, apiKey, '5000')).toBe(`${ts}${apiKey}5000accountType=FUND`);
    const sig = await signBybit(secret, balances, ts, apiKey, '5000', CRYPTO);
    expect(sig).toBe('bd27e73cf2b76d50548c074fd726c4d589a8f2780bd045f92ceae94146f4a687');
    expect(sig).toBe(createHmac('sha256', secret).update(`${ts}${apiKey}5000accountType=FUND`).digest('hex'));
    expect(sig).toMatch(/^[a-f0-9]{64}$/);
  });
  it('POST (card history): signs the exact JSON body the Worker will send', async () => {
    expect(history.method).toBe('POST');
    expect(history.body).toBe('{"page":1,"limit":100,"type":"SIDE_QUERY_FINANCIAL_ALL"}');
    expect(await signBybit(secret, history, ts, apiKey, '5000', CRYPTO)).toBe('86b3213989ccb4fac8b1312338fff6900185cb42826c3712be60555a8c054c34');
  });
  it('the signer sends X-BAPI-* headers the Worker accepts (fresh timestamp, recv-window 5000, key, lowercase hex)', async () => {
    const signer = (await createSigner({ provider: 'bybit', apiKey, apiSecret: secret, region: 'eu' }, { now: () => NOW, crypto: CRYPTO }))!;
    const headers = await signer.sign(balances);
    expect(Object.keys(headers).sort()).toEqual(['x-bapi-api-key', 'x-bapi-recv-window', 'x-bapi-sign', 'x-bapi-timestamp']);
    expect(headers['x-bapi-timestamp']).toBe(String(NOW));
    expect(headers['x-bapi-recv-window']).toBe('5000');
    expect(headers['x-bapi-sign']).toBe(createHmac('sha256', secret).update(bybitSignPayload(balances, String(NOW), apiKey, '5000')).digest('hex'));
    expect(JSON.stringify(headers)).not.toContain(secret);
    expect(checkSignedHeaders('bybit', headers, balances, NOW)?.keyId).toBe(apiKey);
  });
  it('EU and Global are different hosts, so the same request signs differently', async () => {
    const eu = canonicalRequest('bybit', 'verify', { region: 'eu' });
    const gl = canonicalRequest('bybit', 'verify', { region: 'global' });
    expect([eu.host, gl.host]).toEqual(['api.bybit.eu', 'api.bybit.com']);
  });
});

describe('Bitpanda header', () => {
  it('is the API key as x-api-key and nothing else; the Worker accepts it', async () => {
    const apiKey = join('bp', 'key', '-0123456789abcdef');
    const signer = (await createSigner({ provider: 'bitpanda', apiKey }, { crypto: CRYPTO }))!;
    const req = canonicalRequest('bitpanda', 'balances');
    const headers = await signer.sign(req);
    expect(headers).toEqual({ 'x-api-key': apiKey });
    expect(checkSignedHeaders('bitpanda', headers, req, NOW)).not.toBeNull();
  });
});

describe('credential format and masking', () => {
  const rc = (c: unknown) => parseExchangeCredential(c);
  it('validates each provider with the Worker\'s own rules and refuses extras', () => {
    expect(rc({ provider: 'bitpanda', apiKey: 'short' })).toBeNull();
    expect(rc({ provider: 'bitpanda', apiKey: 'good-key-1234567' })).toEqual({ provider: 'bitpanda', apiKey: 'good-key-1234567' });
    expect(rc({ provider: 'bybit', apiKey: 'AbCdEf123456', apiSecret: 'shortsec', region: 'mars' })).toBeNull();
    expect(rc({ provider: 'bybit', apiKey: 'AbCdEf123456', apiSecret: 'has space inside', region: 'eu' })).toBeNull();
    expect(rc({ provider: 'coinbase', keyName: KID, privateKeyPem: 'nope' })).toBeNull();
    expect(rc({ provider: 'coinbase', keyName: KID, privateKeyPem: sec1, extra: 'x' })).toEqual({ provider: 'coinbase', keyName: KID, privateKeyPem: normalizePem(sec1) });
    expect(rc({ provider: 'kraken' })).toBeNull();
    expect(rc(null)).toBeNull();
  });
  it('shows only a masked tail, never the secret or the key', () => {
    const m = maskCredential({ provider: 'bybit', apiKey: 'AbCdEf123456', apiSecret: join('s3cr3t', 'Secret', 'Value-0123'), region: 'eu' });
    expect(m).toBe('Key …3456');
    expect(maskCredential({ provider: 'coinbase', keyName: KID, privateKeyPem: sec1 })).toBe('Key …0000');
    expect(maskCredential({ provider: 'coinbase', keyName: KID, privateKeyPem: sec1 })).not.toContain('PRIVATE');
  });
});

describe('request shape is the shared module\'s', () => {
  it('Bybit transactions build a POST whose body is part of the signed string', () => {
    const r: CanonicalRequest = canonicalRequest('bybit', 'transactions', { region: 'eu', query: { page: 2, limit: 100, from: '2026-11-01T00:00:00Z', to: '2026-11-30T23:59:59Z' } });
    expect(r.method).toBe('POST');
    expect(bybitSignPayload(r, '1', 'k', '5000')).toContain(r.body!);
  });
});
