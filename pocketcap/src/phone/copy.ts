/**
 * Pure presentation helpers for the phone app (no DOM): tab order, plain display names and the
 * short sentences the screens show. Kept separate so they can be unit-tested in Node.
 */
import type { NoVerdictReasonCode } from '../contracts/index.ts';

/** Bottom tab bar, in order. Saved for later is not a tab: it opens inline on Home. Settings is the header gear. */
export const PHONE_TABS = ['home', 'spending', 'chat'] as const;
/** Every screen the phone can show: the bottom tabs plus Settings (opened from the header gear). */
export const PHONE_SCREENS = ['home', 'spending', 'chat', 'settings'] as const;
export type PhoneTab = (typeof PHONE_SCREENS)[number];
/** Everything `goTo` accepts: a tab, or 'saved' (Home with Saved for later open). */
export type PhoneTarget = PhoneTab | 'saved';

export const TAB_LABELS: Readonly<Record<PhoneTab, string>> = {
  home: 'Home',
  spending: 'Spending',
  chat: 'AI chat',
  settings: 'Settings',
};

export function isPhoneTab(value: string): value is PhoneTarget {
  return value === 'saved' || (PHONE_SCREENS as readonly string[]).includes(value);
}

/** Arrow/Home/End navigation across a row of tabs (wraps around). Unknown keys keep the tab. */
export function tabForKey<T extends string>(tabs: readonly T[], current: T, key: string): T {
  const i = Math.max(0, tabs.indexOf(current));
  if (key === 'ArrowRight' || key === 'ArrowDown') return tabs[(i + 1) % tabs.length]!;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return tabs[(i - 1 + tabs.length) % tabs.length]!;
  if (key === 'Home') return tabs[0]!;
  if (key === 'End') return tabs[tabs.length - 1]!;
  return current;
}

/** Sample profile names carry a "Synthetic" prefix in the data; people read the plain name. */
export function displayLabel(label: string): string {
  return label.replace(/^synthetic\s+/i, '').replace(/\s*\((demo|synthetic)\)$/i, '').trim() || label;
}

/** Human display names for built-in category IDs on the phone. */
export const CATEGORY_DISPLAY: Readonly<Record<string, string>> = {
  groceries: 'Groceries',
  dining: 'Dining',
  transport: 'Transport',
  electronics: 'Electronics',
  entertainment: 'Entertainment',
  health: 'Health',
  shopping: 'Shopping',
  discretionary: 'Treats & fun',
  home: 'Home & utilities',
  subscriptions: 'Subscriptions',
  travel: 'Travel',
  other: 'Other',
};

/** Applies the human phone label for built-in defaults without overriding user-typed labels. */
export function displayCategoryLabel(id: string, rawLabel?: string): string {
  const friendly = CATEGORY_DISPLAY[id];
  if (rawLabel === undefined || rawLabel.trim() === '') {
    return friendly ?? (id.charAt(0).toUpperCase() + id.slice(1));
  }
  if (id === 'discretionary' && rawLabel.trim().toLowerCase() === 'discretionary') {
    return friendly!;
  }
  return rawLabel;
}

/** The first sentence of a verified-facts text: the one reason a card shows. */
export function firstSentence(text: string): string {
  const t = text.trim();
  const m = /^(.+?[.!?])(\s|$)/.exec(t);
  return m ? m[1]! : t;
}

/** Why an item was saved, in a few words (shown under the saved item). */
export const SAVED_REASON: Readonly<Record<NoVerdictReasonCode, string>> = {
  GOAL_AT_RISK: 'Puts your goal at risk',
  EXISTING_SHORTFALL_WORSENED: 'Deepens a shortfall',
  NEW_SHORTFALL: 'Leaves you short before payday',
  CATEGORY_CAP_EXCEEDED: 'Over the category limit',
};

/** "6 days" / "1 day" / "today". */
export function daysText(days: number): string {
  if (days <= 0) return 'today';
  return days === 1 ? '1 day' : `${days} days`;
}

/**
 * Words that describe how the prototype is built. They may appear in Demo mode > Advanced, never
 * in the phone app or the first-run flow (checked by tests/product.ui.test.ts).
 */
export const INTERNAL_WORDS: readonly RegExp[] = [
  /\bSYNTHETIC\b/,
  /\bsynthetic\b/i,
  /\bKEYLESS\b/i,
  /\bMOCK\b/,
  /\broute\b/i,
  /\bBFF\b/,
  /\bharness\b/i,
  /\bPTT\b/,
  /\bfixture\b/i,
  /\bengine\b/i,
  /verified facts/i,
  // "read-only Balances" is the name of the ether.fi permission a user approves, not build jargon.
  // The ether.fi option is named "Connect ether.fi (read-only)" in the first run.
  /(?<!Connect ether\.fi \()read-only(?! Balances)/i,
];
