/**
 * SERVER-ONLY (never import from client code). Stateless POST /v1/explain handler.
 * Fixed upstream destinations, keys only from the injected server env, injectable fetch,
 * strict allowlist, no logging, no retry, no silent provider fallback.
 */
import {
  CURRENCY_SYMBOLS,
  ContractValidationError,
  validateExplainRequest,
  type ExplainProvider,
  type SupportedCurrency,
  type ExplainRequest,
  type ExplainResponse,
} from '../contracts/index.ts';
import { KNOWN_CATEGORY_IDS, OTHER_CATEGORY_ID } from '../checkout/categories.ts';

export const MAX_EXPLAIN_BODY_BYTES = 1024;
export const MAX_UPSTREAM_RESPONSE_BYTES = 64 * 1024;
export const MAX_UPSTREAM_TEXT_CHARS = 600;
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 2500;

export const EXPLAIN_UPSTREAMS: Readonly<Record<ExplainProvider, string>> = Object.freeze({
  claude: 'https://api.anthropic.com/v1/messages',
  openai: 'https://api.openai.com/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
});

export const DEFAULT_EXPLAIN_MODELS: Readonly<Record<ExplainProvider, string>> = Object.freeze({
  claude: 'claude-haiku-4-5',
  openai: 'gpt-4o-mini',
  openrouter: 'anthropic/claude-haiku-4.5',
});

export const EXPLAIN_KEY_ENV: Readonly<Record<ExplainProvider, string>> = Object.freeze({
  claude: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
});

const MODEL_ENV: Readonly<Record<ExplainProvider, string>> = {
  claude: 'POCKETCAP_CLAUDE_MODEL',
  openai: 'POCKETCAP_OPENAI_MODEL',
  openrouter: 'POCKETCAP_OPENROUTER_MODEL',
};

export type BffEnv = Readonly<Record<string, string | undefined>>;
export type BffFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface ExplainServiceConfig {
  readonly env: BffEnv;
  readonly fetch: BffFetch;
  readonly timeoutMs?: number;
}

export interface ServiceResult {
  readonly status: number;
  readonly body: unknown;
}

const err = (status: number, code: string): ServiceResult => ({ status, body: { error: code } });

const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/;

export function modelFor(provider: ExplainProvider, env: BffEnv): string {
  const override = env[MODEL_ENV[provider]];
  return override !== undefined && MODEL_RE.test(override) ? override : DEFAULT_EXPLAIN_MODELS[provider];
}

export function isProviderConfigured(provider: ExplainProvider, env: BffEnv): boolean {
  const key = env[EXPLAIN_KEY_ENV[provider]];
  return typeof key === 'string' && key.length >= 8;
}

/** The system prompt names only the profile's own currency and its symbol; amounts come from the facts. */
export function systemPromptFor(currency: SupportedCurrency): string {
  return (
    'You write ONE short sentence (max 140 characters) in the requested locale explaining a spending ' +
    'verdict to the user. The verdict and amounts are already decided: never change or contradict the ' +
    `verdict. Use no figures except ${currency} amounts given in the facts, written like ${CURRENCY_SYMBOLS[currency]}12.50. No markup, no ` +
    'URLs, no questions, no advice that differs from the verdict.'
  );
}

export function buildFactsPrompt(req: ExplainRequest): string {
  const f = req.facts;
  const eur = (c: number) => `${CURRENCY_SYMBOLS[f.currency]}${(c / 100).toFixed(2)}`;
  return [
    `locale: ${req.locale}`,
    `verdict: ${f.verdict}`,
    `reason: ${f.reasonCode}`,
    `category: ${f.categoryId}`,
    `purchase: ${eur(f.amountCents)}`,
    `safe_to_spend_before: ${eur(f.safeBeforeCents)}`,
    `safe_to_spend_after: ${eur(f.safeAfterCents)}`,
    `existing_shortfall: ${eur(f.preExistingShortfallCents)}`,
    `projected_shortfall: ${eur(f.projectedShortfallCents)}`,
    `goal_impact: ${eur(f.goalImpactCents)}`,
  ].join('\n');
}

