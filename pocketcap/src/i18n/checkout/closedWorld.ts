/**
 * CLOSED-WORLD AMOUNT GATE (Stage 1, round 6). ONE module shared by BOTH arms: the deterministic local parsers
 * (`parseAmountEur`, `parseLocaleAmountEur`, `interpretLocally`) and the model-output validator (`extractMoney`).
 *
 * Locked policy: a wrong YES is never acceptable; when the amount is not certain the answer is AMBIGUOUS_AMOUNT.
 * Instead of blocklisting strings one by one, the gate counts NUMERIC EXPRESSIONS in the WHOLE utterance:
 *   expression = a maximal run of digits (with decimal/grouping separators), or of spelled number words of ANY
 *   supported locale (numbers, magnitudes, zero/decimal words, fraction words, zh numerals incl. financial digits),
 *   joined ONLY by intra-number glue (whitespace, hyphen, "and/y/et/و" between two number words).
 * Round 6: ANY self-correction cue (all locales) fails the gate (no clause splitting); a lone one/一 and any un/una/एक not meeting the narrow ARTICLE rule (dropArticles) is a numeric atom; \p{Cf},
 * \p{No}/\p{Nl}, unmodelled operators/dashes and mixed-script tokens are rejected before NFKC; "€" pairs only tight (18€50).
 * It ACCEPTS only when the utterance has this shape and nothing else (the "euro" words below are the HOME currency's
 * major words: euro / dollar / pound markers, symbol and code; "cent" the home minor words; round 10 parameterised it):
 *   <no expression> | <one expression> | €/EUR <n> | <n> euro-word | <n> cent-word | zh opening 欧元 <n>
 *   | <n> euro-word [connector] <m> [cent-word]  ("18 euros 50", "18 euros and 50 cents", "18€50")
 * Any marker of ANOTHER currency (symbol, word, code, minor unit, non-US "$" prefix) is a foreign marker: not ok.
 * and the expression parses COMPLETELY by the locale grammar (digits: a valid number token; words: the same
 * closed grammar the locale parsers use; hi/bn/ar/zh included). Anything else (two expressions, an unparsed
 * number-like token, unmodelled glue, punctuation inside the span, count + price combos, mixed digit/word pairs)
 * is a violation. Pure and synchronous.
 */
import type { SupportedLocale } from '../../contracts/index.ts';
import {
  amountVocabulary,
  collapseCompoundMarkers,
  englishVocabulary,
  hasForeignPhrase,
  normalizeText,
  spelledLexicon,
  type NonEnglishLocale,
} from './lexicons.ts';
import {
  DEFAULT_HOME_CURRENCY,
  HOME_CODE,
  HOME_CURRENCIES,
  HOME_SYMBOL,
  HOME_WORD,
  LOCALE_MARKERS,
  UNIVERSAL_MARKERS,
  isSymbolWord,
  type HomeCurrency,
} from './currencies.ts';
import {
  ALL_SELF_CORRECTION_CUES,
  MAGNITUDE_SUFFIXES,
  MULTIPLIER_RE,
  MAGNITUDE_WORDS,
  ZERO_DECIMAL_WORDS,
} from './cues.ts';
import {
  DEC,
  FR_NUMBER_WORDS,
  GRP,
  NUMBER_LIKE,
  normalizeDigits,
  parseNumberToken,
  rewriteSpelledAmount,
  zhValue,
  type SpelledSpec,
} from './numerals.ts';

export interface GateResult {
  readonly ok: boolean;
  /** Short machine-readable cause when `ok` is false. */
  readonly why: string;
  /** Number of numeric expressions in the widest clause (diagnostics / tests). */
  readonly expressions: number;
}

/**
 * Folding per VIEW that only touches the view's own script (es/fr: Latin accents; ar: Arabic variants), so Indic and Han
 * words are never damaged by another locale's fold and text/table keys always fold identically.
 */
export function foldView(text: string, view: SupportedLocale): string {
  const t = normalizeText(text, 'ar'); // NFKC + lowercase + Arabic variants (Arabic-only rewrites: harmless elsewhere)
  if (view === 'es' || view === 'fr') return t.normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC');
  return t;
}

/** Devanagari nukta is dropped for table LOOKUPS only (the text keeps it for the locale grammars): साढे == साढ़े, डेढ == डेढ़. */
const noNukta = (t: string): string => t.replace(/\u093c/gu, '');

const NON_EN: readonly NonEnglishLocale[] = ['es', 'fr', 'zh', 'hi', 'bn', 'ar'];
const ALL: readonly SupportedLocale[] = ['en', 'es', 'fr', 'zh', 'hi', 'bn', 'ar'];
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ------------------------------------------------------------------ word tables

const EN_UNITS: Readonly<Record<string, number>> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const EN_TEENS: Readonly<Record<string, number>> = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const EN_TENS: Readonly<Record<string, number>> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const EN_WORDS: readonly string[] = [...Object.keys(EN_UNITS), ...Object.keys(EN_TEENS), ...Object.keys(EN_TENS), 'hundred', 'thousand'];

/** Han number characters (plain, financial, zero, magnitudes, half). 点/點 only count between two numerals. */
const ZH_ATOMS = '一二两兩三四五六七八九十零〇百千万萬亿億壹贰貳叁參肆伍陆陸柒捌玖拾佰仟半廿卅卌几幾多';
/** Ordinary words that merely CONTAIN a number character (一起 "together", 三明治 "sandwich", 万一 "in case"). */
const ZH_NON_NUMERIC = ['一共', '一起', '一下', '一些', '一般', '一样', '一樣', '一直', '一定', '一切', '一会', '一會', '万一', '萬一', '统一', '統一', '唯一', '三明治', '三角形', '三角', '百货', '百貨', '零食', '零钱', '零錢', '零花', '零件', '半夜', '半天', '半岛', '半島', '二手'];
const ZH_NON_NUMERIC_RE = new RegExp(ZH_NON_NUMERIC.map(escapeRe).join('|'), 'gu');

