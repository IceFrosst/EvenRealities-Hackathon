/**
 * Bring your own key (app side; OpenAI, Claude, OpenRouter): key formats and masks, encrypted storage and
 * migration from the OpenAI-only field, Reset, headers only when set, no request with live balances, guard
 * fallback, key tests. No network: transports are fakes; crypto is Node's.
 */
import { webcrypto } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { AppPersistence, collectSaved, parseDocument } from '../src/app/persistence.ts';
import { SecureStore, type CryptoLike, type KeyStore, type StorageLike } from '../src/app/secureStore.ts';
import {
  BYOK_COPY, BYOK_PROVIDER_IDS, SAMPLE_FACTS, isByokKey, maskKey, testByokKey, type ByokCredential, type ByokProviderId,
} from '../src/app/byok.ts';
import { BFF_USER_KEY_HEADER, BFF_USER_PROVIDER_HEADER, BffClientError, createExplainClient, type BffTransport } from '../src/bff/index.ts';
import { CHECKOUT_FIXTURE_PHRASES, PocketCapCheckoutSession, PocketCapShellController, BrowserHarnessBridgeAdapter } from '../src/shell/index.ts';
import { SyntheticSessionState } from '../src/shell/index.ts';

const KEY = 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-wxyz';
const KEYS: Record<ByokProviderId, string> = {
  openai: KEY,
  claude: 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-wxyz',
  openrouter: `sk-or-v1-${'0123456789abcdef'.repeat(4)}`,
};
const CRED: ByokCredential = { provider: 'openai', key: KEY };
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
const okBody = (text: string, provider: string = 'openai') => ({ schemaVersion: '1', provider, locale: 'en', explanationText: text, source: 'provider' });

describe('BYOK: key format and display', () => {
  it('uses the Worker formats, per provider, and masks to prefix…last4', () => {
    for (const p of BYOK_PROVIDER_IDS) {
      expect(isByokKey(p, KEYS[p])).toBe(true);
      for (const bad of ['sk-short', 'abc', '', `${KEYS[p]} `, `${KEYS[p]}\n`, `${KEYS[p]}!`]) expect(isByokKey(p, bad)).toBe(false);
      expect(maskKey(p, KEYS[p])).toBe(`${{ openai: 'sk-', claude: 'sk-ant-', openrouter: 'sk-or-' }[p]}…${KEYS[p].slice(-4)}`);
      expect(maskKey(p, KEYS[p])).not.toContain('ABCDEF');
    }
    expect(maskKey('openai', KEY)).toBe('sk-…wxyz');
    expect(maskKey('claude', KEYS.claude)).toBe('sk-ant-…wxyz');
    expect(maskKey('openrouter', KEYS.openrouter)).toBe('sk-or-…cdef');
    expect(isByokKey('openai', `sk-${'a'.repeat(201)}`)).toBe(false);
  });
  it('a key only matches its own provider (prefix must match)', () => {
    for (const p of BYOK_PROVIDER_IDS) for (const q of BYOK_PROVIDER_IDS) expect(isByokKey(p, KEYS[q])).toBe(p === q);
    expect(isByokKey('openrouter', `sk-or-v1-${'A'.repeat(64)}`)).toBe(false);
    expect(isByokKey('openrouter', `sk-or-v1-${'a'.repeat(63)}`)).toBe(false);
  });
  it('copy is honest and neutral', () => {
    expect(BYOK_COPY.privacy('openai')).toBe('Your key stays encrypted on this phone. Two Cents passes it to OpenAI for each explanation and each purchase it reads, and never stores it on a server. Usage is billed to your OpenAI account.');
    expect(BYOK_COPY.privacy('claude')).toContain('Usage is billed to your Anthropic account.');
    expect(BYOK_COPY.privacy('openrouter')).toContain('Usage is billed to your OpenRouter account.');
    expect(BYOK_COPY.hint).toBe('ChatGPT Pro and Business plans include monthly API credits (platform.openai.com).');
    for (const p of BYOK_PROVIDER_IDS) expect(`${BYOK_COPY.title}${BYOK_COPY.row(p)}${BYOK_COPY.privacy(p)}`).not.toMatch(/ChatGPT/);
  });
});

