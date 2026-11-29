/**
 * SERVER-ONLY, TEST/DEMO-ONLY (never import from client code). Deterministic stand-in for the
 * three explanation provider APIs: NO network, NO real keys. It is an injectable `BffFetch`
 * for `createBffServer({ fetch })` / `handleExplain`.
 *
 * It accepts only the three fixed URLs in EXPLAIN_UPSTREAMS, checks the provider-specific
 * auth header shape, and answers with a provider-shaped body whose sentence is built ONLY
 * from the facts of the prompt (so it passes checkout/guard.ts). Every call is recorded with
 * the auth header value redacted. Failures can be scripted per provider.
 *
 * SPEECH ROUTE (mock): it also accepts the fixed STT upstream URL. It checks the auth shape and
 * that the body is multipart with a WAV file part of plausible size, records the call (audio
 * LENGTH only, never the bytes) and answers with a provider-shaped JSON whose text comes from a
 * SCRIPTED phrase list that the caller supplies and that is cycled in order. NOTHING here
 * recognises audio: the audio content is never inspected beyond its container header and size.
 */
import { EXPLAIN_PROVIDERS, type ExplainProvider } from '../contracts/index.ts';
import { EXPLAIN_KEY_ENV, EXPLAIN_UPSTREAMS, type BffEnv, type BffFetch } from './explainService.ts';
import {
  MAX_STT_PCM_BYTES,
  MAX_TRANSCRIPT_CHARS,
  MIN_STT_PCM_BYTES,
  STT_KEY_ENV,
  STT_UPSTREAMS,
} from './stt.ts';

/** Obviously fake placeholder keys. They are NOT secrets and match no secret pattern. */
export const MOCK_KEY_PREFIX = 'mock-key-not-a-secret-' as const;

export function mockExplainEnv(): BffEnv {
  const env: Record<string, string> = {};
  for (const p of EXPLAIN_PROVIDERS) env[EXPLAIN_KEY_ENV[p]] = `${MOCK_KEY_PREFIX}${p}`;
  return env;
}

/** Placeholder key for the mock speech route (not a secret; matches no secret pattern). */
export const MOCK_SPEECH_KEY = `${MOCK_KEY_PREFIX}speech` as const;

/** Env for a BFF whose explanation routes AND mock speech route are enabled (placeholders only). */
export function mockSpeechEnv(): BffEnv {
  return {
    ...mockExplainEnv(),
    POCKETCAP_STT_ENABLED: '1',
    POCKETCAP_STT_PROVIDER: 'openai',
    [STT_KEY_ENV.openai]: MOCK_SPEECH_KEY,
  };
}

/**
 * Default scripted phrase list: the three English fixture phrases of the app, in the order
 * NO, YES, CLARIFY. They are returned as text on a schedule; no audio is ever recognised.
 */
export const DEFAULT_MOCK_SPEECH_SCRIPT: readonly string[] = Object.freeze([
  'Headphones for 150 euros',
  'Groceries eighteen euros fifty',
  'New headphones',
]);

export type MockSpeechFailure = 'http_error' | 'timeout' | 'malformed' | 'empty' | 'over_long';

export interface MockSpeechBehavior {
  /** Scripted failure; omitted = answer with the next scripted phrase. */
  readonly failure?: MockSpeechFailure;
  /** When set, a good answer is held until this promise settles. Aborts still win. */
  readonly gate?: Promise<unknown>;
}

export interface MockSpeechCall {
  readonly url: string;
  readonly method: string | undefined;
  /** Header names -> values, with the auth header value replaced by REDACTED. */
  readonly headers: Readonly<Record<string, string>>;
  readonly authShapeOk: boolean;
  /** True iff the body is multipart with a `file` part that has a RIFF/WAVE header. */
  readonly wavPartOk: boolean;
  /** Length of the audio data inside the WAV part (WAV header excluded). The bytes are never kept. */
  readonly audioBytes: number;
  /** True iff the call was answered with a scripted phrase. */
  readonly answeredWithPhrase: boolean;
}

