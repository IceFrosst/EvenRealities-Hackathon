/**
 * Numeral-system and decimal/grouping handling for the M6 locale amount parser.
 * Pure, synchronous, dependency-free. Everything here fails closed: anything that is
 * not provably one number returns null and the caller turns it into a clarification.
 */
import type { SupportedLocale } from '../../contracts/index.ts';

/** Private-use markers: explicit decimal (U+066B) and explicit grouping (U+066C, NBSP, NNBSP). */
export const DEC = '\uE000';
export const GRP = '\uE001';

const ZERO_BASES: Readonly<Record<string, number>> = {
  latin: 0x30,
  'arabic-indic': 0x660,
  'extended-arabic-indic': 0x6f0,
  devanagari: 0x966,
  bengali: 0x9e6,
};
export type NumeralSystem = keyof typeof ZERO_BASES;

export interface DigitNormalization {
  /** Text with every supported decimal digit mapped to ASCII. */
  readonly text: string;
  /** Distinct numeral systems seen, in first-seen order. */
  readonly systems: readonly NumeralSystem[];
  /** True when a decimal digit of an unsupported numeral system was present. */
  readonly unsupported: boolean;
}

/** Maps supported numeral systems to ASCII digits; reports mixed/unsupported systems. Input must be NFKC. */
export function normalizeDigits(text: string): DigitNormalization {
  const systems: NumeralSystem[] = [];
  let unsupported = false;
  let out = '';
  for (const ch of text) {
    if (!/\p{Nd}/u.test(ch)) {
      out += ch;
      continue;
    }
    const cp = ch.codePointAt(0)!;
    let matched = false;
    for (const [name, base] of Object.entries(ZERO_BASES)) {
      if (cp >= base && cp <= base + 9) {
        out += String(cp - base);
        if (!systems.includes(name)) systems.push(name);
        matched = true;
        break;
      }
    }
    if (!matched) {
      unsupported = true;
      out += ch;
    }
  }
  return { text: out, systems, unsupported };
}

/** Separator characters that the locale treats as a thousands mark (besides the explicit GRP marker). */
function nativeGroupChars(locale: SupportedLocale): readonly string[] {
  switch (locale) {
    case 'zh':
    case 'hi':
    case 'bn':
      return [','];
    case 'es':
      return ['.'];
    default:
      return []; // fr, ar (and en, which never reaches this module): only the explicit GRP marker
  }
}

function usesLakh(locale: SupportedLocale): boolean {
  return locale === 'hi' || locale === 'bn';
}

function validStandardGroups(g: readonly string[]): boolean {
  if (g.length < 2 || g[0]!.length < 1 || g[0]!.length > 3 || /^0\d/.test(g[0]!) || g[0] === '0') return false;
  return g.slice(1).every((x) => x.length === 3);
}

function validLakhGroups(g: readonly string[]): boolean {
  if (g.length < 3 || g[0]!.length < 1 || g[0]!.length > 2 || g[0]!.startsWith('0')) return false;
  const last = g[g.length - 1]!;
  return last.length === 3 && g.slice(1, -1).every((x) => x.length === 2);
}

export interface ParsedNumber {
  /** Whole euros (or whole cents when used with a cents word). */
  readonly whole: number;
  /** Exactly two fraction digits, or '' when the token is an integer. */
  readonly fraction: '' | string;
}

const MAX_WHOLE_DIGITS = 9;

function intOf(digits: string): number | null {
  if (!/^\d+$/.test(digits) || digits.length > MAX_WHOLE_DIGITS) return null;
  if (digits.length > 1 && digits.startsWith('0')) return null;
  return Number(digits);
}

/**
 * Parses one numeric token (ASCII digits plus '.', ',', DEC, GRP) into whole + two-digit fraction.
 * Rules (conservative, never guessing):
 *  - a decimal part must be exactly two digits ("18,50", "18.50", "0,05"); one or 3+ digits -> null;
 *  - a single separator followed by exactly three digits is a thousands mark only when it is the
 *    locale's native grouping character (es "1.234", zh/hi/bn "1,234", GRP anywhere), else null;
 *  - repeated separators must form valid grouping (3-digit groups; Indian 2-digit groups for hi/bn);
 *  - two separator kinds: the last one is the decimal mark and must carry two digits.
 */