describe('BYOK: encrypted storage', () => {
  it('round-trips through the encrypted document and is never in localStorage as plaintext', async () => {
    const storage = new Mem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    expect(await p.setByok(CRED)).toBe(true);
    const raw = [...storage.map.values()].join('|');
    expect(raw).not.toContain(KEY);
    expect(raw).not.toContain('ABCDEFGHIJKLMNOP');
    expect(raw).not.toContain('sk-');
    expect(raw).not.toContain('claude');
    const again = persistence(storage, keys);
    const doc = await again.load();
    expect(doc.byok).toEqual(CRED);
    expect(again.byok()).toEqual(CRED);
  });
  it('keeps it in a separate field and later writes keep it', async () => {
    const storage = new Mem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    await p.setByok(CRED);
    p.schedule();
    await p.flush();
    expect((await persistence(storage, keys).load()).byok).toEqual(CRED);
  });
  it('Remove deletes it from the encrypted document', async () => {
    const storage = new Mem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    await p.setByok(CRED);
    await p.setByok(null);
    expect(p.byok()).toBeNull();
    expect((await persistence(storage, keys).load()).byok).toBeNull();
  });
  it('Reset app data clears the key (ciphertext and CryptoKey gone)', async () => {
    const storage = new Mem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    await p.setByok(CRED);
    await p.clear();
    expect(p.byok()).toBeNull();
    expect(storage.map.size).toBe(0);
    expect(keys.key).toBeNull();
    expect((await persistence(storage, keys).load()).byok).toBeNull();
  });
  it('rejects malformed keys and refuses to hold one when nothing can be encrypted', async () => {
    const p = persistence(new Mem(), new Keys());
    await p.load();
    expect(await p.setByok({ provider: 'openai', key: 'nope' })).toBe(false);
    expect(p.byok()).toBeNull();
    const memOnly = new AppPersistence(null, () => collectSaved(new SyntheticSessionState(), null));
    await memOnly.load();
    expect(await memOnly.setByok(CRED)).toBe(false);
    expect(memOnly.byok()).toBeNull();
  });
  it.each(BYOK_PROVIDER_IDS)('round-trips provider %s with its own key', async (provider) => {
    const storage = new Mem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    expect(await p.setByok({ provider, key: KEYS[provider] })).toBe(true);
    expect([...storage.map.values()].join('|')).not.toContain(KEYS[provider].slice(0, 12));
    expect((await persistence(storage, keys).load()).byok).toEqual({ provider, key: KEYS[provider] });
  });
  it('refuses a key that does not match the provider', async () => {
    const p = persistence(new Mem(), new Keys());
    await p.load();
    expect(await p.setByok({ provider: 'claude', key: KEY })).toBe(false);
    expect(await p.setByok({ provider: 'openrouter', key: KEYS.claude })).toBe(false);
    expect(p.byok()).toBeNull();
  });
  it('a tampered or mismatched field is dropped, not trusted', () => {
    expect(parseDocument(JSON.stringify({ v: 2, app: null, connection: null, byok: { provider: 'openai', key: 'not a key' } })).byok).toBeNull();
    expect(parseDocument(JSON.stringify({ v: 2, app: null, connection: null, byok: { provider: 'claude', key: KEY } })).byok).toBeNull();
    expect(parseDocument(JSON.stringify({ v: 2, app: null, connection: null, byok: { provider: 'gemini', key: KEY } })).byok).toBeNull();
    expect(parseDocument(JSON.stringify({ v: 2, app: null, connection: null, byok: 'sk-x' })).byok).toBeNull();
    expect(parseDocument(JSON.stringify({ v: 2, app: null, connection: null, openaiKey: 'not a key' })).byok).toBeNull();
  });
});

