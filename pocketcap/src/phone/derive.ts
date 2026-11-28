/**
 * Pure read-only projections of PhoneData into what the phone screens show.
 * No writes, no DOM, no network. Totals are integer cents.
 */
import type { BudgetSnapshot, CashEntry, ProtectedGoal, RecurringBill, SnapshotAccount } from '../contracts/index.ts';
import { KNOWN_CATEGORY_IDS } from '../checkout/categories.ts';
import { reconcileSnapshot } from '../engine/reconcile.ts';
import { evaluateBound } from '../engine/solvency.ts';
import type { CardSpending } from '../sources/etherfiSpending.ts';
import { displayCategoryLabel } from './copy.ts';
import { utcMonthKey } from './format.ts';

export interface CategoryOption {
  readonly id: string;
  readonly label: string;
  readonly monthlyLimitCents?: number;
  readonly spentCents?: number;
  /** True for the built-in starter categories the voice parser recognizes. */
  readonly starter: boolean;
}

export interface ProfileView {
  readonly dataMode: BudgetSnapshot['dataMode'];
  readonly bank?: SnapshotAccount;
  readonly cash?: SnapshotAccount;
  readonly nextPaydayIso: string;
  readonly asOfIso: string;
  readonly goal?: ProtectedGoal;
}

export interface BillRow {
  readonly bill: RecurringBill;
  readonly state: 'SUGGESTED' | 'RESERVED' | 'PAID';
  readonly beforePayday: boolean;
}

export interface SummaryRow {
  readonly categoryId: string;
  readonly label: string;
  readonly spentCents: number;
  /** Part of spentCents logged as cash this month. */
  readonly cashCents: number;
  readonly limitCents?: number;
  /** spent / limit in whole percent (can exceed 100); undefined without a cap. */
  readonly percentOfLimit?: number;
  readonly overLimit: boolean;
}

export interface MonthlySummary {
  readonly monthKey: string;
  readonly rows: readonly SummaryRow[];
  readonly totalSpentCents: number;
  readonly totalCashCents: number;
  /** Own transfers this month (ATM withdrawals, savings moves): never counted as spending. */
  readonly ownTransfersCents: number;
}

export function starterLabel(id: string): string {
  return displayCategoryLabel(id);
}

/** Starter categories first (fixed order), then user-added capped categories in cap order. */
export function deriveCategories(snapshot: BudgetSnapshot): readonly CategoryOption[] {
  const caps = new Map(snapshot.categoryCaps.map((c) => [c.categoryId, c]));
  const out: CategoryOption[] = [];
  for (const id of KNOWN_CATEGORY_IDS) {
    const cap = caps.get(id);
    out.push(
      cap
        ? {
            id,
            label: displayCategoryLabel(id, cap.label),
            monthlyLimitCents: cap.monthlyLimitCents,
            spentCents: cap.spentCents,
            starter: true,
          }
        : { id, label: starterLabel(id), starter: true },
    );
  }
  for (const cap of snapshot.categoryCaps) {
    if ((KNOWN_CATEGORY_IDS as readonly string[]).includes(cap.categoryId)) continue;
    out.push({
      id: cap.categoryId,
      label: cap.label,
      monthlyLimitCents: cap.monthlyLimitCents,
      spentCents: cap.spentCents,
      starter: false,
    });
  }
  return out;
}

export function categoryLabel(snapshot: BudgetSnapshot, id: string): string {
  const cap = snapshot.categoryCaps.find((c) => c.categoryId === id);
  return cap ? displayCategoryLabel(id, cap.label) : starterLabel(id);
}

/** Category id for a new user category label: lowercase ASCII slug, or null when unusable. */
export function slugCategoryId(label: string): string | null {
  const slug = label
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug.length >= 2 ? slug : null;
}