function buildUpstream(req: ExplainRequest, env: BffEnv): { url: string; init: RequestInit } {
  const provider = req.provider;
  const key = env[EXPLAIN_KEY_ENV[provider]] as string;
  const model = modelFor(provider, env);
  const user = buildFactsPrompt(req);
  if (provider === 'claude') {
    return {
      url: EXPLAIN_UPSTREAMS.claude,
      init: {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 120,
          system: systemPromptFor(req.facts.currency),
          messages: [{ role: 'user', content: user }],
        }),
      },
    };
  }
  return {
    url: EXPLAIN_UPSTREAMS[provider],
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        max_tokens: 120,
        messages: [
          { role: 'system', content: systemPromptFor(req.facts.currency) },
          { role: 'user', content: user },
        ],
      }),
    },
  };
}

export function extractProviderText(provider: ExplainProvider, data: unknown): string | null {
  const o = data as Record<string, unknown> | null;
  if (typeof o !== 'object' || o === null) return null;
  if (provider === 'claude') {
    const c = o.content;
    if (!Array.isArray(c) || c.length === 0) return null;
    const first = c[0] as { type?: unknown; text?: unknown } | null;
    return first && first.type === 'text' && typeof first.text === 'string' ? first.text : null;
  }
  const ch = o.choices;
  if (!Array.isArray(ch) || ch.length === 0) return null;
  const msg = (ch[0] as { message?: { content?: unknown } } | null)?.message;
  return msg && typeof msg.content === 'string' ? msg.content : null;
}

/** Reads a response body with a hard byte cap; null when exceeded. */
export async function readCapped(res: Response, maxBytes: number): Promise<string | null> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Validates the raw body bytes at the service boundary (size, JSON, allowlist, category). */
export function parseExplainBody(raw: Uint8Array): ExplainRequest | ServiceResult {
  if (raw.byteLength === 0 || raw.byteLength > MAX_EXPLAIN_BODY_BYTES) return err(413, 'body_size');
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    return err(400, 'invalid_json');
  }
  let req: ExplainRequest;
  try {
    req = validateExplainRequest(json);
  } catch (e) {
    if (e instanceof ContractValidationError) return err(400, 'invalid_request');
    return err(400, 'invalid_request');
  }
  const cat = req.facts.categoryId;
  if (cat !== OTHER_CATEGORY_ID && !(KNOWN_CATEGORY_IDS as readonly string[]).includes(cat)) {
    return err(400, 'invalid_category');
  }
  if (req.facts.verdict !== 'YES' && req.facts.verdict !== 'NO') return err(400, 'verdict_not_explainable');
  if (req.facts.dataMode === 'KEYLESS_FIXTURE') return err(409, 'keyless_fixture');
  return req;
}

export async function handleExplain(
  raw: Uint8Array,
  config: ExplainServiceConfig,
  signal?: AbortSignal,
): Promise<ServiceResult> {
  const parsed = parseExplainBody(raw);
  if (!('schemaVersion' in parsed)) return parsed;
  const req = parsed;

  // Keyless: zero outbound calls. Never substitute another provider.
  if (!isProviderConfigured(req.provider, config.env)) return err(503, 'provider_unconfigured');

  const { url, init } = buildUpstream(req, config.env);
  const timeoutMs = config.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const onAbort = () => ctl.abort();
  if (signal) {
    if (signal.aborted) ctl.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await config.fetch(url, { ...init, signal: ctl.signal, redirect: 'error' });
    if (res.status !== 200) return err(502, 'upstream_error');
    const text = await readCapped(res, MAX_UPSTREAM_RESPONSE_BYTES);
    if (text === null) return err(502, 'upstream_too_large');
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return err(502, 'upstream_invalid');
    }
    const out = extractProviderText(req.provider, data);
    const trimmed = out?.trim();
    if (!trimmed || trimmed.length > MAX_UPSTREAM_TEXT_CHARS) return err(502, 'upstream_invalid');
    const body: ExplainResponse = {
      schemaVersion: '1',
      provider: req.provider,
      locale: req.locale,
      explanationText: trimmed,
      source: 'provider',
    };
    return { status: 200, body };
  } catch {
    return ctl.signal.aborted ? err(504, 'upstream_timeout') : err(502, 'upstream_error');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
