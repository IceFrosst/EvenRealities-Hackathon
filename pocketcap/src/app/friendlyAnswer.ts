/**
 * Friendly phone-card wording for a verdict. Every figure comes from the verified facts
 * (deterministic engine), never from generated text; only the tone is softer and the
 * answer carries the numbers behind it. Pure (unit-tested).
 */
import { formatMoneyPlain, type VerdictDecision, type VerifiedFactsPayload } from '../contracts/index.ts';
import { categoryLabel } from '../i18n/checkout/strings.ts';

/** Headline word for the phone card (the lens keeps its short YES/NO). */
export function friendlyHeadline(decision: VerdictDecision): string {
  switch (decision) {
    case 'YES':
      return 'Yes, you can';
    case 'NO':
      return 'Better to wait';
    case 'REFRESH_REQUIRED':
      return 'Check your data first';
    case 'CLARIFY':
      return 'What’s the price?';
  }
}

/** A coherent two- or three-sentence answer with the details behind the verdict. */
export function friendlyAnswer(f: VerifiedFactsPayload): string {
  const m = (cents: number): string => formatMoneyPlain(Math.abs(cents), f.currency);
  const cat = categoryLabel('en', f.categoryId).toLowerCase();
  const what = `${m(f.amountCents)} on ${cat}`;
  const free = f.safeBeforeCents > 0 ? `You have ${m(f.safeBeforeCents)} free to spend before payday` : 'You have nothing free to spend before payday right now';
  switch (f.reasonCode) {
    case 'WITHIN_SAFE_SPEND':
      return `Go for it. ${what.charAt(0).toUpperCase()}${what.slice(1)} fits your budget: you’d still have ${m(f.safeAfterCents)} free until payday, with your bills and savings goal already covered.`;
    case 'GOAL_AT_RISK': {
      // goalImpact is capped at the goal itself; any shortfall beyond it would come out of bill money.
      const beyond = f.projectedShortfallCents - Math.abs(f.goalImpactCents);
      const impact = beyond > 0
        ? `would use up all ${m(f.goalImpactCents)} you’re setting aside for your goal and still leave you ${m(beyond)} short for bills`
        : `would dip ${m(f.goalImpactCents)} into the money you’re setting aside for your goal`;
      return `${free}, so ${what} ${impact}. If it can wait, save it for later and check again after payday.`;
    }
    case 'EXISTING_SHORTFALL_WORSENED':
      return `Your budget is already ${m(f.preExistingShortfallCents)} short before payday, and ${what} would make that ${m(f.projectedShortfallCents)}. It’s worth saving it for later and checking again once money comes in.`;
    case 'NEW_SHORTFALL':
      return `${free}, so ${what} would leave you ${m(f.projectedShortfallCents)} short once your bills go out. Save it for later and check again after payday.`;
    case 'CATEGORY_CAP_EXCEEDED':
      return f.safeAfterCents >= 0
        ? `Your overall budget could cover ${m(f.amountCents)} (you’d still have ${m(f.safeAfterCents)} free), but it would take you over the limit you set for ${cat}. Wait, or raise that limit in the phone app if this one matters.`
        : `${what.charAt(0).toUpperCase()}${what.slice(1)} would take you over the limit you set for ${cat}. Wait, or raise that limit in the phone app if this one matters.`;
    case 'AMBIGUOUS_INPUT':
      return `I couldn’t tell what kind of purchase ${m(f.amountCents)} is, and that changes the answer. Say what it is for and ask again.`;
    case 'UNCERTAIN_DATA':
      return `I can’t give a reliable answer for ${m(f.amountCents)} yet: your balance looks out of date or some bills are unconfirmed. Refresh your data, then ask again.`;
  }
}