export function deriveProfile(snapshot: BudgetSnapshot): ProfileView {
  const bank = snapshot.accounts.find((a) => a.type === 'BANK_EUR');
  const cash = snapshot.accounts.find((a) => a.type === 'CASH_EUR');
  const goal = snapshot.protectedGoals.find((g) => g.protected);
  return {
    dataMode: snapshot.dataMode,
    nextPaydayIso: snapshot.nextPaydayIso,
    asOfIso: snapshot.asOfIso,
    ...(bank ? { bank } : {}),
    ...(cash ? { cash } : {}),
    ...(goal ? { goal } : {}),
  };
}

/** Suggestions first, then reserved bills by due date, then bills already paid this cycle. */
export function deriveBills(snapshot: BudgetSnapshot): readonly BillRow[] {
  const payday = Date.parse(snapshot.nextPaydayIso);
  const rank = { SUGGESTED: 0, RESERVED: 1, PAID: 2 } as const;
  return snapshot.recurringBills
    .map((bill): BillRow => {
      const state = bill.retiredByDebitId !== undefined ? 'PAID' : bill.status === 'SUGGESTED' ? 'SUGGESTED' : 'RESERVED';
      return { bill, state, beforePayday: Date.parse(bill.dueAtIso) <= payday };
    })
    .sort((a, b) => rank[a.state] - rank[b.state] || Date.parse(a.bill.dueAtIso) - Date.parse(b.bill.dueAtIso));
}

/**
 * Monthly category summary for the UTC month of `snapshot.asOfIso`.
 *
 * Capped categories: the cap's `spentCents` is the authoritative monthly figure and already
 * includes confirmed cash (the port contract requires a cash-projected snapshot), so posted
 * debits of capped categories are NOT added again. Uncapped categories: this month's posted
 * non-transfer debits plus this month's POSTED cash entries. Own transfers never count.
 */
export function buildMonthlySummary(
  snapshot: BudgetSnapshot,
  cashEntries: readonly CashEntry[],
  liveSpending?: Readonly<Record<string, number>>,
): MonthlySummary {
  const month = utcMonthKey(snapshot.asOfIso);
  const capped = new Map(snapshot.categoryCaps.map((c) => [c.categoryId, c]));
  const cashBy = new Map<string, number>();
  for (const e of cashEntries) {
    if (e.status === 'POSTED' && utcMonthKey(e.confirmedAtIso) === month) {
      cashBy.set(e.categoryId, (cashBy.get(e.categoryId) ?? 0) + e.amountCents);
    }
  }
  const uncapped = new Map<string, number>();
  let ownTransfersCents = 0;
  // Real card spending replaces the sample month's bank debits (the capped rows already carry it).
  if (liveSpending) {
    for (const [id, cents] of Object.entries(liveSpending)) if (!capped.has(id) && cents > 0) uncapped.set(id, cents);
  }
  for (const d of liveSpending ? [] : snapshot.postedDebits) {
    if (utcMonthKey(d.postedAtIso) !== month) continue;
    if (d.isOwnTransfer) {
      ownTransfersCents += d.amountCents;
      continue;
    }
    if (!capped.has(d.categoryId)) uncapped.set(d.categoryId, (uncapped.get(d.categoryId) ?? 0) + d.amountCents);
  }
  for (const [id, cents] of cashBy) {
    if (!capped.has(id)) uncapped.set(id, (uncapped.get(id) ?? 0) + cents);
  }

  const rows: SummaryRow[] = [];
  for (const cap of snapshot.categoryCaps) {
    rows.push({
      categoryId: cap.categoryId,
      label: displayCategoryLabel(cap.categoryId, cap.label),
      spentCents: cap.spentCents,
      cashCents: cashBy.get(cap.categoryId) ?? 0,
      limitCents: cap.monthlyLimitCents,
      percentOfLimit: Math.floor((cap.spentCents * 100) / cap.monthlyLimitCents),
      overLimit: cap.spentCents > cap.monthlyLimitCents,
    });
  }
  for (const [id, cents] of uncapped) {
    rows.push({
      categoryId: id,
      label: starterLabel(id),
      spentCents: cents,
      cashCents: cashBy.get(id) ?? 0,
      overLimit: false,
    });
  }
  rows.sort((a, b) => b.spentCents - a.spentCents || a.label.localeCompare(b.label));
  return {
    monthKey: month,
    rows,
    totalSpentCents: rows.reduce((s, r) => s + r.spentCents, 0),
    totalCashCents: rows.reduce((s, r) => s + r.cashCents, 0),
    ownTransfersCents,
  };
}

