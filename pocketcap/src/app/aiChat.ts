/** Session-only read-only chat transport. No history or credentials are persisted here. */
import type { ByokCredential } from './byokKeys.ts';
import type { HostedAiProvider } from './hostedAi.ts';

export const CHAT_CONSENT_VERSION = 'chat-full-context-v1' as const;
export const CHAT_DISCLOSURE = 'Sends one question and current financial context: available balances, cash, recent dated spending, goals, bills, payday, limits and, only if selected, your remembered note. Requests transit the Two Cents Worker to your selected provider; provider retention policies apply. Missing or truncated data is reported. History stays in this session and is not relayed. Clearing or revoking cannot retract previously sent data and does not guarantee provider deletion. Answers are informational, never purchase verdicts; no actions or edits are available.';
type Provider = 'openai' | 'anthropic' | 'openrouter';
type Missing = 'balances' | 'cash' | 'spending' | 'goals' | 'bills' | 'payday' | 'limits' | 'note';
export type ChatAuth = ByokCredential | { readonly provider: HostedAiProvider; readonly hosted: true };
export interface ChatContext {
  homeCurrency: 'EUR' | 'USD' | 'GBP';
  asOf: string;
  coverage: { from: string; to: string; source: 'live' | 'sample'; missing: Missing[]; truncated: boolean };
  balances: { balanceMinor: number | null; cashMinor: number | null };
  spending: { date: string; merchant: string; category: string; amountMinor: number }[];
  goals: { name: string; targetMinor: number; allocatedMinor: number }[];
  bills: { name: string; dueDate: string; amountMinor: number }[];
  payday: { date: string; amountMinor: number } | null;
  limits: { category: string; amountMinor: number; period: 'week' | 'month' }[];
  note: string;
}
const isHosted = (a: ChatAuth): a is { readonly provider: HostedAiProvider; readonly hosted: true } => 'hosted' in a && a.hosted === true;
const provider = (c: ChatAuth): Provider => c.provider === 'claude' ? 'anthropic' : c.provider;
function sameAuth(a: ChatAuth | null, b: ChatAuth | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (a.provider !== b.provider) return false;
  const ah = isHosted(a);
  if (ah !== isHosted(b)) return false;
  return ah || (a as ByokCredential).key === (b as ByokCredential).key;
}
/** Fail closed on common accidental credential patterns; never surface the offending text. */
export function safeChatText(value: string, max: number): boolean {
  return value.length <= max && !/[\u0000-\u001f\u007f]|\bsk[-_][a-z0-9_-]{7,}|bearer\s|eyJ[\w-]*\.|(?:api[_ -]?key|password|token|secret)\s*[:=]|(?:\d[ -]?){13,19}|\b[A-Z]{2}\d{2}[A-Z0-9 ]{11,30}\b/i.test(value);
}

