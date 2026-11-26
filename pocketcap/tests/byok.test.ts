/**
 * Bring your own OpenAI key (app side): encrypted storage, Reset, header only when set, no request
 * with live balances, guard fallback, key tests. No network: transports are fakes; crypto is Node's.
 */
import { webcrypto } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { AppPersistence, collectSaved, parseDocument } from '../src/app/persistence.ts';
import { SecureStore, type CryptoLike, type KeyStore, type StorageLike } from '../src/app/secureStore.ts';
import { BYOK_COPY, SAMPLE_FACTS, isOpenAiKey, maskKey, testOpenAiKey } from '../src/app/byok.ts';
import { BFF_USER_KEY_HEADER, BffClientError, createExplainClient, type BffTransport } from '../src/bff/index.ts';
import { CHECKOUT_FIXTURE_PHRASES, PocketCapCheckoutSession, PocketCapShellController, BrowserHarnessBridgeAdapter } from '../src/shell/index.ts';
import { SyntheticSessionState } from '../src/shell/index.ts';

const KEY = 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-wxyz';
const CRYPTO = webcrypto as unknown as CryptoLike;
class Mem implements StorageLike {
  map = new Map<string, string>();
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) { this.map.set(k, v); }
  removeItem(k: string) { this.map.delete(k); }
}
class Keys implements KeyStore {
  key: CryptoKey | null = null;
  async get() { return this.key; }
  async put(k: CryptoKey) { this.key = k; }
  async remove() { this.key = null; }
}
const persistence = (storage: Mem, keys: Keys) => {
  const state = new SyntheticSessionState();
  return new AppPersistence(new SecureStore({ storage, keys, crypto: CRYPTO }), () => collectSaved(state, null), { delayMs: 0 });
};
const phrase = (id: string): string => CHECKOUT_FIXTURE_PHRASES.find((p) => p.id === id)!.transcript;
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));
const okBody = (text: string) => ({ schemaVersion: '1', provider: 'openai', locale: 'en', explanationText: text, source: 'provider' });

describe('BYOK: key format and display', () => {
  it('uses the Worker format and masks to sk-…last4', () => {
    expect(isOpenAiKey(KEY)).toBe(true);
    for (const bad of ['sk-short', 'abc', '', `sk-${'a'.repeat(201)}`, `${KEY} `, 'sk-abcdefghijklmnopqrstu!']) expect(isOpenAiKey(bad)).toBe(false);
    expect(maskKey(KEY)).toBe('sk-…wxyz');
    expect(maskKey(KEY)).not.toContain('ABCDEF');
  });
  it('copy is honest and neutral', () => {
    expect(BYOK_COPY.privacy).toBe('Your key stays encrypted on this phone. Two Cents passes it to OpenAI for each explanation and never stores it on a server. Usage is billed to your OpenAI account.');
    expect(BYOK_COPY.hint).toBe('ChatGPT Pro and Business plans include monthly API credits (platform.openai.com).');
    expect(`${BYOK_COPY.title}${BYOK_COPY.row}${BYOK_COPY.privacy}`).not.toMatch(/ChatGPT/);
  });
});