export interface SafeToSpendView {
  /** What can be spent before payday without touching confirmed bills or the protected goal (may be negative). */
  readonly safeCents: number;
  /** Whole days from `nowIso` to the next payday (at least 0). */
  readonly daysToPayday: number;
  /** Suggested bills the user has not confirmed or dismissed; they make some answers uncertain. */
  readonly billsToReview: number;
  /**
   * The numbers are older than the snapshot's freshness limit (the engine's rule): the glasses
   * answer "needs fresh data", so Home must not present the figure as current.
   */
  readonly isStale: boolean;
}

/**
 * The Home figure: the engine's own baseline "safe before" amount (confirmed bills, baseline
 * holds, confirmed income, protected goal floor), the same number the glasses call "Spendable
 * now". Read-only; independent of any amount or category.
 */
export function deriveSafeToSpend(snapshot: BudgetSnapshot, nowIso: string): SafeToSpendView {
  const r = reconcileSnapshot(snapshot, nowIso);
  const nowMs = Date.parse(nowIso);
  const bound = evaluateBound({
    totalLiquidityCents: r.totalLiquidityCents,
    holdsCents: r.baselineHoldsCents,
    bills: r.unretiredConfirmedBills,
    incomes: r.confirmedIncomes,
    protectedGoalFloorCents: r.protectedGoalFloorCents,
    categoryCaps: [],
    categoryId: 'home-figure',
    amountCents: 1,
    nowMs,
  });
  const days = Math.max(0, Math.ceil((Date.parse(snapshot.nextPaydayIso) - nowMs) / 86_400_000));
  const isStale = (nowMs - Date.parse(snapshot.asOfIso)) / 1000 > snapshot.freshnessMaxAgeSeconds;
  return { safeCents: bound.safeBeforeCents, daysToPayday: days, billsToReview: r.unretiredSuggestedBills.length, isStale };
}

/** Whole cents per day until payday, rounded down; undefined when not meaningful. */
export function deriveDailyAllowance(safe: SafeToSpendView): number | undefined {
  if (safe.isStale || safe.safeCents <= 0 || safe.daysToPayday <= 0) return undefined;
  return Math.floor(safe.safeCents / safe.daysToPayday);
}

export interface SafeBreakdown {
  readonly liquidityCents: number;
  readonly billsBeforePaydayCents: number;
  readonly holdsCents: number;
  readonly protectedGoalCents: number;
  readonly protectedGoalName?: string;
  /** Signed difference when event-time inflows or later bills tighten/loosen the bound; 0 when exact. */
  readonly otherAdjustmentsCents: number;
  readonly safeCents: number;
  readonly daysToPayday: number;
  readonly dailyAllowanceCents?: number;
}

/**
 * Itemises the Home safe-to-spend figure from the same reconciled snapshot inputs.
 * Always satisfies: liquidity - billsBeforePayday - holds - protectedGoal + otherAdjustments === safeCents.
 */
