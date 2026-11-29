/**
 * REAL speech route (hosted build): press-to-talk clip -> consent + saved key -> Worker POST /v1/stt (faked transport,
 * nothing touches the network) -> transcript -> the SAME pipeline as typed text (closed-world gate + validator when a
 * key reads the purchase, else the local parser) -> engine. A provider without speech, no key, or no consent send nothing.
 */
import { describe, expect, it } from 'vitest';
import {
  BFF_MAX_STT_BYTES, BffClientError, createInterpretClient, createLiveSttClient, type BffTransport, type BffTransportResponse,
} from '../src/bff/index.ts';
import { VOICE_TEXT, type ByokCredential } from '../src/app/byokKeys.ts';
import {
  BrowserHarnessBridgeAdapter, PocketCapCheckoutSession, PocketCapShellController, PocketCapSpeechCheckout, SPEECH_FAILURE_TEXT,
  SPEECH_VOICE_TEXT, startCheckoutShell, type SpeechAvailability,
} from '../src/shell/index.ts';

const KEYS = {
  openai: 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-abcd',
  claude: 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-abcd',
  openrouter: `sk-or-${'v'}1-${'0123456789abcdef'.repeat(4)}`,
} as const;
const cred = (p: keyof typeof KEYS): ByokCredential => ({ provider: p, key: KEYS[p] });
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i += 1) {
    if (cond()) return;
    await tick(5);
  }
  throw new Error(`timed out waiting for ${what}`);
}

interface Call { path: string; headers: Record<string, string>; json: unknown; pcmBytes: number | null }
type Reply = (call: Call, signal: AbortSignal) => Promise<BffTransportResponse>;
function fake(reply: Reply): { transport: BffTransport; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    transport: {
      async post(path, payload, signal) {
        const call: Call = {
          path, headers: { ...(payload.headers ?? {}) }, json: 'json' in payload ? payload.json : null,
          pcmBytes: 'pcm' in payload ? payload.pcm.byteLength : null,
        };
        calls.push(call);
        return reply(call, signal);
      },
    },
  };
}
const heard = (text: string, provider = 'openai'): Reply => async (c) =>
  c.path === '/v1/stt' ? { status: 200, body: { text, provider } } : { status: 503, body: { error: 'unavailable' } };

async function rig(opts: {
  reply: Reply; credential?: ByokCredential | null; consent?: boolean; locale?: 'en' | 'fr' | 'bn'; interpret?: boolean; timeoutMs?: number;
}) {
  const f = fake(opts.reply);
  let credential: ByokCredential | null = opts.credential === undefined ? cred('openai') : opts.credential;
  const adapter = new BrowserHarnessBridgeAdapter();
  const controller = new PocketCapShellController({ adapter, ...(opts.locale ? { locale: opts.locale } : {}) });
  const session = new PocketCapCheckoutSession(controller, {
    ...(opts.interpret ? { interpret: { client: createInterpretClient(f.transport, () => credential), credential: () => credential } } : {}),
  });
  await startCheckoutShell(controller, session);
  const availability = (): SpeechAvailability =>
    credential === null ? { ok: false, reason: 'no_key' }
      : credential.provider === 'claude' ? { ok: false, reason: 'provider_unsupported' }
        : { ok: true, provider: credential.provider === 'openai' ? 'OpenAI' : 'OpenRouter' };
  const speech = new PocketCapSpeechCheckout(controller, session, {
    client: createLiveSttClient(f.transport, () => credential),
    live: { availability },
    ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
  });
  if (opts.consent !== false) speech.setConsent(true);
  return { ...f, adapter, controller, session, speech, setCredential: (c: ByokCredential | null) => { credential = c; } };
}
type Rig = Awaited<ReturnType<typeof rig>>;

async function capture(r: Rig, frames = 10): Promise<void> {
  expect(await r.controller.startPttListening()).toBe(true);
  for (let i = 0; i < frames; i += 1) r.adapter.emitSyntheticPcmFrame(3200);
  await r.controller.stopPttListening();
}
const sttCalls = (r: Rig): Call[] => r.calls.filter((c) => c.path === '/v1/stt');

