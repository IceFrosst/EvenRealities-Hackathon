/**
 * Demo mode copy. Situations are named by what happens, never by the verdict they lead to, so a
 * viewer sees the answer arrive instead of reading it on the button. Pure (unit-tested).
 */
import type { SupportedLocale } from '../contracts/index.ts';
import type { SyntheticChange } from '../shell/index.ts';

export const DEMO_SCENARIO_LABELS: Readonly<Record<SyntheticChange, string>> = {
  ADD_BANK_DEPOSIT: 'Payday came early: +€200',
  ADD_CASH: 'Found €200 in cash',
  GO_STALE: 'Bank data is out of date',
  RESET: 'Back to the start',
};

const EN_SITUATIONS: Readonly<Record<string, string>> = {
  no: 'Headphones, €150',
  yes: 'Groceries, €18.50',
  clarify: 'Headphones, no price said',
};

/**
 * Chip text for a fixture phrase: the situation only. English gets plain situation names; other
 * locales keep their native phrase with the "(expect …)" test label removed.
 */
export function fixtureChipLabel(locale: SupportedLocale, id: string, label: string): string {
  if (locale === 'en' && EN_SITUATIONS[id]) return EN_SITUATIONS[id]!;
  return label.replace(/\s*\(expect [A-Z_]+\)\s*$/, '').trim();
}