export function parseNumberToken(token: string, locale: SupportedLocale): ParsedNumber | null {
  const parts = token.split(/[.,\uE000\uE001]/);
  const seps = token.match(/[.,\uE000\uE001]/g) ?? [];
  if (seps.length === 0) {
    const w = intOf(token);
    return w === null ? null : { whole: w, fraction: '' };
  }
  if (parts.some((p) => p === '')) return null;
  const native = nativeGroupChars(locale);
  const isGroup = (c: string): boolean => c === GRP || native.includes(c);
  const kinds = Array.from(new Set(seps));
  const groupedWhole = (groups: readonly string[]): number | null => {
    const ok = validStandardGroups(groups) || (usesLakh(locale) && seps[0] === ',' && validLakhGroups(groups));
    return ok ? intOf(groups.join('')) : null;
  };

  if (kinds.length === 1) {
    const c = kinds[0]!;
    if (seps.length === 1) {
      const [a, b] = parts as [string, string];
      if (b.length === 2 && c !== GRP) {
        const w = intOf(a);
        return w === null ? null : { whole: w, fraction: b };
      }
      if (b.length === 3 && isGroup(c)) {
        const w = groupedWhole(parts);
        return w === null ? null : { whole: w, fraction: '' };
      }
      return null;
    }
    if (c === DEC) return null;
    const w = groupedWhole(parts);
    return w === null ? null : { whole: w, fraction: '' };
  }

  if (kinds.length === 2) {
    const dec = seps[seps.length - 1]!;
    const grp = kinds.find((k) => k !== dec)!;
    if (grp === DEC) return null;
    const frac = parts[parts.length - 1]!;
    if (dec === GRP || frac.length !== 2) return null;
    if (seps.slice(0, -1).some((s) => s !== grp)) return null;
    const intGroups = parts.slice(0, -1);
    const w = intGroups.length === 1 ? intOf(intGroups[0]!) : groupedWhole(intGroups);
    return w === null ? null : { whole: w, fraction: frac };
  }
  return null;
}

// ------------------------------------------------------------------ spelled-out amounts

/** Everything below is pure text -> text: it only ever rewrites provable spelled-out amounts into digits. */
export interface SpelledSpec {
  readonly locale: Exclude<SupportedLocale, 'en'>;
  readonly euro: readonly string[];
  readonly cent: readonly string[];
  readonly connectors: readonly string[];
  readonly lex: {
    readonly numbers: Readonly<Record<string, number>>;
    readonly articles: readonly string[];
    readonly fracPrefix: Readonly<Record<string, number>>;
    readonly wholeFrac: Readonly<Record<string, number>>;
    readonly fracSuffix: Readonly<Record<string, number>>;
    readonly noCentLinkers: readonly string[];
    readonly tailWords: readonly string[];
  };
}

const renderCents = (cents: number): string => {
  const whole = Math.floor(cents / 100);
  const f = cents % 100;
  return f === 0 ? String(whole) : `${whole}${DEC}${String(f).padStart(2, '0')}`;
};

const FR_UNITS: Readonly<Record<string, number>> = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9 };
const FR_TEENS: Readonly<Record<string, number>> = { dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16 };
const FR_TENS: Readonly<Record<string, number>> = {
  vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, septante: 70, huitante: 80, octante: 80, nonante: 90,
};
/** Every French number word the grammar models (guards use it to find spelled numbers next to digits). */
export const FR_NUMBER_WORDS: readonly string[] = [
  ...Object.keys(FR_UNITS), ...Object.keys(FR_TEENS), ...Object.keys(FR_TENS), 'vingts',
];
const AR_TENS = new Set([20, 30, 40, 50, 60, 70, 80, 90]);