describe('createLiveSttClient', () => {
  it('sends raw PCM with consent, locale, provider and key headers; reads {text, provider}', async () => {
    const { transport, calls } = fake(heard('hola'));
    const c = createLiveSttClient(transport, () => cred('openrouter'));
    const out = await c.transcribe(new Uint8Array(3200), { signal: new AbortController().signal, consent: true, locale: 'es' });
    expect(out).toEqual({ transcript: 'hola', provider: 'openai' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ path: '/v1/stt', pcmBytes: 3200 });
    expect(calls[0]!.headers).toEqual({
      'x-pocketcap-stt-consent': 'granted',
      'x-pocketcap-locale': 'es',
      'x-user-ai-provider': 'openrouter',
      'x-user-ai-key': KEYS.openrouter,
    });
  });

  it('on the Two Cents Plan (no key of your own) the clip carries no key headers; the transport adds the plan header', async () => {
    const { transport, calls } = fake(heard('hola', 'openrouter'));
    const c = createLiveSttClient(transport, () => null, () => true);
    const out = await c.transcribe(new Uint8Array(3200), { signal: new AbortController().signal, consent: true, locale: 'es' });
    expect(out).toEqual({ transcript: 'hola', provider: 'openrouter' });
    expect(calls[0]!.headers).toEqual({ 'x-pocketcap-stt-consent': 'granted', 'x-pocketcap-locale': 'es' });
    // With neither a key nor the plan, nothing is sent.
    const none = createLiveSttClient(transport, () => null, () => false);
    await expect(none.transcribe(new Uint8Array(3200), { signal: new AbortController().signal, consent: true })).rejects.toBeInstanceOf(BffClientError);
    expect(calls).toHaveLength(1);
    // A plan that has ended (402) is reported in plain words, never as a provider message.
    const ended = fake(async () => ({ status: 402, body: { error: 'plan_required' } }));
    await expect(createLiveSttClient(ended.transport, () => null, () => true).transcribe(new Uint8Array(3200), { signal: new AbortController().signal, consent: true }))
      .rejects.toMatchObject({ status: 402 });
  });

  it('voice copy: the plan sentence names the Two Cents server and its AI provider, never "your key"', () => {
    expect(VOICE_TEXT.consentPlan).toMatch(/Two Cents server and its AI provider/);
    expect(VOICE_TEXT.consentPlan).not.toMatch(/your key/);
    expect(VOICE_TEXT.consentOffPlan).toMatch(/Voice is off/);
    expect(SPEECH_FAILURE_TEXT.planRequired).toMatch(/Two Cents Plan or trial, or your own API key/);
  });

  it('rejects without any call: no consent, no credential, empty / odd / too long clip', async () => {
    const { transport, calls } = fake(heard('x'));
    const sig = new AbortController().signal;
    const c = createLiveSttClient(transport, () => cred('openai'));
    await expect(c.transcribe(new Uint8Array(3200), { signal: sig, consent: false })).rejects.toBeInstanceOf(BffClientError);
    await expect(createLiveSttClient(transport, () => null).transcribe(new Uint8Array(3200), { signal: sig, consent: true })).rejects.toBeInstanceOf(BffClientError);
    for (const n of [0, 3201, BFF_MAX_STT_BYTES + 2]) {
      await expect(c.transcribe(new Uint8Array(n), { signal: sig, consent: true })).rejects.toBeInstanceOf(BffClientError);
    }
    expect(calls).toHaveLength(0);
  });

  it('turns a Worker error into BffClientError with status and the Worker code only', async () => {
    const { transport } = fake(async () => ({ status: 400, body: { error: 'provider_unsupported', detail: 'x' } }));
    const c = createLiveSttClient(transport, () => cred('openai'));
    await expect(c.transcribe(new Uint8Array(3200), { signal: new AbortController().signal, consent: true })).rejects.toMatchObject({ status: 400, code: 'provider_unsupported' });
  });
});