describe('BYOK: encrypted storage', () => {
  it('round-trips through the encrypted document and is never in localStorage as plaintext', async () => {
    const storage = new Mem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    expect(await p.setOpenAiKey(KEY)).toBe(true);
    const raw = [...storage.map.values()].join('|');
    expect(raw).not.toContain(KEY);
    expect(raw).not.toContain('ABCDEFGHIJKLMNOP');
    expect(raw).not.toContain('sk-');
    const again = persistence(storage, keys);
    const doc = await again.load();
    expect(doc.openaiKey).toBe(KEY);
    expect(again.openAiKey()).toBe(KEY);
  });
  it('keeps it in a separate field and later writes keep it', async () => {
    const storage = new Mem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    await p.setOpenAiKey(KEY);
    p.schedule();
    await p.flush();
    expect((await persistence(storage, keys).load()).openaiKey).toBe(KEY);
  });
  it('Remove deletes it from the encrypted document', async () => {
    const storage = new Mem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    await p.setOpenAiKey(KEY);
    await p.setOpenAiKey(null);
    expect(p.openAiKey()).toBeNull();
    expect((await persistence(storage, keys).load()).openaiKey).toBeNull();
  });
  it('Reset app data clears the key (ciphertext and CryptoKey gone)', async () => {
    const storage = new Mem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    await p.setOpenAiKey(KEY);
    await p.clear();
    expect(p.openAiKey()).toBeNull();
    expect(storage.map.size).toBe(0);
    expect(keys.key).toBeNull();
    expect((await persistence(storage, keys).load()).openaiKey).toBeNull();
  });
  it('rejects malformed keys and refuses to hold one when nothing can be encrypted', async () => {
    const p = persistence(new Mem(), new Keys());
    await p.load();
    expect(await p.setOpenAiKey('nope')).toBe(false);
    expect(p.openAiKey()).toBeNull();
    const memOnly = new AppPersistence(null, () => collectSaved(new SyntheticSessionState(), null));
    await memOnly.load();
    expect(await memOnly.setOpenAiKey(KEY)).toBe(false);
    expect(memOnly.openAiKey()).toBeNull();
  });
  it('a tampered key field is dropped, not trusted', () => {
    const doc = JSON.stringify({ v: 2, app: null, connection: null, openaiKey: 'not a key' });
    expect(parseDocument(doc).openaiKey).toBeNull();
  });
});

describe('BYOK: request header', () => {
  const recorder = () => {
    const calls: Array<{ path: string; headers?: Record<string, string>; json: unknown }> = [];
    const transport: BffTransport = {
      async post(path, payload) {
        calls.push({ path, headers: 'headers' in payload ? payload.headers : undefined, json: 'json' in payload ? payload.json : null });
        return { status: 200, body: okBody('Fits your safe spend.') };
      },
    };
    return { calls, transport };
  };
  const req = (provider: 'openai' | 'claude') => ({ schemaVersion: '1' as const, provider, locale: 'en' as const, facts: SAMPLE_FACTS });
  it('adds x-user-openai-key only while a key is set, only for openai', async () => {
    const { calls, transport } = recorder();
    let key: string | null = null;
    const client = createExplainClient(transport, () => key);
    const sig = new AbortController().signal;
    await client.explain(req('openai'), { signal: sig });
    key = KEY;
    await client.explain(req('openai'), { signal: sig });
    await client.explain(req('claude'), { signal: sig });
    expect(calls[0]!.headers).toBeUndefined();
    expect(calls[1]!.headers).toEqual({ [BFF_USER_KEY_HEADER]: KEY });
    expect(calls[2]!.headers).toBeUndefined();
    expect(calls.every((c) => c.path === '/v1/explain')).toBe(true);
    expect(JSON.stringify(calls.map((c) => c.json))).not.toContain(KEY);
  });
  it('without a key getter the client is unchanged', async () => {
    const { calls, transport } = recorder();
    await createExplainClient(transport).explain(req('openai'), { signal: new AbortController().signal });
    expect(calls[0]!.headers).toBeUndefined();
  });
});

