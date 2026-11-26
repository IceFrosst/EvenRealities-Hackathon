/**
 * Fixed Responses contract for ChatGPT-plan usage (server-only).
 * Documented at https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference
 * and .../preview-limitations: GET /v1/models (visibility "list", `slug`), POST /v1/responses with
 * `Authorization: Bearer <access token>`, store:false, stream:true, `input` as an ARRAY, system
 * instructions in `instructions` (system-role items are rejected), no max_output_tokens / reasoning-
 * style unsupported fields, success only after `response.completed`. Never a chatgpt.com endpoint.
 */
import { validateVerifiedFactsPayload } from '../../src/contracts/explain.ts';
import { egressCategoryId } from '../../src/checkout/facts.ts';
import { acceptExplanationText } from '../../src/checkout/guard.ts';
import { buildExplainRequest } from '../../../backend/src/shared/openai.mjs';
import { GenerationFence } from './boundary.ts';
import { RESOURCE, type SessionManager } from './session.ts';
import { bounded, json, DeadlineError, requestIdOf, type Transport } from './transport.ts';

export type FailureStatus = 'invalid' | 'unavailable' | 'reauth' | 'quota' | 'failed' | 'truncated' | 'oversize'
  | 'timeout' | 'disconnected' | 'refused' | 'forbidden' | 'unsupported';
export type Result = { status: 'completed'; text: string } | { status: FailureStatus };
/** Statuses after which a batch must stop (auth, plan, route or capability problem; not a per-case fault). */
export const STOP_STATUSES: readonly string[] = ['reauth', 'quota', 'forbidden', 'unsupported', 'disconnected'];

const slug = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(v);
const MAX_STREAM_BYTES = 65536;

/**
 * Adapts a Worker-shaped request (buildInterpretRequest / buildExplainRequest) to the plan contract:
 * system item -> `instructions`, remaining items stay an array, model comes from discovery, and
 * `reasoning`, `max_output_tokens` and any other field not on the allowlist are dropped.
 */
export function planBody(built: { input?: unknown; text?: unknown }, model: string): Record<string, unknown> {
  const items = Array.isArray(built.input) ? built.input as { role?: string; content?: unknown }[] : [];
  const system = items.filter(i => i?.role === 'system');
  const rest = items.filter(i => i?.role !== 'system');
  if (system.length !== 1 || typeof system[0]!.content !== 'string' || rest.length < 1) throw new Error('request shape');
  return { model, store: false, stream: true, instructions: system[0]!.content, input: rest, text: built.text };
}

const ERROR_STATUS: Record<string, FailureStatus> = {
  subscription_sharing_usage_limit_exceeded: 'quota',
  subscription_sharing_usage_unavailable: 'unavailable',
  subscription_sharing_user_unavailable: 'unavailable',
  subscription_sharing_invalid_user: 'reauth',
  subscription_sharing_user_not_eligible: 'forbidden',
  subscription_sharing_route_not_supported: 'forbidden',
  subscription_sharing_unsupported_capability: 'unsupported',
  chatpass_v2_scope_not_authorized: 'forbidden',
  chatpass_v2_invalid_authorization_context: 'forbidden',
};
const httpStatus = (code: number): FailureStatus | undefined =>
  code === 401 ? 'reauth' : code === 403 ? 'forbidden' : code === 429 ? 'quota' : code === 400 ? 'unsupported' : code === 503 ? 'unavailable' : undefined;

export class Responses {
  private fence = new GenerationFence();
  constructor(private readonly fetcher: Transport, private readonly sessions: SessionManager, private readonly deadlineMs = 10_000, private readonly log: (line: string) => void = () => {}) {}
  invalidate() { this.fence.invalidate(); }

  /** One /v1/models request, first model the account lists for display (visibility "list"). */
  async discoverModel(deadlineMs = this.deadlineMs): Promise<{ status: 'ok'; model: string } | { status: FailureStatus }> {
    const lease = this.sessions.lease();
    if (!lease) return { status: 'reauth' };
    try {
      return await bounded(async signal => await this.listModel(lease.access, signal, () => lease.current()), deadlineMs);
    } catch (e) { return { status: !lease.current() ? 'disconnected' : e instanceof DeadlineError ? 'timeout' : 'failed' }; }
  }
  private async listModel(access: string, signal: AbortSignal, valid: () => boolean): Promise<{ status: 'ok'; model: string } | { status: FailureStatus }> {
    const r = await this.fetcher(RESOURCE + '/models', { headers: { Authorization: `Bearer ${access}` }, redirect: 'error', signal });
    if (!valid()) return { status: 'disconnected' };
    const mapped = httpStatus(r.status);
    if (!r.ok) this.log(`/v1/models failed: HTTP ${r.status}${requestIdOf(r) ? ` request-id=${requestIdOf(r)}` : ''}.`);
    if (mapped) return { status: mapped };
    const list = await json(r) as { models?: { visibility?: string; slug?: unknown }[] };
    if (!valid()) return { status: 'disconnected' };
    if (!Array.isArray(list.models)) return { status: 'unavailable' };
    const model = list.models.find(m => m && m.visibility === 'list' && slug(m.slug))?.slug;
    return slug(model) ? { status: 'ok', model } : { status: 'unavailable' };
  }