type Peek = (d: number) => string | undefined;
type NumHit = { readonly value: number; readonly used: number };

/** 1..19 in French at offset 0 (units, teens, dix-sept/huit/neuf). */
function frSmall(p: Peek): NumHit | null {
  const w = p(0);
  if (w === undefined) return null;
  if (w === 'dix' && (p(1) === 'sept' || p(1) === 'huit' || p(1) === 'neuf')) return { value: 10 + FR_UNITS[p(1)!]!, used: 2 };
  if (w in FR_TEENS) return { value: FR_TEENS[w]!, used: 1 };
  if (w in FR_UNITS) return { value: FR_UNITS[w]!, used: 1 };
  return null;
}

function frNumber(p: Peek): NumHit | null {
  const w = p(0);
  if (w === undefined) return null;
  if (w === 'quatre' && (p(1) === 'vingt' || p(1) === 'vingts')) {
    const r = frSmall((d) => p(d + 2));
    return r === null ? { value: 80, used: 2 } : { value: 80 + r.value, used: 2 + r.used };
  }
  if (w === 'soixante') {
    if (p(1) === 'et' && (p(2) === 'un' || p(2) === 'une')) return { value: 61, used: 3 };
    if (p(1) === 'et' && p(2) === 'onze') return { value: 71, used: 3 };
    const r = frSmall((d) => p(d + 1));
    return r === null ? { value: 60, used: 1 } : { value: 60 + r.value, used: 1 + r.used };
  }
  if (w in FR_TENS) {
    const base = FR_TENS[w]!;
    if (p(1) === 'et' && (p(2) === 'un' || p(2) === 'une')) return { value: base + 1, used: 3 };
    const u = p(1);
    if (u !== undefined && u in FR_UNITS) return { value: base + FR_UNITS[u]!, used: 2 };
    return { value: base, used: 1 };
  }
  return frSmall(p);
}

function esNumber(p: Peek, numbers: Readonly<Record<string, number>>): NumHit | null {
  const w = p(0);
  if (w === undefined || !(w in numbers)) return null;
  const v = numbers[w]!;
  if (v >= 30 && v % 10 === 0 && p(1) === 'y') {
    const u = p(2);
    if (u !== undefined && u in numbers && numbers[u]! >= 1 && numbers[u]! <= 9) return { value: v + numbers[u]!, used: 3 };
  }
  return { value: v, used: 1 };
}

function arNumber(p: Peek, numbers: Readonly<Record<string, number>>): NumHit | null {
  const w = p(0);
  if (w === undefined || !(w in numbers)) return null;
  const v = numbers[w]!;
  if (AR_TENS.has(v)) return { value: v, used: 1 };
  if ((p(1) === 'عشر' || p(1) === 'عشره') && v >= 1 && v <= 9) return { value: 10 + v, used: 2 }; // احد عشر, اثنا عشر, خمس عشرة ...
  if (v >= 1 && v <= 9 && p(1) === 'و') {
    const t = p(2);
    if (t !== undefined && t in numbers && AR_TENS.has(numbers[t]!)) return { value: v + numbers[t]!, used: 3 }; // خمسة وعشرون
  }
  return v === 1 && w === 'احد' ? null : { value: v, used: 1 };
}

interface Tok {
  readonly w: string;
  readonly s: number;
  readonly e: number;
}
interface Run {
  readonly a: number; // first token
  readonly b: number; // last token
  readonly cents: number;
  readonly frac: boolean;
  readonly one: boolean; // single article-like word meaning "one"
}

const WORD_RE = /[\p{L}\p{M}]+/gu;

