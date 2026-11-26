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
import { MAX_AMOUNT_CENTS, nonHomeReason, parseAmountEur, type ParserReason as ClarifyReason } from '../../checkout/parse.ts';
import { DEC, GRP, normalizeDigits, parseNumberToken, rewriteSpelledAmount, type NumeralSystem } from './numerals.ts';
import { amountVocabulary, collapseCompoundMarkers, hasForeignPhrase, normalizeText, spelledLexicon, type AmountVocabulary, type NonEnglishLocale } from './lexicons.ts';
import { DEFAULT_HOME_CURRENCY, HOME_CODE, HOME_WORD, LOCALE_MARKERS, isSymbolWord, normalizeUsPrefix, type HomeCurrency } from './currencies.ts';
import { closedWorldAmountGate } from './closedWorld.ts';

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
const matcherCache = new Map<string, Matchers>();

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Per-word regex exceptions for CJK substring matching (e.g. 欧洲 = Europe, 10分钟 = minutes). */
const ZH_EXCEPTIONS: Readonly<Record<string, string>> = { 分: '(?!钟|鐘)', 零: '(?!食)' };
/** Bare single-character CJK markers must stand alone: not glued to other Han characters (北欧, 欧式, 分店). */
const ZH_BARE: Readonly<Record<string, string>> = {
  欧: '(?<!\\p{Script=Han})%(?!\\p{Script=Han})',
  歐: '(?<!\\p{Script=Han})%(?!\\p{Script=Han})',
  分: '%(?!\\p{Script=Han})',
};
/** `<number><unit>` colloquial RMB units; 角 excludes common non-money compounds (三角形, 角落...). */
const ZH_COLLOQUIAL_UNIT_RE = /[\d零一二三四五六七八九十百千万萬两兩半几幾多]\s*(?:[块塊毛]|角(?!形|色|度|落|洲|函|膜))/u;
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