describe('BYOK: migration from the OpenAI-only openaiKey field', () => {
  it('parses a legacy document as {provider: openai, key}', () => {
    const doc = parseDocument(JSON.stringify({ v: 2, app: null, connection: null, openaiKey: KEY }));
    expect(doc.byok).toEqual({ provider: 'openai', key: KEY });
  });
  it('a new-format field wins over a stale legacy one', () => {
    const doc = parseDocument(JSON.stringify({ v: 2, app: null, connection: null, byok: { provider: 'claude', key: KEYS.claude }, openaiKey: KEY }));
    expect(doc.byok).toEqual({ provider: 'claude', key: KEYS.claude });
  });
  it('an encrypted legacy document loads, is rewritten as byok, and drops openaiKey', async () => {
    const storage = new Mem();
    const keys = new Keys();
    const store = new SecureStore({ storage, keys, crypto: CRYPTO });
    await store.open();
    await store.write(JSON.stringify({ v: 2, app: null, connection: null, openaiKey: KEY }));
    const p = persistence(storage, keys);
    const doc = await p.load();
    expect(doc.byok).toEqual({ provider: 'openai', key: KEY });
    expect(p.byok()).toEqual({ provider: 'openai', key: KEY });
    await tick(30);
    await p.flush();
    const plain = (await new SecureStore({ storage, keys, crypto: CRYPTO }).open()).plaintext!;
    const written = JSON.parse(plain) as Record<string, unknown>;
    expect(written.byok).toEqual({ provider: 'openai', key: KEY });
    expect('openaiKey' in written).toBe(false);
    expect((await persistence(storage, keys).load()).byok).toEqual(CRED);
  });
});

describe('BYOK: request headers', () => {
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
  const req = (provider: ByokProviderId) => ({ schemaVersion: '1' as const, provider, locale: 'en' as const, facts: SAMPLE_FACTS });
  it('adds the provider and key headers only while a credential is set, only for that provider', async () => {
    const { calls, transport } = recorder();
    let cred: ByokCredential | null = null;
    const client = createExplainClient(transport, () => cred);
    const sig = new AbortController().signal;
    await client.explain(req('openai'), { signal: sig });
    cred = CRED;
    await client.explain(req('openai'), { signal: sig });
    await client.explain(req('claude'), { signal: sig });
    expect(calls[0]!.headers).toBeUndefined();
    expect(calls[1]!.headers).toEqual({ [BFF_USER_PROVIDER_HEADER]: 'openai', [BFF_USER_KEY_HEADER]: KEY });
    expect(calls[2]!.headers).toBeUndefined();
    expect(calls.every((c) => c.path === '/v1/explain')).toBe(true);
    expect(JSON.stringify(calls.map((c) => c.json))).not.toContain(KEY);
  });
  it.each([
    ['openai', 'openai'], ['claude', 'anthropic'], ['openrouter', 'openrouter'],
  ] as const)('%s is sent as x-user-ai-provider: %s', async (provider, header) => {
    const { calls, transport } = recorder();
    const client = createExplainClient(transport, () => ({ provider, key: KEYS[provider] }));
    await client.explain(req(provider), { signal: new AbortController().signal });
    expect(calls[0]!.headers).toEqual({ 'x-user-ai-provider': header, 'x-user-ai-key': KEYS[provider] });
    expect(JSON.stringify(calls[0]!.json)).not.toContain(KEYS[provider]);
  });
  it('without a credential getter the client is unchanged', async () => {
    const { calls, transport } = recorder();
    await createExplainClient(transport).explain(req('openai'), { signal: new AbortController().signal });
    expect(calls[0]!.headers).toBeUndefined();
  });
});

