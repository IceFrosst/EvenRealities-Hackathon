import { snapshotCurrency, type BudgetSnapshot } from '../contracts/index.ts';
import { evaluatePurchase } from '../engine/index.ts';
import { safeChatText } from './aiChat.ts';
export interface AffordReply { version: 1; verdict: 'YES'|'NO'|'CLARIFY'; lensLine: string; explanation: string; parsedAmountMinor: number|null; itemLabel: string|null }
export function scrubAffordText(text: string, max: number): string {
  return safeChatText(text, Number.MAX_SAFE_INTEGER) && !/0x[a-f0-9]{40}|(?:^|[^A-Za-z0-9_-])(?:[EU]Q[A-Za-z0-9_-]{46}|(?:0|-1):[a-f0-9]{64}|[1-9A-HJ-NP-Za-km-z]{32,44})(?=$|[^A-Za-z0-9_-])|\b[A-Z]{2}\d{2}[A-Z0-9 ]{10,32}\b/i.test(text) ? text.slice(0,max).replace(/[\u0000-\u001f]/g,' ') : '';
}
export function affordPrice(q: string, currency: string): number|null {
  const matches=[...q.matchAll(/(EUR|USD|GBP|€|\$|£)\s*(\d+(?:[.,]\d{1,2})?)(?![\d.,])|(\d+(?:[.,]\d{1,2})?)\s*(EUR|USD|GBP|€|\$|£)/gi)];
  if(matches.length!==1)return null;
  const m=matches[0]!; const rest=q.slice(0,m.index)+q.slice(m.index!+m[0].length);
  if(/[\d]/.test(rest)||/[\d.,+\-]$/.test(q.slice(0,m.index)))return null;
  const unit=(m[1]||m[4])!.toUpperCase();
  if(unit!==currency&&unit!==({EUR:'€',USD:'$',GBP:'£'} as Record<string,string>)[currency])return null;
  const n=Math.round(Number((m[2]||m[3])!.replace(',','.'))*100); return Number.isSafeInteger(n)&&n>0&&n<=1e12?n:null;
}
export function buildAffordContext(s: BudgetSnapshot, nowIso: string, live: boolean, note: string) {
  const homeCurrency=snapshotCurrency(s);
  const baseline=evaluatePurchase(s,{schemaVersion:'1',intentId:'afford-summary',amountCents:1,currency:homeCurrency,categoryId:'other',categoryConfidence:'HIGH',locale:'en',requestedAtIso:nowIso}, {nowIso});
  const daysUntilPayday=Math.min(366,Math.max(0,Math.ceil((Date.parse(s.nextPaydayIso)-Date.parse(nowIso))/86400000)));
  const safeToSpendMinor=baseline.verdict==='REFRESH_REQUIRED'||baseline.verdict==='CLARIFY'?0:baseline.safeBeforeCents;
  return {homeCurrency,source:live?'live' as const:'sample' as const,safeToSpendMinor,dailyAllowanceMinor:Math.max(0,Math.floor(safeToSpendMinor/Math.max(1,daysUntilPayday))),daysUntilPayday,paydayDate:s.nextPaydayIso.slice(0,10),upcomingBills:s.recurringBills.filter(b=>!b.retiredByDebitId).slice(0,30).map(b=>({name:scrubAffordText(b.label,120),dueDate:b.dueAtIso.slice(0,10),amountMinor:b.amountCents})),goals:s.protectedGoals.slice(0,20).map(g=>({name:scrubAffordText(g.name,120),targetMinor:g.targetCents,savedMinor:g.allocatedCents})),limits:s.categoryCaps.slice(0,30).map(c=>({category:scrubAffordText(c.categoryId,60),remainingMinor:c.monthlyLimitCents-c.spentCents,period:'month' as const})),spendingNote:scrubAffordText(note,1000)};
}
export type AffordContext=ReturnType<typeof buildAffordContext>;
