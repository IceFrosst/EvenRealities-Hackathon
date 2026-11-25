/**
 * Locale-aware exact EUR amount parser (M6). Pure and synchronous. Output is a positive integer
 * number of EUR cents or a clarification reason; it never rounds, floats, converts currencies
 * or picks one of several candidates.
 *
 * Accepted shapes (digits in latin / Arabic-Indic / extended Arabic-Indic / Devanagari / Bengali
 * / fullwidth numerals, one numeral system per utterance):
 *   "€18,50"  "EUR 18.50"  "18,50 euros"  "18.50欧元"  "١٨٫٥٠ يورو"        (explicit EUR marker + one number)
 *   "18 euros 50 centimes"  "18欧元50分"  "١٨ يورو و٥٠ سنت"                 (euros + marked cents)
 *   "50 céntimos"  "50 cents"                                                  (cents only)
 *   "18€50" (French glued form, exactly two cent digits)
 * Everything else clarifies: no marker, several numbers/markers, one-digit or 3+-digit decimals,
 * "1.234" outside its native grouping, plain-space grouping ("1 234"), leading separators (".50"),
 * ranges, negatives, percents, arithmetic, magnitude/approximation/free words, foreign currency
 * words/symbols/codes, mixed numeral systems, and bidi/format characters hidden inside a number.
 * English is delegated unchanged to the M3 parser (`parseAmountEur`).
 */
import type { SupportedLocale } from '../../contracts/index.ts';
import { MAX_AMOUNT_CENTS, parseAmountEur, type ClarifyReason } from '../../checkout/parse.ts';
import { DEC, GRP, normalizeDigits, parseNumberToken, type NumeralSystem } from './numerals.ts';
import { amountVocabulary, normalizeText, type AmountVocabulary, type NonEnglishLocale } from './lexicons.ts';

export type LocaleAmountParse =
  | {
      readonly ok: true;
      readonly amountCents: number;
      /** Numeral system seen (`null` for English, which the M3 parser handles). */
      readonly numeralSystem: NumeralSystem | null;
    }
  | { readonly ok: false; readonly reason: ClarifyReason };

const fail = (reason: ClarifyReason): LocaleAmountParse => ({ ok: false, reason });

interface Matchers {
  readonly regex: RegExp;
  readonly vocab: AmountVocabulary;
}
const matcherCache = new Map<NonEnglishLocale, Matchers>();

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Per-word regex exceptions for CJK substring matching (e.g. 欧洲 = Europe, 10分钟 = minutes). */
const ZH_EXCEPTIONS: Readonly<Record<string, string>> = { 分: '(?!钟|鐘)' };
/** Bare single-character CJK markers must stand alone: not glued to other Han characters (北欧, 欧式, 分店). */
const ZH_BARE: Readonly<Record<string, string>> = {
  欧: '(?<!\\p{Script=Han})%(?!\\p{Script=Han})',
  歐: '(?<!\\p{Script=Han})%(?!\\p{Script=Han})',
  分: '%(?!\\p{Script=Han})',
};
/** Arabic attached proclitics (and, so, with, like, to, the) that may precede a guarded word. */
const AR_PROCLITIC = '(?:وال|فال|بال|كال|لل|ال|[وفبكل])?';

function alternation(locale: NonEnglishLocale, words: readonly string[], proclitic = false): string {
  const sorted = Array.from(new Set(words)).sort((a, b) => b.length - a.length);
  return sorted
    .map((w) => {
      const body = escapeRe(w);
      if (locale === 'zh') {
        if (/[a-z]/.test(w)) return `(?<![\\p{L}\\p{M}])${body}(?![\\p{L}\\p{M}])`;
        const bare = ZH_BARE[w];
        if (bare !== undefined) return bare.replace('%', body) + (ZH_EXCEPTIONS[w] ?? '');
        return `${body}${ZH_EXCEPTIONS[w] ?? ''}`;
      }
      if (locale === 'ar' && proclitic) return `(?<![\\p{L}\\p{M}])${AR_PROCLITIC}${body}(?![\\p{L}\\p{M}])`;
      return `(?<![\\p{L}\\p{M}])${body}(?![\\p{L}\\p{M}])`;
    })
    .join('|');
}

