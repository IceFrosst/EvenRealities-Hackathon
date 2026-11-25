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