/** Number-like tokens (post-folding) the grammar does NOT model; adjacent to a number run they force a clarification. */
export const NUMBER_LIKE: Readonly<Record<Exclude<SupportedLocale, 'en' | 'zh'>, RegExp>> = {
  es: /^(?:cien|ciento|cientos|mil|miles|medio|media|mitad|cuarto|docena)$|cient[oa]s$|ill?on(?:es)?$/u,
  fr: /^(?:cents?|mille|mil|demi|demie|moitie|douzaine)$|illiards?$|illions?$/u,
  hi: new RegExp('(?:सौ|सैकड़ा|अरब|हज़ार|हजार|लाख|करोड़|आधा|आधे|दर्जन)$'.normalize('NFKC'), 'u'),
  bn: new RegExp(
    '^(?:(?:এক|দু|দুই|তিন|চার|পাঁচ|ছয়|সাত|আট|নয়|দশ)?(?:শো|শত|শ)|শত.*)$|লক্ষ|লাখ|কোটি|হাজার|অর্ধেক|আধা|ডজন'.normalize('NFKC'),
    'u',
  ),
  ar: /^(?:و|ب)?(?:(?:ثلاث|اربع|خمس|ست|سبع|ثماني?|تسع)?م(?:ي|اي)[هت]\p{L}*|الف\p{L}*|الاف|الوف|ملايين|مليار\p{L}*|مليون\p{L}*|بليون\p{L}*|بلايين|دزينه|ميات|مئات)$/u,
};

/**
 * Rewrites spelled-out EUR amounts (no digits anywhere in `text`) into digit form so the one locale amount
 * parser decides. Only provable shapes are touched:
 *   "<n> euro"  "<n> euro <m>" (m 10..99, linker/tail rules)  "<n> euro <m> cent"  "<n> cent"
 *   hi/bn "साढ़े/सवा/पौने <n> euro", "डेढ़/ढाई euro"; ar "<n> euro و(نصف|ربع)".
 * Other number words are rewritten to digits as well (so counts like "deux cafés" keep clarifying exactly as
 * "2 cafés" does); bare article-like "one" words are left alone. Magnitude words are never consumed.
 */
export function rewriteSpelledAmount(text: string, spec: SpelledSpec): string | null {
  // Digits present: the spelled-out part is never rewritten, but a spelled number touching the digits or a EUR/cent
  // marker would silently change which number is the price (closed world): clarify.
  if (/\d/.test(text)) return mixedDigitsAndWords(text, spec) ? null : text;
  return spec.locale === 'zh' ? rewriteZh(text) : rewriteWords(text, spec);
}

