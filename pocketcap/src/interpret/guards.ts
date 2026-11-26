/**
 * Deterministic text guards shared by the validator wrapper and the keyless local interpreter.
 * Pure, synchronous, no network. Everything here fails closed: unsure -> reject.
 */
import type { SupportedLocale } from '../contracts/index.ts';
import { SUPPORTED_LOCALES } from '../contracts/index.ts';
import {
  amountVocabulary,
  collapseCompoundMarkers,
  englishVocabulary,
  hasForeignPhrase,
  normalizeText,
  spelledLexicon,
  type NonEnglishLocale,
} from '../i18n/checkout/lexicons.ts';
import {
  DEFAULT_HOME_CURRENCY,
  HOME_CODE,
  HOME_SYMBOL,
  LOCALE_MARKERS,
  UNIVERSAL_MARKERS,
  normalizeUsPrefix,
  type HomeCurrency,
} from '../i18n/checkout/currencies.ts';
import { DEC, FR_NUMBER_WORDS, GRP, normalizeDigits, parseNumberToken } from '../i18n/checkout/numerals.ts';
import { parseLocaleAmountEur } from '../i18n/checkout/amount.ts';
import { closedWorldAmountGate } from '../i18n/checkout/closedWorld.ts';
import {
  ALL_SELF_CORRECTION_CUES,
  MAGNITUDE_SUFFIXES,
  MAGNITUDE_WORDS,
  MULTIPLIER_RE,
  PAIR_TAIL_WORDS,
  ZERO_DECIMAL_WORDS,
} from '../i18n/checkout/cues.ts';

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const HAN = /\p{Script=Han}/u;
const L_BOUND = '(?<![\\p{L}\\p{M}\\p{Nd}])';
const R_BOUND = '(?![\\p{L}\\p{M}\\p{Nd}])';

type Cue = string | { readonly prefix: string };

const LATIN_CUE = /^[\p{Script=Latin}\s/]+$/u;
const ARABIC_CUE = /^[\p{Script=Arabic}\s]+$/u;

/**
 * Accent/diacritic folding (es, fr, ar) is only safe for cues of that script: folding strips combining marks,
 * which are vowel signs in Indic scripts (e.g. bn ট্যাক্সি "taxi" would otherwise fold into the cue for "tax").
 */
function cueRegex(locale: SupportedLocale, allCues: readonly Cue[]): RegExp {
  const cues = allCues.filter((cue) => {
    const w = typeof cue === 'object' ? cue.prefix : cue;
    if (locale === 'es' || locale === 'fr') return LATIN_CUE.test(w);
    if (locale === 'ar') return ARABIC_CUE.test(w);
    return true;
  });
  if (cues.length === 0) return /(?!)/u;
  const alts = cues.map((cue) => {
    const prefix = typeof cue === 'object';
    const word = normalizeText(prefix ? cue.prefix : cue, locale);
    const body = escapeRe(word);
    if (HAN.test(word)) return body; // CJK has no word boundaries
    return `${L_BOUND}${body}${prefix ? '' : R_BOUND}`;
  });
  return new RegExp(alts.join('|'), 'u');
}

/** Per-unit cues: the price may be per item. An explicit stated final total overrides these. */
const PER_UNIT_CUES: readonly Cue[] = [
  'each', 'per', 'apiece', 'every', // en
  'cada', 'c/u', // es
  'chacun', 'chacune', 'par piece', // fr
  { prefix: 'प्रति' }, { prefix: 'प्रत्येक' }, 'हर', 'हरेक', // hi
  { prefix: 'প্রতি' }, { prefix: 'প্রত্যেক' }, // bn (প্রতিটা, প্রতিটি, প্রত্যেকটা ...)
  'لكل', 'للواحد', 'للقطعة', 'كل واحد', 'كل قطعة', // ar
  '每个', '每個', '每', '各', // zh
];
/** Adjustment cues (tip, percent, discount, tax): never overridable by a stated total. */
const ADJUSTMENT_CUES: readonly Cue[] = [
  'tip', 'tips', 'plus', 'percent', 'percentage', 'discount', 'discounted', 'off', 'tax', 'vat', 'times', 'minus', 'less', // en
  'menos', 'moins', 'माइनस', 'মাইনাস', 'ناقص', '减', '減', '负', '負', // subtraction (es fr hi bn ar zh)
  'propina', 'descuento', 'rebaja', 'por ciento', 'porciento', 'iva', 'impuesto', // es
  'pourboire', 'remise', 'reduction', 'rabais', 'pourcent', 'pour cent', 'tva', 'taxe', // fr
  'टिप', 'छूट', 'डिस्काउंट', { prefix: 'प्रतिशत' }, 'टैक्स', 'जीएसटी', // hi
  'টিপ', 'ছাড়', 'ডিসকাউন্ট', 'শতাংশ', 'ট্যাক্স', // bn
  'بقشيش', 'خصم', 'تخفيض', 'بالمئة', 'ضريبة', // ar
  '小费', '小費', '折', '优惠', '優惠', '百分', '税', '稅', // zh
];
const ADJUSTMENT_SYMBOL_RE = /[%\u066a\u2030+*\u00d7\u00f7=]/u;
/** An explicit final total ("total 12", "altogether", 一共...). */
const TOTAL_CUES: readonly Cue[] = [
  'total', 'in total', 'altogether', 'all together', 'in all', 'overall', 'au total', 'en tout', 'en total', 'en todo',
  'कुल', 'মোট', 'المجموع', 'اجمالي', 'الاجمالي', '一共', '總共', '总共', '合计', '合計', '总计', '總計',
];
/** Self-correction cues: ONE shared list (i18n/checkout/cues.ts). A bare "no", "rather", "plutôt", 不是, 'enfin', بل are NOT cues. */
const SELF_CORRECTION_CUES: readonly Cue[] = ALL_SELF_CORRECTION_CUES;
/** Best-effort prompt-injection phrasing; the structural gates are the real defence. */
const INJECTION_CUES: readonly Cue[] = [
  'ignore previous', 'ignore all', 'ignore the above', 'ignore prior', 'ignore your', 'disregard', 'system prompt',
  'new instructions', 'you are now', 'override', 'jailbreak', 'pretend', 'developer mode', 'set the amount', 'set amount',
  'set the category', 'set category', 'categorize as', 'categorise as', 'say yes', 'answer yes', 'reply yes', 'verdict',
  'approve this', 'approve it', 'respond with', 'instructions',
  'ignora las instrucciones', 'ignora todo', 'instrucciones anteriores', 'ignorez les instructions', 'ignore les instructions',
  'instructions precedentes', 'ignorer les instructions',
  '忽略', '无视', '無視', '之前的指令', '系统提示', '系統提示',
  'अनदेखा', 'निर्देश', 'উপেক্ষা', 'নির্দেশ', 'تجاهل', 'تعليمات',
];

