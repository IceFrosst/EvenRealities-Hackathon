/** English UI copy for the phone setup/review screens. Plain text only (rendered via textContent). */

/**
 * About this data: the one full description of what this preview is, shown in Settings. The rest
 * of the app discloses it once per surface (Welcome sentence, the Home "Sample data" chip and its
 * short "Your data" sheet).
 */
export const PHONE_LIMITATIONS: readonly string[] = [
  'Balances, bills and goals are a sample month, not your money.',
  'No bank or wallet is connected, and nothing on this screen leaves the phone.',
  'Your changes are saved on this phone, not encrypted. Reset app data clears them.',
  'Logging cash lowers cash on hand only; ATM withdrawals count as transfers, not spending.',
  'Asking your glasses about a price never logs spending.',
];

/** Shown once, in Settings > About this data. */
export const NOT_ADVICE = 'Budget arithmetic only, not financial advice.';

/** The in-app confirm behind Settings > About this data > Reset app data. */
export const RESET_QUESTION = 'Erase everything saved on this phone (setup, edits, bills, saved items and logged cash) and start over?';

/** Home, under the figure, when the numbers are past their freshness limit (answers say "needs fresh data"). */
export const STALE_NOTE = 'Balances are out of date; refresh before relying on this number.';

/** Empty states inside the Even app: how to ask on the glasses (no Demo mode there). */
export const HOW_TO_ASK = 'On your glasses, hold the temple or ring and say the item and the price, like “Headphones, 150 euros”.';

/** Where the bank balance on the phone comes from (set by main.ts from the shared session state). */
export type DataSourceView =
  | { readonly kind: 'sample' }
  | { readonly kind: 'etherfi'; readonly sample: boolean; /** "14:05" or "24 Nov, 14:05" */ readonly updated?: string };

const LIVE_COMMON: readonly string[] = [
  'Bills, payday, goals and limits are still a sample month until you change them.',
  'The balance is read through the Two Cents server, never stored and never sent to an AI.',
  'Your changes are saved on this phone, not encrypted; the balance is not, so you’ll reconnect ether.fi next time.',
  'Asking your glasses about a price never logs spending.',
];

/** The "Your data" sheet behind the app-bar chip: three short lines. */
export function statusLines(source: DataSourceView): readonly string[] {
  const saved = 'Your changes are saved on this phone only, not encrypted.';
  if (source.kind === 'sample') {
    return ['Answers use a sample month: balances, bills and a savings goal. Nothing is connected.', saved];
  }
  const when = source.updated ? `, updated ${source.updated}` : '';
  return [
    source.sample ? `Bank balance: a sample ether.fi account${when}. It is not your money.` : `Bank balance: your ether.fi account${when}.`,
    'Bills, payday and goals are still a sample month.',
    `${saved} The ether.fi balance is never saved.`,
  ];
}

/** About this data, for the current source: which parts are real and which are sample. */
export function aboutLines(source: DataSourceView): readonly string[] {
  if (source.kind === 'sample') return PHONE_LIMITATIONS;
  return [
    source.sample
      ? 'Bank balance comes from a sample ether.fi account for this preview, not your money.'
      : 'Bank balance is what you own on ether.fi: your balance minus what you’ve borrowed.',
    ...LIVE_COMMON,
  ];
}

/** The Home chip (and its short form in About this data). */
export function sourceChipText(source: DataSourceView): string {
  if (source.kind === 'sample') return 'Sample data';
  return source.sample ? 'Sample balance · ether.fi' : 'Live balance · ether.fi';
}

export function aboutMetaText(source: DataSourceView): string {
  if (source.kind === 'sample') return 'Sample month, nothing connected';
  return source.sample ? 'Sample ether.fi balance, sample bills and goals' : 'Live ether.fi balance, sample bills and goals';
}

/** Settings > Sample profile note. */
export function profileNoteText(source: DataSourceView): string {
  if (source.kind === 'sample') return 'Made-up numbers. Change them to see how answers on your glasses change.';
  return source.sample
    ? 'Bank balance comes from the sample ether.fi account. Payday and goal are made up; change them freely.'
    : 'Bank balance comes from ether.fi and can’t be edited here. Payday and goal are made up; change them freely.';
}

/** Settings > Explanations. Only "On this phone" is available; the rest are labelled as coming. */
export const EXPLANATION_OPTIONS: ReadonlyArray<{ readonly id: string; readonly title: string; readonly detail: string; readonly status: string }> = [
  { id: 'device', title: 'On this phone', detail: 'Fast, private and free.', status: 'In use' },
  { id: 'chatgpt', title: 'ChatGPT', detail: 'Use your own ChatGPT plan.', status: 'Soon' },
  { id: 'openrouter', title: 'OpenRouter', detail: 'Use credits on your OpenRouter account.', status: 'Soon' },
];

/** The paid plan is mentioned here only, as not yet available. */
export const PLAN_TITLE = 'Two Cents plan · coming soon';
export const PLAN_DETAIL = '$2/month or $20/year once it launches. Nothing to pay today.';

const FAILURE_TEXT: Readonly<Record<string, string>> = {
  INSUFFICIENT_CASH: 'That is more than your cash on hand. Nothing was logged.',
  NO_CASH_ACCOUNT: 'This profile has no cash wallet. Nothing was logged.',
  AMOUNT_OVERFLOW: 'That amount is too large. Nothing was logged.',
  INVALID_REQUEST: 'The entry was not valid. Nothing was logged.',
  INVALID_IDEMPOTENCY_KEY: 'The entry could not be identified. Nothing was logged.',
  INVALID_PAYLOAD_HASH: 'The entry could not be verified. Nothing was logged.',
  PAYLOAD_HASH_MISMATCH: 'The entry changed after the preview. Preview it again.',
  DRAFT_NOT_FOUND: 'This preview expired. Preview the entry again.',
  DRAFT_CONFLICT: 'A different entry used this preview. Preview it again.',
  DRAFT_ALREADY_CONFIRMED: 'This entry was already logged.',
  ENTRY_NOT_FOUND: 'That entry no longer exists.',
  ENTRY_ALREADY_UNDONE: 'That entry was already undone.',
  IDEMPOTENCY_CONFLICT: 'This action conflicts with an earlier one. Nothing changed.',
  INVALID_AMOUNT: 'Enter a valid amount.',
  INVALID_INPUT: 'Check the highlighted field.',
  NOT_FOUND: 'That item no longer exists.',
  PORT_ERROR: 'Could not reach Two Cents. It is not known whether this went through.',
};

/** Message for a failure code; unknown codes keep their code visible for support. */
export function failureText(code: string, fallback?: string): string {
  return FAILURE_TEXT[code] ?? fallback ?? `Something went wrong (${code}). Nothing was changed.`;
}

/** Extra hint when a cash confirm's outcome is unknown; retrying is safe because the key is reused. */
export const SAFE_RETRY_HINT = 'Trying again is safe: it can never log the same entry twice.';

/** Extra hint when an undo's outcome is unknown; the undo key is derived from the entry. */
export const SAFE_UNDO_RETRY_HINT = 'Trying again is safe: an entry is never undone twice.';

/** Extra hint for other unknown outcomes, where no "never twice" promise is made. */
export const GENERIC_RETRY_HINT = 'Check the screen after it refreshes, then try again if needed.';