export class ChatSession {
  private auth: ChatAuth | null = null;
  private capability = false;
  private grant = false;
  private note = false;
  private generation = 0;
  private pending: AbortController | null = null;
  private readonly listeners = new Set<() => void>();
  readonly messages: { question: string; reply: string }[] = [];
  constructor(private readonly fetchImpl: (url: string, init: RequestInit) => Promise<Response>) {}
  get available(): boolean { return this.capability && this.auth !== null; }
  get consented(): boolean { return this.available && this.grant; }
  get mode(): 'byok' | 'hosted' | null { return this.auth === null ? null : isHosted(this.auth) ? 'hosted' : 'byok'; }
  get activeProvider(): Provider | null { return this.auth === null ? null : provider(this.auth); }
  /** Call on every capability or auth change (BYOK vs hosted, provider switch, or same-provider key replacement). */
  configure(capability: boolean, auth: ChatAuth | null): void {
    const changed = capability !== this.capability || !sameAuth(auth, this.auth);
    if (changed) this.revoke();
    this.capability = capability;
    this.auth = auth ? { ...auth } : null;
    if (changed) for (const fn of [...this.listeners]) fn();
  }
  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  consent(includeNote = false): void { if (this.available) { this.grant = true; this.note = includeNote; } }
  clear(): void { this.generation++; this.pending?.abort(); this.pending = null; this.messages.length = 0; }
  revoke(): void { this.grant = false; this.note = false; this.clear(); }
  async send(question: string, context: ChatContext): Promise<string | null> {
    if (!this.consented || !this.auth) throw new Error('Chat consent required');
    const hosted = isHosted(this.auth);
    if (hosted && context.coverage.source !== 'sample') throw new Error('Hosted chat is available for sample data only');
    if (!question.trim() || !safeChatText(question, 2000)) throw new Error('Please use a question without credentials');
    if (this.pending) throw new Error('A request is already pending');
    const p = provider(this.auth);
    // Reconstruct every field: never serialize upstream objects or runtime extra properties.
    const projected: ChatContext = {
      homeCurrency: context.homeCurrency, asOf: context.asOf,
      coverage: { from: context.coverage.from, to: context.coverage.to, source: context.coverage.source, missing: [...context.coverage.missing], truncated: context.coverage.truncated },
      balances: { balanceMinor: context.balances.balanceMinor, cashMinor: context.balances.cashMinor },
      spending: context.spending.map(x => ({ date: x.date, merchant: x.merchant, category: x.category, amountMinor: x.amountMinor })),
      goals: context.goals.map(x => ({ name: x.name, targetMinor: x.targetMinor, allocatedMinor: x.allocatedMinor })),
      bills: context.bills.map(x => ({ name: x.name, dueDate: x.dueDate, amountMinor: x.amountMinor })),
      payday: context.payday ? { date: context.payday.date, amountMinor: context.payday.amountMinor } : null,
      limits: context.limits.map(x => ({ category: x.category, amountMinor: x.amountMinor, period: x.period })),
      note: !hosted && this.note && safeChatText(context.note, 1000) ? context.note : '',
    };
    if (!projected.note && !projected.coverage.missing.includes('note')) projected.coverage.missing.push('note');
    if (!validContext(projected)) throw new Error('Financial context is not safe to send');
    const body = JSON.stringify({ version: 1, provider: p, consent: { granted: true, version: CHAT_CONSENT_VERSION, provider: p }, message: question, context: projected });
    if (new TextEncoder().encode(body).length > 32768) throw new Error('Context is too large');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (!hosted) {
      headers['x-user-ai-provider'] = p;
      headers['x-user-ai-key'] = (this.auth as ByokCredential).key;
    }
    const generation = this.generation;
    const ctrl = new AbortController(); this.pending = ctrl;
    try {
      const res = await this.fetchImpl('/v1/chat', { method: 'POST', credentials: 'omit', cache: 'no-store', signal: ctrl.signal, headers, body });
      if (generation !== this.generation) return null;
      if (!res.ok) throw new Error('Chat unavailable. Please try again later.');
      const value = await res.json() as Record<string, unknown>;
      if (generation !== this.generation) return null;
      if (value.version !== 1 || value.provider !== p || value.advisoryOnly !== true || typeof value.text !== 'string' || !value.text.trim() || value.text.length > 6000) throw new Error('Chat returned an invalid response');
      this.messages.push({ question, reply: value.text });
      return value.text;
    } catch {
      if (generation !== this.generation) return null;
      throw new Error('Chat unavailable. Please try again later.');
    } finally { if (this.pending === ctrl) this.pending = null; }
  }
}

function validContext(c: ChatContext): boolean {
  const amount = (n: number): boolean => Number.isSafeInteger(n) && Math.abs(n) <= 1e12;
  const date = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
  const missing: Missing[] = ['balances', 'cash', 'spending', 'goals', 'bills', 'payday', 'limits', 'note'];
  return ['EUR', 'USD', 'GBP'].includes(c.homeCurrency)
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(c.asOf) && Number.isFinite(Date.parse(c.asOf))
    && date(c.coverage.from) && date(c.coverage.to) && c.coverage.from <= c.coverage.to
    && ['live', 'sample'].includes(c.coverage.source) && typeof c.coverage.truncated === 'boolean'
    && c.coverage.missing.length <= 9 && c.coverage.missing.every(x => missing.includes(x))
    && [c.balances.balanceMinor, c.balances.cashMinor].every(x => x === null || amount(x))
    && c.spending.length <= 100 && c.spending.every(x => date(x.date) && x.date >= c.coverage.from && x.date <= c.coverage.to && safeChatText(x.merchant, 120) && safeChatText(x.category, 60) && amount(x.amountMinor))
    && c.goals.length <= 20 && c.goals.every(x => safeChatText(x.name, 120) && amount(x.targetMinor) && amount(x.allocatedMinor))
    && c.bills.length <= 30 && c.bills.every(x => safeChatText(x.name, 120) && date(x.dueDate) && amount(x.amountMinor))
    && (c.payday === null || (date(c.payday.date) && amount(c.payday.amountMinor)))
    && c.limits.length <= 30 && c.limits.every(x => safeChatText(x.category, 60) && amount(x.amountMinor) && ['week', 'month'].includes(x.period))
    && safeChatText(c.note, 1000);
}