function matchersFor(locale: NonEnglishLocale): Matchers {
  let m = matcherCache.get(locale);
  if (m === undefined) {
    const vocab = amountVocabulary(locale);
    const src = [
      `(?<num>\\d+(?:[.,${DEC}${GRP}]\\d+)*)`,
      `(?<cent>${alternation(locale, vocab.cent)})`,
      `(?<euro>${alternation(locale, vocab.euro)})`,
      `(?<foreign>${alternation(locale, vocab.foreign, true)})`,
      `(?<unmod>${alternation(locale, vocab.unmodelled, true)})`,
      '(?<sym>\\p{Sc})',
    ].join('|');
    m = { regex: new RegExp(src, 'gu'), vocab };
    matcherCache.set(locale, m);
  }
  return m;
}

type Kind = 'num' | 'cent' | 'euro';
interface Ev {
  readonly kind: Kind;
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/** Characters that turn a price into an expression we do not evaluate. */
const EXPRESSION_RE = /[%+*×÷=/±~≈<>٪‰]|\d:\d/u;
const DASH = '-\\u2010-\\u2015\\u2212';
const DASH_NEAR_AMOUNT_RE = new RegExp(`[${DASH}]\\s*[\\d€]|[\\d€]\\s*[${DASH}]`, 'u');
const DASH_BEFORE_RE = new RegExp(`[${DASH}]\\s*$`, 'u');
const LEADING_SEPARATOR_RE = new RegExp(`(^|[^\\d])[.,${DEC}]\\d`, 'u');

export function parseLocaleAmountEur(transcript: string, locale: SupportedLocale): LocaleAmountParse {
  if (locale === 'en') {
    const r = parseAmountEur(transcript);
    return r.ok ? { ok: true, amountCents: r.amountCents, numeralSystem: null } : { ok: false, reason: r.reason };
  }
  const loc: NonEnglishLocale = locale;

  if (/[\uE000\uE001]/u.test(transcript)) return fail('AMBIGUOUS_AMOUNT'); // private-use delimiters are ours

  // NBSP/NNBSP between a digit and exactly three digits is a thousands mark; NFKC would hide it.
  const pre = transcript
    .replace(/(?<=\p{Nd})[\u00a0\u202f](?=\p{Nd}{3}(?!\p{Nd}))/gu, GRP)
    .normalize('NFKC');
  if (pre.replace(/[\p{Cf}\s]/gu, '') === '') return fail('EMPTY_INPUT');

  // Hidden format/bidi characters inside a number must not be silently glued or dropped.
  if (/[\p{Nd}.,\u066b\u066c]\p{Cf}+[\p{Nd}.,\u066b\u066c]/u.test(pre)) return fail('AMBIGUOUS_AMOUNT');
  const digits = normalizeDigits(pre.replace(/\p{Cf}/gu, ''));
  if (digits.unsupported || digits.systems.length > 1) return fail('AMBIGUOUS_AMOUNT');

  const text = normalizeText(digits.text, loc).replace(/\u066b/g, DEC).replace(/\u066c/g, GRP);
  if (EXPRESSION_RE.test(text) || DASH_NEAR_AMOUNT_RE.test(text) || LEADING_SEPARATOR_RE.test(text)) {
    return fail('AMBIGUOUS_AMOUNT');
  }

  const { regex, vocab } = matchersFor(loc);
  const events: Ev[] = [];
  let foreign = false;
  let unmodelled = false;
  for (const m of text.matchAll(regex)) {
    const g = m.groups!;
    const start = m.index!;
    const end = start + m[0].length;
    // A dash/minus directly before a number or EUR/cent marker means a negative or range: never drop it.
    if ((g['num'] !== undefined || g['cent'] !== undefined || g['euro'] !== undefined) && DASH_BEFORE_RE.test(text.slice(0, start))) {
      return fail('AMBIGUOUS_AMOUNT');
    }
    if (g['num'] !== undefined) events.push({ kind: 'num', text: m[0], start, end });
    else if (g['cent'] !== undefined) events.push({ kind: 'cent', text: m[0], start, end });
    else if (g['euro'] !== undefined) events.push({ kind: 'euro', text: m[0], start, end });
    else if (g['foreign'] !== undefined) foreign = true;
    else if (g['unmod'] !== undefined) unmodelled = true;
    else foreign = true; // any other currency symbol
  }
  if (foreign) return fail('NON_EUR_CURRENCY');
  if (unmodelled) return fail('AMBIGUOUS_AMOUNT');

  const gap = (a: Ev, b: Ev): string => text.slice(a.end, b.start);
  const spaceOnly = (s: string): boolean => /^\s*$/.test(s);
  const connectorGap = (s: string): boolean => {
    const t = s.trim();
    return t === '' || vocab.connectors.includes(t);
  };
  const shape = events.map((e) => e.kind).join(',');
  const num = (e: Ev) => parseNumberToken(e.text, loc);
  const finish = (cents: number): LocaleAmountParse =>
    Number.isSafeInteger(cents) && cents > 0 && cents <= MAX_AMOUNT_CENTS
      ? { ok: true, amountCents: cents, numeralSystem: digits.systems[0] ?? 'latin' }
      : fail('AMBIGUOUS_AMOUNT');
  const centsOf = (p: ReturnType<typeof num>): number | null =>
    p === null ? null : p.whole * 100 + (p.fraction === '' ? 0 : Number(p.fraction));
  /** Plain integer 1..99 (leading zero allowed), used for the cents part of "<euros> <cents>". */
  const smallCents = (e: Ev): number | null =>
    /^\d{1,2}$/.test(e.text) && Number(e.text) >= 1 ? Number(e.text) : null;

  const [e0, e1, e2, e3] = events;
  switch (shape) {
    case '':
    case 'euro':
    case 'cent':
    case 'num':
      return fail('MISSING_AMOUNT'); // no number, or a bare number without an explicit EUR marker
    case 'euro,num': {
      if (!spaceOnly(gap(e0!, e1!))) return fail('AMBIGUOUS_AMOUNT');
      const c = centsOf(num(e1!));
      return c === null ? fail('AMBIGUOUS_AMOUNT') : finish(c);
    }
    case 'num,euro': {
      if (!spaceOnly(gap(e0!, e1!))) return fail('AMBIGUOUS_AMOUNT');
      const c = centsOf(num(e0!));
      return c === null ? fail('AMBIGUOUS_AMOUNT') : finish(c);
    }
    case 'num,cent': {
      const p = num(e0!);
      if (!spaceOnly(gap(e0!, e1!)) || p === null || p.fraction !== '') return fail('AMBIGUOUS_AMOUNT');
      // Bare Chinese 分 is also RMB fen / points: only "欧分" or "<n>欧元<m>分" is explicit EUR.
      if (e1!.text === '分') return fail('AMBIGUOUS_AMOUNT');
      return finish(p.whole);
    }
    case 'num,euro,num,cent': {
      const whole = num(e0!);
      const cents = smallCents(e2!);
      if (
        whole === null || whole.fraction !== '' || cents === null ||
        !spaceOnly(gap(e0!, e1!)) || !connectorGap(gap(e1!, e2!)) || !spaceOnly(gap(e2!, e3!))
      ) {
        return fail('AMBIGUOUS_AMOUNT');
      }
      return finish(whole.whole * 100 + cents);
    }
    case 'num,euro,num': {
      // Glued French form "18€50": symbol, no spaces, exactly two cent digits. "18 euros 50" clarifies.
      const whole = num(e0!);
      if (
        whole !== null && whole.fraction === '' && e1!.text === '€' && gap(e0!, e1!) === '' &&
        gap(e1!, e2!) === '' && /^\d{2}$/.test(e2!.text) && Number(e2!.text) >= 1
      ) {
        return finish(whole.whole * 100 + Number(e2!.text));
      }
      return fail('AMBIGUOUS_AMOUNT');
    }
    default:
      return fail('AMBIGUOUS_AMOUNT'); // several numbers/markers, counts, alternatives, stray cents words
  }
}