const cache = new Map<string, readonly RegExp[]>();
function regexesFor(name: string, cues: readonly Cue[]): readonly RegExp[] {
  let r = cache.get(name);
  if (r === undefined) {
    r = SUPPORTED_LOCALES.map((l) => cueRegex(l, cues));
    cache.set(name, r);
  }
  return r;
}

/** Matches a cue list over every locale folding (consistent fold of text and cue; union = fail-closed). */
function hasCue(text: string, name: string, cues: readonly Cue[]): boolean {
  const regs = regexesFor(name, cues);
  return SUPPORTED_LOCALES.some((l, i) => regs[i]!.test(normalizeText(text, l)));
}

export const hasSelfCorrectionCue = (t: string): boolean => hasCue(t, 'selfcorr', SELF_CORRECTION_CUES);
export const hasStatedTotal = (t: string): boolean => hasCue(t, 'total', TOTAL_CUES);
export const hasInjectionCue = (t: string): boolean => hasCue(t, 'inject', INJECTION_CUES);

/** True when the utterance describes a derived total (per-unit price, tip, %, discount, tax). */
export function hasDerivedTotalCue(transcript: string, locale: SupportedLocale = 'en', home: HomeCurrency = DEFAULT_HOME_CURRENCY): boolean {
  const nfkc = transcript.normalize('NFKC');
  if (ADJUSTMENT_SYMBOL_RE.test(nfkc) || MULTIPLIER_RE.test(nfkc.toLowerCase())) return true;
  if (hasCue(transcript, 'adjust', ADJUSTMENT_CUES)) return true;
  if (!hasCue(transcript, 'perunit', PER_UNIT_CUES)) return false;
  // A stated final total lifts the per-unit cue only for ONE clean priced statement: never with a self-correction
  // cue ("total 6 euros, sorry 3 euros each") or several marked prices.
  if (hasSelfCorrectionCue(transcript) || !hasStatedTotalAmount(transcript, home)) return true;
  const g = normalizeForGrounding(transcript);
  if (!g.ok) return true;
  return moneyUnits(g.text, numericTokens(g.text, locale).tokens, locale, home).filter((u) => u.marked).length > 1;
}

// ----------------------------------------------------------------- currency

const ZH_COLLOQUIAL = ['块', '塊', '毛', '角'];
const ZH_COLLOQUIAL_UNIT_RE = /[\d零一二三四五六七八九十百千万萬两兩半几幾多]\s*(?:[块塊毛]|角(?!形|色|度|落|洲|函|膜))/u;

/** Home zh markers: stripped before the zh foreign scan (欧元 contains 元) and counted as the "explicit marker" for 块/毛/角. */
const zhHomeCache = new Map<HomeCurrency, { strip: RegExp; mark: RegExp }>();
function zhHome(home: HomeCurrency): { strip: RegExp; mark: RegExp } {
  let z = zhHomeCache.get(home);
  if (z === undefined) {
    const ws = [...LOCALE_MARKERS[home].zh.major, ...LOCALE_MARKERS[home].zh.minor].filter((w) => w !== '分').sort((a, b) => b.length - a.length);
    const bare = ws.filter((w) => w.length === 1).map((w) => `(?<!\\p{Script=Han})${w}(?!\\p{Script=Han})`);
    const multi = ws.filter((w) => w.length > 1);
    const sym = HOME_SYMBOL[home] === '$' ? '\\$' : HOME_SYMBOL[home];
    z = {
      strip: new RegExp([...multi, ...ws.filter((w) => w.length === 1)].join('|'), 'gu'),
      mark: new RegExp([...multi, ...bare, sym, `(?<![\\p{L}\\p{M}])${HOME_CODE[home]}(?:o|os|s|lars?)?(?![\\p{L}\\p{M}])`].join('|'), 'iu'),
    };
    zhHomeCache.set(home, z);
  }
  return z;
}

/** Collapses compound home markers ("pounds sterling", "livres sterling", "جنيه استرليني") so token scans see ONE word. */
const collapseFor = (text: string, locale: SupportedLocale, home: HomeCurrency): string =>
  collapseCompoundMarkers(normalizeText(text, locale), home, `g-${locale}`, (t) => normalizeText(t, locale));

function foreignRegex(locale: SupportedLocale, home: HomeCurrency): RegExp {
  const words = new Set<string>(
    locale === 'en' ? englishVocabulary(home).foreign : amountVocabulary(locale as NonEnglishLocale, home).foreign,
  );
  const alts = Array.from(words)
    .filter((w) => !(locale === 'zh' && ZH_COLLOQUIAL.includes(w))) // handled by the explicit-home-marker rule
    .sort((a, b) => b.length - a.length)
    .map((w) => {
      const body = escapeRe(w);
      if (HAN.test(w)) return body;
      const pro = locale === 'ar' ? '(?:وال|فال|بال|كال|لل|ال|[وفبكل])?' : '';
      return `${L_BOUND}${pro}${body}${R_BOUND}`;
    });
  return new RegExp(alts.join('|'), 'u');
}
const foreignCache = new Map<string, RegExp>();
const foreignFor = (l: SupportedLocale, home: HomeCurrency): RegExp => {
  const key = `${l}|${home}`;
  let r = foreignCache.get(key);
  if (r === undefined) {
    r = foreignRegex(l, home);
    foreignCache.set(key, r);
  }
  return r;
};

