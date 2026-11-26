/**
 * Pure read-only projections of PhoneData into what the phone screens show.
 * No writes, no DOM, no network. Totals are integer cents.
 */
import type { BudgetSnapshot, CashEntry, ProtectedGoal, RecurringBill, SnapshotAccount } from '../contracts/index.ts';
import { KNOWN_CATEGORY_IDS } from '../checkout/categories.ts';
import { reconcileSnapshot } from '../engine/reconcile.ts';
import { evaluateBound } from '../engine/solvency.ts';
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
  return id.charAt(0).toUpperCase() + id.slice(1);
}

/** Starter categories first (fixed order), then user-added capped categories in cap order. */
export function deriveCategories(snapshot: BudgetSnapshot): readonly CategoryOption[] {
  const caps = new Map(snapshot.categoryCaps.map((c) => [c.categoryId, c]));
  const out: CategoryOption[] = [];
  for (const id of KNOWN_CATEGORY_IDS) {
    const cap = caps.get(id);
    out.push(
      cap
        ? { id, label: cap.label, monthlyLimitCents: cap.monthlyLimitCents, spentCents: cap.spentCents, starter: true }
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
  return snapshot.categoryCaps.find((c) => c.categoryId === id)?.label ?? starterLabel(id);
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
      label: cap.label,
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

/** The next unpaid bill due on or before payday (suggested or confirmed), or undefined. */
export function deriveNextBill(snapshot: BudgetSnapshot): BillRow | undefined {
  return deriveBills(snapshot)
    .filter((r) => r.state !== 'PAID' && r.beforePayday)
    .sort((a, b) => Date.parse(a.bill.dueAtIso) - Date.parse(b.bill.dueAtIso))[0];
}