export type MockFailure =
  | 'http_error'
  | 'timeout'
  | 'malformed'
  | 'contradiction'
  | 'invented_figure';

export interface MockScript {
  /** Scripted failure; omitted = a good answer. */
  readonly failure?: MockFailure;
  /** When set, the (good) answer is held until this promise settles. Aborts still win. */
  readonly gate?: Promise<unknown>;
}

export const REDACTED = '[REDACTED]' as const;

export interface MockUpstreamCall {
  readonly url: string;
  /** null when the URL is not one of the three fixed upstreams (the call is rejected). */
  readonly provider: ExplainProvider | null;
  readonly method: string | undefined;
  /** Header names -> values, with the auth header value replaced by REDACTED. */
  readonly headers: Readonly<Record<string, string>>;
  /** True iff the auth header had the right shape for the provider. */
  readonly authShapeOk: boolean;
  /** Parsed JSON request body (auth is never in the body); null when not JSON. */
  readonly body: unknown;
  /** The facts prompt text the upstream received (user message). */
  readonly prompt: string | null;
}

export interface MockUpstreamOptions {
  /** Scripted phrases returned (cycled in order) by the mock speech route. */
  readonly mockSpeechScript?: readonly string[];
  /**
   * Optional artificial answer delay in ms per route (default 0 = unchanged behaviour). Used only by
   * the latency bench to label an injected mock delay; an abort still wins during the delay.
   */
  readonly delayMs?: { readonly explain?: number; readonly stt?: number };
}

export interface MockUpstream {
  readonly fetch: BffFetch;
  readonly calls: readonly MockUpstreamCall[];
  /** Calls made to the fixed STT upstream URL (audio length only; never the bytes). */
  readonly speechCalls: readonly MockSpeechCall[];
  /** Replaces the scripted phrase list and restarts the cycle. */
  setMockSpeechScript(phrases: readonly string[]): void;
  /** Persistent speech behavior (like `script` for explanations); null clears it. */
  scriptSpeech(behavior: MockSpeechBehavior | null): void;
  /** One-shot behaviors consumed in order by the next speech calls, before any persistent one. */
  queueSpeech(behavior: MockSpeechBehavior): void;
  callsTo(provider: ExplainProvider): readonly MockUpstreamCall[];
  script(provider: ExplainProvider, script: MockScript | null): void;
  reset(): void;
}

const URL_TO_PROVIDER = new Map<string, ExplainProvider>(
  EXPLAIN_PROVIDERS.map((p) => [EXPLAIN_UPSTREAMS[p], p] as const),
);

function normalizeHeaders(h: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (h instanceof Headers) {
    h.forEach((v, k) => {
      out[k.toLowerCase()] = v;
    });
  } else if (typeof h === 'object' && h !== null) {
    for (const [k, v] of Object.entries(h as Record<string, unknown>)) out[k.toLowerCase()] = String(v);
  }
  return out;
}

function parsePrompt(body: unknown): string | null {
  const o = body as { messages?: Array<{ role?: unknown; content?: unknown }> } | null;
  const msgs = o?.messages;
  if (!Array.isArray(msgs)) return null;
  const user = msgs.find((m) => m?.role === 'user');
  return typeof user?.content === 'string' ? user.content : null;
}

function promptFields(prompt: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of prompt.split('\n')) {
    const i = line.indexOf(': ');
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 2);
  }
  return out;
}

function goodSentence(provider: ExplainProvider, f: Record<string, string>): string {
  // Only the verdict and the purchase amount from the prompt; words chosen to pass guard.ts.
  const tag = `Mock ${provider} route:`;
  return f.verdict === 'YES'
    ? `${tag} ${f.purchase} is covered by what you have left to spend.`
    : `${tag} holding off on ${f.purchase} keeps your plan intact.`;
}