/** Latin foreign-locale words that are ordinary words in the utterance's own language (très, once, grand...). */
const FOREIGN_HOMOGRAPHS = new Set(['tres', 'once', 'grand', 'cuarto', 'media', 'mitad', 'demi', 'demie', 'moitie', 'cent', 'cents']);
const ARTICLE_EXTRA = ['one'];
/** Gate-only atoms: spoken forms the locale grammars do not rewrite; seeing one means "not provably one plain amount". */
const EXTRA_ATOMS: Readonly<Partial<Record<SupportedLocale, readonly string[]>>> = {
  hi: ['पचत्तर'],
  bn: ['কুড়ি', 'দু', 'দুই'],
};
/** Bengali numeral classifiers glued to a number word ("দুটো", "দশটা", "পঞ্চাশটা"). */
const BN_CLASSIFIERS = ['খানা', 'টা', 'টি', 'টো', 'টে', 'জন'];
const BN_CLASSIFIER_ENDINGS = ['', 'র', 'এর', 'কে', 'ই', 'ও'];

type AtomKind = 'atom' | 'art' | 'fsuf';
interface Tables {
  readonly atoms: Map<string, AtomKind>;
  readonly euro: Set<string>;
  readonly cent: Set<string>;
  /** Markers of the utterance's OWN locale (the vocabulary its downstream parser recognises); any other marker is foreign. */
  readonly ownEuro: ReadonlySet<string>;
  readonly ownCent: ReadonlySet<string>;
  /** Markers of the OTHER supported currencies (all locales, folded): always foreign. */
  readonly foreignEuro: ReadonlySet<string>;
  readonly foreignCent: ReadonlySet<string>;
  /** Han markers (multi-char, plus bare 欧/歐/分 handled structurally) of every currency; `foreign` unless own-locale home. */
  readonly han: ReadonlyArray<{ readonly w: string; readonly kind: 'E' | 'C'; readonly foreign: boolean }>;
  readonly home: HomeCurrency;
  /** Regex source: the home symbol/major English words that make a preceding "a" the number one ("a euro fifty"). */
  readonly aMarkRe: RegExp;
  readonly likeRes: readonly RegExp[];
  readonly connectors: readonly string[];
  readonly cueRe: RegExp;
}
const tableCache = new Map<string, Tables>();
/** A marker WORD (not a symbol, not a multi-word compound: compounds are collapsed to their last word before tokenizing). */
const isMarkerWord = (w: string): boolean => !isSymbolWord(w) && !/\s/u.test(w);

export function tablesFor(view: SupportedLocale, own: SupportedLocale, home: HomeCurrency = DEFAULT_HOME_CURRENCY): Tables {
  const key = `${view}|${own}|${home}`;
  let t = tableCache.get(key);
  if (t !== undefined) return t;
  const atoms = new Map<string, AtomKind>();
  const euro = new Set<string>();
  const cent = new Set<string>();
  const fold = (w: string): string => noNukta(foldView(w, view));
  const add = (src: SupportedLocale, w: string, kind: AtomKind = 'atom'): void => {
    if (/\p{Script=Han}/u.test(w)) return; // Han is scanned per character
    const f = fold(w);
    if (f === '') return;
    const latin = /^[\p{Script=Latin}]+$/u.test(normalizeText(w, 'es'));
    if (latin && src !== own && FOREIGN_HOMOGRAPHS.has(normalizeText(w, 'es'))) return;
    const prev = atoms.get(f);
    if (prev === undefined || kind === 'art' || kind === 'fsuf') atoms.set(f, kind);
  };
  for (const w of EN_WORDS) add('en', w);
  for (const w of MAGNITUDE_WORDS.en) add('en', w);
  for (const w of ZERO_DECIMAL_WORDS.en) add('en', w);
  for (const w of ARTICLE_EXTRA) add('en', w, 'art');
  for (const [src, ws] of Object.entries(EXTRA_ATOMS)) for (const w of ws ?? []) add(src as SupportedLocale, w);
  const connectors = new Set<string>(['and']);
  for (const S of NON_EN) {
    const lex = spelledLexicon(S);
    for (const w of Object.keys(lex.numbers)) add(S, w);
    for (const w of MAGNITUDE_WORDS[S]) add(S, w);
    for (const w of ZERO_DECIMAL_WORDS[S]) add(S, w);
    for (const w of [...Object.keys(lex.fracPrefix), ...Object.keys(lex.wholeFrac)]) add(S, w);
    for (const w of Object.keys(lex.fracSuffix)) add(S, w, 'fsuf');
    for (const w of lex.articles) add(S, w, 'art');
    if (S === 'fr') for (const w of FR_NUMBER_WORDS) add(S, w, w === 'un' || w === 'une' ? 'art' : 'atom');
    const v = amountVocabulary(S, home);
    for (const w of v.euro) if (isMarkerWord(w)) euro.add(fold(w));
    for (const w of v.cent) if (isMarkerWord(w)) cent.add(fold(w));
    for (const w of v.connectors) connectors.add(fold(w));
  }
  for (const w of englishVocabulary(home).euro) if (isMarkerWord(w)) euro.add(fold(w));
  for (const w of englishVocabulary(home).cent) if (isMarkerWord(w)) cent.add(fold(w));
  for (const e of Array.from(euro)) if (/\p{Script=Han}/u.test(e)) euro.delete(e);
  for (const e of Array.from(cent)) if (/\p{Script=Han}/u.test(e)) cent.delete(e);
  // Markers of the OTHER currencies (any locale) are foreign wherever they appear; the home words win a clash ("cents" in EUR/USD).
  const foreignEuro = new Set<string>();
  const foreignCent = new Set<string>();
  const han: Array<{ w: string; kind: 'E' | 'C'; foreign: boolean }> = [];
  for (const c of HOME_CURRENCIES) {
    for (const L of ALL) {
      const lists = [
        ['E', [...UNIVERSAL_MARKERS[c].major, ...LOCALE_MARKERS[c][L].major]],
        ['C', [...UNIVERSAL_MARKERS[c].minor, ...LOCALE_MARKERS[c][L].minor]],
      ] as const;
      for (const [kind, words] of lists) {
        for (const w of words) {
          if (!isMarkerWord(w)) continue;
          if (/\p{Script=Han}/u.test(w)) {
            const isForeign = !(c === home && own === 'zh' && L === 'zh');
            const i = han.findIndex((x) => x.w === w && x.kind === kind);
            if (i < 0) han.push({ w, kind, foreign: isForeign });
            else if (!isForeign) han[i] = { w, kind, foreign: false };
            continue;
          }
          const f = fold(normalizeText(w, L)); // the same per-locale normalisation as `amountVocabulary` (es/fr accents are dropped)
          if (c !== home) (kind === 'E' ? foreignEuro : foreignCent).add(f);
        }
      }
    }
  }
  for (const w of euro) foreignEuro.delete(w);
  for (const w of cent) foreignCent.delete(w);
  for (const w of cent) foreignEuro.delete(w);
  for (const w of euro) foreignCent.delete(w);
  han.sort((a, b) => b.w.length - a.w.length);
  // Markers win over number words (fr "cent(s)" is a marker word here; "deux cents euros" fails on shape).
  for (const m of [...euro, ...cent, ...foreignEuro, ...foreignCent]) atoms.delete(m);
  // Pattern-based "number-like" families (hundreds, millions...) of the own locale and of every non-Latin script.
  const likeRes: RegExp[] = [];
  for (const S of ['es', 'fr', 'hi', 'bn', 'ar'] as const) {
    if (S === own || S === 'hi' || S === 'bn' || S === 'ar') likeRes.push(NUMBER_LIKE[S]);
  }
  const ownEuro = new Set<string>();
  const ownCent = new Set<string>();
  if (own === 'en') {
    for (const w of englishVocabulary(home).euro) ownEuro.add(fold(w));
    for (const w of englishVocabulary(home).cent) ownCent.add(fold(w));
  } else {
    const ov = amountVocabulary(own as NonEnglishLocale, home);
    for (const w of ov.euro) ownEuro.add(fold(w));
    for (const w of ov.cent) ownCent.add(fold(w));
  }
  const aWords = englishVocabulary(home).euro.filter((w) => /^[a-z]+$/u.test(w)).sort((a, b) => b.length - a.length);
  const symEsc = HOME_SYMBOL[home] === '$' ? '\\$' : HOME_SYMBOL[home];
  const aMarkRe = new RegExp(`^\\s*(?:${symEsc}|(?:${aWords.join('|')})(?![\\p{L}\\p{M}]))`, 'u');
  t = { atoms, euro, cent, ownEuro, ownCent, foreignEuro, foreignCent, han, home, aMarkRe, likeRes, connectors: Array.from(connectors), cueRe: cueRegex(view) };
  tableCache.set(key, t);
  return t;
}