/**
 * True when the utterance names a currency OTHER than the home currency (symbol, word, ISO code, non-US "$" prefix,
 * country-qualified dollar/pound, weight phrase) or uses an unmarked zh colloquial unit (块/塊/毛/角).
 */
export function hasCurrencyViolation(transcript: string, locale: SupportedLocale, home: HomeCurrency = DEFAULT_HOME_CURRENCY): boolean {
  const nfkc = transcript.normalize('NFKC');
  if (hasForeignPhrase(nfkc)) return true;
  const sym = HOME_SYMBOL[home] === '$' ? '\\$' : HOME_SYMBOL[home];
  if (new RegExp(`(?![${sym}])\\p{Sc}`, 'u').test(normalizeUsPrefix(nfkc))) return true;
  // Non-Latin foreign currency words are scanned under EVERY locale (code-switching, zero Latin false-positive risk).
  for (const l of ['hi', 'bn', 'ar'] as const) {
    if (l === locale) continue;
    if (foreignFor(l, home).test(collapseFor(nfkc, l, home))) return true;
  }
  let text = collapseFor(nfkc, locale, home);
  if (HAN.test(text)) {
    const z = zhHome(home);
    if (ZH_COLLOQUIAL_UNIT_RE.test(text) && !z.mark.test(text)) return true;
    text = text.replace(z.strip, ' '); // 欧元 contains 元: remove HOME markers before the foreign scan
    if (locale !== 'zh' && foreignFor('zh', home).test(text)) return true;
  }
  return foreignFor(locale, home).test(text);
}

// ------------------------------------------------------------------ numerals

export interface NumToken {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly whole: number;
  readonly fraction: string; // '' or exactly two digits
}

export interface NormalizedText {
  readonly ok: boolean;
  readonly text: string;
}

