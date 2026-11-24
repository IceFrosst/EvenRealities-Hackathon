import type { SupportedLocale } from '../contracts/locale.ts';
import type { DataMode, VerdictDecision } from '../contracts/index.ts';

export interface M1SpikeScenario {
  readonly locale: SupportedLocale;
  readonly verdict: Extract<VerdictDecision, 'YES' | 'NO'>;
  readonly amountCents: number;
  readonly categoryLabel: string;
  readonly reasonLine: string;
  readonly dataMode: DataMode;
  readonly scriptAuditNote: string;
}

export const M1_SPIKE_AMOUNT_CENTS = 4250; // €42.50

export const M1_SEVEN_SCRIPT_SPIKE_FIXTURES: readonly M1SpikeScenario[] = [
  {
    locale: 'en',
    verdict: 'NO',
    amountCents: M1_SPIKE_AMOUNT_CENTS,
    categoryLabel: 'Dining',
    reasonLine: 'Laptop goal short €12.50 before payday',
    dataMode: 'SYNTHETIC_SESSION',
    scriptAuditNote: 'Latin baseline; fits 1-line header + 1-line reason at 576x288.',
  },
  {
    locale: 'zh',
    verdict: 'NO',
    amountCents: M1_SPIKE_AMOUNT_CENTS,
    categoryLabel: '餐饮',
    reasonLine: '发薪前笔记本目标差 €12.50',
    dataMode: 'SYNTHETIC_SESSION',
    scriptAuditNote: 'CJK fullwidth glyphs (~2x Latin width); simulator uses lighter CJK font since v0.2.0.',
  },
  {
    locale: 'hi',
    verdict: 'YES',
    amountCents: M1_SPIKE_AMOUNT_CENTS,
    categoryLabel: 'किराना',
    reasonLine: 'वेतन से पहले सुरक्षित सीमा में है',
    dataMode: 'SYNTHETIC_SESSION',
    scriptAuditNote: 'Devanagari combining matras; verify LVGL complex-shaping fallback on simulator/G2 in M6.',
  },
  {
    locale: 'es',
    verdict: 'YES',
    amountCents: M1_SPIKE_AMOUNT_CENTS,
    categoryLabel: 'Comida',
    reasonLine: 'Dentro del margen seguro antes de cobro',
    dataMode: 'SYNTHETIC_SESSION',
    scriptAuditNote: 'Latin extended diacritics (á, í, ñ); compact fit.',
  },
  {
    locale: 'ar',
    verdict: 'NO',
    amountCents: M1_SPIKE_AMOUNT_CENTS,
    categoryLabel: 'مطاعم',
    reasonLine: 'هدف الحاسوب ينقص \u2066€12.50\u2069 قبل الراتب',
    dataMode: 'SYNTHETIC_SESSION',
    scriptAuditNote: 'Arabic RTL with LRI/PDI isolates around € amounts; requires LVGL bidi/shaping check on G2.',
  },
  {
    locale: 'fr',
    verdict: 'NO',
    amountCents: M1_SPIKE_AMOUNT_CENTS,
    categoryLabel: 'Loisirs',
    reasonLine: 'Objectif PC court de €12.50 avant paie',
    dataMode: 'SYNTHETIC_SESSION',
    scriptAuditNote: 'Latin accented chars (é, è, à); fits cleanly.',
  },
  {
    locale: 'bn',
    verdict: 'YES',
    amountCents: M1_SPIKE_AMOUNT_CENTS,
    categoryLabel: 'বাজার',
    reasonLine: 'বেতনের আগে নিরাপদ সীমার মধ্যে',
    dataMode: 'SYNTHETIC_SESSION',
    scriptAuditNote: 'Bengali conjuncts/vowel signs; LVGL G2 firmware glyph coverage is an unverified M6 risk.',
  },
] as const;

export function getM1SpikeFixture(locale: SupportedLocale): M1SpikeScenario {
  const found = M1_SEVEN_SCRIPT_SPIKE_FIXTURES.find((item) => item.locale === locale);
  if (!found) {
    throw new Error(`Missing M1 spike fixture for locale: ${locale}`);
  }
  return found;
}