  /**
   * One streamed completion: returns the raw assistant text only after `response.completed`.
   * `build(model)` must return a plan-contract body (see planBody). No retry, ever.
   */
  async complete(build: (model: string) => Record<string, unknown>, o: { model?: string; deadlineMs?: number; valid?: () => boolean } = {}): Promise<Result> {
    const lease = this.sessions.lease();
    if (!lease) return { status: 'reauth' };
    const valid = () => lease.current() && (o.valid?.() ?? true);
    try {
      return await bounded(async signal => {
        let model = o.model;
        if (model === undefined) {
          const found = await this.listModel(lease.access, signal, valid);
          if (found.status !== 'ok') return { status: found.status } as Result;
          model = found.model;
        }
        const r = await this.fetcher(RESOURCE + '/responses', { method: 'POST', redirect: 'error', signal,
          headers: { Authorization: `Bearer ${lease.access}`, 'Content-Type': 'application/json' }, body: JSON.stringify(build(model)) });
        if (!valid()) return { status: 'disconnected' } as Result;
        const mapped = httpStatus(r.status);
        if (!r.ok) this.log(`/v1/responses failed: HTTP ${r.status}${requestIdOf(r) ? ` request-id=${requestIdOf(r)}` : ''}.`);
        if (mapped) return { status: mapped } as Result;
        if (!r.ok || r.redirected || !r.headers.get('content-type')?.includes('text/event-stream') || !r.body) return { status: 'failed' } as Result;
        const reader = r.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
        const abort = () => { void reader.cancel().catch(() => {}); };
        signal.addEventListener('abort', abort, { once: true });
        let buffer = '', bytes = 0;
        try { while (true) {
          const next = await reader.read();
          if (!valid()) return { status: 'disconnected' } as Result;
          if (next.done) return { status: 'truncated' } as Result;
          bytes += next.value.byteLength;
          if (bytes > MAX_STREAM_BYTES) return { status: 'oversize' } as Result;
          buffer += decoder.decode(next.value, { stream: true });
          buffer = buffer.replace(/\r\n/g, '\n');
          let end;
          while ((end = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, end); buffer = buffer.slice(end + 2);
            const data = block.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
            if (!data) continue;
            if (data === '[DONE]') return { status: 'truncated' } as Result;
            const event = JSON.parse(data);
            if (event.type === 'response.refusal.delta' || event.type === 'response.refusal.done') return { status: 'refused' } as Result;
            if (event.type === 'response.failed' || event.type === 'error') {
              const code = event.response?.error?.code ?? event.error?.code ?? event.code;
              const param = event.response?.error?.param ?? event.error?.param;
              const ok = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(v);
              this.log(`/v1/responses stream error: code=${ok(code) ? code : '(none)'}${ok(param) ? ` param=${param}` : ''}.`);
              return { status: (typeof code === 'string' && Object.hasOwn(ERROR_STATUS, code) ? ERROR_STATUS[code] : 'failed') as FailureStatus };
            }
            if (event.type === 'response.incomplete') return { status: 'failed' } as Result;
            if (event.type !== 'response.completed') continue;
            const response = event.response;
            if (response?.status !== 'completed' || !Array.isArray(response.output)) return { status: 'failed' } as Result;
            const message = response.output.find((i: { type?: unknown; role?: unknown }) => i?.type === 'message' && i?.role === 'assistant');
            if (!message || message.status !== 'completed' || !Array.isArray(message.content) || message.content.length !== 1) return { status: 'failed' } as Result;
            const content = message.content[0];
            if (content.type === 'refusal') return { status: 'refused' } as Result;
            if (content.type !== 'output_text' || typeof content.text !== 'string') return { status: 'failed' } as Result;
            return valid() ? { status: 'completed', text: content.text } : { status: 'disconnected' };
          }
        } } finally { signal.removeEventListener('abort', abort); void reader.cancel().catch(() => {}); }
      }, o.deadlineMs ?? this.deadlineMs);
    } catch (e) { return { status: !valid() ? 'disconnected' : e instanceof DeadlineError ? 'timeout' : 'failed' }; }
  }

  /** One explicit per-result explanation. Only strict synthetic facts egress; only a guarded, completed reply is published. */
  async explain(input: unknown, locale: string): Promise<Result> {
    this.invalidate();
    const current = this.fence.capture();
    let facts;
    try {
      facts = validateVerifiedFactsPayload(input);
      if (locale !== 'en' || !['SYNTHETIC_SESSION', 'KEYLESS_FIXTURE'].includes(facts.dataMode) || !['YES', 'NO'].includes(facts.verdict)) return { status: 'invalid' };
      facts = { ...facts, categoryId: egressCategoryId(facts.categoryId) };
    } catch { return { status: 'invalid' }; }
    const lease = this.sessions.lease();
    const raw = await this.complete(model => planBody(buildExplainRequest('en', facts), model), { valid: current });
    if (raw.status !== 'completed') return raw;
    if (!current() || !lease?.current()) return { status: 'disconnected' };
    let text: unknown;
    try {
      const parsed = JSON.parse(raw.text) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Object.keys(parsed).join() !== 'explanationText') return { status: 'invalid' };
      text = parsed.explanationText;
    } catch { return { status: 'invalid' }; }
    if (typeof text !== 'string') return { status: 'invalid' };
    const guarded = acceptExplanationText(text, facts, 'en');
    return guarded.ok ? { status: 'completed', text: guarded.text } : { status: 'invalid' };
  }
}
