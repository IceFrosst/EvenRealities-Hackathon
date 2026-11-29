import { safeChatText, type ChatContext } from './aiChat.ts';
import type { BudgetSnapshot, CashEntry } from '../contracts/index.ts';
import type { LiveBank } from '../shell/sessionState.ts';
import type { CardSpending } from '../sources/etherfiSpending.ts';

/** Pure projection boundary. Pass state.snapshot(), state.getSetup(), ledger entries,
 * real wall time, and the ACTUAL source statuses (not snapshot.dataMode).
 * A connecting/saved/failed real source must still set realAccountPresent=true.
 * bank is the currently applied LiveBank, never a balance inferred from snapshot.
 * cardFetchedAtIso must describe this exact card read. No conversion is performed.
 * Note requires separate explicit consent; never pass it merely because it exists.
 * Setup has no per-field authorship: in live mode its goals/bills/limits/payday/cash
 * cannot be authenticated and are deliberately omitted. Cash entries are user-authored
 * spend only, not proof of cash on hand. IDs are used locally for deduplication only.
 */
export interface ChatContextInput {
  snapshot: BudgetSnapshot;
  setup: BudgetSnapshot;
  nowIso: string;
  realAccountPresent: boolean;
  bank: LiveBank | null;
  card: CardSpending | null;
  cardFetchedAtIso: string | null;
  cashEntries: readonly CashEntry[];
  /** Unit-test fixtures only; production never enables this. */
  allowSyntheticFixtures?: boolean;
  competingSources?: boolean;
  includeNote?: boolean;
  note?: string | null;
}
const money = (n: number): boolean => Number.isSafeInteger(n) && Math.abs(n) <= 1e12;
const positive = (n: number): boolean => money(n) && n > 0;
const day = (s: string): string | null => {
  if (!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(s) || !Number.isFinite(Date.parse(s))) return null;
  return new Date(s).toISOString().slice(0, 10) === s.slice(0, 10) ? s.slice(0, 10) : null;
};