describe('BYOK: checkout session', () => {
  const make = (transportFn: BffTransport['post'], live = false, cred: ByokCredential = CRED) => {
    const state = new SyntheticSessionState();
    if (live) expect(state.setLiveBank({ ownCents: 500_000, fetchedAtIso: new Date().toISOString(), sample: false })).toEqual({ ok: true });
    const client = createExplainClient({ post: transportFn }, () => cred);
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
  it.each(BYOK_PROVIDER_IDS)('route %s: one request addressed to that provider, guarded text shown', async (provider) => {
    const post = vi.fn(async (_p: string, payload: unknown) => {
      const sent = payload as { json: { provider: string }; headers: Record<string, string> };
      expect(sent.json.provider).toBe(provider);
      expect(sent.headers['x-user-ai-key']).toBe(KEYS[provider]);
      return { status: 200, body: okBody('That would push you past your dining limit.', provider) };
    });
    const s = make(post as never, false, { provider, key: KEYS[provider] });
    s.setExplainRoute(provider);
    await s.submitTranscript(phrase('no'), 'fixture');
    await tick(20);
    expect(post).toHaveBeenCalledTimes(1);
    const x = s.getView().explanation!;
    expect(x.source).toBe('provider');
    expect(x.provider).toBe(provider);
    expect(x.text).toBe('That would push you past your dining limit.');
  });
  it('live balance connected: the allowlisted facts go out once and the guarded answer is shown', async () => {
    const post = vi.fn(async () => ({ status: 200, body: okBody('Fits.') }));
    const s = make(post, true);
    s.setExplainRoute('openai');
    await s.submitTranscript(phrase('no'), 'fixture');
    await tick(20);
    expect(post).toHaveBeenCalledTimes(1);
    expect(s.getView().explanation!.providerCalled).toBe(true);
    expect(s.getView().explanation!.source).toBe('provider');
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
  const clientFor = (status: number, body: unknown, provider: ByokProviderId = 'openai') =>
    createExplainClient({ post: async () => ({ status, body }) }, () => ({ provider, key: KEYS[provider] }));
  it.each(BYOK_PROVIDER_IDS)('%s: ok with a guarded sentence', async (p) => {
    expect(await testByokKey(clientFor(200, okBody('That fits within your safe spend.', p), p), p)).toBe('ok');
  });
  it.each(BYOK_PROVIDER_IDS)('%s: maps 401, 429, 503, 504 and bad answers', async (p) => {
    expect(await testByokKey(clientFor(401, { error: 'key_rejected' }, p), p)).toBe('rejected');
    expect(await testByokKey(clientFor(429, { error: 'key_quota' }, p), p)).toBe('quota');
    expect(await testByokKey(clientFor(503, {}, p), p)).toBe('unavailable');
    expect(await testByokKey(clientFor(504, {}, p), p)).toBe('unavailable');
    expect(await testByokKey(clientFor(502, {}, p), p)).toBe('error');
    expect(await testByokKey(clientFor(200, okBody('You have €500.00 left.', p), p), p)).toBe('error');
    expect(await testByokKey(clientFor(200, { nope: 1 }, p), p)).toBe('error');
  });
  it('a reply naming a different provider is not accepted', async () => {
    expect(await testByokKey(clientFor(200, okBody('That fits within your safe spend.', 'openai'), 'claude'), 'claude')).toBe('error');
  });
  it.each(BYOK_PROVIDER_IDS)('%s: sends fixed sample facts only (synthetic, one request)', async (p) => {
    const post = vi.fn(async () => ({ status: 200, body: okBody('Fits your safe spend.', p) }));
    await testByokKey(createExplainClient({ post }, () => ({ provider: p, key: KEYS[p] })), p);
    expect(post).toHaveBeenCalledTimes(1);
    const sent = (post.mock.calls[0] as unknown as [string, { json: { provider: string; facts: unknown } }])[1].json;
    expect(sent.provider).toBe(p);
    expect(sent.facts).toEqual(SAMPLE_FACTS);
    expect(SAMPLE_FACTS.dataMode).toBe('SYNTHETIC_SESSION');
  });
  it('a BffClientError type exists for status mapping', () => {
    expect(new BffClientError('x', 401).status).toBe(401);
  });
});

describe('BYOK: durable-write failure is reported and rolled back', () => {
  class FailingMem extends Mem {
    failWrites = false;
    setItem(k: string, v: string) {
      if (this.failWrites) throw new Error('quota');
      super.setItem(k, v);
    }
  }
  it('a failed save returns false, keeps nothing and does not resurrect after reload', async () => {
    const storage = new FailingMem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    storage.failWrites = true;
    expect(await p.setByok(CRED)).toBe(false);
    expect(p.byok()).toBeNull();
    storage.failWrites = false;
    expect((await persistence(storage, keys).load()).byok).toBeNull();
  });
  it('a failed save keeps the previously saved credential (memory matches storage)', async () => {
    const storage = new FailingMem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    expect(await p.setByok(CRED)).toBe(true);
    storage.failWrites = true;
    expect(await p.setByok({ provider: 'claude', key: KEYS.claude })).toBe(false);
    expect(p.byok()).toEqual(CRED);
    storage.failWrites = false;
    expect((await persistence(storage, keys).load()).byok).toEqual(CRED);
  });
  it('a failed removal returns false and the key stays saved (honest: it is still on disk)', async () => {
    const storage = new FailingMem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    await p.setByok(CRED);
    storage.failWrites = true;
    expect(await p.setByok(null)).toBe(false);
    expect(p.byok()).toEqual(CRED);
    storage.failWrites = false;
    expect((await persistence(storage, keys).load()).byok).toEqual(CRED);
    expect(await p.setByok(null)).toBe(true);
    expect((await persistence(storage, keys).load()).byok).toBeNull();
  });
  it('concurrent save (failing) + remove: removal really removes, nothing is resurrected', async () => {
    class FailNext extends Mem {
      failNext = 0;
      setItem(k: string, v: string) {
        if (this.failNext > 0) { this.failNext--; throw new Error('quota'); }
        super.setItem(k, v);
      }
    }
    const storage = new FailNext();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    expect(await p.setByok(CRED)).toBe(true); // A saved
    storage.failNext = 1; // the next write (save B) fails
    const saveB = p.setByok({ provider: 'claude', key: KEYS.claude });
    const remove = p.setByok(null); // started before save B has finished
    expect(await saveB).toBe(false);
    expect(await remove).toBe(true);
    expect(p.byok()).toBeNull();
    expect((await persistence(storage, keys).load()).byok).toBeNull();
  });
  it('concurrent save + save: the last one wins in memory and on disk', async () => {
    const storage = new FailingMem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    const a = p.setByok(CRED);
    const b = p.setByok({ provider: 'claude', key: KEYS.claude });
    expect(await a).toBe(true);
    expect(await b).toBe(true);
    expect(p.byok()?.provider).toBe('claude');
    expect((await persistence(storage, keys).load()).byok?.provider).toBe('claude');
  });
  it('removal on a phone that cannot store is trivially complete', async () => {
    const memOnly = new AppPersistence(null, () => collectSaved(new SyntheticSessionState(), null));
    expect(await memOnly.setByok(null)).toBe(true);
  });
});

describe('financial egress: only allowlisted verdict facts go out, for sample and live data, all providers', () => {
  const makeFor = (live: boolean | 'sample', provider: ByokProviderId) => {
    const post = vi.fn(async () => ({ status: 200, body: okBody('That would push you past your dining limit.') }));
    const state = new SyntheticSessionState();
    if (live) {
      expect(state.setLiveBank({ ownCents: 500_000, fetchedAtIso: new Date().toISOString(), sample: live === 'sample' })).toEqual({ ok: true });
    }
    const client = createExplainClient({ post } as never, () => ({ provider, key: KEYS[provider] }));
    const s = new PocketCapCheckoutSession(new PocketCapShellController({ adapter: new BrowserHarnessBridgeAdapter() }), {
      sharedState: state, explain: { client, route: provider },
    });
    return { s, post };
  };
  it.each(BYOK_PROVIDER_IDS)('%s: sample data sends the facts once', async (provider) => {
    const { s, post } = makeFor(false, provider);
    await s.submitTranscript(phrase('no'), 'fixture');
    await tick(20);
    expect(post).toHaveBeenCalledTimes(1);
  });
  it.each(BYOK_PROVIDER_IDS)('%s: a live source (ether.fi or wallet, sample account too) sends only the allowlisted facts, once', async (provider) => {
    for (const live of [true, 'sample'] as const) {
      const { s, post } = makeFor(live, provider);
      await s.submitTranscript(phrase('no'), 'fixture');
      await tick(20);
      expect(post).toHaveBeenCalledTimes(1);
      const sent = JSON.stringify(post.mock.calls[0]);
      // The live balance itself is never a field; only derived verdict facts are.
      expect(sent).not.toContain('500000');
      expect(sent).not.toMatch(/merchant|iban|token|account/i);
    }
  });
  it('the policy is stated in the Settings copy', () => {
    expect(BYOK_COPY.egress).toMatch(/only the verdict facts/);
    expect(BYOK_COPY.egress).toMatch(/Transactions, account details and keys are never part of them/);
    expect(BYOK_COPY.sectionNote).not.toMatch(/only changes the wording/);
    expect(BYOK_COPY.sectionNote).toMatch(/reads what you say/);
    expect(BYOK_COPY.sectionNote).toMatch(/Two Cents Plan or your own API key/);
  });
});
