/**
 * Conservative acceptance contract for model-authored explanation text.
 *
 * The model never supplies the verdict or any money value; it only authors prose that
 * must agree with the verified facts. Text is accepted only if ALL hold:
 *  1. sanitized (control, zero-width and bidi characters stripped, whitespace collapsed,
 *     NFKC) and at most MAX_EXPLANATION_CHARS long: the FULL string is verified and
 *     over-long text is rejected, never truncated;
 *  2. no URL/markup;
 *  3. MONEY POLICY (strict, no phrase heuristics): the only numeric claims accepted are
 *     canonical unsigned home-currency tokens ("€"/"$"/"£" per facts.currency) + digits [+ thousands commas] [+ ".dd"] that sit on
 *     clean boundaries (no sign, letter, "/", "%", range or digit glue before/after) and
 *     equal a verified fact amount of THAT reason. Every other digit anywhere (bare
 *     numbers, "150 euros", "€150k", "-€40", ranges, other currencies, %, cents,
 *     non-ASCII digits) or English number word rejects the whole provider text, which
 *     then falls back to the verified-facts template. The verdict/amount never change;
 *  4. no recommendation conflicting with the verdict (YES text must not carry
 *     negation/avoid words; NO text must not carry go-ahead/affordable phrasing);
 *  5. locale must be English: no verifier exists yet for other locales (M6), so their
 *     model text is rejected rather than trusted.
 * Anything else -> caller falls back to the deterministic template.
 */
import { CURRENCY_SYMBOLS, type SupportedLocale, type VerifiedFactsPayload } from '../contracts/index.ts';

export const MAX_EXPLANATION_CHARS = 160;

export type GuardResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: 'provider_error' | 'contradiction' };

const STRIP = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;

export function sanitizeExplanationText(raw: string): string {
  return raw.replace(/[\r\n\t]+/g, ' ').replace(STRIP, '').replace(/\s+/g, ' ').trim();
}