export function buildChatContext(input: ChatContextInput): ChatContext {
  const { snapshot: s, setup, bank, card } = input;
  const now = Date.parse(input.nowIso);
  if (!Number.isFinite(now)) throw new Error('Invalid context clock');
  const homeCurrency = setup.currency ?? setup.accounts[0]?.currency;
  if (!homeCurrency || !['EUR', 'USD', 'GBP'].includes(homeCurrency)) throw new Error('Invalid home currency');
  const to = new Date(now).toISOString().slice(0, 10);
  const from = to.slice(0, 8) + '01';
  const live = !input.allowSyntheticFixtures || input.realAccountPresent || input.competingSources === true || bank?.sample === false || card?.sample === false;
  const c: ChatContext = {
    homeCurrency, asOf: new Date(now).toISOString(),
    coverage: { from, to, source: live ? 'live' : 'sample', missing: [], truncated: false },
    balances: { balanceMinor: null, cashMinor: null }, spending: [], goals: [], bills: [], payday: null, limits: [], note: '',
  };
  const missing = (key: ChatContext['coverage']['missing'][number], clipped = false): void => {
    if (!c.coverage.missing.includes(key)) c.coverage.missing.push(key);
    if (clipped) c.coverage.truncated = true;
  };
  const fresh = (iso: string | null | undefined, seconds = setup.freshnessMaxAgeSeconds): boolean => {
    const age = now - Date.parse(iso ?? '');
    return Number.isFinite(age) && age >= 0 && Number.isFinite(seconds) && seconds > 0 && age <= seconds * 1000;
  };
  const text = (v: string, max: number): string | null => {
    // Inspect the entire original before clipping; never clip a credential into innocence.
    if (typeof v !== 'string' || !v.trim() || !safeChatText(v, Number.MAX_SAFE_INTEGER)) return null;
    if (v.length > max) c.coverage.truncated = true;
    return v.slice(0, max);
  };
  if (live) {
    if (!input.competingSources && bank && !bank.sample && bank.currency === homeCurrency && !bank.fxMissing && fresh(bank.fetchedAtIso)
      && (!bank.convertedFrom || fresh(bank.fxPublishedAtIso, 96 * 3600)) && money(bank.ownCents)) c.balances.balanceMinor = bank.ownCents;
  } else if (fresh(s.asOfIso)) {
    for (const [type, key] of [['BANK_EUR', 'balanceMinor'], ['CASH_EUR', 'cashMinor']] as const) {
      const accounts = s.accounts.filter(a => a.type === type && a.includedInSpendable);
      const sum = accounts.reduce((n, a) => n + a.balanceCents, 0);
      if (accounts.length && accounts.every(a => a.currency === homeCurrency && money(a.balanceCents)) && money(sum)) c.balances[key] = sum;
    }
  }
  if (c.balances.balanceMinor === null) missing('balances');
  if (c.balances.cashMinor === null) missing('cash');
  const seen = new Set<string>();
  const spend = (id: string, iso: string, amount: number, merchant: string, category: string): void => {
    const date = day(iso);
    if (!date || !positive(amount) || Date.parse(iso) > now) { missing('spending', true); return; }
    if (date < from || date > to) { c.coverage.truncated = true; return; }
    if (!id || seen.has(id)) { missing('spending', true); return; }
    seen.add(id);
    const m = text(merchant, 120), cat = text(category, 60);
    if (!m || !cat) { missing('spending', true); return; }
    c.spending.push({ date, merchant: m, category: cat, amountMinor: amount });
  };
  if (!input.competingSources && card && card.sample === !live && card.homeCurrency === homeCurrency && card.monthKey === from.slice(0, 7)
    && fresh(input.cardFetchedAtIso) && !card.fxMissing
    && (!card.convertedFrom || (card.fxAsOfDate !== null && fresh(card.fxAsOfDate, 96 * 3600)))) {
    if (card.incomplete || card.unreadable || card.hasExcludedSpend || card.notCounted.length) missing('spending', true);
    for (const r of card.rows) {
      if (r.kind === 'counted') spend('card:' + r.id, r.dateIso, r.cents ?? NaN, r.merchant, r.categoryId);
      else c.coverage.truncated = true;
    }
  } else if (!live && !card && fresh(s.asOfIso) && (s.currency ?? s.accounts[0]?.currency) === homeCurrency) {
    for (const d of s.postedDebits) {
      if (!d.isOwnTransfer) spend('sample:' + d.id, d.postedAtIso, d.amountCents, 'Sample purchase', d.categoryId);
      else c.coverage.truncated = true;
    }
  } else missing('spending', !!card);
  // The projected snapshot may already contain cash debits: only use ledger entries
  // alongside real card data, never alongside sample postedDebits.
  if (live) for (const e of input.cashEntries) {
    if (e.status === 'POSTED' && e.currency === homeCurrency) spend('cash:' + e.entryId, e.confirmedAtIso, e.amountCents, 'Cash purchase', e.categoryId);
    else if (e.status === 'POSTED') missing('spending', true);
  }
  c.spending.sort((a, b) => b.date.localeCompare(a.date));
  if (!c.spending.length) missing('spending');
  if (!live && fresh(setup.asOfIso)) {
    for (const g of setup.protectedGoals) {
      const name = text(g.name, 120);
      if (name && positive(g.targetCents) && money(g.allocatedCents) && g.allocatedCents >= 0) c.goals.push({ name, targetMinor: g.targetCents, allocatedMinor: g.allocatedCents });
      else missing('goals', true);
    }
    for (const b of setup.recurringBills) {
      const name = text(b.label, 120), dueDate = day(b.dueAtIso);
      if (name && dueDate && positive(b.amountCents) && b.status === 'CONFIRMED' && !b.retiredByDebitId) c.bills.push({ name, dueDate, amountMinor: b.amountCents });
      else missing('bills', true);
    }
    // Category caps are not authoritative hard limits; do not relabel them.
    const incomes = (setup.scheduledIncomes ?? []).filter(x => x.confirmed && x.expectedAtIso === setup.nextPaydayIso);
    if (incomes.length === 1 && positive(incomes[0]!.amountCents) && day(incomes[0]!.expectedAtIso)) c.payday = { date: day(incomes[0]!.expectedAtIso)!, amountMinor: incomes[0]!.amountCents };
  }
  for (const key of ['goals', 'bills', 'limits'] as const) if (!c[key].length) missing(key);
  if (!c.payday) missing('payday');
  if (input.includeNote && input.note) c.note = text(input.note, 1000) ?? '';
  if (!c.note) missing('note', !!(input.includeNote && input.note));
  for (const [key, cap] of [['spending', 100], ['goals', 20], ['bills', 30], ['limits', 30]] as const) {
    if (c[key].length > cap) { c[key].splice(cap); missing(key, true); }
  }
  // Leave room for the maximum question and JSON escaping in the 32 KiB request.
  while (new TextEncoder().encode(JSON.stringify(c)).length > 18000) {
    if (c.spending.length) { c.spending.pop(); missing('spending', true); }
    else if (c.bills.length) { c.bills.pop(); missing('bills', true); }
    else if (c.goals.length) { c.goals.pop(); missing('goals', true); }
    else { c.note = ''; missing('note', true); break; }
  }
  return c;
}