export function deriveSafeBreakdown(snapshot: BudgetSnapshot, nowIso: string): SafeBreakdown {
  const r = reconcileSnapshot(snapshot, nowIso);
  const safe = deriveSafeToSpend(snapshot, nowIso);
  const paydayMs = Date.parse(snapshot.nextPaydayIso);
  const billsBeforePaydayCents = r.unretiredConfirmedBills
    .filter((b) => Date.parse(b.dueAtIso) <= paydayMs)
    .reduce((s, b) => s + b.amountCents, 0);
  const holdsCents = r.baselineHoldsCents;
  const protectedGoalCents = r.protectedGoalFloorCents;
  const goal = snapshot.protectedGoals.find((g) => g.protected);
  const subtotal = r.totalLiquidityCents - billsBeforePaydayCents - holdsCents - protectedGoalCents;
  const otherAdjustmentsCents = safe.safeCents - subtotal;
  const dailyAllowanceCents = deriveDailyAllowance(safe);
  return {
    liquidityCents: r.totalLiquidityCents,
    billsBeforePaydayCents,
    holdsCents,
    protectedGoalCents,
    ...(goal ? { protectedGoalName: goal.name } : {}),
    otherAdjustmentsCents,
    safeCents: safe.safeCents,
    daysToPayday: safe.daysToPayday,
    ...(dailyAllowanceCents !== undefined ? { dailyAllowanceCents } : {}),
  };
}

/** The next unpaid bill due on or before payday (suggested or confirmed), or undefined. */
export function deriveNextBill(snapshot: BudgetSnapshot): BillRow | undefined {
  return deriveBills(snapshot)
    .filter((r) => r.state !== 'PAID' && r.beforePayday)
    .sort((a, b) => Date.parse(a.bill.dueAtIso) - Date.parse(b.bill.dueAtIso))[0];
}

export interface BillsOutlook {
  readonly paidCents: number;
  readonly paidCount: number;
  readonly toPayCents: number;
  readonly toPayCount: number;
  readonly suggestedCents: number;
  readonly suggestedCount: number;
  readonly liquidityCents: number;
  readonly balanceAfterBillsCents: number;
}

export function deriveBillsOutlook(snapshot: BudgetSnapshot, nowIso: string): BillsOutlook {
  const rows = deriveBills(snapshot);
  const liquidityCents = reconcileSnapshot(snapshot, nowIso).totalLiquidityCents;
  let paidCents = 0;
  let paidCount = 0;
  let toPayCents = 0;
  let toPayCount = 0;
  let suggestedCents = 0;
  let suggestedCount = 0;
  for (const r of rows) {
    if (r.state === 'PAID') {
      paidCents += r.bill.amountCents;
      paidCount += 1;
    } else if (r.state === 'RESERVED' && r.beforePayday) {
      toPayCents += r.bill.amountCents;
      toPayCount += 1;
    } else if (r.state === 'SUGGESTED' && r.beforePayday) {
      suggestedCents += r.bill.amountCents;
      suggestedCount += 1;
    }
  }
  return {
    paidCents,
    paidCount,
    toPayCents,
    toPayCount,
    suggestedCents,
    suggestedCount,
    liquidityCents,
    balanceAfterBillsCents: liquidityCents - toPayCents,
  };
}

export interface DaySpend {
  readonly day: string;
  readonly cents: number;
  readonly cashCents: number;
}

function datedSpend(
  snapshot: BudgetSnapshot,
  cashEntries: readonly CashEntry[],
  card: CardSpending | null | undefined,
  includeSampleDebits: boolean,
  includes: (day: string) => boolean,
): readonly DaySpend[] {
  const byDay = new Map<string, { cents: number; cashCents: number }>();
  const add = (day: string, cents: number, isCash: boolean): void => {
    const cur = byDay.get(day) ?? { cents: 0, cashCents: 0 };
    cur.cents += cents;
    if (isCash) cur.cashCents += cents;
    byDay.set(day, cur);
  };
  if (card) {
    for (const row of card.rows) {
      if (row.kind !== 'counted' || row.cents === null || !row.dateIso) continue;
      const day = row.dateIso.slice(0, 10);
      if (includes(day)) add(day, row.cents, false);
    }
  } else if (includeSampleDebits) {
    for (const d of snapshot.postedDebits) {
      const day = d.postedAtIso.slice(0, 10);
      if (!d.isOwnTransfer && includes(day)) add(day, d.amountCents, false);
    }
  }
  for (const e of cashEntries) {
    const day = e.confirmedAtIso.slice(0, 10);
    if (e.status === 'POSTED' && includes(day)) add(day, e.amountCents, true);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, v]) => ({ day, cents: v.cents, cashCents: v.cashCents }));
}

