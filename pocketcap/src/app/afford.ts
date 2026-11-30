import { snapshotCurrency, type BudgetSnapshot } from '../contracts/index.ts';
import { evaluatePurchase } from '../engine/index.ts';
import { safeChatText } from './aiChat.ts';
export interface AffordReply { version: 1; verdict: 'YES'|'NO'|'CLARIFY'; lensLine: string; explanation: string; parsedAmountMinor: number|null; itemLabel: string|null; quotedPrice: string|null }
export function scrubAffordText(text: string, max: number): string {
  return safeChatText(text, Number.MAX_SAFE_INTEGER) && !/0x[a-f0-9]{40}|(?:^|[^A-Za-z0-9_-])(?:[EU]Q[A-Za-z0-9_-]{46}|(?:0|-1):[a-f0-9]{64}|[1-9A-HJ-NP-Za-km-z]{32,44})(?=$|[^A-Za-z0-9_-])|\b[A-Z]{2}\d{2}[A-Z0-9 ]{10,32}\b/i.test(text) ? text.slice(0,max).replace(/[\u0000-\u001f]/g,' ') : '';
}
/**
 * Strict client-side check of the /v1/afford reply (the Worker validates it too; both must agree). Exactly the schema keys,
 * bounded strings that pass the secret/PII scrubber, a positive safe-integer amount. Anything else is not an answer.
 */
export function validateAffordReplyClient(v: unknown): AffordReply|null {
  if(!v||typeof v!=='object'||Array.isArray(v))return null;
  const r=v as Record<string,unknown>; const keys=['version','verdict','lensLine','explanation','parsedAmountMinor','itemLabel','quotedPrice'];
  if(Object.keys(r).length!==keys.length||keys.some(k=>!Object.hasOwn(r,k)))return null;
  const text=(x:unknown,max:number,nullable=false):boolean=>x===null?nullable:typeof x==='string'&&x.trim()!==''&&x.length<=max&&scrubAffordText(x,max)===x;
  if(r.version!==1||!['YES','NO','CLARIFY'].includes(r.verdict as string))return null;
  if(!text(r.lensLine,42)||!text(r.explanation,280)||!text(r.itemLabel,60,true)||!text(r.quotedPrice,24,true))return null;
  if(r.parsedAmountMinor!==null&&(!Number.isSafeInteger(r.parsedAmountMinor)||(r.parsedAmountMinor as number)<=0||(r.parsedAmountMinor as number)>1e12))return null;
  return r as unknown as AffordReply;
}
export function buildAffordContext(s: BudgetSnapshot, nowIso: string, live: boolean, note: string) {
  const homeCurrency=snapshotCurrency(s);
  const baseline=evaluatePurchase(s,{schemaVersion:'1',intentId:'afford-summary',amountCents:1,currency:homeCurrency,categoryId:'other',categoryConfidence:'HIGH',locale:'en',requestedAtIso:nowIso}, {nowIso});
  const daysUntilPayday=Math.min(366,Math.max(0,Math.ceil((Date.parse(s.nextPaydayIso)-Date.parse(nowIso))/86400000)));
  const safeToSpendMinor=baseline.verdict==='REFRESH_REQUIRED'||baseline.verdict==='CLARIFY'?0:baseline.safeBeforeCents;
  return {homeCurrency,source:live?'live' as const:'sample' as const,safeToSpendMinor,dailyAllowanceMinor:Math.max(0,Math.floor(safeToSpendMinor/Math.max(1,daysUntilPayday))),daysUntilPayday,paydayDate:s.nextPaydayIso.slice(0,10),upcomingBills:s.recurringBills.filter(b=>!b.retiredByDebitId).slice(0,30).map(b=>({name:scrubAffordText(b.label,120),dueDate:b.dueAtIso.slice(0,10),amountMinor:b.amountCents})),goals:s.protectedGoals.slice(0,20).map(g=>({name:scrubAffordText(g.name,120),targetMinor:g.targetCents,savedMinor:g.allocatedCents})),limits:s.categoryCaps.slice(0,30).map(c=>({category:scrubAffordText(c.categoryId,60),remainingMinor:c.monthlyLimitCents-c.spentCents,period:'month' as const})),spendingNote:scrubAffordText(note,1000)};
}
export type AffordContext=ReturnType<typeof buildAffordContext>;
