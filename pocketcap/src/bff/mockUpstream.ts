/**
 * SERVER-ONLY, TEST/DEMO-ONLY (never import from client code). Deterministic stand-in for the
 * three explanation provider APIs: NO network, NO real keys. It is an injectable `BffFetch`
 * for `createBffServer({ fetch })` / `handleExplain`.
 *
 * It accepts only the three fixed URLs in EXPLAIN_UPSTREAMS, checks the provider-specific
 * auth header shape, and answers with a provider-shaped body whose sentence is built ONLY
 * from the facts of the prompt (so it passes checkout/guard.ts). Every call is recorded with
 * the auth header value redacted. Failures can be scripted per provider.
 */
import { EXPLAIN_PROVIDERS, type ExplainProvider } from '../contracts/index.ts';
import { EXPLAIN_KEY_ENV, EXPLAIN_UPSTREAMS, type BffEnv, type BffFetch } from './explainService.ts';

/** Obviously fake placeholder keys. They are NOT secrets and match no secret pattern. */
export const MOCK_KEY_PREFIX = 'mock-key-not-a-secret-' as const;

export function mockExplainEnv(): BffEnv {
  const env: Record<string, string> = {};
  for (const p of EXPLAIN_PROVIDERS) env[EXPLAIN_KEY_ENV[p]] = `${MOCK_KEY_PREFIX}${p}`;
  return env;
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

export interface MockUpstream {
  readonly fetch: BffFetch;
  readonly calls: readonly MockUpstreamCall[];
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

/** Resolves when `p` settles; rejects as soon as `signal` aborts. */
function untilAborted<T>(p: Promise<T> | null, signal: AbortSignal | null | undefined): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    signal?.addEventListener('abort', () => reject(abortError()), { once: true });
    p?.then(resolve, reject);
  });
}

export function createMockUpstream(): MockUpstream {
  const calls: MockUpstreamCall[] = [];
  const scripts = new Map<ExplainProvider, MockScript>();

  const fetchImpl: BffFetch = async (url, init) => {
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
    callsTo: (p) => calls.filter((c) => c.provider === p),
    script(provider, script) {
      if (script === null) scripts.delete(provider);
      else scripts.set(provider, script);
    },
    reset() {
      calls.length = 0;
      scripts.clear();
    },
  };
}
