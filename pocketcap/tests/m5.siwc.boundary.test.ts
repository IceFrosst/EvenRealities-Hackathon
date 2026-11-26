import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { CallbackAttempt, GenerationFence, localOrigin, trustedMutation, callbackHeaders, callbackMessage } from '../scripts/siwc/boundary';

describe('offline SIWC boundary primitives (not a live integration)', () => {
  const origin = localOrigin(5197);
  const valid = { method: 'POST', host: '127.0.0.1:5197', origin, marker: '1', contentType: 'application/json', bytes: 2 };
  it('requires exact IPv4 host/origin, non-simple marker and bounded JSON', () => {
    expect(trustedMutation(valid, origin)).toBe(true);
    for (const patch of [{ host: 'localhost:5197' }, { origin: undefined }, { origin: 'https://example.test' }, { marker: undefined }, { bytes: 4097 }, { bytes: -1 }, { method: 'GET' }, { contentType: 'text/plain' }]) {
      expect(trustedMutation({ ...valid, ...patch }, origin)).toBe(false);
    }
    expect(() => localOrigin(80)).toThrow();
  });
  const query = (a: CallbackAttempt) => `/auth/callback?state=${a.state}&code=offline-code&client_id=oaiapp_offline`;
  it('uses fresh PKCE/state/nonce and consumes once', () => {
    const a = new CallbackAttempt(5198);
    const b = new CallbackAttempt(5198);
    expect(a.state).not.toBe(b.state);
    expect(a.nonce).not.toBe(b.nonce);
    expect(a.challenge).toBe(createHash('sha256').update(a.verifier).digest('base64url'));
    expect(a.consume('GET', '127.0.0.1:5198', query(a))).toEqual({ code: 'offline-code', clientId: 'oaiapp_offline' });
    expect(() => a.consume('GET', '127.0.0.1:5198', query(a))).toThrow();
  });
  it('rejects duplicate fields, wrong state, methods, host, callback and issued ID', () => {
    for (const transform of [
      (s: string) => s + '&state=duplicate',
      (s: string) => s + '&code=duplicate',
      (s: string) => s + '&client_id=oaiapp_other',
      (s: string) => s.replace(/state=[^&]+/, 'state=wrong'),
      (s: string) => s.replace('/auth/callback', '/callback'),
      (s: string) => s + '&extra=forbidden',
      (s: string) => s + '&error=access_denied',
    ]) {
      const a = new CallbackAttempt(5198);
      expect(() => a.consume('GET', '127.0.0.1:5198', transform(query(a)))).toThrow();
    }
    for (const [method, host] of [['POST', '127.0.0.1:5198'], ['GET', 'localhost:5198']]) {
      const a = new CallbackAttempt(5198);
      expect(() => a.consume(method!, host!, query(a))).toThrow();
    }
    const a = new CallbackAttempt(5198, 'oaiapp_expected');
    expect(() => a.consume('GET', '127.0.0.1:5198', query(a))).toThrow();
  });
  it('rejects expired and cancelled attempts with a fake clock', () => {
    let now = 0;
    const a = new CallbackAttempt(5198, undefined, () => now);
    now = 300_000;
    expect(() => a.consume('GET', '127.0.0.1:5198', query(a))).toThrow();
    const b = new CallbackAttempt(5198);
    b.cancel();
    expect(() => b.consume('GET', '127.0.0.1:5198', query(b))).toThrow();
  });
  it('invalidates stale work and exposes only static callback content', () => {
    const fence = new GenerationFence();
    const current = fence.capture();
    expect(current()).toBe(true);
    fence.invalidate();
    expect(current()).toBe(false);
    expect(callbackHeaders['Cache-Control']).toBe('no-store');
    expect(callbackHeaders['Referrer-Policy']).toBe('no-referrer');
    expect(callbackMessage).not.toContain('offline-code');
  });
});