// ------------------------------------------------------------------ tokenizing

type SigKind = 'atom' | 'art' | 'fsuf' | 'dec' | 'E' | 'C';
interface Sig {
  readonly k: SigKind;
  readonly s: number;
  readonly e: number;
  readonly w: string;
  readonly dig: boolean;
  readonly han: boolean;
  /** digits only: a magnitude suffix ("5k", "5 m") follows, i.e. an unparsed number-like token. */
  readonly suffix: boolean;
  /** E/C only: a marker word that is not in the utterance's own-locale vocabulary. */
  readonly foreign?: boolean;
}

const TOKEN_RE = new RegExp(
  `(?<dig>\\d+(?:[.,${DEC}${GRP}]\\d+)*)|(?<han>\\p{Script=Han})|(?<sym>[€$£])|(?<word>(?:(?!\\p{Script=Han})[\\p{L}\\p{M}])+(?:'(?:(?!\\p{Script=Han})[\\p{L}\\p{M}])+)?)`,
  'gu',
);
const SUFFIX_RE = new RegExp(`^\\s*(?:${MAGNITUDE_SUFFIXES.join('|')})(?![\\p{L}\\p{M}])`, 'u');
const AR_PREFIXES = ['وال', 'بال', 'فال', 'كال', 'لل', 'ال', 'و', 'ف', 'ب', 'ك', 'ل'];

/** Splits a letter run at script boundaries ("eurosو" -> "euros", "و"); marks stay with the preceding letter. */
function splitScripts(w: string): string[] {
  const scriptOf = (ch: string): string =>
    /\p{Script=Latin}/u.test(ch) ? 'L' : /\p{Script=Arabic}/u.test(ch) ? 'A' : /\p{Script=Devanagari}/u.test(ch) ? 'D' : /\p{Script=Bengali}/u.test(ch) ? 'B' : 'O';
  const out: string[] = [];
  let cur = '';
  let curScript = '';
  for (const ch of w) {
    if (/\p{M}/u.test(ch) && cur !== '') {
      cur += ch;
      continue;
    }
    const sc = scriptOf(ch);
    if (cur !== '' && sc !== curScript) {
      out.push(cur);
      cur = '';
    }
    cur += ch;
    curScript = sc;
  }
  if (cur !== '') out.push(cur);
  return out;
}