function badSentence(kind: 'contradiction' | 'invented_figure', provider: ExplainProvider, f: Record<string, string>): string {
  const tag = `Mock ${provider} route:`;
  if (kind === 'invented_figure') return `${tag} this leaves you with €7777.77 to spend.`;
  return f.verdict === 'YES'
    ? `${tag} you should avoid this purchase.`
    : `${tag} go ahead, it is affordable.`;
}

function wrap(provider: ExplainProvider, text: string): Response {
  const body =
    provider === 'claude'
      ? { content: [{ type: 'text', text }] }
      : { choices: [{ message: { role: 'assistant', content: text } }] };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

function abortError(): Error {
  const e = new Error('aborted');
  e.name = 'AbortError';
  return e;
}

function sleepUnlessAborted(ms: number, signal: AbortSignal | null | undefined): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Resolves when `p` settles; rejects as soon as `signal` aborts. */
function untilAborted<T>(p: Promise<T> | null, signal: AbortSignal | null | undefined): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    signal?.addEventListener('abort', () => reject(abortError()), { once: true });
    p?.then(resolve, reject);
  });
}

async function handleMockSpeech(
  url: string,
  init: RequestInit,
  state: {
    phrases: readonly string[];
    next: number;
    persistent: MockSpeechBehavior | null;
    queue: MockSpeechBehavior[];
    calls: MockSpeechCall[];
    delayMs: number;
  },
): Promise<Response> {
  const headers = normalizeHeaders(init.headers);
  const authShapeOk = headers.authorization === `Bearer ${MOCK_SPEECH_KEY}`;
  const redacted = { ...headers };
  for (const n of ['x-api-key', 'authorization']) if (n in redacted) redacted[n] = REDACTED;
  let wavPartOk = false;
  let audioBytes = 0;
  const form = init.body;
  if (form instanceof FormData) {
    const file = form.get('file');
    if (typeof file === 'object' && file !== null && typeof (file as Blob).arrayBuffer === 'function') {
      const blob = file as Blob;
      const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
      const ascii = (o: number, n: number): string => String.fromCharCode(...head.subarray(o, o + n));
      const plausible = blob.size >= 44 + MIN_STT_PCM_BYTES && blob.size <= 44 + MAX_STT_PCM_BYTES;
      wavPartOk = head.byteLength === 12 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE' && plausible;
      audioBytes = Math.max(0, blob.size - 44);
    }
  }
  const record = (answeredWithPhrase: boolean): void => {
    state.calls.push({ url, method: init.method, headers: redacted, authShapeOk, wavPartOk, audioBytes, answeredWithPhrase });
  };
  if (init.method !== 'POST' || !authShapeOk || !wavPartOk) {
    record(false);
    return new Response(JSON.stringify({ error: 'mock_unauthorized_or_bad_request' }), { status: 401 });
  }
  const behavior = state.queue.shift() ?? state.persistent ?? {};
  const signal = init.signal;
  if (state.delayMs > 0) await sleepUnlessAborted(state.delayMs, signal);
  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (behavior.failure === 'http_error') {
    record(false);
    return json({ error: 'mock_http_error' }, 500);
  }
  if (behavior.failure === 'timeout') {
    record(false);
    return untilAborted<Response>(null, signal);
  }
  if (behavior.failure === 'malformed') {
    record(false);
    return json({ unexpected: 'mock malformed shape' });
  }
  if (behavior.failure === 'empty') {
    record(false);
    return json({ text: '   ' });
  }
  if (behavior.failure === 'over_long') {
    record(false);
    return json({ text: 'x'.repeat(MAX_TRANSCRIPT_CHARS + 1) });
  }
  if (behavior.gate) await untilAborted(behavior.gate, signal);
  if (signal?.aborted) throw abortError();
  const phrases = state.phrases.length > 0 ? state.phrases : DEFAULT_MOCK_SPEECH_SCRIPT;
  const text = phrases[state.next % phrases.length] as string;
  state.next += 1;
  record(true);
  return json({ text });
}