/** Cents for "150", "150.5", "1,234.50", "150,00"; null when not exactly representable. */
function numberToCents(raw: string): number | null {
  let m = /^(\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/.exec(raw);
  if (m) return Number(m[1]!.replace(/,/g, '')) * 100 + (m[2] ? Number(m[2].padEnd(2, '0')) : 0);
  m = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(raw);
  if (m) return Number(m[1]) * 100 + (m[2] ? Number(m[2].padEnd(2, '0')) : 0);
  return null;
}

const NUMBER_WORDS =
  /\b(zero|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|grand|half|quarter|third|dozen|double|triple)\b/i;
/** Currency words, percentages and cent units: figures must be plain home-currency amounts. */
const UNVERIFIABLE_WORDS =
  /%|\b(?:percent|per cent|cents?|usd|gbp|dollars?|pounds?|sterling|yen|jpy|rupees?|zlotys?|pln|sek|chf|francs?|quid|bucks)\b/iu;
/** Any currency symbol other than the home one. */
function foreignSymbol(symbol: string): RegExp {
  return new RegExp(`(?!${escapeRe(symbol)})\\p{Sc}`, 'u');
}
function escapeRe(s: string): string {
  return s.replace(/[$^\\.*+?()[\]{}|\/-]/g, '\\$&');
}
const YES_CONFLICT =
  /\b(no|not|never|don't|dont|do not|cannot|can't|cant|shouldn't|won't|wont|doesn't|doesnt|avoid|skip|wait|unsafe|decline|reject|hold off|at risk|risks?|risky|shortfall|short|exceeds?|exceeded|over (?:your )?(?:budget|limit|cap)|save for later|delay|postpone|too much|overspend\w*|doesn't fit|won't fit|don't buy)\b/i;
const NO_CONFLICT =
  /\b(yes|go ahead|go for it|buy it|approved?|affordable|safe to (?:buy|spend)|safe purchase|can safely|fine to|ok to|okay to|is fine|is safe|have enough|no problem|no impact|unaffected|you can (?:afford|buy|spend)|green light|fits (?:your )?(?:budget|safe|limit|spend\w*)|within (?:your )?(?:safe|budget|limit))\b/i;

/** "€150", "$1,234.50", "£10.00": unsigned, clean left/right boundaries (no glued letters, digits, "/", "%"). */
function canonicalAmount(symbol: string): RegExp {
  const sym = escapeRe(symbol);
  return new RegExp(
    `(?<![\\w€$£.,\\-\\u2212+*\\/\\u00d7])${sym}(\\d{1,3}(?:,\\d{3})+(?:\\.\\d{2})?|\\d+(?:\\.\\d{2})?)(?=$|[\\s)"';:!?]|[.,](?:$|\\s))`,
    'g',
  );
}

export function acceptExplanationText(
  raw: unknown,
  facts: VerifiedFactsPayload,
  locale: SupportedLocale,
): GuardResult {
  if (typeof raw !== 'string') return { ok: false, reason: 'provider_error' };
  // NFKC folds fullwidth digits/currency signs so they are verified (and shown) as ASCII.
  // The FULL string is verified; over-long text is rejected, never truncated.
  const text = sanitizeExplanationText(raw).normalize('NFKC');
  if (text.length === 0) return { ok: false, reason: 'provider_error' };
  if (Array.from(text).length > MAX_EXPLANATION_CHARS) return { ok: false, reason: 'provider_error' };
  if (/https?:|www\.|<[^>]*>|```/i.test(text)) return { ok: false, reason: 'provider_error' };
  if (locale !== 'en') return { ok: false, reason: 'contradiction' };

  if (/\p{Nd}/u.test(text.replace(/[0-9]/g, ''))) return { ok: false, reason: 'contradiction' };
  if (NUMBER_WORDS.test(text)) return { ok: false, reason: 'contradiction' };
  const symbol = CURRENCY_SYMBOLS[facts.currency];
  if (UNVERIFIABLE_WORDS.test(text) || foreignSymbol(symbol).test(text)) return { ok: false, reason: 'contradiction' };

  // Only the figures the reason's own template talks about; a zero is accepted only when
  // one of those facts really is zero.
  const allowed = new Set<number>([facts.amountCents, facts.safeBeforeCents, facts.safeAfterCents]);
  if (facts.reasonCode === 'GOAL_AT_RISK') allowed.add(facts.goalImpactCents);
  if (facts.reasonCode === 'EXISTING_SHORTFALL_WORSENED') allowed.add(facts.preExistingShortfallCents);
  if (facts.reasonCode === 'EXISTING_SHORTFALL_WORSENED' || facts.reasonCode === 'NEW_SHORTFALL') {
    allowed.add(facts.projectedShortfallCents);
  }
  const allowedAbs = new Set(Array.from(allowed, (c) => Math.abs(c)));

  // Only canonical "<symbol><digits>[.dd]" tokens on clean boundaries, equal to an allowed fact.
  // A minus (even spaced) before a currency token is a sign claim: reject.
  const canonical = canonicalAmount(symbol);
  if (new RegExp(`[-\\u2212]\\s?${escapeRe(symbol)}`).test(text)) return { ok: false, reason: 'contradiction' };
  let residue = text;
  for (const m of text.matchAll(canonical)) {
    const cents = numberToCents(m[1]!);
    if (cents === null || !allowedAbs.has(cents)) return { ok: false, reason: 'contradiction' };
  }
  residue = residue.replace(canonical, ' ');
  if (/\d/.test(residue)) return { ok: false, reason: 'contradiction' }; // any other numeric claim

  if (facts.verdict === 'YES' && YES_CONFLICT.test(text)) return { ok: false, reason: 'contradiction' };
  if (facts.verdict === 'NO' && NO_CONFLICT.test(text)) return { ok: false, reason: 'contradiction' };
  return { ok: true, text };
}