export function tokenize(text: string, tb: Tables): Sig[] {
  const sigs: Sig[] = [];
  const known = (w: string): boolean => tb.atoms.has(w) || tb.euro.has(w) || tb.cent.has(w) || tb.foreignEuro.has(w) || tb.foreignCent.has(w) || tb.likeRes.some((r) => r.test(w));
  const classify = (w: string, s: number, e: number): void => {
    const kind = tb.atoms.get(w);
    if (tb.euro.has(w)) sigs.push({ k: 'E', s, e, w, dig: false, han: false, suffix: false, foreign: !tb.ownEuro.has(w) });
    else if (tb.cent.has(w) || (/^سنت/u.test(w) && w.length <= 6 && !tb.foreignCent.has(w))) sigs.push({ k: 'C', s, e, w, dig: false, han: false, suffix: false, foreign: !tb.ownCent.has(w) });
    else if (tb.foreignEuro.has(w)) sigs.push({ k: 'E', s, e, w, dig: false, han: false, suffix: false, foreign: true });
    else if (tb.foreignCent.has(w)) sigs.push({ k: 'C', s, e, w, dig: false, han: false, suffix: false, foreign: true });
    else if (kind !== undefined) sigs.push({ k: kind, s, e, w, dig: false, han: false, suffix: false });
    else if (tb.likeRes.some((r) => r.test(w))) sigs.push({ k: 'atom', s, e, w, dig: false, han: false, suffix: false });
  };
  const word = (w0: string, s: number, e: number, src: string): void => {
    const w = noNukta(w0);
    if (w === 'a' && tb.aMarkRe.test(src.slice(e))) {
      sigs.push({ k: 'art', s, e, w, dig: false, han: false, suffix: false }); // "a euro fifty"
      return;
    }
    if (known(w)) {
      classify(w, s, e);
      return;
    }
    // Bengali numeral classifier glued to a number word ("দুটো", "দশটা"): the stem is the atom.
    // Case/emphatic endings glued on the classifier ("একটার", "দুটোর", "দশজনকে", "দুটোই") are part of the classifier.
    for (const c of BN_CLASSIFIERS) {
      for (const ending of BN_CLASSIFIER_ENDINGS) {
        const tail = c + ending;
        if (w.endsWith(tail) && w.length > tail.length && known(w.slice(0, w.length - tail.length))) {
          classify(w.slice(0, w.length - tail.length), s, e - tail.length);
          return;
        }
      }
    }
    // Arabic proclitics (and, with, the, to...): split off and retry; a bare "و" is "and" glue.
    for (const p of AR_PREFIXES) {
      if (!w.startsWith(p) || w.length === p.length) continue;
      const rest = w.slice(p.length);
      if (known(rest)) {
        classify(rest, s + p.length, e);
        return;
      }
      const rest2 = AR_PREFIXES.find((q) => rest.startsWith(q) && rest.length > q.length && known(rest.slice(q.length)));
      if (rest2 !== undefined) {
        classify(rest.slice(rest2.length), s + p.length + rest2.length, e);
        return;
      }
    }
    // Arabic enclitic / glued remainder ("خمسةو20"): a known number/marker word at the START with <= 3 stray letters.
    // Also after ONE proclitic ("وخمسةو") and with 2-letter heads when the tail starts with "و" ("ستو").
    if (/^\p{Script=Arabic}+$/u.test(w)) {
      for (const p of ['', ...AR_PREFIXES]) {
        if (!w.startsWith(p) || w.length <= p.length) continue;
        const body = w.slice(p.length);
        for (let len = body.length - 1; len >= 2 && body.length - len <= 3; len -= 1) {
          if (len < 3 && body[len] !== 'و') continue;
          const head = body.slice(0, len);
          if (known(head)) {
            classify(head, s + p.length, s + p.length + len);
            return;
          }
        }
      }
    }
  };
  TOKEN_RE.lastIndex = 0;
  for (let m = TOKEN_RE.exec(text); m !== null; m = TOKEN_RE.exec(text)) {
    const s = m.index;
    const e = s + m[0].length;
    const g = m.groups!;
    if (g['dig'] !== undefined) {
      sigs.push({ k: 'atom', s, e, w: m[0], dig: true, han: false, suffix: SUFFIX_RE.test(text.slice(e)) });
    } else if (g['sym'] !== undefined) {
      // The home symbol is an own marker; another currency's symbol, or a "$" glued to letters other than "us" ("C$50"), is foreign.
      const sym = m[0];
      const run = sym === '$' ? (/([\p{L}\p{M}]*)$/u.exec(text.slice(0, s))?.[1] ?? '') : '';
      const foreign = sym !== HOME_SYMBOL[tb.home] || (run !== '' && run !== 'us');
      sigs.push({ k: 'E', s, e, w: sym, dig: false, han: false, suffix: false, ...(foreign ? { foreign: true } : {}) });
    } else if (g['han'] !== undefined) {
      const hm = tb.han.find((x) => x.w.length >= 2 && text.startsWith(x.w, s));
      if (hm !== undefined) {
        sigs.push({ k: hm.kind, s, e: s + hm.w.length, w: hm.w, dig: false, han: true, suffix: false, foreign: hm.foreign });
        TOKEN_RE.lastIndex = s + hm.w.length;
      } else if ((m[0] === '欧' || m[0] === '歐') && !/\p{Script=Han}/u.test(Array.from(text.slice(0, s)).pop() ?? '') && !/^\p{Script=Han}/u.test(text.slice(e))) {
        const b = tb.han.find((x) => x.w === m[0] && x.kind === 'E');
        sigs.push({ k: 'E', s, e, w: m[0], dig: false, han: true, suffix: false, foreign: b === undefined ? true : b.foreign });
      } else if (m[0] === '分' && !/^\p{Script=Han}/u.test(text.slice(e))) {
        const b = tb.han.find((x) => x.w === m[0] && x.kind === 'C');
        sigs.push({ k: 'C', s, e, w: m[0], dig: false, han: true, suffix: false, foreign: b === undefined ? true : b.foreign });
      } else if (ZH_ATOMS.includes(m[0])) {
        sigs.push({ k: m[0] === '一' ? 'art' : 'atom', s, e, w: m[0], dig: false, han: true, suffix: false });
      } else if (m[0] === '点' || m[0] === '點') {
        sigs.push({ k: 'dec', s, e, w: m[0], dig: false, han: true, suffix: false });
      }
    } else {
      let off = s;
      for (const part of splitScripts(m[0])) {
        word(part, off, off + part.length, text);
        off += part.length;
      }
    }
  }
  // 点/點 only glue two numerals ("三点五", "零点50"); elsewhere it is an ordinary word (点餐, 一点东西).
  return sigs.filter((x, i) => {
    if (x.k !== 'dec') return true;
    const a = sigs[i - 1];
    const b = sigs[i + 1];
    return a !== undefined && b !== undefined && a.e === x.s && b.s === x.e && (a.k === 'atom' || a.k === 'art') && (b.k === 'atom' || b.k === 'art');
  });
}

// ------------------------------------------------------------------ number grammar

/** English grammar (same closed shape as `checkout/parse.ts`: 0..999 and "<0..999> thousand [and] <0..999>"). */
function enComplete(words: readonly string[]): boolean {
  const t = words;
  const under1000 = (start: number): number => {
    let i = start;
    let consumed = false;
    const first = t[i];
    if (first !== undefined && first in EN_UNITS && t[i + 1] === 'hundred') {
      i += 2;
      consumed = true;
    } else if (first === 'hundred') {
      i += 1;
      consumed = true;
    }
    if (consumed && t[i] === 'and') {
      const a = t[i + 1];
      if (a !== undefined && (a in EN_UNITS || a in EN_TEENS || a in EN_TENS)) i += 1;
    }
    const w = t[i];
    if (w !== undefined && w in EN_TENS) {
      i += 1;
      const u = t[i];
      if (u !== undefined && u in EN_UNITS) i += 1;
      return i;
    }
    if (w !== undefined && (w in EN_TEENS || w in EN_UNITS)) return i + 1;
    return consumed ? i : -1;
  };
  const head = under1000(0);
  if (head < 0) return false;
  let i = head;
  if (t[head] === 'thousand') {
    i = head + 1;
    const j = t[i] === 'and' ? i + 1 : i;
    const tail = under1000(j);
    if (tail >= 0) i = tail;
  }
  return i === t.length;
}