describe('speech with a key: transcript -> the same pipeline as typed text', () => {
  it('local parser (no model reading): transcript -> engine verdict; the view names the provider and what was heard', async () => {
    const r = await rig({ reply: heard('headphones for 150 euros') });
    await capture(r);
    await until(() => r.session.getView().result !== null, 'verdict');
    expect(sttCalls(r)).toHaveLength(1);
    expect(r.calls).toHaveLength(1); // no other request
    const v = r.session.getView();
    expect(v.inputSource).toBe('speech');
    expect(v.transcript).toBe('headphones for 150 euros');
    expect(v.speechProvider).toBe('OpenAI');
    expect(v.inputLabel).toMatch(/Heard by OpenAI with your key/);
    expect(v.inputLabel).not.toMatch(/MOCK|scripted/i);
    expect(v.result).toMatchObject({ kind: 'CHECKOUT', decision: 'NO', amountCents: 15000, categoryId: 'electronics' });
    expect(r.speech.getView()).toMatchObject({ status: 'DONE', transcript: 'headphones for 150 euros', provider: 'OpenAI', consent: true, available: true });
    const hint = r.controller.getSnapshot().card!.actionHintLine;
    expect(hint).toBe('Tap: Save · voice');
  });

  it('the locale of the shell is the language hint', async () => {
    const r = await rig({ reply: heard('x'), locale: 'fr' });
    await capture(r);
    await until(() => r.speech.getView().status === 'DONE', 'done');
    expect(sttCalls(r)[0]!.headers['x-pocketcap-locale']).toBe('fr');
  });

  it('with the key reading purchases (Arm B) the transcript goes through /v1/interpret, the validator and the gate', async () => {
    const reply: Reply = async (c) => {
      if (c.path === '/v1/stt') return { status: 200, body: { text: 'groceries 18.50 euros', provider: 'openrouter' } };
      return { status: 200, body: { action: 'RESOLVE', amountCents: 1850, amountSpan: '18.50 euros', categoryId: 'groceries' } };
    };
    const r = await rig({ reply, credential: cred('openrouter'), interpret: true });
    await capture(r);
    await until(() => r.session.getView().result !== null, 'verdict');
    expect(r.calls.map((c) => c.path)).toEqual(['/v1/stt', '/v1/interpret']);
    expect(r.session.getView().result).toMatchObject({ kind: 'CHECKOUT', amountCents: 1850, categoryId: 'groceries' });
    expect(r.session.getView().interpretation).toEqual({ provider: 'openrouter', mode: 'READ_BY_PROVIDER' });
    expect(r.session.getView().speechProvider).toBe('OpenRouter');
  });

  it('a transcript the gate rejects (invented amount) becomes CLARIFY: speech never skips the gate', async () => {
    const reply: Reply = async (c) => {
      if (c.path === '/v1/stt') return { status: 200, body: { text: 'groceries 18.50 euros', provider: 'openai' } };
      return { status: 200, body: { action: 'RESOLVE', amountCents: 9999, amountSpan: '99.99 euros', categoryId: 'groceries' } };
    };
    const r = await rig({ reply, interpret: true });
    await capture(r);
    await until(() => r.session.getView().result !== null, 'verdict');
    expect(r.session.getView().result).toMatchObject({ decision: 'CLARIFY', amountCents: null });
  });

  it('a transcript with no amount is CLARIFY on the local parser too', async () => {
    const r = await rig({ reply: heard('something nice') });
    await capture(r);
    await until(() => r.session.getView().result !== null, 'verdict');
    expect(r.session.getView().result?.decision).toBe('CLARIFY');
  });
});

