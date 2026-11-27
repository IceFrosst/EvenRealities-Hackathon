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
import { bounded, json, DeadlineError, HttpStatusError, requestIdOf, type Transport } from './transport.ts';

export type FailureStatus = 'invalid' | 'unavailable' | 'reauth' | 'quota' | 'failed' | 'truncated' | 'oversize'
  | 'timeout' | 'disconnected' | 'refused' | 'forbidden' | 'unsupported';
export type Result = { status: 'completed'; text: string } | { status: FailureStatus };
/** Statuses after which a batch must stop (auth, plan, route or capability problem; not a per-case fault). */
export const STOP_STATUSES: readonly string[] = ['reauth', 'quota', 'forbidden', 'unsupported', 'disconnected'];

const slug = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(v);
const MAX_STREAM_BYTES = 1_048_576;
const MAX_MODELS_BYTES = 1_048_576;
const SAFE = /^[A-Za-z0-9_.:-]{1,64}$/;
const safe = (v: unknown): string | undefined => typeof v === 'string' && SAFE.test(v) ? v : undefined;

/** Sanitised, allowlisted failure facts. Never tokens, never raw upstream text. */
export interface Diagnostic { httpStatus?: number; errorCode?: string; errorParam?: string; requestId?: string; reason?: string }
export type Discovery = { status: 'ok'; model: string; models: string[] } | { status: FailureStatus; diagnostic?: Diagnostic };

/** Fixed reason vocabulary derived from the error CLASS only (never the message text). */
function reasonOf(e: unknown): string {
  if (e instanceof DeadlineError) return 'timeout';
  if (e instanceof HttpStatusError) return 'http';
  if (e instanceof SyntaxError) return 'parse';
  const m = e instanceof Error ? e.message : '';
  if (m === 'limit') return 'limit';
  if (m.startsWith('transport')) return 'transport';
  if (e instanceof TypeError) return 'network';
  return 'error';
}
/** Reads at most 4 KiB of a non-2xx body and keeps only allowlisted short codes. */
async function errorDiagnostic(r: Response): Promise<Diagnostic> {
  const d: Diagnostic = { httpStatus: r.status };
  const id = requestIdOf(r); if (id) d.requestId = id;
  try {
    const reader = r.body?.getReader();
    if (!reader) return d;
    let text = '', size = 0;
    const dec = new TextDecoder('utf-8');
    try { while (size < 4096) {
      const n = await reader.read();
      if (n.done) break;
      size += n.value.byteLength; text += dec.decode(n.value, { stream: true });
    } } finally { void reader.cancel().catch(() => {}); }
    const body = JSON.parse(text) as { error?: unknown; code?: unknown };
    const err = body?.error as { code?: unknown; param?: unknown } | string | undefined;
    const code = safe(typeof err === 'string' ? err : err?.code) ?? safe(body?.code);
    const param = typeof err === 'object' && err ? safe(err.param) : undefined;
    if (code) d.errorCode = code;
    if (param) d.errorParam = param;
  } catch { /* unreadable or not JSON: status and request id only */ }
  return d;
}
const detail = (d: Diagnostic) => `${d.requestId ? ` request-id=${d.requestId}` : ''}${d.errorCode ? ` code=${d.errorCode}` : ''}${d.errorParam ? ` param=${d.errorParam}` : ''}`;
const statusFor = (d: Diagnostic): FailureStatus | undefined =>
  (d.errorCode !== undefined && Object.hasOwn(ERROR_STATUS, d.errorCode) ? ERROR_STATUS[d.errorCode] : undefined) ?? httpStatus(d.httpStatus ?? 0);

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


type BadFn = (status: FailureStatus, reason: string) => Result;
/** Validates a completed Response object (from the SSE `response.completed` event or a plain JSON reply) and extracts the one assistant text. */
function fromResponse(response: Record<string, any> | undefined, bad: BadFn): Result {
  if (response?.status !== 'completed' || !Array.isArray(response.output)) return bad('failed', 'bad-response-shape');
  const message = response.output.find((i: { type?: unknown; role?: unknown }) => i?.type === 'message' && i?.role === 'assistant');
  if (!message || message.status !== 'completed' || !Array.isArray(message.content) || message.content.length !== 1) return bad('failed', 'bad-message-shape');
  const content = message.content[0];
  if (content.type === 'refusal') return bad('refused', 'refusal');
  if (content.type !== 'output_text' || typeof content.text !== 'string') return bad('failed', 'bad-content-shape');
  return { status: 'completed', text: content.text } as Result;
}

export class Responses {
  private fence = new GenerationFence();
  constructor(private readonly fetcher: Transport, private readonly sessions: SessionManager, private readonly deadlineMs = 10_000, private readonly log: (line: string) => void = () => {}) {}
  invalidate() { this.fence.invalidate(); }

