/**
 * Deterministic verified-facts fallback text. Every figure is formatted from the
 * VerifiedFactsPayload, never from generated text. English only in M3: other locales
 * receive the English text labelled `locale: 'en'` (M6 adds the localized templates).
 */
import { formatMoneyPlain, type SupportedLocale, type VerifiedFactsPayload } from '../contracts/index.ts';

export const TEMPLATE_LOCALES: readonly SupportedLocale[] = ['en'];

export function templateLocaleFor(requested: SupportedLocale): SupportedLocale {
  return TEMPLATE_LOCALES.includes(requested) ? requested : 'en';
}


export function renderFactsTemplate(f: VerifiedFactsPayload): string {
  const eur = (cents: number): string => formatMoneyPlain(Math.abs(cents), f.currency);
  switch (f.reasonCode) {
    case 'WITHIN_SAFE_SPEND':
      return `Within your safe spend: ${eur(f.amountCents)} leaves ${eur(f.safeAfterCents)}.`;
    case 'GOAL_AT_RISK':
      return `${eur(f.amountCents)} would leave a protected goal ${eur(f.goalImpactCents)} short. Spendable now: ${eur(f.safeBeforeCents)}.`;
    case 'EXISTING_SHORTFALL_WORSENED':
      return `You are already ${eur(f.preExistingShortfallCents)} short; ${eur(f.amountCents)} would make it ${eur(f.projectedShortfallCents)}.`;
    case 'NEW_SHORTFALL':
      return `${eur(f.amountCents)} would leave you ${eur(f.projectedShortfallCents)} short before payday.`;
    case 'CATEGORY_CAP_EXCEEDED':
      return `${eur(f.amountCents)} would exceed your category limit.`;
    case 'AMBIGUOUS_INPUT':
      return `The category is unclear and changes the answer for ${eur(f.amountCents)}. Please clarify.`;
    case 'UNCERTAIN_DATA':
      return `Your balance data is uncertain or out of date. Refresh before deciding on ${eur(f.amountCents)}.`;
  }
}

export const CLARIFY_PROMPTS: Readonly<Record<string, string>> = {
  EMPTY_INPUT: 'I did not catch anything. Say an amount in euros and what it is for.',
  UNSUPPORTED_LOCALE: 'Only English is available in this build.',
  MISSING_AMOUNT: 'I did not hear an amount. Say it in euros, for example "eighteen euros fifty".',
  AMBIGUOUS_AMOUNT: 'I am not sure of the exact amount. Please say it again in euros.',
  NON_EUR_CURRENCY: 'Only euro amounts are supported. Please say it in euros.',
  NON_HOME_CURRENCY: 'Please say the price in your home currency, or leave the currency out.',
  MISSING_CATEGORY: 'What is it for? For example groceries, coffee or headphones.',
};

const HOME_WORDS = { EUR: 'euros', USD: 'dollars', GBP: 'pounds' } as const;
/** The clarify prompt with the currency word of the user's home currency ("in euros" -> "in dollars"). */
export function clarifyPromptFor(reason: string, home: keyof typeof HOME_WORDS): string {
  const t = CLARIFY_PROMPTS[reason] ?? CLARIFY_PROMPTS.MISSING_AMOUNT!;
  return home === 'EUR' ? t : t.replace(/eighteen euros fifty/g, `eighteen ${HOME_WORDS[home]} fifty`).replace(/euros/g, HOME_WORDS[home]);
}