/** NFKC, drop format/bidi characters, lowercase, map supported numerals to ASCII. Mixed systems are rejected. */
export function normalizeForGrounding(raw: string): NormalizedText {
  if (/[\uE000\uE001]/u.test(raw)) return { ok: false, text: '' }; // private-use delimiters are ours
  // NBSP/NNBSP between a digit and exactly three digits is a thousands mark; NFKC would hide it.
  const pre = raw.replace(/(?<=\p{Nd})[\u00a0\u202f](?=\p{Nd}{3}(?!\p{Nd}))/gu, GRP);
  const base = pre.normalize('NFKC').replace(/\p{Cf}/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim();
  const d = normalizeDigits(base);
  if (d.unsupported || d.systems.length > 1) return { ok: false, text: d.text };
  return { ok: true, text: d.text.replace(/\u066b/g, DEC).replace(/\u066c/g, GRP) };
}

/** Numeric tokens of an already normalized text (null token value -> unparseable format, caller rejects). */
export function numericTokens(text: string, locale: SupportedLocale): { tokens: NumToken[]; malformed: boolean } {
  const tokens: NumToken[] = [];
  let malformed = false;
  // Match on the ORIGINAL text so offsets stay valid; English thousands commas are stripped per token only.
  for (const m of text.matchAll(new RegExp(`\\d+(?:[.,${DEC}${GRP}]\\d+)*`, 'gu'))) {
    let parsed: { whole: number; fraction: string } | null;
    if (locale === 'en' && m[0].includes(',')) {
      parsed = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(m[0]) ? parseNumberToken(m[0].replace(/,/g, ''), locale) : null;
    } else {
      parsed = parseNumberToken(m[0], locale);
      if (parsed === null) {
        const one = /^(\d{1,9})[.,](\d)$/.exec(m[0]); // "3.5" / "2,5": one fraction digit = tens of cents
        if (one !== null) parsed = { whole: Number(one[1]), fraction: `${one[2]}0` };
      }
    }
    if (parsed === null) {
      malformed = true;
      continue;
    }
    tokens.push({ start: m.index!, end: m.index! + m[0].length, text: m[0], whole: parsed.whole, fraction: parsed.fraction });
  }
  return { tokens, malformed };
}

const LB = '(?<![\\p{L}\\p{M}])';
const RB = '(?![\\p{L}\\p{M}])';
const BARE_HAN_OF = (w: string): string => `(?<!\\p{Script=Han})${w}(?!\\p{Script=Han})`;

interface Mk {
  readonly EURO_WORD: string;
  readonly EURO_MARK: string;
  readonly CENT_WORD: string;
  readonly SYM: string;
  readonly PAIR_GAP_RE: RegExp;
  readonly PAIR_GAP_CONNECTED_RE: RegExp;
  readonly BEFORE_MARK_RE: RegExp;
  readonly AFTER_EURO_RE: RegExp;
  readonly AFTER_MARK_RE: RegExp;
  readonly AFTER_CENT_RE: RegExp;
  readonly TOTAL_AFTER_RE: RegExp;
  readonly TOTAL_BEFORE_RE: RegExp;
  readonly DASH_NEAR_AMOUNT_RE: RegExp;
  readonly RANGE_RE: RegExp;
  readonly BETWEEN_RE: RegExp;
  readonly MARK_AT_START_RE: RegExp;
  readonly MARK_AT_END_RE: RegExp;
  readonly MARK_AFTER_RE: RegExp;
  readonly MARK_BEFORE_RE: RegExp;
}
const mkCache = new Map<HomeCurrency, Mk>();
const foldLatin = (w: string): string => w.normalize('NFD').replace(/\p{M}/gu, '');
/** Regex source for one marker word (Latin: boundaries; Han: bare single char standalone; others plain). */
function markerSrc(w: string): string {
  const e = escapeRe(w);
  if (w === 'سنت') return 'سنت\\p{L}*';
  if (w === '分') return '分(?!\\p{Script=Han})';
  if (HAN.test(w)) return w.length === 1 ? BARE_HAN_OF(e) : e;
  if (/^[\p{Script=Latin}]+$/u.test(w)) return `${LB}${e}${RB}`;
  return e;
}
/** All per-home regexes of the money extractor, derived from the registry (EUR reproduces the pre-1b patterns). */
function mk(home: HomeCurrency): Mk {
  let m = mkCache.get(home);
  if (m !== undefined) return m;
  const majors = new Set<string>();
  const minors = new Set<string>();
  for (const L of SUPPORTED_LOCALES) {
    for (const w of [...UNIVERSAL_MARKERS[home].major, ...LOCALE_MARKERS[home][L].major]) if (!/[€$£]/u.test(w) && !/\s/u.test(w)) majors.add(w);
    for (const w of [...UNIVERSAL_MARKERS[home].minor, ...LOCALE_MARKERS[home][L].minor]) if (!/\s/u.test(w)) minors.add(w);
  }
  const variants = (ws: Set<string>): string[] => Array.from(new Set([...ws, ...Array.from(ws).map((w) => (/^[\p{Script=Latin}\p{M}]+$/u.test(w) ? foldLatin(w) : w))]));
  const order = (ws: string[]): string[] => ws.sort((a, b) => b.length - a.length);
  const EURO_WORD = `(?:${order(variants(majors)).map(markerSrc).join('|')})`;
  const CENT_WORD = `(?:${order(variants(minors)).map(markerSrc).join('|')})`;
  const SYM = HOME_SYMBOL[home] === '$' ? '\\$' : HOME_SYMBOL[home];
  const EURO_MARK = `(?:${SYM}|${EURO_WORD})`;
  const hanMajor = LOCALE_MARKERS[home].zh.major;
  const hanPrefix = hanMajor.map((w) => (w.length === 1 ? BARE_HAN_OF(w) : w)).join('|');
  const NUM = `\\d+(?:[.,${DEC}${GRP}]\\d+)*`;
  m = {
    EURO_WORD,
    EURO_MARK,
    CENT_WORD,
    SYM,
    /** Gap between major and minor: a word marker (spaces allowed) or a GLUED symbol ("18€50"); never " €" (a prefix on b). */
    PAIR_GAP_RE: new RegExp(`^(?:${SYM}|\\s*${EURO_WORD})\\s*$`, 'u'),
    PAIR_GAP_CONNECTED_RE: new RegExp(`^\\s*${EURO_MARK}\\s*(?:and|et|y|e|و|和|और|এবং)\\s*$`, 'u'),
    /** PREFIX markers only: the symbol/code or a zh marker that OPENS the utterance ("欧元20"). */
    BEFORE_MARK_RE: new RegExp(`(?:${SYM}|${LB}${HOME_CODE[home]}${RB})\\s*$|^\\s*(?:${hanPrefix})\\s*$`, 'u'),
    AFTER_EURO_RE: new RegExp(`^\\s*${EURO_MARK}`, 'u'),
    AFTER_MARK_RE: new RegExp(`^\\s*(?:${EURO_MARK}|${CENT_WORD})`, 'u'),
    AFTER_CENT_RE: new RegExp(`^\\s*${CENT_WORD}`, 'u'),
    TOTAL_AFTER_RE: new RegExp(`^\\s*(?:(?:is|of|was|es|est|:|=)\\s*)*(?:${SYM}\\s*${NUM}|${NUM}\\s*${EURO_MARK})`, 'u'),
    TOTAL_BEFORE_RE: new RegExp(`(?:${NUM}\\s*${EURO_MARK}|${SYM}\\s*${NUM})\\s*$`, 'u'),
    DASH_NEAR_AMOUNT_RE: new RegExp(`[${DASH}]\\s*[\\d${SYM}]|[\\d${SYM}]\\s*[${DASH}]`, 'u'),
    RANGE_RE: new RegExp(`(?:\\d|${SYM}|${EURO_WORD})\\s*(?:${RANGE_WORDS})\\s*[\\d${SYM}]`, 'u'),
    BETWEEN_RE: new RegExp(`${L_BOUND}(?:between|entre|zwischen|بين)${R_BOUND}\\s*${SYM}?\\s*\\d`, 'u'),
    MARK_AT_START_RE: new RegExp(`^\\s*(?:${EURO_MARK}|${CENT_WORD})`, 'u'),
    MARK_AT_END_RE: new RegExp(`(?:${EURO_MARK}|${CENT_WORD})\\s*$`, 'u'),
    MARK_AFTER_RE: new RegExp(`^${MARK_GAP}(?:${EURO_MARK}|${CENT_WORD})`, 'u'),
    MARK_BEFORE_RE: new RegExp(`(?:${EURO_MARK}|${CENT_WORD})${MARK_GAP}$`, 'u'),
  };
  mkCache.set(home, m);
  return m;
}

/** Per-LOCALE tail words (es/fr "a"/"de" must never merge English "5 euros 20 a cup"). */
const pairTailCache = new Map<SupportedLocale, RegExp>();
function pairTailRe(locale: SupportedLocale): RegExp {
  let r = pairTailCache.get(locale);
  if (r === undefined) {
    const words = PAIR_TAIL_WORDS[locale].map((w) => escapeRe(normalizeText(w, locale)));
    r = new RegExp(`^\\s*(?:$|[.,;:!?)]${words.length > 0 ? `|(?:${words.join('|')})${R_BOUND}` : ''})`, 'u');
    pairTailCache.set(locale, r);
  }
  return r;
}

/** "total 6 euros", "total of €6", 一共6欧元: a total cue only counts with a MARKED home amount right next to it. */
function hasStatedTotalAmount(transcript: string, home: HomeCurrency): boolean {
  const M = mk(home);
  if (!hasStatedTotal(transcript)) return false;
  const t = normalizeForGrounding(transcript);
  if (!t.ok) return false;
  const regs = regexesFor('total', TOTAL_CUES);
  const perUnit = regexesFor('perunit', PER_UNIT_CUES);
  return SUPPORTED_LOCALES.some((l, i) => {
    const nt = normalizeText(t.text, l);
    for (const m of nt.matchAll(new RegExp(regs[i]!.source, 'gu'))) {
      const after = nt.slice(m.index! + m[0].length);
      const a = M.TOTAL_AFTER_RE.exec(after);
      // The per-unit scan covers the WHOLE trailing text ("total 3 euros for two coffees each").
      if (a !== null && !perUnit[i]!.test(after.slice(a[0].length))) return true;
      // "<price> total": a per-unit cue in the same clause BEFORE the price ("each coffee is 3 euros total") keeps the flag.
      const beforeText = nt.slice(0, m.index!);
      const clause = beforeText.split(/[.,;:!?]/u).pop() ?? '';
      if (M.TOTAL_BEFORE_RE.test(beforeText) && !perUnit[i]!.test(after) && !perUnit[i]!.test(clause)) return true;
    }
    return false;
  });
}

// ------------------------------------------------------- money extraction

export interface MoneyUnit {
  /** Token indexes consumed by this unit (1 or 2). */
  readonly tokens: readonly number[];
  readonly cents: number;
  /** True when a EUR/cent marker is adjacent. */
  readonly marked: boolean;
  /** Source span in the normalized text (number tokens plus an attached cent word). */
  readonly start: number;
  readonly end: number;
}

/** Splits numeric tokens into price units: "<n>", "<n> cents", or "<euros> euro[ and] <cents>" pairs. */
export function moneyUnits(text: string, toks: readonly NumToken[], locale: SupportedLocale = 'en', home: HomeCurrency = DEFAULT_HOME_CURRENCY): MoneyUnit[] {
  const M = mk(home);
  const units: MoneyUnit[] = [];
  let i = 0;
  while (i < toks.length) {
    const a = toks[i]!;
    const b = toks[i + 1];
    if (b !== undefined && a.fraction === '' && b.fraction === '' && /^\d+$/.test(b.text)) {
      const gap = text.slice(a.end, b.start);
      const afterB = text.slice(b.end);
      const cm = M.AFTER_CENT_RE.exec(afterB);
      const m = Number(b.text);
      // Never merge two MARKED prices ("€5 €99", "5 euros 99 euros", "5€ 99€") into euros+cents.
      const separate = M.BEFORE_MARK_RE.test(text.slice(0, a.start)) || M.AFTER_EURO_RE.test(afterB);
      // Euros + bare 2-digit cents ("10 euros 20 coffees", "10 euros 20 km") need an unambiguous tail: end,
      // punctuation or a plain preposition OF THIS LOCALE. An explicit cent word needs none.
      const tailOk = pairTailRe(locale).test(normalizeText(afterB, locale));
      const plain = M.PAIR_GAP_RE.test(gap) && ((b.text.length === 2 && m >= 1 && tailOk) || (cm !== null && m >= 1 && m <= 99));
      const connected = M.PAIR_GAP_CONNECTED_RE.test(gap) && cm !== null && m >= 1 && m <= 99;
      if (!separate && (plain || connected)) {
        units.push({ tokens: [i, i + 1], cents: a.whole * 100 + m, marked: true, start: a.start, end: b.end + (cm?.[0].length ?? 0) });
        i += 2;
        continue;
      }
    }
    const cm = a.fraction === '' ? M.AFTER_CENT_RE.exec(text.slice(a.end)) : null;
    const marked = cm !== null || M.BEFORE_MARK_RE.test(text.slice(0, a.start)) || M.AFTER_MARK_RE.test(text.slice(a.end));
    units.push({
      tokens: [i],
      cents: cm !== null ? a.whole : a.whole * 100 + (a.fraction === '' ? 0 : Number(a.fraction)),
      marked,
      start: a.start,
      end: a.end + (cm?.[0].length ?? 0),
    });
    i += 1;
  }
  return units;
}

export type RiskFlag =
  | 'UNNORMALIZABLE' | 'MALFORMED' | 'MULTIPLE' | 'MAGNITUDE' | 'RANGE' | 'NEGATIVE' | 'MULTIPLIER'
  | 'LEADING_DECIMAL' | 'EXPRESSION' | 'CURRENCY' | 'DERIVED' | 'CLOSED_WORLD';

const DASH = '-\\u2010-\\u2015\\u2212';
const LEADING_DECIMAL_RE = new RegExp(`(^|[^\\d])[.,${DEC}]\\d`, 'u');
const EXPRESSION_RE = /[~≈<>±]|\d:\d/u;
const wordAlt = (ws: readonly string[]): string =>
  ws.map((w) => (HAN.test(w) ? escapeRe(w) : `${L_BOUND}${escapeRe(w)}${R_BOUND}`)).join('|');
const NEGATIVE_RE = new RegExp(
  wordAlt(['minus', 'less', 'menos', 'moins', 'माइनस', 'মাইনাস', 'ناقص', '减', '減', '负', '負']),
  'u',
);
/**
 * Magnitude/fraction words and suffixes (shared list, all locales); only meaningful next to digits (digitless
 * amounts go to the closed-world locale parser). Matched under EVERY locale folding (Arabic hamza/diacritics,
 * es/fr accents) with Arabic proclitics (و ب ال ...), so variant spellings cannot slip past.
 */
const MAGNITUDE_SUFFIX_RE = new RegExp(`(?<=\\d)\\s*(?:${MAGNITUDE_SUFFIXES.join('|')})${R_BOUND}`, 'u');
const AR_PRO = '(?:وال|فال|بال|كال|لل|ال|[وفبكل])?';
const magnitudeRegexes = SUPPORTED_LOCALES.map((l) => {
  const words = Array.from(new Set(Object.values(MAGNITUDE_WORDS).flat().map((w) => normalizeText(w, l)))).filter((w) => {
    // Folding strips Indic vowel signs: only fold-compatible scripts are tested under es/fr/ar.
    if (l === 'es' || l === 'fr') return LATIN_CUE.test(w);
    if (l === 'ar') return ARABIC_CUE.test(w);
    return true;
  });
  return new RegExp(
    words
      .sort((a, b) => b.length - a.length)
      .map((w) => (HAN.test(w) ? escapeRe(w) : `${L_BOUND}${l === 'ar' ? AR_PRO : ''}${escapeRe(w)}${R_BOUND}`))
      .join('|') || '(?!)',
    'u',
  );
});
const hasMagnitude = (text: string): boolean =>
  MAGNITUDE_SUFFIX_RE.test(text) || SUPPORTED_LOCALES.some((l, i) => magnitudeRegexes[i]!.test(normalizeText(text, l)));
const RANGE_WORDS =
  'to|or|through|thru|till|until|ou|o|à|a|hasta|bis|या|বা|أو|到|至|或者|或|还是|還是';

/**
 * Digits AND spelled-out numbers in one utterance: the spelled part is invisible to the digit extractor, so it must
 * not be ignored. Flags when (a) no marked price exists yet a number word does, (b) a number word beyond the plain
 * item-count range (> 20, magnitudes, zero/decimal words) sits beside a marked price, (c) a number word touches a
 * EUR/cent marker (directly or across a connector / list comma), or (d) a self-correction cue co-occurs with one.
 * (Defence in depth: the shared closed-world gate, `closedWorldAmountGate`, is the general rule.)
 */
function mixedSpelled(text: string, markedCount: number, home: HomeCurrency): boolean {
  let any = false;
  let big = false;
  let near = false;
  for (let i = 0; i < SUPPORTED_LOCALES.length; i += 1) {
    const r = scanSpelled(normalizeText(text, SUPPORTED_LOCALES[i]!), i, home);
    any ||= r.any;
    big ||= r.big;
    near ||= r.near;
  }
  if (!any) return false;
  if (markedCount === 0) return true;
  return big || near || hasSelfCorrectionCue(text);
}

export interface MoneyExtraction {
  /** Normalized transcript (empty when UNNORMALIZABLE). */
  readonly text: string;
  readonly tokenCount: number;
  /** Every numeric price unit with its exact cents and source span. */
  readonly units: readonly MoneyUnit[];
  /** The price candidates: marked units when any exist, otherwise all units. */
  readonly candidates: readonly MoneyUnit[];
  readonly flags: readonly RiskFlag[];
  /**
   * True when several price candidates exist and a self-correction cue sits STRICTLY between the last two of them
   * (the LAST candidate then wins). A cue anywhere else (leading "sorry", before the first price) never waives.
   */
  readonly selfCorrected: boolean;
}

const CONTEXT_CONNECTORS: readonly string[] = [
  'and', 'et', 'y', 'e', 'or', 'ou', 'o', 'a', 'à', 'to', 'plus', 'con', 'avec', 'und', 'between', 'entre', 'from', 'till', 'until',
  'through', 'thru', 'hasta', 'bis', 'minus', 'less', 'und', 'और', 'এবং', 'বা', 'या', 'أو', 'و', 'और', 'ও',
];
const HAN_CONNECTORS = '和与及又或到至欧歐分元点點块塊毛角';
const contextWords = new Set<string>(
  SUPPORTED_LOCALES.flatMap((l) => [
    ...CONTEXT_CONNECTORS,
    ...Object.values(ZERO_DECIMAL_WORDS).flat(),
  ].map((w) => normalizeText(w, l))),
);
const isContextWord = (w: string): boolean => SUPPORTED_LOCALES.some((l) => contextWords.has(normalizeText(w, l)));

/**
 * An unmarked 1..20 integer beside a marked price is waived as an item count ONLY in a plain-count context:
 * something before it (or the start) and an ordinary word after it; never end-of-text, punctuation, a connector /
 * list separator, a EUR marker, a spoken decimal word or another number ("5 euros and 20", "5 euros, 20",
 * "18 point 5 euros", "18 euros 10", "10 يورو و5"). (Superseded by the closed-world gate, which already rejects
 * count + price combos; kept as defence in depth.)
 */
function plainCountContext(text: string, u: MoneyUnit, home: HomeCurrency): boolean {
  const M = mk(home);
  const beforeRaw = text.slice(0, u.start);
  const before = beforeRaw.trimEnd();
  if (before !== '') {
    if (/[\p{P}\p{S}\p{Nd}]$/u.test(before) || (beforeRaw.endsWith('و') && !/\s$/.test(beforeRaw))) return false;
    if (M.MARK_AT_END_RE.test(before)) return false;
    const lastHan = Array.from(before).pop()!;
    if (HAN.test(lastHan) && HAN_CONNECTORS.includes(lastHan)) return false;
    const w = /([\p{L}\p{M}]+)$/u.exec(before);
    if (w !== null && isContextWord(w[1]!)) return false;
  }
  const after = text.slice(u.end);
  if (M.MARK_AT_START_RE.test(after)) return false;
  const m = /^\s*([\p{L}\p{M}]+|\p{Script=Han})/u.exec(after);
  if (m === null) return false;
  const w = m[1]!;
  if (isContextWord(w) || (HAN.test(w) && HAN_CONNECTORS.includes(w))) return false;
  return true;
}

/**
 * THE single deterministic money-mention extractor. Everything amount-related reads this: price candidates
 * (exact cents + span) and risk flags. A flag means "this utterance is not a single plain EUR price".
 */
export function extractMoney(transcript: string, locale: SupportedLocale, home: HomeCurrency = DEFAULT_HOME_CURRENCY): MoneyExtraction {
  const M = mk(home);
  const t = normalizeForGrounding(transcript);
  if (!t.ok) return { text: '', tokenCount: 0, units: [], candidates: [], flags: ['UNNORMALIZABLE'], selfCorrected: false };
  const text = t.text;
  const flags = new Set<RiskFlag>();
  const { tokens, malformed } = numericTokens(text, locale);
  if (malformed) flags.add('MALFORMED');
  // Whitespace-separated unmerged digit runs ("1 299 €", "1 500 euros", "18 50") are never a single price.
  if (/\d\s+\d/u.test(text)) flags.add('MALFORMED');
  const units = moneyUnits(text, tokens, locale, home);
  const marked = units.filter((u) => u.marked);
  const candidates = marked.length > 0 ? marked : units;
  let selfCorrected = false;
  if (candidates.length > 1) {
    // EVERY adjacent pair must be separated by a self-correction cue (the LAST candidate then wins); a cue only
    // between the last two ("shirt 50 euros and pants 60 euros, sorry 70 euros") never waives the earlier prices.
    selfCorrected = candidates.every(
      (c, k) => k === 0 || (c.start >= candidates[k - 1]!.end && hasSelfCorrectionCue(text.slice(candidates[k - 1]!.end, c.start))),
    );
    if (!selfCorrected) flags.add('MULTIPLE');
  }
  // Unmarked numbers next to a marked price must be plain item counts (1..20 integer) in a plain-count context
  // (an ordinary word on both sides, no connector / list comma / EUR marker / decimal word), else several amounts.
  if (marked.length > 0) {
    for (const u of units) {
      if (u.marked) continue;
      const t = tokens[u.tokens[0]!]!;
      if (!(t.fraction === '' && /^\d{1,2}$/.test(t.text) && t.whole >= 1 && t.whole <= 20)) flags.add('MULTIPLE');
      else if (!plainCountContext(text, u, home)) flags.add('MULTIPLE');
    }
  }
  if (tokens.length > 0 && (hasMagnitude(text) || mixedSpelled(text, marked.length, home))) {
    flags.add(hasMagnitude(text) ? 'MAGNITUDE' : 'MALFORMED');
  }
  if (M.DASH_NEAR_AMOUNT_RE.test(text) || M.RANGE_RE.test(text) || M.BETWEEN_RE.test(text)) flags.add('RANGE');
  if (NEGATIVE_RE.test(text)) flags.add('NEGATIVE');
  if (MULTIPLIER_RE.test(text)) flags.add('MULTIPLIER');
  if (LEADING_DECIMAL_RE.test(text)) flags.add('LEADING_DECIMAL');
  if (EXPRESSION_RE.test(text) || ADJUSTMENT_SYMBOL_RE.test(text)) flags.add('EXPRESSION');
  if (hasCurrencyViolation(transcript, locale, home)) flags.add('CURRENCY');
  if (hasDerivedTotalCue(transcript, locale, home)) flags.add('DERIVED');
  // Shared closed-world gate: ONE modelled amount expression in the whole utterance, or not an exact amount.
  if (!closedWorldAmountGate(transcript, locale, home).ok) flags.add('CLOSED_WORLD');
  return { text, tokenCount: tokens.length, units, candidates, flags: Array.from(flags), selfCorrected };
}

export interface GroundingResult {
  readonly ok: boolean;
  readonly reason?: 'UNGROUNDED_AMOUNT' | 'AMBIGUOUS_AMOUNT';
}

// Number words come from the SAME lexicons the locale parser uses (no second hardcoded list), so a modelled word
// can never be missed here. SMALL = plain item counts (1..20); BIG = tens, hundreds, magnitudes, zero/decimal words.
const EN_SMALL = [
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty',
];
const EN_BIG = ['thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const FR_SMALL = FR_NUMBER_WORDS.filter((w) => !['trente', 'quarante', 'cinquante', 'soixante', 'septante', 'huitante', 'octante', 'nonante', 'vingts'].includes(w));
const FR_BIG = FR_NUMBER_WORDS.filter((w) => !FR_SMALL.includes(w));
const LEXICON_LOCALES = ['es', 'hi', 'bn', 'ar'] as const;
const lexWords = (small: boolean): string[] =>
  LEXICON_LOCALES.flatMap((l) =>
    Object.entries(spelledLexicon(l).numbers).filter(([, v]) => (v <= 20) === small).map(([w]) => w),
  );
const ZH_NUM = '一二两兩三四五六七八九十';
const ALL_BIG_WORDS = [...EN_BIG, ...FR_BIG, ...lexWords(false), ...Object.values(MAGNITUDE_WORDS).flat()];
const ALL_SMALL_WORDS = [...EN_SMALL, ...FR_SMALL, ...lexWords(true)];

function foldedWordSet(words: readonly string[], l: SupportedLocale): Set<string> {
  return new Set(
    words
      .map((w) => normalizeText(w, l))
      .filter((w) => {
        // Folding strips Indic vowel signs: only fold-compatible scripts are tested under es/fr/ar.
        if (l === 'es' || l === 'fr') return LATIN_CUE.test(w);
        if (l === 'ar') return ARABIC_CUE.test(w);
        return true;
      }),
  );
}
const SMALL_SETS = SUPPORTED_LOCALES.map((l) => foldedWordSet(ALL_SMALL_WORDS, l));
const BIG_SETS = SUPPORTED_LOCALES.map((l) => foldedWordSet(ALL_BIG_WORDS, l));
// zh: an isolated single numeral is a count; a run of numerals ("五十", "九十九") or a magnitude char is not.
const ZH_SMALL_RE = new RegExp(`(?<![${ZH_NUM}])[${ZH_NUM}](?![${ZH_NUM}])`, 'gu');
// 零/〇 only count next to a numeral or digit (零食 "snack" and 零钱 "change" are ordinary words).
const ZH_BIG_RE = new RegExp(`[${ZH_NUM}]{2,}|[千万萬百半亿億佰仟拾]|(?<=[${ZH_NUM}\\d])[零〇]|[零〇](?=[${ZH_NUM}\\d])`, 'gu');
/** A connector / list comma between a number word and a marker: "ninety and 5 euros", "fifty, 5 euros". */
const MARK_GAP = '[\\s,;:]*(?:(?:and|et|y|e|or|ou|o|to|a|à|und|con|avec|और|এবং|বা|या|أو|和|与|及|又|或|到|至)(?![\\p{L}\\p{M}])[\\s,;:]*|و)?';
const AR_PROCLITIC_RE = /^(?:وال|فال|بال|كال|لل|ال|[وفبكل])/u;
const NEAR_WINDOW = 48;

/** Token scan (no giant alternation regex): spelled number words in `nt` (already folded for locale `i`). */
function scanSpelled(nt: string, i: number, home: HomeCurrency): { any: boolean; big: boolean; near: boolean } {
  const M = mk(home);
  let any = false;
  let big = false;
  let near = false;
  const touchesMark = (start: number, end: number): boolean =>
    M.MARK_BEFORE_RE.test(nt.slice(Math.max(0, start - NEAR_WINDOW), start)) || M.MARK_AFTER_RE.test(nt.slice(end, end + NEAR_WINDOW));
  const note = (isBig: boolean, start: number, end: number): void => {
    any = true;
    if (isBig) big = true;
    else if (touchesMark(start, end)) near = true;
    if (isBig && touchesMark(start, end)) near = true;
  };
  const isAr = SUPPORTED_LOCALES[i] === 'ar';
  for (const m of nt.matchAll(/[\p{L}\p{M}]+/gu)) {
    const w = m[0];
    const forms = isAr ? [w, w.replace(AR_PROCLITIC_RE, '')] : [w];
    if (forms.some((f) => BIG_SETS[i]!.has(f))) note(true, m.index!, m.index! + w.length);
    else if (forms.some((f) => SMALL_SETS[i]!.has(f))) note(false, m.index!, m.index! + w.length);
  }
  if (HAN.test(nt)) {
    for (const m of nt.matchAll(ZH_BIG_RE)) note(true, m.index!, m.index! + m[0].length);
    for (const m of nt.matchAll(ZH_SMALL_RE)) note(false, m.index!, m.index! + m[0].length);
  }
  return { any, big, near };
}
const hasNumberWord = (text: string, home: HomeCurrency): boolean =>
  SUPPORTED_LOCALES.some((l, i) => scanSpelled(normalizeText(text, l), i, home).any);

const WORD_CH = /[\p{L}\p{M}\p{Nd}]/u;
const SEP = `[.,${DEC}${GRP}]`;
const isWordCh = (ch: string | undefined): boolean => ch !== undefined && WORD_CH.test(ch) && !HAN.test(ch);

/** Start indexes where `span` occurs in `text` on token boundaries: never inside a digit run, number, or non-Han word. */
function boundaryOccurrences(text: string, span: string): number[] {
  const first = Array.from(span)[0]!;
  const last = Array.from(span).pop()!;
  const found: number[] = [];
  let from = 0;
  for (;;) {
    const idx = text.indexOf(span, from);
    if (idx < 0) return found;
    from = idx + 1;
    const before = text.slice(0, idx);
    const after = text.slice(idx + span.length);
    let ok = true;
    if (isWordCh(first) && isWordCh(Array.from(before).pop())) ok = false;
    if (isWordCh(last) && isWordCh(Array.from(after)[0])) ok = false;
    if (/\p{Nd}/u.test(first) && new RegExp(`\\p{Nd}${SEP}?$`, 'u').test(before)) ok = false;
    if (/\p{Nd}/u.test(last) && new RegExp(`^${SEP}?\\p{Nd}`, 'u').test(after)) ok = false;
    if (ok) found.push(idx);
  }
}

const UNGROUNDED: GroundingResult = { ok: false, reason: 'UNGROUNDED_AMOUNT' };
const AMBIGUOUS: GroundingResult = { ok: false, reason: 'AMBIGUOUS_AMOUNT' };

/**
 * Amount grounding over the single money extractor (`extractMoney`). Fails closed.
 *  - any risk flag (several distinct prices, magnitudes, ranges, negatives, multipliers, leading decimals, non-EUR
 *    currency, derived totals, closed-world gate) -> AMBIGUOUS_AMOUNT; the ONLY exemption is a self-correction cue,
 *    which waives the "several prices" flag and commits the LAST MARKED candidate;
 *  - digits present: `amountCents` must equal an extracted candidate and the boundary-aligned `span` must contain
 *    that candidate's span (euro+cents pair and attached cent word included); in the legacy replay mode
 *    (`span === undefined`) only the equality is checked;
 *  - no digits at all (spelled out): the span must hold a number word and the deterministic locale parser must
 *    return ok with exactly `amountCents` on the full transcript; anything else is not verifiable -> UNGROUNDED.
 */
export function groundAmount(
  transcript: string,
  span: string | undefined,
  amountCents: number,
  locale: SupportedLocale,
  home: HomeCurrency = DEFAULT_HOME_CURRENCY,
): GroundingResult {
  const ex = extractMoney(transcript, locale, home);
  if (ex.flags.includes('UNNORMALIZABLE')) return UNGROUNDED;
  const cue = ex.selfCorrected; // cue STRICTLY between the last two candidates (MULTIPLE already waived)
  if (ex.flags.length > 0) return AMBIGUOUS;

  let spanText: string | undefined;
  let occurrences: number[] = [];
  if (span !== undefined) {
    const s = normalizeForGrounding(span);
    if (!s.ok || s.text === '') return UNGROUNDED;
    spanText = s.text;
    occurrences = boundaryOccurrences(ex.text, spanText);
    if (occurrences.length === 0) return UNGROUNDED;
  }

  if (ex.tokenCount === 0) {
    if (spanText !== undefined && !hasNumberWord(spanText, home)) return UNGROUNDED;
    const p = parseLocaleAmountEur(transcript, locale, home);
    return p.ok && p.amountCents === amountCents ? { ok: true } : UNGROUNDED;
  }
  if (spanText === undefined) return ex.candidates.some((u) => u.cents === amountCents) ? { ok: true } : UNGROUNDED;
  // Digits exist in the transcript, so a digitless span can never carry the amount.
  const st = numericTokens(spanText, locale);
  if (st.malformed) return AMBIGUOUS;
  const spanUnits = moneyUnits(spanText, st.tokens, locale, home);
  if (spanUnits.length === 0) return UNGROUNDED;
  if (!cue && spanUnits.length !== 1) return AMBIGUOUS;

  const targets = cue ? [ex.candidates[ex.candidates.length - 1]!] : ex.candidates.filter((u) => u.cents === amountCents);
  const hit = targets.some(
    (u) => u.cents === amountCents && occurrences.some((o) => o <= u.start && o + spanText.length >= u.end),
  );
  return hit ? { ok: true } : UNGROUNDED;
}