  /** One /v1/models request: every model the account lists for display (visibility "list"), server order; first is the default. */
  async discoverModel(deadlineMs = this.deadlineMs): Promise<Discovery> {
    const lease = this.sessions.lease();
    if (!lease) return { status: 'reauth', diagnostic: { reason: 'no-session' } };
    try {
      return await bounded(async signal => await this.listModel(lease.access, signal, () => lease.current()), deadlineMs);
    } catch (e) {
      const status: FailureStatus = !lease.current() ? 'disconnected' : e instanceof DeadlineError ? 'timeout' : 'failed';
      const reason = status === 'disconnected' ? 'disconnected' : reasonOf(e);
      this.log(`/v1/models failed: reason=${reason}.`);
      return { status, diagnostic: { reason } };
    }
  }
  private async listModel(access: string, signal: AbortSignal, valid: () => boolean): Promise<Discovery> {
    const r = await this.fetcher(RESOURCE + '/models', { headers: { Authorization: `Bearer ${access}` }, redirect: 'error', signal });
    if (!valid()) return { status: 'disconnected', diagnostic: { reason: 'disconnected' } };
    if (!r.ok) {
      const diagnostic = await errorDiagnostic(r);
      this.log(`/v1/models failed: HTTP ${r.status}${detail(diagnostic)}.`);
      return { status: statusFor(diagnostic) ?? 'failed', diagnostic };
    }
    const list = await json(r, MAX_MODELS_BYTES) as { models?: { visibility?: string; slug?: unknown }[] };
    if (!valid()) return { status: 'disconnected', diagnostic: { reason: 'disconnected' } };
    if (!Array.isArray(list?.models)) { this.log('/v1/models unusable: reason=models-missing.'); return { status: 'unavailable', diagnostic: { httpStatus: r.status, reason: 'models-missing' } }; }
    const models = list.models.filter(m => m && m.visibility === 'list' && slug(m.slug)).map(m => m.slug as string);
    if (!models.length) { this.log(`/v1/models unusable: reason=no-listed-models (${list.models.length} in catalog).`); return { status: 'unavailable', diagnostic: { httpStatus: r.status, reason: 'no-listed-models' } }; }
    return { status: 'ok', model: models[0]!, models };
  }