export function createMockUpstream(options: MockUpstreamOptions = {}): MockUpstream {
  const calls: MockUpstreamCall[] = [];
  const scripts = new Map<ExplainProvider, MockScript>();
  const speech = {
    phrases: options.mockSpeechScript && options.mockSpeechScript.length > 0 ? [...options.mockSpeechScript] : [...DEFAULT_MOCK_SPEECH_SCRIPT],
    next: 0,
    persistent: null as MockSpeechBehavior | null,
    queue: [] as MockSpeechBehavior[],
    calls: [] as MockSpeechCall[],
    delayMs: options.delayMs?.stt ?? 0,
  };
  const explainDelayMs = options.delayMs?.explain ?? 0;

  const fetchImpl: BffFetch = async (url, init) => {
    if (url === STT_UPSTREAMS.openai) return handleMockSpeech(url, init, speech);
    const provider = URL_TO_PROVIDER.get(url) ?? null;
    const headers = normalizeHeaders(init.headers);
    const authName = provider === 'claude' ? 'x-api-key' : 'authorization';
    const authValue = headers[authName];
    const authShapeOk =
      provider === 'claude'
        ? typeof authValue === 'string' && authValue.startsWith(MOCK_KEY_PREFIX) && headers['anthropic-version'] !== undefined
        : provider !== null && typeof authValue === 'string' && authValue.startsWith(`Bearer ${MOCK_KEY_PREFIX}`);
    const redacted = { ...headers };
    for (const n of ['x-api-key', 'authorization']) if (n in redacted) redacted[n] = REDACTED;
    let body: unknown = null;
    try {
      body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    } catch {
      body = null;
    }
    const prompt = provider ? parsePrompt(body) : null;
    calls.push({ url, provider, method: init.method, headers: redacted, authShapeOk, body, prompt });

    if (provider === null) throw new Error('mock upstream: URL not allowed');
    if (init.method !== 'POST' || !authShapeOk || prompt === null) {
      return new Response(JSON.stringify({ error: 'mock_unauthorized_or_bad_request' }), { status: 401 });
    }
    const script = scripts.get(provider) ?? {};
    const facts = promptFields(prompt);
    const signal = init.signal;
    if (explainDelayMs > 0) await sleepUnlessAborted(explainDelayMs, signal);

    if (script.failure === 'http_error') return new Response(JSON.stringify({ error: 'mock_http_error' }), { status: 500 });
    if (script.failure === 'timeout') return untilAborted<Response>(null, signal);
    if (script.failure === 'malformed') {
      return new Response(JSON.stringify({ unexpected: 'mock malformed shape' }), { status: 200 });
    }
    const text =
      script.failure === 'contradiction' || script.failure === 'invented_figure'
        ? badSentence(script.failure, provider, facts)
        : goodSentence(provider, facts);
    if (script.gate) await untilAborted(script.gate, signal);
    return wrap(provider, text);
  };

  return {
    fetch: fetchImpl,
    calls,
    speechCalls: speech.calls,
    setMockSpeechScript(phrases) {
      speech.phrases = phrases.length > 0 ? [...phrases] : [...DEFAULT_MOCK_SPEECH_SCRIPT];
      speech.next = 0;
    },
    scriptSpeech(behavior) {
      speech.persistent = behavior;
    },
    queueSpeech(behavior) {
      speech.queue.push(behavior);
    },
    callsTo: (p) => calls.filter((c) => c.provider === p),
    script(provider, script) {
      if (script === null) scripts.delete(provider);
      else scripts.set(provider, script);
    },
    reset() {
      calls.length = 0;
      scripts.clear();
      speech.calls.length = 0;
      speech.queue.length = 0;
      speech.persistent = null;
      speech.next = 0;
    },
  };
}