function rewriteWords(text: string, spec: SpelledSpec): string | null {
  const { locale, lex } = spec;
  const euroWords = new Set(spec.euro.filter((w) => /^[\p{L}\p{M}]+$/u.test(w)));
  // French "cent(s)" means 100, not centimes: only "centime(s)" are cent words, and a bare cent/cents is unmodelled.
  const centWords = new Set(locale === 'fr' ? spec.cent.filter((w) => w !== 'cent' && w !== 'cents') : spec.cent);
  if (locale === 'fr' && /(?<![\p{L}\p{M}])cents?(?![\p{L}\p{M}])/u.test(text)) return null;
  const toks: Tok[] = [];
  const brk: boolean[] = []; // brk[k]: tokens k and k+1 are NOT joinable into one number/phrase
  const fracKnown = new Set([...Object.keys(lex.fracSuffix), 'عشر']);
  const arKnown = (w: string): boolean => w in lex.numbers || fracKnown.has(w) || euroWords.has(w) || centWords.has(w);
  for (const m of text.matchAll(WORD_RE)) {
    const s = m.index!;
    let w = m[0];
    let start = s;
    if (locale === 'ar' && !arKnown(w) && (w.startsWith('و') || w.startsWith('ب')) && arKnown(w.slice(1))) {
      if (w.startsWith('و')) toks.push({ w: 'و', s, e: s + 1 });
      w = w.slice(1);
      start = s + 1;
    } else if (locale === 'ar' && w === 'ب') {
      continue;
    }
    toks.push({ w, s: start, e: s + m[0].length });
  }
  for (let k = 0; k + 1 < toks.length; k += 1) {
    const gap = text.slice(toks[k]!.e, toks[k + 1]!.s);
    brk[k] = !(locale === 'fr' ? /^(?:\s+|-)$/.test(gap) : /^\s*$/.test(gap));
  }
  const phraseGap = (k: number): boolean => k >= 0 && k + 1 < toks.length && /^\s*$/.test(text.slice(toks[k]!.e, toks[k + 1]!.s));
  const peekFrom = (i: number): Peek => (d) => {
    for (let k = i; k < i + d; k += 1) if (brk[k] !== false) return undefined;
    return toks[i + d]?.w;
  };
  const numberAt = (i: number): NumHit | null => {
    const p = peekFrom(i);
    if (locale === 'fr') return frNumber(p);
    if (locale === 'es') return esNumber(p, lex.numbers);
    if (locale === 'ar') return arNumber(p, lex.numbers);
    const w = toks[i]!.w;
    return w in lex.numbers ? { value: lex.numbers[w]!, used: 1 } : null;
  };
  const isEuro = (k: number): boolean => toks[k] !== undefined && euroWords.has(toks[k]!.w);
  const isCent = (k: number): boolean => toks[k] !== undefined && centWords.has(toks[k]!.w);

  const runs = new Map<number, Run>();
  for (let i = 0; i < toks.length; ) {
    const w = toks[i]!.w;
    if (w in lex.fracPrefix && brk[i] === false) {
      const n = numberAt(i + 1);
      if (n !== null && n.value >= 1) {
        const b = i + n.used;
        runs.set(i, { a: i, b, cents: n.value * 100 + lex.fracPrefix[w]!, frac: true, one: false });
        i = b + 1;
        continue;
      }
    }
    if (w in lex.wholeFrac) {
      runs.set(i, { a: i, b: i, cents: lex.wholeFrac[w]!, frac: true, one: false });
      i += 1;
      continue;
    }
    const n = numberAt(i);
    if (n !== null) {
      const b = i + n.used - 1;
      runs.set(i, { a: i, b, cents: n.value * 100, frac: false, one: n.value === 1 && b === i && lex.articles.includes(w) });
      i = b + 1;
      continue;
    }
    i += 1;
  }

  // ---- closed-world guard: unmodelled number-like tokens inside/adjacent to a numeric span -> ambiguous.
  const inRun = new Set<number>();
  for (const r of runs.values()) for (let k = r.a; k <= r.b; k += 1) inRun.add(k);
  const linkers = new Set<string>([...spec.connectors, ...lex.noCentLinkers]);
  const glue = (k: number): boolean => inRun.has(k) || linkers.has(toks[k]!.w) || isEuro(k) || isCent(k);
  const like = locale === 'fr' || locale === 'es' || locale === 'hi' || locale === 'bn' || locale === 'ar' ? NUMBER_LIKE[locale] : null;
  for (const r of runs.values()) {
    let j = r.a - 1;
    while (j >= 0 && glue(j)) j -= 1;
    if (j >= 0 && like?.test(toks[j]!.w)) return null;
    let k = r.b + 1;
    while (k < toks.length && glue(k)) k += 1;
    if (k < toks.length && like?.test(toks[k]!.w)) return null;
    // "<number> <one unknown token> <euro|cent marker>": that token sits INSIDE the span.
    const x = r.b + 1;
    if (toks[x] !== undefined && !glue(x) && toks[x + 1] !== undefined && (isEuro(x + 1) || isCent(x + 1)) && phraseGap(r.b) && phraseGap(x)) {
      return null;
    }
  }

  const edits: Array<{ s: number; e: number; t: string }> = [];
  const consumed = new Set<number>();
  const plain = (r: Run): void => {
    edits.push({ s: toks[r.a]!.s, e: toks[r.b]!.e, t: String(r.cents / 100) });
    consumed.add(r.a);
  };
  const tailOk = (k: number): boolean => toks[k] === undefined || lex.tailWords.includes(toks[k]!.w);
  for (const r of runs.values()) {
    if (consumed.has(r.a)) continue;
    const eu = r.b + 1;
    const euroNext = phraseGap(r.b) && isEuro(eu);
    if (r.frac) {
      if (euroNext) {
        edits.push({ s: toks[r.a]!.s, e: toks[r.b]!.e, t: renderCents(r.cents) });
        consumed.add(r.a);
      }
      continue;
    }
    // Arabic "<n> يورو ونصف" / "<n> ونصف يورو"
    if (locale === 'ar') {
      let k = r.b + 1;
      let euroBefore = false;
      if (phraseGap(k - 1) && isEuro(k)) {
        euroBefore = true;
        k += 1;
      }
      if (toks[k]?.w === 'و' && phraseGap(k - 1)) {
        const fk = k + 1;
        const f = toks[fk]?.w;
        if (f !== undefined && f in lex.fracSuffix && phraseGap(k) && (euroBefore || (phraseGap(fk) && isEuro(fk + 1)))) {
          const body = renderCents(r.cents + lex.fracSuffix[f]!);
          edits.push({
            s: toks[r.a]!.s,
            e: toks[fk]!.e,
            t: euroBefore ? `${body} ${toks[r.b + 1]!.w}` : body,
          });
          consumed.add(r.a);
          continue;
        }
      }
    }
    if (euroNext) {
      let k = eu + 1;
      let linker: string | undefined;
      if (phraseGap(eu) && toks[k] !== undefined && spec.connectors.includes(toks[k]!.w)) {
        linker = toks[k]!.w;
        k += 1;
      }
      const r2 = runs.get(k);
      if (r2 !== undefined && !r2.frac && phraseGap(k - 1)) {
        const centNext = phraseGap(r2.b) && isCent(r2.b + 1);
        const euroAgain = phraseGap(r2.b) && isEuro(r2.b + 1);
        const v2 = r2.cents / 100;
        const linkOk = linker === undefined || lex.noCentLinkers.includes(linker);
        if (!centNext && !euroAgain && v2 >= 10 && v2 <= 99 && linkOk && !r.frac && tailOk(r2.b + 1)) {
          edits.push({ s: toks[r.a]!.s, e: toks[r2.b]!.e, t: `${renderCents(r.cents + v2)} ${toks[eu]!.w}` });
          consumed.add(r.a);
          consumed.add(r2.a);
          continue;
        }
        plain(r);
        plain(r2);
        continue;
      }
      plain(r);
      continue;
    }
    if (phraseGap(r.b) && isCent(r.b + 1)) {
      plain(r);
      continue;
    }
    if (!r.one) plain(r);
  }
  let out = text;
  for (const ed of edits.sort((a, b) => b.s - a.s)) out = out.slice(0, ed.s) + ed.t + out.slice(ed.e);
  return out;
}