  /**
   * One streamed completion: returns the raw assistant text only after `response.completed`.
   * `build(model)` must return a plan-contract body (see planBody). No retry, ever.
   */
  async complete(build: (model: string) => Record<string, unknown>, o: { model?: string; deadlineMs?: number; valid?: () => boolean; onDiagnostic?: (d: Diagnostic) => void } = {}): Promise<Result> {
    const d: Diagnostic = {};
    const res = await this.completeInner(build, o, d);
    if (res.status !== 'completed') o.onDiagnostic?.(d);
    return res;
  }
  private async completeInner(build: (model: string) => Record<string, unknown>, o: { model?: string; deadlineMs?: number; valid?: () => boolean }, d: Diagnostic): Promise<Result> {
    const lease = this.sessions.lease();
    if (!lease) { d.reason = 'no-session'; return { status: 'reauth' }; }
    const valid = () => lease.current() && (o.valid?.() ?? true);
    try {
      return await bounded(async signal => {
        let model = o.model;
        if (model === undefined) {
          const found = await this.listModel(lease.access, signal, valid);
          if (found.status !== 'ok') { Object.assign(d, found.diagnostic); return { status: found.status } as Result; }
          model = found.model;
        }
        const r = await this.fetcher(RESOURCE + '/responses', { method: 'POST', redirect: 'error', signal,
          headers: { Authorization: `Bearer ${lease.access}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(build(model)) });
        if (!valid()) return { status: 'disconnected' } as Result;
        if (!r.ok) {
          Object.assign(d, await errorDiagnostic(r));
          this.log(`/v1/responses failed: HTTP ${r.status}${detail(d)}.`);
          return { status: statusFor(d) ?? 'failed' } as Result;
        }
        d.httpStatus = r.status;
        const rid = requestIdOf(r); if (rid) d.requestId = rid;
        const bad = (status: FailureStatus, reason: string) => { d.reason = reason; this.log(`/v1/responses ${status}: reason=${reason}.`); return { status } as Result; };
        const ct = (r.headers.get('content-type') ?? '').toLowerCase();
        const mt = ct.split(';')[0]!.trim();
        const mtLabel = /^[a-z0-9.+\/-]{1,40}$/.test(mt) ? mt : 'none';
        if (r.redirected || !r.body) return bad('failed', 'not-event-stream:no-body');
        let resp: Response = r;
        if (!ct.includes('text/event-stream')) {
          // The route answered 200 but without an event-stream media type. Do not guess blindly: read a bounded body and
          // either treat it as SSE (header wrong), as a plain Response object (stream flag ignored), or describe its SHAPE
          // (media type, top-level key names, error code/param) - never any text of the body.
          const rd = r.body.getReader(); const dec = new TextDecoder('utf-8', { fatal: false });
          let text = '', n = 0;
          while (true) { const c = await rd.read(); if (c.done) break; n += c.value.byteLength; if (n > MAX_STREAM_BYTES) { void rd.cancel().catch(() => {}); return bad('oversize', 'stream-limit'); } text += dec.decode(c.value, { stream: true }); }
          if (!valid()) return { status: 'disconnected' } as Result;
          const t = text.trimStart();
          if (/^(event:|data:|:)/.test(t)) resp = new Response(text, { headers: { 'content-type': 'text/event-stream' } });
          else {
            let obj: unknown; try { obj = JSON.parse(t); } catch { obj = undefined; }
            if (obj !== null && typeof obj === 'object' && !Array.isArray(obj)) {
              const o2 = obj as Record<string, any>;
              const ok = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(v);
              const e = o2.error ?? o2.response?.error;
              if (e && typeof e === 'object') {
                if (ok(e.code)) d.errorCode = e.code; if (ok(e.param)) d.errorParam = e.param; if (ok(e.type)) d.reason = `error-type:${e.type}`;
                return { status: (ok(e.code) && Object.hasOwn(ERROR_STATUS, e.code) ? ERROR_STATUS[e.code] : 'failed') as FailureStatus };
              }
              const rsp = (o2.type === 'response.completed' ? o2.response : o2) as Record<string, any>;
              if (rsp?.status === 'completed' && Array.isArray(rsp.output)) { const res = fromResponse(rsp, bad); return valid() ? res : { status: 'disconnected' } as Result; }
              const keys = Object.keys(o2).filter(k => /^[A-Za-z0-9_]{1,32}$/.test(k)).slice(0, 12).join(',');
              return bad('failed', `not-event-stream:${mtLabel}:json-keys=${keys || '-'}:status=${ok(rsp?.status) ? rsp.status : '-'}`);
            }
            const kind = t.length === 0 ? 'empty' : t.startsWith('<') ? 'html' : t.startsWith('[') ? 'json-array' : 'text';
            return bad('failed', `not-event-stream:${mtLabel}:body=${kind}:bytes=${n}`);
          }
        }
        const reader = resp.body!.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
        const abort = () => { void reader.cancel().catch(() => {}); };
        signal.addEventListener('abort', abort, { once: true });
        let buffer = '', bytes = 0;
        try { while (true) {
          const next = await reader.read();
          if (!valid()) return { status: 'disconnected' } as Result;
          if (next.done) return bad('truncated', 'stream-ended-early');
          bytes += next.value.byteLength;
          if (bytes > MAX_STREAM_BYTES) return bad('oversize', 'stream-limit');
          buffer += decoder.decode(next.value, { stream: true });
          buffer = buffer.replace(/\r\n/g, '\n');
          let end;
          while ((end = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, end); buffer = buffer.slice(end + 2);
            const data = block.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
            if (!data) continue;
            if (data === '[DONE]') return bad('truncated', 'done-without-completed');
            const event = JSON.parse(data);
            if (event.type === 'response.refusal.delta' || event.type === 'response.refusal.done') return bad('refused', 'refusal');
            if (event.type === 'response.failed' || event.type === 'error') {
              const code = event.response?.error?.code ?? event.error?.code ?? event.code;
              const param = event.response?.error?.param ?? event.error?.param;
              const ok = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(v);
              if (ok(code)) d.errorCode = code; if (ok(param)) d.errorParam = param; d.reason = 'stream-error';
              this.log(`/v1/responses stream error: code=${ok(code) ? code : '(none)'}${ok(param) ? ` param=${param}` : ''}.`);
              return { status: (typeof code === 'string' && Object.hasOwn(ERROR_STATUS, code) ? ERROR_STATUS[code] : 'failed') as FailureStatus };
            }
            if (event.type === 'response.incomplete') return bad('failed', 'incomplete');
            if (event.type !== 'response.completed') continue;
            { const res = fromResponse(event.response, bad); return valid() ? res : { status: 'disconnected' } as Result; }
          }
        } } finally { signal.removeEventListener('abort', abort); void reader.cancel().catch(() => {}); }
      }, o.deadlineMs ?? this.deadlineMs);
    } catch (e) {
      const status: FailureStatus = !valid() ? 'disconnected' : e instanceof DeadlineError ? 'timeout' : 'failed';
      d.reason = status === 'disconnected' ? 'disconnected' : reasonOf(e);
      this.log(`/v1/responses ${status}: reason=${d.reason}.`);
      return { status };
    }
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