describe('BYOK: checkout session', () => {
  const make = (transportFn: BffTransport['post'], live = false) => {
    const state = new SyntheticSessionState();
    if (live) expect(state.setLiveBank({ ownCents: 500_000, fetchedAtIso: new Date().toISOString(), sample: false })).toEqual({ ok: true });
    const client = createExplainClient({ post: transportFn }, () => KEY);
    const session = new PocketCapCheckoutSession(new PocketCapShellController({ adapter: new BrowserHarnessBridgeAdapter() }), {
      sharedState: state, explain: { client, route: 'keyless' },
    });
    return session;
  };
  it('keyless route: zero requests', async () => {
    const post = vi.fn(async () => ({ status: 200, body: okBody('Fits.') }));
    const s = make(post);
    await s.submitTranscript(phrase('no'), 'fixture');
    await tick(10);
    expect(post).not.toHaveBeenCalled();
  });
  it('route openai + sample data: one request, only the allowlisted facts, guarded text shown', async () => {
    const post = vi.fn(async (_p: string, payload: unknown) => {
      expect(Object.keys((payload as { json: { facts: object } }).json.facts).sort()).toEqual(Object.keys(SAMPLE_FACTS).sort());
      return { status: 200, body: okBody('That would push you past your dining limit.') };
    });
    const s = make(post as never);
    s.setExplainRoute('openai');
    await s.submitTranscript(phrase('no'), 'fixture');
    await tick(20);
    expect(post).toHaveBeenCalledTimes(1);
    const x = s.getView().explanation!;
    expect(x.source).toBe('provider');
    expect(x.text).toBe('That would push you past your dining limit.');
    expect(JSON.stringify(post.mock.calls)).not.toMatch(/balance|iban|transcript/i);
  });
  it('live balance connected: no request at all, template stays', async () => {
    const post = vi.fn(async () => ({ status: 200, body: okBody('Fits.') }));
    const s = make(post, true);
    s.setExplainRoute('openai');
    await s.submitTranscript(phrase('no'), 'fixture');
    await tick(20);
    expect(post).not.toHaveBeenCalled();
    expect(s.getView().explanation!.source).toBe('verified_facts_fallback');
    expect(s.getView().explanation!.providerCalled).toBe(false);
  });
  it.each([
    ['wrong figure', 'You would still have €9,999.00 left.'],
    ['a link', 'See https://example.com for why.'],
    ['empty', '   '],
  ])('guard rejects %s: local template stays', async (_n, text) => {
    const s = make((async () => ({ status: 200, body: okBody(text) })) as never);
    s.setExplainRoute('openai');
    await s.submitTranscript(phrase('no'), 'fixture');
    await tick(20);
    const x = s.getView().explanation!;
    expect(x.source).toBe('verified_facts_fallback');
    expect(x.providerCalled).toBe(true);
    expect(x.text).toBe(s.getView().result!.detailText);
  });
  it('upstream failure: local template stays', async () => {
    const s = make((async () => ({ status: 401, body: { error: 'key_rejected' } })) as never);
    s.setExplainRoute('openai');
    await s.submitTranscript(phrase('no'), 'fixture');
    await tick(20);
    expect(s.getView().explanation!.source).toBe('verified_facts_fallback');
  });
});

describe('BYOK: Test key', () => {
  const clientFor = (status: number, body: unknown) =>
    createExplainClient({ post: async () => ({ status, body }) }, () => KEY);
  it('ok with a guarded sentence', async () => {
    expect(await testOpenAiKey(clientFor(200, okBody('That fits within your safe spend.')))).toBe('ok');
  });
  it('maps 401, 429, 503 and bad answers', async () => {
    expect(await testOpenAiKey(clientFor(401, { error: 'key_rejected' }))).toBe('rejected');
    expect(await testOpenAiKey(clientFor(429, { error: 'key_quota' }))).toBe('quota');
    expect(await testOpenAiKey(clientFor(503, {}))).toBe('unavailable');
    expect(await testOpenAiKey(clientFor(502, {}))).toBe('error');
    expect(await testOpenAiKey(clientFor(200, okBody('You have €500.00 left.')))).toBe('error');
    expect(await testOpenAiKey(clientFor(200, { nope: 1 }))).toBe('error');
  });
  it('sends fixed sample facts only (synthetic, one request)', async () => {
    const post = vi.fn(async () => ({ status: 200, body: okBody('Fits your safe spend.') }));
    await testOpenAiKey(createExplainClient({ post }, () => KEY));
    expect(post).toHaveBeenCalledTimes(1);
    const sent = (post.mock.calls[0] as unknown as [string, { json: { facts: unknown } }])[1].json;
    expect(sent.facts).toEqual(SAMPLE_FACTS);
    expect(SAMPLE_FACTS.dataMode).toBe('SYNTHETIC_SESSION');
  });
  it('a BffClientError type exists for status mapping', () => {
    expect(new BffClientError('x', 401).status).toBe(401);
  });
});