const specCache = new Map<string, SpelledSpec>();
function specFor(loc: NonEnglishLocale, home: HomeCurrency): SpelledSpec {
  const key = `${loc}|${home}`;
  let s = specCache.get(key);
  if (s === undefined) {
    const v = amountVocabulary(loc, home);
    s = { locale: loc, euro: v.euro, cent: v.cent, connectors: v.connectors, lex: spelledLexicon(loc) };
    specCache.set(key, s);
  }
  return s;
}
const rewrittenRe = (home: HomeCurrency): RegExp => new RegExp(`^\\d+(?:\\uE000\\d\\d)? ${HOME_WORD[home]}$`, 'u');

/**
 * True when `frag` (spelled number words only) is ONE complete number of the utterance's OWN locale grammar. Foreign-locale
 * number words stay atoms (tablesFor) but are never complete here, so "vingt euros fifty" (en) fails closed.
 */
function spelledComplete(frag: string, own: SupportedLocale, home: HomeCurrency): boolean {
  const f = frag.trim();
  if (f === '') return false;
  if (own === 'zh') return /^\p{Script=Han}+$/u.test(f) && zhValue(f) !== null;
  if (/\p{Script=Han}/u.test(f)) return false;
  if (own === 'en') {
    if (f === 'a') return true; // "a euro fifty": the tokenizer only emits a lone "a" directly before a euro word
    const words = f.split(/[^\p{L}\p{M}']+/u).filter((w) => w !== '');
    return words.every((w) => EN_WORDS.includes(w) || w === 'and') && enComplete(words);
  }
  const S = own as NonEnglishLocale;
  const r = rewriteSpelledAmount(`${normalizeText(f, S)} ${HOME_WORD[home]}`, specFor(S, home));
  return r !== null && rewrittenRe(home).test(r);
}

function digitComplete(tok: string, own: SupportedLocale): boolean {
  if (/^\d+$/.test(tok)) return tok.length <= 9;
  if (own === 'en' && tok.includes(',')) {
    return /^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(tok) && parseNumberToken(tok.replace(/,/g, ''), own) !== null;
  }
  if (parseNumberToken(tok, own) !== null) return true;
  return /^\d{1,9}[.,]\d$/.test(tok); // "3.5": one fraction digit = tens of cents (the locale parsers still decide)
}

// ------------------------------------------------------------------ clause evaluation

const JOIN_GAP = /^(?:\s*|-|\s+(?:and|y|et)\s+|\s*و\s*)$/u; // dashes other than a tight ASCII hyphen are rejected in prepare()
const SPACE_ONLY = /^\s*$/u;

interface Item {
  readonly t: 'R' | 'E' | 'C' | 'F';
  readonly s: number;
  readonly e: number;
  readonly w: string;
  /** R only */
  readonly kind?: 'dig' | 'spell';
}

type ClauseResult = { readonly ok: boolean; readonly why: string; readonly n: number };
const bad = (why: string, n = 0): ClauseResult => ({ ok: false, why, n });

/** Indefinite articles that may be dropped (round 7). en "one", zh 一 and every non-article number word are NEVER here. */
const DROPPABLE_ARTICLES: Readonly<Partial<Record<SupportedLocale, ReadonlySet<string>>>> = {
  fr: new Set(['un', 'une']),
  es: new Set(['un', 'una']),
  hi: new Set(['एक']),
  bn: new Set(['এক']),
};
/** Connector / range / comparison words that can never be "the noun after an article" nor "the word before it". */
const ARTICLE_BLOCK = new Set([
  'a', 'à', 'o', 'ou', 'or', 'u', 'y', 'e', 'et', 'and', 'to', 'hasta', 'bis', 'jusque', 'jusqua', 'jusqu', 'entre', 'between', 'from', 'avec', 'con', 'with',
  'plus', 'mas', 'moins', 'menos', 'minus', 'pero', 'mais', 'but',
  'या', 'वा', 'से', 'तक', 'और', 'বা', 'অথবা', 'থেকে', 'পর্যন্ত', 'এবং', 'أو', 'او', 'الى', 'إلى', 'و',
]);
/** Prepositions: fine BEFORE an article ("pour un sandwich") but never the word right AFTER one ("un pour 20"). */
const ARTICLE_PREP = new Set([
  'de', 'du', 'des', 'pour', 'por', 'para', 'for', 'con', 'avec', 'with', 'sur', 'en', 'in', 'at', 'on',
  'का', 'की', 'के', 'को', 'में', 'पर', 'से', 'प्रति', 'लिए',
  'এর', 'র', 'কে', 'জন্য', 'করে', 'দরে', 'তে', 'এ', 'থেকে', 'প্রতি',
  // pricing verbs / nouns: "un cuesta 5" = "one costs 5" (per-unit price)
  'cuesta', 'vale', 'coute', 'coûte', 'दाम', 'দাম',
]);

/**
 * Fail-closed ARTICLE rule (round 7). A lone un/une/una/uno/एक/এক (also "একটা") is dropped from the numeric atoms ONLY when
 * it is directly followed (whitespace only) by an ordinary letter word that is not a number/magnitude/marker/connector/cue word,
 * and directly preceded by nothing, or by whitespace after an ordinary letter word (never a digit, number word, punctuation,
 * connector). Everything else (end of clause, "un, 20", "un 20", "un à 20", en "one", zh 一) stays a numeric atom.
 */
function dropArticles(text: string, sigs: Sig[], tb: Tables, own: SupportedLocale): Sig[] {
  const droppable = DROPPABLE_ARTICLES[own];
  if (droppable === undefined) return sigs;
  const cue = tb.cueRe;
  const wordRe = /^([\p{L}\p{M}]+)/u;
  const isArticleAt = (x: Sig, i: number): boolean => {
    if (x.k !== 'art' || x.dig || x.han || !droppable.has(x.w)) return false;
    // next token
    // "একটা" / "একটি": the classifier glued to এক is part of the article
    const cls = x.w === 'এক' ? (/^(?:টা|টি)(?![\p{L}\p{M}])/u.exec(text.slice(x.e))?.[0] ?? '') : '';
    const xe = x.e + cls.length;
    const after = text.slice(xe);
    const gapM = /^\s+/u.exec(after);
    if (gapM === null) return false;
    const nStart = xe + gapM[0].length;
    const nm = wordRe.exec(text.slice(nStart));
    if (nm === null) return false;
    const nw = nm[1]!;
    const nEnd = nStart + nw.length;
    if (/\p{Script=Han}/u.test(nw) || ARTICLE_BLOCK.has(nw) || ARTICLE_PREP.has(nw) || tb.atoms.has(nw) || tb.euro.has(nw) || tb.cent.has(nw) || tb.connectors.includes(nw)) return false;
    if (tb.likeRes.some((r) => r.test(nw)) || cue.test(nw)) return false;
    if (/^\p{Script=Latin}+$/u.test(nw) && nw.length < 2) return false;
    if (sigs.some((y) => y !== x && y.s >= nStart && y.s < nEnd)) return false;
    // the word after must not start an unmodelled glued token either ("un cent..." handled above)
    // previous token
    const before = text.slice(0, x.s);
    if (before.trim() !== '') {
      const pm = /([\p{L}\p{M}]+)\s+$/u.exec(before);
      if (pm === null) return false;
      const pw = pm[1]!;
      if (ARTICLE_BLOCK.has(pw) || tb.connectors.includes(pw) || cue.test(pw)) return false;
      const pEnd = x.s - (before.length - before.trimEnd().length);
      const pStart = pEnd - pw.length;
      const prevSig = sigs.slice(0, i).reverse().find((y) => y.e > pStart && y.s < pEnd);
      if (prevSig !== undefined) return false; // ANY numeric/marker signal right before the article (incl. euro/cent words)
      if (/\p{Script=Han}/u.test(pw)) return false;
    }
    return true;
  };
  return sigs.filter((x, i) => !isArticleAt(x, i));
}

function evalClause(text: string, own: SupportedLocale, tb: Tables, connectorRe: RegExp): ClauseResult {
  const raw = tokenize(text, tb);
  if (raw.some((x) => x.foreign === true)) return bad('foreign-marker');
  const sigs = dropArticles(text, raw, tb, own);
  const gapOf = (a: { e: number }, b: { s: number }): string => text.slice(a.e, b.s);
  // ---- group number atoms into runs
  const items: Item[] = [];
  interface Run { atoms: Sig[] }
  const runs: Array<{ run: Run | null; sig: Sig }> = [];
  let cur: Run | null = null;
  const flush = (): void => {
    if (cur !== null) runs.push({ run: cur, sig: cur.atoms[0]! });
    cur = null;
  };
  for (let i = 0; i < sigs.length; i += 1) {
    const x = sigs[i]!;
    const isNum = x.k === 'atom' || x.k === 'art' || x.k === 'dec';
    if (!isNum) {
      flush();
      runs.push({ run: null, sig: x });
      continue;
    }
    if (cur !== null) {
      const last: Sig = cur.atoms[cur.atoms.length - 1]!;
      if (JOIN_GAP.test(gapOf(last, x))) {
        cur.atoms.push(x);
        continue;
      }
      flush();
    }
    cur = { atoms: [x] };
  }
  flush();
  // ---- classify runs
  for (let i = 0; i < runs.length; i += 1) {
    const { run, sig } = runs[i]!;
    if (run === null) {
      items.push({ t: sig.k === 'E' ? 'E' : sig.k === 'C' ? 'C' : 'F', s: sig.s, e: sig.e, w: sig.w });
      continue;
    }
    const first = run.atoms[0]!;
    const last = run.atoms[run.atoms.length - 1]!;
    // a lone article-like word (one/un/uno/一/एक) is NEVER dropped: it is a numeric atom ("one coffee 5 euros" clarifies)
    const hasDig = run.atoms.some((a) => a.dig);
    if (hasDig) {
      if (run.atoms.length !== 1 || first.suffix || !digitComplete(first.w, own)) return bad('unparsed-digits');
      items.push({ t: 'R', s: first.s, e: first.e, w: first.w, kind: 'dig' });
      continue;
    }
    if (run.atoms.some((a) => a.k === 'dec')) return bad('decimal-word');
    const frag = text.slice(first.s, last.e);
    if (!spelledComplete(frag, own, tb.home)) return bad('unparsed-number-words');
    items.push({ t: 'R', s: first.s, e: last.e, w: frag, kind: 'spell' });
  }
  // ---- Arabic suffix fractions "<n> euro و(نصف|ربع)" / "<n> و(نصف|ربع) euro" belong to the number
  const kept: Item[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i]!;
    if (it.t !== 'F') {
      kept.push(it);
      continue;
    }
    const p = kept[kept.length - 1];
    const pp = kept[kept.length - 2];
    const n = items[i + 1];
    const arOk = own === 'ar';
    const viaEuroBefore = arOk && p?.t === 'E' && pp?.t === 'R' && pp.kind === 'spell' && SPACE_ONLY.test(text.slice(pp.e, p.s)) && /^\s*و?\s*$/u.test(text.slice(p.e, it.s));
    const viaEuroAfter = arOk && p?.t === 'R' && p.kind === 'spell' && n?.t === 'E' && /^\s*و\s*$/u.test(text.slice(p.e, it.s)) && SPACE_ONLY.test(text.slice(it.e, n.s));
    if (!viaEuroBefore && !viaEuroAfter) return bad('fraction-word');
    // the fraction word is part of the number/marker it follows: extend that item over it
    kept[kept.length - 1] = { ...p!, e: it.e };
  }
  const seq = kept;
  const nR = seq.filter((x) => x.t === 'R').length;
  const gap = (a: Item, b: Item): string => text.slice(a.e, b.s);
  const t = seq.map((x) => x.t).join('');
  const ok: ClauseResult = { ok: true, why: '', n: nR };
  switch (t) {
    case '':
    case 'R':
    case 'E':
    case 'C':
    case 'EC':
      return ok; // no number / no marker: the locale parser reports MISSING_AMOUNT
    case 'RE':
    case 'RC':
      return SPACE_ONLY.test(gap(seq[0]!, seq[1]!)) ? ok : bad('marker-placement', nR);
    case 'ER': {
      const [e, r] = seq as [Item, Item];
      // PREFIX markers: the home symbol, the home ISO code, or (zh) a home Han marker that OPENS the utterance.
      const prefixWord = isSymbolWord(e.w) || e.w === HOME_CODE[tb.home] || (/^\p{Script=Han}+$/u.test(e.w) && text.slice(0, e.s).trim() === '');
      return prefixWord && SPACE_ONLY.test(gap(e, r)) ? ok : bad('postfix-marker-before-number', nR);
    }
    case 'RER':
    case 'RERC': {
      const [r1, e, r2, c] = seq as [Item, Item, Item, Item | undefined];
      if (r1.kind !== r2.kind) return bad('mixed-digit-word-pair', nR);
      // "eur" is never a pair-middle; "€" only TIGHT on both sides ("18€50"), never "2 €50" / "2€ 50" / "2 € 50".
      if (e.w === HOME_CODE[tb.home]) return bad('eur-pair-middle', nR);
      if (isSymbolWord(e.w) && (gap(r1, e) !== '' || gap(e, r2) !== '')) return bad('euro-sign-pair-spacing', nR);
      if (!SPACE_ONLY.test(gap(r1, e))) return bad('marker-placement', nR);
      const g = gap(e, r2);
      // A comma before an EXPLICIT cent word ("5 euros, 20 cents") is still one marked pair; never before a bare number.
      const commaOk = c !== undefined && /^\s*,\s*$/u.test(g);
      if (!SPACE_ONLY.test(g) && !connectorRe.test(g) && !commaOk) return bad('pair-glue', nR);
      if (c !== undefined && !SPACE_ONLY.test(gap(r2, c))) return bad('marker-placement', nR);
      return ok;
    }
    default:
      return bad('several-expressions', nR);
  }
}

// ------------------------------------------------------------------ entry points

// ------------------------------------------------------------------ closed-world CHARACTER WHITELIST (round 8)

const LATIN_FR_ES = 'àâäçéèêëîïôöûùüÿñáíóúœæÀÂÄÇÉÈÊËÎÏÔÖÛÙÜŸÑÁÍÓÚŒÆ';
/** Single code points (besides the ranges below) the utterance may contain. NBSP/NNBSP behave exactly like a space (NFKC). */
const ALLOWED_SINGLES = new Set<string>([
  ...". ,'?!¿¡-:\t\n\r\u00a0\u202f€$£",
  ...LATIN_FR_ES,
  '\u060c', '\u066b', '\u066c', // Arabic comma and decimal/grouping separators (prepare maps them to DEC/GRP)
  ...'，。、；：？！', // CJK clause punctuation (prepare turns it into a clause separator)
  '\uff0e', // fullwidth "." (NFKC -> "."; zh decimals "５．５０" are modelled by the zh parser)
  '\u2019', // typographic apostrophe (iOS/Android dictation: "l’addition"); prepare folds it to ASCII '
]);
/** Letters / marks only inside the Indic blocks (digits, fractions and symbols of the blocks are excluded). */
const INDIC_OK = /[\p{L}\p{M}\u0964\u0965]/u;
export function isWhitelistedChar(ch: string): boolean {
  return allowedChar(ch);
}
function allowedChar(ch: string): boolean {
  if (/^[A-Za-z0-9]$/.test(ch)) return true;
  if (ALLOWED_SINGLES.has(ch)) return true;
  const cp = ch.codePointAt(0)!;
  if (cp >= 0x4e00 && cp <= 0x9fff) return true; // CJK Unified Ideographs
  if (cp >= 0xff10 && cp <= 0xff19) return true; // fullwidth digits (NFKC -> ASCII)
  if ((cp >= 0x660 && cp <= 0x669) || (cp >= 0x6f0 && cp <= 0x6f9) || (cp >= 0x966 && cp <= 0x96f) || (cp >= 0x9e6 && cp <= 0x9ef)) return true; // native digits, mapped by normalizeDigits
  if (cp >= 0x621 && cp <= 0x652) return cp !== 0x640; // Arabic letters + harakat (no tatweel)
  if ((cp >= 0x900 && cp <= 0x97f) || (cp >= 0x980 && cp <= 0x9ff)) return INDIC_OK.test(ch);
  return false;
}

const scriptOf = (ch: string): string =>
  /\p{Script=Han}/u.test(ch) ? 'Han'
    : /\p{Script=Latin}/u.test(ch) ? 'Latin'
      : /\p{Script=Arabic}/u.test(ch) ? 'Arabic'
        : /\p{Script=Devanagari}/u.test(ch) ? 'Devanagari'
          : /\p{Script=Bengali}/u.test(ch) ? 'Bengali'
            : 'Other';
const LATIN_WITH_AR_PROCLITIC = /^(?:[\u0648\u0628][\p{Script=Latin}\p{M}]+|[\p{Script=Latin}\p{M}]+[\u0648\u0628])$/u;

const MARK_SCRIPTS: ReadonlyArray<readonly [string, RegExp]> = [
  ['Latin', /\p{Script_Extensions=Latin}/u],
  ['Arabic', /\p{Script_Extensions=Arabic}/u],
  ['Devanagari', /\p{Script_Extensions=Devanagari}/u],
  ['Bengali', /\p{Script_Extensions=Bengali}/u],
  ['Han', /\p{Script_Extensions=Han}/u],
];
/** A combining mark is compatible with its base letter only when the mark's Script_Extensions include the base's script. */
function markFitsBase(mark: string, baseScript: string): boolean {
  const e = MARK_SCRIPTS.find(([n]) => n === baseScript);
  return e !== undefined && e[1].test(mark);
}

/**
 * Whitelist + per-whitespace-token script purity over letters AND combining marks (only a pure Latin run with ONE
 * leading/trailing Arabic و/ب is mixed-script ok). Every mark needs a base letter directly before it (or before its
 * mark chain) whose script is in the mark's Script_Extensions (Arabic harakat -> Arabic; Devanagari matras -> Devanagari).
 */
function rawIsClosedWorld(raw: string): boolean {
  let prev = '';
  for (const ch of raw) {
    if (!allowedChar(ch)) return false;
    if (/\p{M}/u.test(ch) && /\p{Nd}/u.test(prev)) return false; // combining mark right after a digit
    prev = ch;
  }
  for (const tok of raw.split(/[\s\u00a0\u202f]+/u)) {
    let base: string | null = null; // script of the last base letter when only marks followed it
    const scripts = new Set<string>();
    for (const ch of tok) {
      if (/\p{M}/u.test(ch)) {
        if (base === null || !markFitsBase(ch, base)) return false;
      } else if (/\p{L}/u.test(ch)) {
        base = scriptOf(ch);
        scripts.add(base);
      } else base = null;
    }
    if (scripts.has('Other')) return false;
    if (scripts.size > 1 && !(scripts.size === 2 && LATIN_WITH_AR_PROCLITIC.test(Array.from(tok).filter((ch) => /[\p{L}\p{M}]/u.test(ch)).join('')))) return false;
  }
  return true;
}

/** Operators / rates / ratios / multipliers the gate does not model (ASCII; the whitelist already rejects every other symbol). */
const OPERATOR_RE = /[%+*=\/~<>]|\d\s*:\s*\d/u;

/**
 * Closed-world preparation: REJECT (null) any raw code point outside the whitelist (before any normalisation), then NFKC,
 * lowercase, ASCII digits. The whitelist subsumes the old \p{Cf}/\p{Cc}/\p{Co}/\p{Me}/\p{No}/\p{Nl}/operator/dash/NFKC-to-digit lists.
 */
function prepare(raw: string): string | null {
  if (!rawIsClosedWorld(raw)) return null;
  if (OPERATOR_RE.test(raw) || MULTIPLIER_RE.test(raw.toLowerCase())) return null;
  // Fullwidth/ideographic CLAUSE punctuation would be NFKC-folded into an ASCII decimal comma ("5，20" -> "5,20"):
  // keep it a clause separator.
  const pre = raw
    .replace(/\u2019/gu, "'")
    .replace(/[\uFF0C\uFF1B\uFF1A\u3001\u3002]/gu, ' ; ')
    .replace(/(?<=\p{Nd})[\u00a0\u202f](?=\p{Nd}{3}(?!\p{Nd}))/gu, GRP);
  const nfkc = pre.normalize('NFKC');
  if (OPERATOR_RE.test(nfkc) || MULTIPLIER_RE.test(nfkc.toLowerCase())) return null;
  const base = nfkc.toLowerCase();
  const d = normalizeDigits(base);
  if (d.unsupported || d.systems.length > 1) return null;
  return d.text.replace(/\u066b/g, DEC).replace(/\u066c/g, GRP);
}

const cueCache = new Map<string, RegExp>();
function cueRegex(view: SupportedLocale): RegExp {
  let r = cueCache.get(view);
  if (r === undefined) {
    const alts = Array.from(new Set(ALL_SELF_CORRECTION_CUES.map((c) => foldView(c, view))))
      .sort((a, b) => b.length - a.length)
      .map((c) => {
        const body = escapeRe(c).replace(/ /g, '\\s+');
        return /\p{Script=Han}/u.test(c) ? body : `(?<![\\p{L}\\p{M}])${body}(?![\\p{L}\\p{M}])`;
      });
    r = new RegExp(alts.join('|'), 'u');
    cueCache.set(view, r);
  }
  return r;
}

/** Euro<->cents connectors of the utterance's OWN locale only ("and" in English, "et/avec" in French, "و" in Arabic...). */
function connectorRegex(own: SupportedLocale, view: SupportedLocale): RegExp {
  const words = own === 'en' ? ['and'] : amountVocabulary(own as NonEnglishLocale, DEFAULT_HOME_CURRENCY).connectors.map((w) => foldView(w, view));
  return new RegExp(`^\\s*(?:${words.map(escapeRe).join('|')})\\s*$`, 'u');
}

/**
 * The gate. `ok:false` means "not provably ONE plain amount": callers must answer AMBIGUOUS_AMOUNT / CLARIFY.
 * Zero numeric expressions and a single unmarked expression pass (the locale parsers report MISSING_AMOUNT).
 */
export function closedWorldAmountGate(raw: string, locale: SupportedLocale, homeCurrency: HomeCurrency = DEFAULT_HOME_CURRENCY): GateResult {
  const base = prepare(raw);
  if (base === null) return { ok: false, why: 'numerals', expressions: 0 };
  // Phrase-level foreign markers (non-US "$" prefix, country-qualified dollars/pounds, weight phrases): never the home currency.
  if (hasForeignPhrase(base)) return { ok: false, why: 'foreign-marker', expressions: 0 };
  let widest = 0;
  const views = Array.from(new Set<SupportedLocale>([locale, 'ar', 'es']));
  for (const view of views) {
    const fold = (t: string): string => foldView(t, view);
    const text0 = collapseCompoundMarkers(fold(base), homeCurrency, `gate-${view}`, fold).replace(ZH_NON_NUMERIC_RE, (m) => '\uFFFF'.repeat(m.length));
    const tb = tablesFor(view, locale, homeCurrency);
    const connectorRe = connectorRegex(locale, view);
    // ANY self-correction cue (own locale or cross-locale list) => never provably ONE amount: no clause splitting.
    if (cueRegex(view).test(text0)) return { ok: false, why: 'self-correction', expressions: widest };
    const r = evalClause(text0, locale, tb, connectorRe);
    widest = Math.max(widest, r.n);
    if (!r.ok) return { ok: false, why: r.why, expressions: widest };
  }
  return { ok: true, why: '', expressions: widest };
}

/** Numeric expressions in the widest clause (digit runs and spelled runs, markers excluded). */
export function countNumericExpressions(raw: string, locale: SupportedLocale, homeCurrency: HomeCurrency = DEFAULT_HOME_CURRENCY): number {
  return closedWorldAmountGate(raw, locale, homeCurrency).expressions;
}

export const ALL_GATE_LOCALES = ALL;