export function deriveDailySpend(
  snapshot: BudgetSnapshot,
  cashEntries: readonly CashEntry[],
  card?: CardSpending | null,
): { readonly days: readonly DaySpend[]; readonly itemisedCents: number; readonly reconciles: boolean } {
  const month = utcMonthKey(snapshot.asOfIso);
  const days = datedSpend(snapshot, cashEntries, card, true, (day) => day.startsWith(month));
  const itemisedCents = days.reduce((s, d) => s + d.cents, 0);
  const summary = buildMonthlySummary(snapshot, cashEntries, card?.byCategory);
  return { days, itemisedCents, reconciles: itemisedCents === summary.totalSpentCents };
}

export interface WeekSpendDay extends DaySpend {
  readonly future: boolean;
  readonly today: boolean;
  /** A connected card feed only covers its requested month. Cash can still be shown outside it. */
  readonly cardCovered: boolean;
}

/** UTC Monday–Sunday, like the monthly calendar. Totals are recorded expenses only, never inferred from category caps. */
export function deriveWeekSpend(
  snapshot: BudgetSnapshot,
  cashEntries: readonly CashEntry[],
  nowIso: string,
  source: { readonly kind: 'sample' } | { readonly kind: 'connected'; readonly card: CardSpending | null },
): { readonly days: readonly WeekSpendDay[]; readonly totalCents: number; readonly cardPartial: boolean } {
  const now = new Date(nowIso);
  const today = now.toISOString().slice(0, 10);
  const monday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (now.getUTCDay() + 6) % 7);
  const keys = Array.from({ length: 7 }, (_, i) => new Date(monday + i * 86_400_000).toISOString().slice(0, 10));
  const card = source.kind === 'connected' ? source.card : null;
  const recorded = new Map(datedSpend(snapshot, cashEntries, card, source.kind === 'sample', (day) => day >= keys[0]! && day <= today).map((d) => [d.day, d]));
  const days = keys.map((day): WeekSpendDay => ({
    ...(recorded.get(day) ?? { day, cents: 0, cashCents: 0 }),
    future: day > today,
    today: day === today,
    cardCovered: source.kind === 'sample' || (card !== null && day.startsWith(card.monthKey)),
  }));
  return {
    days,
    totalCents: days.reduce((sum, d) => sum + d.cents, 0),
    cardPartial: days.some((d) => !d.future && !d.cardCovered) || Boolean(card && (card.incomplete || card.unreadable > 0 || card.hasExcludedSpend || card.fxMissing)),
  };
}

function monthDaysContext(monthKey: string, nowIso: string): { today: number; daysInMonth: number } {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const daysInMonth = Number.isFinite(year) && Number.isFinite(month) && month >= 1 && month <= 12
    ? new Date(Date.UTC(year, month, 0)).getUTCDate()
    : 30;
  const nowKey = utcMonthKey(nowIso);
  let today: number;
  if (nowKey === monthKey) {
    today = new Date(nowIso).getUTCDate();
  } else if (nowKey > monthKey) {
    today = daysInMonth;
  } else {
    today = 1;
  }
  return { today: Math.max(1, Math.min(daysInMonth, today)), daysInMonth };
}

export interface LimitPace {
  readonly spentCents: number;
  readonly limitCents: number;
  readonly today: number;
  readonly daysInMonth: number;
  readonly evenPaceCents: number;
  readonly projectedCents: number;
  readonly overPace: boolean;
  readonly overLimit: boolean;
}