// ---- Chinese: numeral runs are only rewritten next to a euro/cent marker (or a count measure word).

const ZH_DIGIT: Readonly<Record<string, number>> = { 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const ZH_MEASURE = /^[个個杯份张張件瓶碗盒袋条條只隻双雙本台臺位人]/u;
const ZH_EURO_AT = /^(?:欧元|歐元|欧(?!\p{Script=Han})|歐(?!\p{Script=Han}))/u;
/** Han number-like characters the strict 1..99 grammar does not model (zero digits, hundreds, magnitudes). */
const ZH_NUMBER_LIKE = /[零〇百千佰仟拾万萬亿億廿卅卌几幾多半壹贰貳叁參肆伍陆陸柒捌玖]/u;
const ZH_NUM_CH = '一二两兩三四五六七八九十零〇百千佰仟拾万萬亿億半几幾多壹贰貳叁參肆伍陆陸柒捌玖';
export const ZH_POINT_RE = new RegExp(`[\\d${ZH_NUM_CH}]\\s*[点點]\\s*[\\d${ZH_NUM_CH}]`, 'u');
const ZH_MARK_SRC = '(?:欧元|歐元|[欧歐]|€|欧分|歐分|分(?![钟鐘]))';
const ZH_NUM_NEAR_RE = new RegExp(
  `[${ZH_NUM_CH}]\\s*(?:\\d|${ZH_MARK_SRC})|(?:\\d|${ZH_MARK_SRC})\\s*[${ZH_NUM_CH}]`,
  'u',
);

/** 1..99 in strict Chinese numeral form, else null (no 零, no 百). */
export function zhValue(run: string): number | null {
  const c = Array.from(run);
  if (c.length === 1) return c[0] === '十' ? 10 : (ZH_DIGIT[c[0]!] ?? null);
  if (c.length === 2) {
    if (c[0] === '十') return c[1]! in ZH_DIGIT ? 10 + ZH_DIGIT[c[1]!]! : null;
    if (c[1] === '十') return c[0]! in ZH_DIGIT ? ZH_DIGIT[c[0]!]! * 10 : null;
    return null;
  }
  if (c.length === 3 && c[1] === '十' && c[0]! in ZH_DIGIT && c[2]! in ZH_DIGIT) return ZH_DIGIT[c[0]!]! * 10 + ZH_DIGIT[c[2]!]!;
  return null;
}

function rewriteZh(text: string): string | null {
  // Spoken decimal point between numerals ("三点五欧元" = 3.5): the integer part would be dropped. 点餐 / 一点东西 stay fine.
  if (ZH_POINT_RE.test(text)) return null;
  const runs: Array<{ s: number; e: number; v: number }> = [];
  for (const m of text.matchAll(/[一二两兩三四五六七八九十]+/gu)) {
    const v = zhValue(m[0]);
    if (v !== null) runs.push({ s: m.index!, e: m.index! + m[0].length, v });
  }
  const edits: Array<{ s: number; e: number; t: string }> = [];
  const used = new Set<number>();
  // Closed-world: an unmodelled Han numeral char directly before/after a run or its marker -> ambiguous.
  for (const r of runs) {
    const before = Array.from(text.slice(0, r.s)).pop();
    if (before !== undefined && ZH_NUMBER_LIKE.test(before)) return null;
    const rest = text.slice(r.e);
    if (ZH_NUMBER_LIKE.test(rest[0] ?? '')) return null;
    const eu = ZH_EURO_AT.exec(rest) ?? /^[欧歐]分/u.exec(rest);
    if (eu !== null && ZH_NUMBER_LIKE.test(rest.slice(eu[0].length)[0] ?? '')) return null;
  }
  const centAfter = (pos: number): boolean => /^分(?!钟|鐘)/u.test(text.slice(pos)) || /^[欧歐]分/u.test(text.slice(pos));
  runs.forEach((r, idx) => {
    if (used.has(idx)) return;
    const rest = text.slice(r.e);
    const eu = ZH_EURO_AT.exec(rest);
    if (eu !== null && !/^[欧歐]分/u.test(rest)) {
      const after = r.e + eu[0].length;
      const r2i = runs.findIndex((x) => x.s === after);
      const r2 = r2i >= 0 ? runs[r2i]! : undefined;
      if (r2 !== undefined) {
        const cent = centAfter(r2.e);
        const end = text.slice(r2.e)[0];
        const endOk = end === undefined || !/\p{Script=Han}/u.test(end);
        if (!cent && endOk && r2.v >= 10 && r2.v <= 99) {
          edits.push({ s: r.s, e: r2.e, t: `${renderCents(r.v * 100 + r2.v)}${eu[0]}` });
        } else {
          edits.push({ s: r.s, e: r.e, t: String(r.v) }, { s: r2.s, e: r2.e, t: String(r2.v) });
        }
        used.add(idx);
        used.add(r2i);
        return;
      }
      edits.push({ s: r.s, e: r.e, t: String(r.v) });
      used.add(idx);
      return;
    }
    if (/^[欧歐]分/u.test(rest) || ZH_MEASURE.test(rest)) edits.push({ s: r.s, e: r.e, t: String(r.v) });
  });
  let out = text;
  for (const ed of edits.sort((a, b) => b.s - a.s)) out = out.slice(0, ed.s) + ed.t + out.slice(ed.e);
  return out;
}

// ---- digits AND spelled numbers in one utterance (closed world): never silently pick the digit as the price.

const CONNECTOR_SRC = '(?:and|et|y|e|or|ou|o|to|a|à|con|avec|und|और|এবং|和|与|及|又|或|到|至|য়|ও)';

/** Classifies one folded word: article-like "one", a modelled number (value), or an unmodelled number-like token. */
function wordClass(w: string, spec: SpelledSpec): { kind: 'article' | 'value' | 'like'; value: number } | null {
  const { locale, lex } = spec;
  if (lex.articles.includes(w)) return { kind: 'article', value: 1 };
  if (locale === 'fr') {
    if (w === 'cent' || w === 'cents') return null; // marker words ("5 cents"); adjacency to a number word is caught by the marker check
    const n = frNumber((d) => (d === 0 ? w : undefined));
    if (n !== null) return { kind: 'value', value: n.value };
    if (w === 'vingts' || w === 'quatre') return { kind: 'like', value: 0 };
  } else if (w in lex.numbers) {
    return { kind: 'value', value: lex.numbers[w]! };
  }
  if (w in lex.fracPrefix || w in lex.wholeFrac || w in lex.fracSuffix || w === 'عشر' || w === 'عشره') return { kind: 'like', value: 0 };
  const like = locale === 'zh' ? null : NUMBER_LIKE[locale];
  if (like?.test(w)) return { kind: 'like', value: 0 };
  return null;
}

function mixedDigitsAndWords(text: string, spec: SpelledSpec): boolean {
  if (spec.locale === 'zh') return ZH_POINT_RE.test(text) || ZH_NUM_NEAR_RE.test(text);
  const { locale } = spec;
  const wordsOf = (ws: readonly string[]): string[] =>
    Array.from(new Set(ws)).filter((w) => /^[\p{L}\p{M}]+$/u.test(w)).sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const markerWords = wordsOf([...spec.euro, ...spec.cent, ...(locale === 'fr' ? ['cent', 'cents'] : [])]);
  const markerSrc = `(?:€|${markerWords.length > 0 ? `(?<![\\p{L}\\p{M}])(?:${markerWords.join('|')})(?![\\p{L}\\p{M}])` : '(?!)'})`;
  const conn = `(?:(?<![\\p{L}\\p{M}])${CONNECTOR_SRC}(?![\\p{L}\\p{M}])|و)`;
  const beforeRe = new RegExp(`(?:\\d|${markerSrc})[\\s,;:.]*$`, 'u');
  const beforeConn = new RegExp(`${conn}[\\s,;:.]*$`, 'u');
  const afterRe = new RegExp(`^[\\s,;:.]*(?:\\d|${markerSrc})`, 'u');
  const afterConn = new RegExp(`^[\\s,;:.]*${conn}`, 'u');
  const near = (before: string, after: string): boolean => {
    let b = before;
    for (let i = 0; i < 3 && beforeConn.test(b); i += 1) b = b.replace(beforeConn, '');
    let a = after;
    for (let i = 0; i < 3 && afterConn.test(a); i += 1) a = a.replace(afterConn, '');
    return beforeRe.test(b) || afterRe.test(a) || beforeRe.test(before) || afterRe.test(after);
  };
  for (const m of text.matchAll(WORD_RE)) {
    let w = m[0];
    let s = m.index!;
    if (locale === 'ar' && wordClass(w, spec) === null && (w.startsWith('و') || w.startsWith('ب')) && wordClass(w.slice(1), spec) !== null) {
      w = w.slice(1);
      s += 1;
    }
    const c = wordClass(w, spec);
    if (c === null || c.kind === 'article') continue;
    if (c.kind === 'like' || c.value > 20) return true;
    if (near(text.slice(0, s), text.slice(s + w.length))) return true;
  }
  return false;
}
