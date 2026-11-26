import { validateVerifiedFactsPayload } from '../../src/contracts/explain.ts';
import { egressCategoryId } from '../../src/checkout/facts.ts';
import { acceptExplanationText } from '../../src/checkout/guard.ts';
import { GenerationFence } from './boundary.ts';
import { RESOURCE, type SessionManager } from './session.ts';
import { bounded, json, DeadlineError, type Transport } from './transport.ts';
export type Result = { status: 'completed'; text: string } | { status: 'invalid' | 'unavailable' | 'reauth' | 'quota' | 'failed' | 'truncated' | 'oversize' | 'timeout' | 'disconnected' | 'refused' };
const slug = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(v);
export class Responses {
  private fence = new GenerationFence();
  constructor(private readonly fetcher: Transport, private readonly sessions: SessionManager, private readonly deadlineMs = 10_000) {}
  invalidate() { this.fence.invalidate(); }
  async explain(input: unknown, locale: string): Promise<Result> {
    this.invalidate();
    const current = this.fence.capture(), lease = this.sessions.lease();
    let facts;
    try {
      facts = validateVerifiedFactsPayload(input);
      if (locale !== 'en' || !['SYNTHETIC_SESSION', 'KEYLESS_FIXTURE'].includes(facts.dataMode) || !['YES', 'NO'].includes(facts.verdict)) return { status: 'invalid' };
      facts = { ...facts, categoryId: egressCategoryId(facts.categoryId) };
    } catch { return { status: 'invalid' }; }
    if (!lease) return { status: 'reauth' };
    const valid = () => current() && lease.current();
    try {
      return await bounded(async signal => {
        const headers = { Authorization: `Bearer ${lease.access}` };
        const list = await json(await this.fetcher(RESOURCE + '/models', { headers, redirect: 'error', signal })) as { models?: { visibility?: string; slug?: unknown }[] };
        if (!valid()) return { status: 'disconnected' };
        if (!Array.isArray(list.models)) return { status: 'unavailable' };
        const model = list.models.find(m => m && m.visibility === 'list' && slug(m.slug))?.slug;
        if (!slug(model)) return { status: 'unavailable' };
        const r = await this.fetcher(RESOURCE + '/responses', { method: 'POST', redirect: 'error', signal,
          headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ model, store: false, stream: true,
            instructions: 'Explain the verified synthetic decision briefly in English. Do not change the verdict or invent amounts. No markup.',
            input: JSON.stringify(facts) }) });
        if (!valid()) return { status: 'disconnected' };
        if (r.status === 401 || r.status === 403) return { status: 'reauth' };
        if (r.status === 429) return { status: 'quota' };
        if (!r.ok || r.redirected || !r.headers.get('content-type')?.includes('text/event-stream') || !r.body) return { status: 'failed' };
        const reader = r.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
        const abort = () => { void reader.cancel().catch(() => {}); };
        signal.addEventListener('abort', abort, { once: true });
        let buffer = '', bytes = 0;
        try { while (true) {
          const next = await reader.read();
          if (!valid()) return { status: 'disconnected' };
          if (next.done) return { status: 'truncated' };
          bytes += next.value.byteLength;
          if (bytes > 65536) return { status: 'oversize' };
          buffer += decoder.decode(next.value, { stream: true });
          buffer = buffer.replace(/\r\n/g, '\n');
          let end;
          while ((end = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, end); buffer = buffer.slice(end + 2);
            const data = block.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
            if (!data) continue;
            if (data === '[DONE]') return { status: 'truncated' };
            const event = JSON.parse(data);
            if (event.type === 'response.refusal.delta' || event.type === 'response.refusal.done') return { status: 'refused' };
            if (['error', 'response.failed', 'response.incomplete'].includes(event.type)) return { status: 'failed' };
            if (event.type !== 'response.completed') continue;
            const response = event.response;
            if (response?.status !== 'completed' || !Array.isArray(response.output) || response.output.length !== 1) return { status: 'failed' };
            const message = response.output[0];
            if (message.type !== 'message' || message.role !== 'assistant' || message.status !== 'completed' || !Array.isArray(message.content) || message.content.length !== 1) return { status: 'failed' };
            const content = message.content[0];
            if (content.type === 'refusal') return { status: 'refused' };
            if (content.type !== 'output_text') return { status: 'failed' };
            const guarded = acceptExplanationText(content.text, facts, 'en');
            return guarded.ok && valid() ? { status: 'completed', text: guarded.text } : { status: valid() ? 'invalid' : 'disconnected' };
          }
        } } finally { signal.removeEventListener('abort', abort); void reader.cancel().catch(() => {}); }
      }, this.deadlineMs);
    } catch (e) { return { status: !valid() ? 'disconnected' : e instanceof DeadlineError ? 'timeout' : 'failed' }; }
  }
}