export function deriveLimitPace(summary: MonthlySummary, nowIso: string): LimitPace | undefined {
  const capped = summary.rows.filter((r) => r.limitCents !== undefined);
  if (capped.length === 0) return undefined;
  const spentCents = capped.reduce((s, r) => s + r.spentCents, 0);
  const limitCents = capped.reduce((s, r) => s + r.limitCents!, 0);
  if (limitCents <= 0) return undefined;
  const { today, daysInMonth } = monthDaysContext(summary.monthKey, nowIso);
  const evenPaceCents = Math.floor((limitCents * today) / daysInMonth);
  const projectedCents = Math.floor((spentCents * daysInMonth) / today);
  return {
    spentCents,
    limitCents,
    today,
    daysInMonth,
    evenPaceCents,
    projectedCents,
    overPace: spentCents > evenPaceCents,
    overLimit: spentCents > limitCents,
  };
}

export function deriveCategoryShares(
  summary: MonthlySummary,
): ReadonlyArray<{ readonly categoryId: string; readonly cents: number; readonly share: number }> {
  if (summary.totalSpentCents <= 0) return [];
  return summary.rows
    .filter((r) => r.spentCents > 0)
    .map((r) => ({ categoryId: r.categoryId, cents: r.spentCents, share: r.spentCents / summary.totalSpentCents }));
}

export interface CategoryPace {
  readonly today: number;
  readonly daysInMonth: number;
  readonly daysLeftInMonth: number;
  readonly avgPerDayCents: number;
  readonly leftPerDayCents?: number;
  readonly remainingCents?: number;
}

export function deriveCategoryPace(row: SummaryRow, monthKey: string, nowIso: string): CategoryPace {
  const { today, daysInMonth } = monthDaysContext(monthKey, nowIso);
  const daysLeftInMonth = Math.max(1, daysInMonth - today + 1);
  const avgPerDayCents = Math.floor(row.spentCents / today);
  if (row.limitCents === undefined) {
    return { today, daysInMonth, daysLeftInMonth, avgPerDayCents };
  }
  const remainingCents = row.limitCents - row.spentCents;
  const leftPerDayCents = Math.floor(Math.max(0, remainingCents) / daysLeftInMonth);
  return { today, daysInMonth, daysLeftInMonth, avgPerDayCents, leftPerDayCents, remainingCents };
}

export interface CategoryItem {
  readonly dateIso: string;
  readonly label: string;
  readonly amountCents: number;
  readonly kind: 'cash' | 'card' | 'debit';
}

export function deriveCategoryItems(
  snapshot: BudgetSnapshot,
  cashEntries: readonly CashEntry[],
  card: CardSpending | null | undefined,
  categoryId: string,
): readonly CategoryItem[] {
  const month = utcMonthKey(snapshot.asOfIso);
  const items: CategoryItem[] = [];
  for (const e of cashEntries) {
    if (e.status === 'POSTED' && e.categoryId === categoryId && utcMonthKey(e.confirmedAtIso) === month) {
      items.push({ dateIso: e.confirmedAtIso, label: 'Cash', amountCents: e.amountCents, kind: 'cash' });
    }
  }
  if (card) {
    for (const r of card.rows) {
      if (r.kind === 'counted' && r.categoryId === categoryId && r.cents !== null && r.dateIso.slice(0, 7) === month) {
        items.push({ dateIso: r.dateIso, label: r.merchant, amountCents: r.cents, kind: 'card' });
      }
    }
  } else {
    const billsById = new Map(snapshot.recurringBills.map((b) => [b.id, b.label] as const));
    for (const d of snapshot.postedDebits) {
      if (!d.isOwnTransfer && d.categoryId === categoryId && utcMonthKey(d.postedAtIso) === month) {
        const label = (d.matchedBillId ? billsById.get(d.matchedBillId) : undefined) ?? categoryLabel(snapshot, d.categoryId);
        items.push({ dateIso: d.postedAtIso, label, amountCents: d.amountCents, kind: 'debit' });
      }
    }
  }
  return items.sort((a, b) => Date.parse(b.dateIso) - Date.parse(a.dateIso));
}
