import { describe, expect, it } from 'vitest';
import { SUPPORTED_LOCALES, type VerdictDecision } from '../src/contracts/index.ts';
import { KNOWN_CATEGORY_IDS } from '../src/checkout/categories.ts';
import { CLARIFY_REASONS } from '../src/checkout/parse.ts';
import { LOCALE_METADATA } from '../src/i18n/index.ts';
import {
  LENS_LINE_LIMIT_UNITS,
  LOCALE_CATEGORY_LABELS,
  LOCALE_CLARIFY_LINES,
  categoryLabel,
  clarifyLine,
  verdictShortLine,
} from '../src/i18n/checkout/index.ts';
import { MAX_LINE_DISPLAY_UNITS, measureDisplayUnits } from '../src/shell/index.ts';

const SCRIPT: Record<string, RegExp> = {
  en: /^[\p{Script=Latin}\p{P}\p{Z}€]+$/u,
  es: /^[\p{Script=Latin}\p{P}\p{Z}€]+$/u,
  fr: /^[\p{Script=Latin}\p{P}\p{Z}€’]+$/u,
  zh: /^[\p{Script=Han}\p{P}\p{Z}]+$/u,
  hi: /^[\p{Script=Devanagari}\p{P}\p{Z}\p{M}-]+$/u,
  bn: /^[\p{Script=Bengali}\p{P}\p{Z}\p{M}]+$/u,
  ar: /^[\p{Script=Arabic}\p{P}\p{Z}\p{M}]+$/u,
};
const FORMAT_OR_CONTROL = /[\p{Cc}\p{Cf}]/u;

describe('M6 localized lens strings', () => {
  it('lens limit matches the shell constant', () => {
    expect(LENS_LINE_LIMIT_UNITS).toBe(MAX_LINE_DISPLAY_UNITS);
  });

  it('every clarification line exists, fits one 36-unit lens line and is in the locale script', () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const reason of [...CLARIFY_REASONS, 'NON_HOME_CURRENCY'] as const) {
        const line = clarifyLine(locale, reason);
        expect(line, `${locale}/${reason}`).toBeTruthy();
        expect(measureDisplayUnits(line), `${locale}/${reason}: ${line}`).toBeLessThanOrEqual(MAX_LINE_DISPLAY_UNITS);
        expect(line).not.toMatch(FORMAT_OR_CONTROL);
        expect(line).not.toContain('\n');
        expect(line, `${locale}/${reason} script`).toMatch(SCRIPT[locale]!);
        expect(line).not.toMatch(/\d/); // amounts are rendered separately with exact-unit formatting
      }
      expect(Object.keys(LOCALE_CLARIFY_LINES[locale]).sort()).toEqual([...CLARIFY_REASONS, 'NON_HOME_CURRENCY'].sort());
    }
  });

  it('non-English lines are not English fallbacks', () => {
    for (const locale of SUPPORTED_LOCALES.filter((l) => l !== 'en')) {
      for (const reason of CLARIFY_REASONS) {
        expect(clarifyLine(locale, reason), `${locale}/${reason}`).not.toBe(clarifyLine('en', reason));
      }
    }
  });

  it('verdict short words are the registered locale labels and fit the lens', () => {
    const decisions: VerdictDecision[] = ['YES', 'NO', 'CLARIFY', 'REFRESH_REQUIRED'];
    for (const locale of SUPPORTED_LOCALES) {
      for (const d of decisions) {
        const v = verdictShortLine(locale, d);
        expect(v).toBe(LOCALE_METADATA[locale].verdictLabels[d]);
        expect(measureDisplayUnits(v)).toBeLessThanOrEqual(12);
      }
    }
  });

  it('category labels cover the fixed IDs plus other and fit the lens', () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const id of [...KNOWN_CATEGORY_IDS, 'other'] as const) {
        const label = LOCALE_CATEGORY_LABELS[locale][id];
        expect(label).toBeTruthy();
        expect(measureDisplayUnits(label), `${locale}/${id}`).toBeLessThanOrEqual(MAX_LINE_DISPLAY_UNITS);
        expect(label).not.toMatch(FORMAT_OR_CONTROL);
      }
      expect(categoryLabel(locale, 'user-defined-pets')).toBe(LOCALE_CATEGORY_LABELS[locale].other);
      expect(categoryLabel(locale, 'dining')).toBe(LOCALE_CATEGORY_LABELS[locale].dining);
    }
  });
});

describe('categoryLabel prototype safety', () => {
  it('treats Object.prototype names as unknown categories and returns strings', () => {
    for (const loc of SUPPORTED_LOCALES) {
      for (const id of ['toString', 'constructor', 'valueOf', '__proto__', 'hasOwnProperty']) {
        const label = categoryLabel(loc, id);
        expect(typeof label).toBe('string');
        expect(label).toBe(categoryLabel(loc, 'other'));
        expect(() => measureDisplayUnits(label)).not.toThrow();
      }
    }
  });
});