function matchersFor(locale: NonEnglishLocale, home: HomeCurrency): Matchers {
  const key = `${locale}|${home}`;
  let m = matcherCache.get(key);
  if (m === undefined) {
    const vocab = amountVocabulary(locale, home);
    const src = [
      `(?<num>\\d+(?:[.,${DEC}${GRP}]\\d+)*)`,
      `(?<cent>${alternation(locale, vocab.cent)})`,
      `(?<euro>${alternation(locale, vocab.euro)})`,
      `(?<foreign>${alternation(locale, vocab.foreign, true)})`,
      `(?<unmod>${alternation(locale, vocab.unmodelled, true)})`,
      '(?<sym>\\p{Sc})',
    ].join('|');
    m = { regex: new RegExp(src, 'gu'), vocab };
    matcherCache.set(key, m);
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

export function parseLocaleAmountEur(transcript: string, locale: SupportedLocale, homeCurrency: HomeCurrency = DEFAULT_HOME_CURRENCY): LocaleAmountParse {
  if (locale === 'en') {
    const r = parseAmountEur(transcript, homeCurrency);
    return r.ok ? { ok: true, amountCents: r.amountCents, numeralSystem: null } : { ok: false, reason: r.reason };
  }
  const r = parseCore(transcript, locale, homeCurrency);
  const out = r.ok || r.reason !== 'AMBIGUOUS_AMOUNT' ? r : (resolveSpelledCorrection(transcript, locale, homeCurrency) ?? r);
  // Closed-world gate (shared with the English parser and the validator): never OK unless the WHOLE utterance is one
  // modelled amount expression.
  if (out.ok && !closedWorldAmountGate(transcript, locale, homeCurrency).ok) return fail('AMBIGUOUS_AMOUNT');
  return out;
}

const escapeCue = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Digitless input only: when two spelled amounts clash and a self-correction cue separates them, the LAST
 * marked (euro word) amount wins. The text after the cue must be one clean marked amount and the text before
 * it a clean amount (or a bare spelled number); otherwise the original clarification stands. No cue, no commit.
 */
function resolveSpelledCorrection(transcript: string, loc: NonEnglishLocale, home: HomeCurrency): LocaleAmountParse | null {
  const t = transcript.normalize('NFKC');
  if (/\p{Nd}/u.test(t)) return null;
  const text = normalizeText(t, loc);
  const cues = spelledLexicon(loc).corrections;
  let at = -1;
  let len = 0;
  for (const cue of cues) {
    const re = loc === 'zh' ? new RegExp(escapeCue(cue), 'gu') : new RegExp(`(?<![\\p{L}\\p{M}])${escapeCue(cue)}(?![\\p{L}\\p{M}])`, 'gu');
    for (const m of text.matchAll(re)) {
      if (m.index! + m[0].length > at + len) {
        at = m.index!;
        len = m[0].length;
      }
    }
  }
  if (at < 0) return null;
  const left = text.slice(0, at);
  const right = text.slice(at + len);
  const { euro } = amountVocabulary(loc, home);
  // Boundary-aware EUR marker (never "eur" inside coiffeur/ordinateur, never bare 欧 inside 北欧/欧洲).
  const euroRe = new RegExp(alternation(loc, euro), 'u');
  const marked = (x: string): boolean => euroRe.test(x);
  const zhWord = LOCALE_MARKERS[home].zh.major[0]!;
  const word = loc === 'zh' ? zhWord : ` ${HOME_WORD[home]}`;
  let r: LocaleAmountParse;
  if (marked(right)) {
    r = parseLocaleAmountEur(right, loc, home);
  } else {
    // "<amount> euros non pardon soixante-dix": a bare spelled number alone after the cue replaces a marked amount.
    if (!marked(left)) return null;
    const probe = rewriteSpelledAmount(`${right}${word}`, spelledSpec(loc, home));
    if (probe === null || probe.replace(/[\d\uE000\uE001\s\p{P}]/gu, '').replace(new RegExp(`${HOME_WORD[home]}|${zhWord}`, 'gu'), '') !== '') return null;
    r = parseLocaleAmountEur(`${right}${word}`, loc, home);
  }
  if (!r.ok) return null;
  const l = parseLocaleAmountEur(left, loc, home);
  if (!l.ok && l.reason !== 'MISSING_AMOUNT') return null;
  if (!l.ok && !hasSpelledNumber(left, loc, home)) return null;
  return r;
}

/** True when `rewriteSpelledAmount` finds at least one number in digitless text. */
function hasSpelledNumber(text: string, loc: NonEnglishLocale, home: HomeCurrency): boolean {
  const r = rewriteSpelledAmount(text, spelledSpec(loc, home));
  return r !== null && /\d/.test(r);
}

function spelledSpec(loc: NonEnglishLocale, home: HomeCurrency): Parameters<typeof rewriteSpelledAmount>[1] {
  const vocab = amountVocabulary(loc, home);
  return { locale: loc, euro: vocab.euro, cent: vocab.cent, connectors: vocab.connectors, lex: spelledLexicon(loc) };
}

function parseCore(transcript: string, locale: Exclude<SupportedLocale, 'en'>, home: HomeCurrency): LocaleAmountParse {
  const loc: NonEnglishLocale = locale;
  const nonHome = nonHomeReason(home);

  if (/[\uE000\uE001]/u.test(transcript)) return fail('AMBIGUOUS_AMOUNT'); // private-use delimiters are ours

  // NBSP/NNBSP between a digit and exactly three digits is a thousands mark; NFKC would hide it.
  const pre0 = transcript
    .replace(/(?<=\p{Nd})[\u00a0\u202f](?=\p{Nd}{3}(?!\p{Nd}))/gu, GRP)
    .normalize('NFKC');
  // Phrase-level foreign markers (non-US "$" prefix, country-qualified dollars/pounds, weight phrases): never the home currency.
  const phraseForeign = hasForeignPhrase(pre0);
  const pre = normalizeUsPrefix(pre0);
  if (pre.replace(/[\p{Cf}\s]/gu, '') === '') return fail('EMPTY_INPUT');

  // Hidden format/bidi characters inside a number must not be silently glued or dropped.
  if (/[\p{Nd}.,\u066b\u066c]\p{Cf}+[\p{Nd}.,\u066b\u066c]/u.test(pre)) return fail('AMBIGUOUS_AMOUNT');
  const digits = normalizeDigits(pre.replace(/\p{Cf}/gu, ''));
  if (digits.unsupported || digits.systems.length > 1) return fail('AMBIGUOUS_AMOUNT');

  const vocab0 = amountVocabulary(loc, home);
  const folded0 = normalizeText(digits.text, loc).replace(/\u066b/g, DEC).replace(/\u066c/g, GRP);
  const folded = collapseCompoundMarkers(folded0, home, `amt-${loc}`, (t) => normalizeText(t, loc));
  const rewritten = rewriteSpelledAmount(folded, spelledSpec(loc, home));
  // Closed-world violation (unmodelled number-like token next to the amount): scan the ORIGINAL text so a
  // non-EUR currency still reports NON_EUR_CURRENCY, otherwise the utterance is AMBIGUOUS_AMOUNT.
  const closedWorldViolation = rewritten === null;
  let text = rewritten ?? folded;
  // Digitless es: "unas zapatillas" is not an approximation; "unos veinte euros" still is (rewritten to "unos 20 euros").
  if (loc === 'es' && !/\d/.test(folded)) {
    const euroAlt = vocab0.euro.map(escapeRe).join('|');
    text = text.replace(new RegExp(`(?<![\\p{L}\\p{M}])(?:unos|unas)(?![\\p{L}\\p{M}])(?!\\s+(?:\\d|${euroAlt}))`, 'gu'), ' ');
  }
  if (EXPRESSION_RE.test(text) || DASH_NEAR_AMOUNT_RE.test(text) || LEADING_SEPARATOR_RE.test(text)) {
    return fail('AMBIGUOUS_AMOUNT');
  }

  const { regex, vocab } = matchersFor(loc, home);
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
  if (foreign || phraseForeign) return fail(nonHome);
  // zh colloquial units 块/塊/毛/角 (RMB yuan/jiao) are not EUR unless an explicit EUR marker is present.
  if (loc === 'zh' && ZH_COLLOQUIAL_UNIT_RE.test(text) && !events.some((e) => e.kind === 'euro')) {
    return fail(nonHome);
  }
  if (unmodelled || closedWorldViolation) return fail('AMBIGUOUS_AMOUNT');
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
      // A PREFIX marker only: the symbol/code ("€18,50", "EUR 18.50") or, in zh, a marker opening the utterance
      // ("欧元20"). "<word> euros <n>" is a postfix marker whose number belongs to something else (a count, cents).
      const prefixMarker = isSymbolWord(e0!.text) || e0!.text === HOME_CODE[home] || (loc === 'zh' && text.slice(0, e0!.start).trim() === '');
      if (!prefixMarker) return fail('AMBIGUOUS_AMOUNT');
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
        whole !== null && whole.fraction === '' && isSymbolWord(e1!.text) && gap(e0!, e1!) === '' &&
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