describe('voice is not set up: nothing is sent, the person is told why', () => {
  it('no key: the exact message, BLOCKED, zero requests, a card on the glasses', async () => {
    const r = await rig({ reply: heard('x'), credential: null });
    await capture(r);
    await until(() => r.speech.getView().status === 'BLOCKED', 'blocked');
    expect(r.speech.getView().failure).toBe("Voice needs the Two Cents Plan or your own API key. Set one up in Settings, or type what you'd buy.");
    expect(r.speech.getView().failure).toBe(VOICE_TEXT.noKey);
    expect(r.calls).toHaveLength(0);
    expect(r.session.getView().result).toBeNull();
    await until(() => /voice needs ai/i.test(r.controller.getSnapshot().card?.headlineLine ?? ''), 'card');
  });

  it('provider without speech (Claude): "Voice needs an OpenAI key (or switch provider)." and zero requests', async () => {
    const r = await rig({ reply: heard('x'), credential: cred('claude') });
    await capture(r);
    await until(() => r.speech.getView().status === 'BLOCKED', 'blocked');
    expect(r.speech.getView().failure).toBe('Voice needs an OpenAI key (or switch provider).');
    expect(r.calls).toHaveLength(0);
  });

  it('consent off: BLOCKED with the consent sentence naming the provider, zero requests; turning it on lets the next clip through', async () => {
    const r = await rig({ reply: heard('headphones for 150 euros'), consent: false });
    await capture(r);
    await until(() => r.speech.getView().status === 'BLOCKED', 'blocked');
    expect(r.speech.getView().failure).toBe(SPEECH_VOICE_TEXT.consentOff('OpenAI'));
    expect(r.speech.getView().failure).toContain("Two Cents doesn't keep it.");
    expect(r.calls).toHaveLength(0);
    r.speech.setConsent(true);
    expect(r.speech.getView().status).toBe('IDLE');
    await capture(r);
    await until(() => r.session.getView().result !== null, 'verdict');
    expect(sttCalls(r)).toHaveLength(1);
  });

  it('the consent sentence is the owner copy', () => {
    expect(VOICE_TEXT.consent('OpenAI')).toBe("Your voice clip is sent to OpenAI with your key to turn it into text. Two Cents doesn't keep it.");
    expect(VOICE_TEXT.consent('OpenRouter')).toContain('OpenRouter');
  });

  it('refresh() clears a stale BLOCKED message after the key changes', async () => {
    const r = await rig({ reply: heard('x'), credential: null });
    await capture(r);
    await until(() => r.speech.getView().status === 'BLOCKED', 'blocked');
    r.setCredential(cred('openai'));
    r.speech.refresh();
    expect(r.speech.getView().status).toBe('IDLE');
  });
});

describe('failures map to plain words; nothing is checked', () => {
  it.each([
    [401, 'key_rejected', SPEECH_FAILURE_TEXT.keyRejected],
    [429, 'key_quota', SPEECH_FAILURE_TEXT.keyQuota],
    [400, 'provider_unsupported', VOICE_TEXT.unsupported],
    [403, 'consent_required', SPEECH_FAILURE_TEXT.consent],
    [502, 'no_text', SPEECH_FAILURE_TEXT.noText],
  ])('Worker %i %s', async (status, error, text) => {
    const r = await rig({ reply: async () => ({ status, body: { error } }) });
    await capture(r);
    await until(() => r.speech.getView().status === 'FAILED', 'failed');
    expect(r.speech.getView().failure).toBe(text);
    expect(r.session.getView().result).toBeNull();
    expect(r.calls).toHaveLength(1); // no retry
  });
});

describe('stale-result fencing still holds on the live route', () => {
  it('a typed checkout that lands while the clip is in flight wins; the late transcript is never submitted', async () => {
    let release!: () => void;
    const gate = new Promise<void>((res) => (release = res));
    const r = await rig({ reply: async (c) => { await gate; return heard('headphones for 150 euros')(c, new AbortController().signal); } });
    await capture(r);
    await until(() => r.speech.getView().status === 'SENDING', 'sending');
    await r.session.submitTranscript('groceries 18.50 euros', 'typed');
    release();
    await tick(60);
    expect(r.session.getView().transcript).toBe('groceries 18.50 euros');
    expect(r.session.getView().inputSource).toBe('typed');
    expect(r.session.getView().speechProvider).toBeNull();
    expect(r.speech.getView().status).toBe('IDLE');
  });

  it('turning consent off while a clip is in flight aborts it and drops the late text', async () => {
    let release!: () => void;
    const gate = new Promise<void>((res) => (release = res));
    let aborted = false;
    const r = await rig({
      reply: async (c, signal) => {
        signal.addEventListener('abort', () => (aborted = true));
        await gate;
        return heard('headphones for 150 euros')(c, signal);
      },
    });
    await capture(r);
    await until(() => r.speech.getView().status === 'SENDING', 'sending');
    r.speech.setConsent(false);
    release();
    await tick(60);
    expect(aborted).toBe(true);
    expect(r.session.getView().result).toBeNull();
  });
});
