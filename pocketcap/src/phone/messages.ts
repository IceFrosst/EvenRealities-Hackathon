/** English UI copy for the phone setup/review screens. Plain text only (rendered via textContent). */

/**
 * About this data: the one full description of what this preview is, shown in Settings. The rest
 * of the app discloses it once per surface (Welcome sentence, the Home "Sample data" chip and its
 * short "Your data" sheet).
 */
/**
 * What leaves the device for a connected (real) source. Read-only: the balance and card activity are fetched through the
 * Two Cents server and never saved there. AI (the Two Cents Plan or the person's own key) only ever sees the allowlisted
 * verdict facts of a checked purchase, plus whatever the person allows for an AI chat session.
 */
export const LIVE_AI_LINE =
  'The balance and card activity are read through the Two Cents server and never saved. With AI on (the Two Cents Plan or your own key), a checked purchase sends only its verdict facts: amount, category, verdict and the safe-to-spend numbers worked out from your balance. AI chat sends more, such as recent spending, only after you allow it for that session. Keys and account identifiers never go to an AI.';

/** The one claim about saving: encrypted at rest, key stays on this phone. */
export const ENCRYPTED_LINE = 'Saved on this phone, encrypted with a key that stays on this phone.';

/**
 * Even Hub package, when the saved document lives in the Even app's storage: it is kept there as plain text (a key stored
 * beside it would protect nothing), so the encryption claim above is not made. Said instead, wherever that line would be.
 */
export const EVEN_APP_SAVED_LINE = 'Saved in the Even app on this phone. Not sent to the Two Cents server.';

/** Shown instead of the line above when nothing can be saved (no encryption available, key missing, unreadable value). */
export const NOT_SAVED_LINE = "Couldn't save on this phone; changes last until you close the app";

export const PHONE_LIMITATIONS: readonly string[] = [
  'Balances, bills and goals are a sample month, not your money.',
  'No bank or wallet is connected, and nothing on this screen leaves the phone.',
  ENCRYPTED_LINE,
  'Logging cash lowers cash on hand only; ATM withdrawals count as transfers, not spending.',
  'Asking your glasses about a price never logs spending.',
];

/** Shown once, in Settings > About this data. */
export const NOT_ADVICE = 'Budget arithmetic only, not financial advice.';

import { PROVIDER_NAME, PROVIDER_SHORT, type ExchangeProvider } from '../sources/exchangeAuth.ts';

/** The in-app confirm behind Settings > About this data > Reset app data. */
export const RESET_QUESTION = 'Erase everything saved on this phone (setup, edits, bills, saved items, logged cash and your ether.fi connection) and start over?';

/** Home, under the figure, when the numbers are past their freshness limit (answers say "needs fresh data"). */
export const STALE_NOTE = 'Balances are out of date; refresh before relying on this number.';

/** The English spoken currency word of each home currency (voice examples). */
export const SPOKEN_EXAMPLE_WORD = { EUR: 'euros', USD: 'dollars', GBP: 'pounds' } as const;

/** Empty states inside the Even app: how to ask on the glasses (no Demo mode there). */
export const HOW_TO_ASK = howToAsk('EUR');

/** The same line with an example in the home currency ("150 dollars", "150 pounds"). */
export function howToAsk(currency: 'EUR' | 'USD' | 'GBP'): string {
  return `On your glasses, hold the temple or ring and say the item and the price, like “Headphones, 150 ${SPOKEN_EXAMPLE_WORD[currency]}”. Or use Check a purchase on Home.`;
}

/** Where the bank balance on the phone comes from (set by main.ts from the shared session state). */
export type DataSourceView =
  | { readonly kind: 'sample' }
  | { readonly kind: 'wallet'; readonly spending?: false }
  | {
      readonly kind: 'etherfi';
      readonly sample: boolean;
      /** "14:05" or "24 Nov, 14:05" */
      readonly updated?: string;
      /** This month's card spending is in use (not shared, failed or still loading: false). */
      readonly spending?: boolean;
    }
  | {
      /** Bitpanda Card, Coinbase or Bybit Card (read-only key). */
      readonly kind: 'exchange';
      readonly provider: ExchangeProvider;
      readonly updated?: string;
      readonly spending?: boolean;
    };

/**
 * `persist` false: nothing can be saved on this phone, so no claim about saving is made. `inEvenApp` true: the document
 * is in the Even app's storage (package build), which is not encrypted, so the plain line is used.
 */
const savedLine = (persist: boolean, inEvenApp = false): string => (!persist ? NOT_SAVED_LINE : inEvenApp ? EVEN_APP_SAVED_LINE : ENCRYPTED_LINE);

/** The "Your data" sheet behind the app-bar chip: three short lines. */
export function statusLines(source: DataSourceView, persist = true, inEvenApp = false): readonly string[] {
  if (source.kind === 'wallet') return ['Estimated wallet fiat balance: native coin and tracked USDC (USDG on Robinhood Chain) only. Other assets excluded. Bills and goals remain sample. Address and balance never saved.'];
  const saved = savedLine(persist, inEvenApp);
  if (source.kind === 'sample') {
    return ['Answers use a sample month: balances, bills and a savings goal. Nothing is connected.', saved];
  }
  if (source.kind === 'exchange') {
    const name = PROVIDER_NAME[source.provider];
    const at = source.updated ? `, updated ${source.updated}` : '';
    return [
      `Balance: your ${name} account${at}.`,
      source.spending
        ? `Card spending this month comes from ${name}. Bills, payday and goals are still a sample month. The balance and card spending are never saved.`
        : 'Bills, payday and goals are still a sample month. The balance is never saved.',
      saved,
    ];
  }
  const when = source.updated ? `, updated ${source.updated}` : '';
  return [
    source.sample ? `Bank balance: a sample ether.fi account${when}. It is not your money.` : `Bank balance: your ether.fi account${when}.`,
    source.spending
      ? 'Card spending this month comes from ether.fi. Bills, payday and goals are still a sample month. The balance and card spending are never saved.'
      : 'Bills, payday and goals are still a sample month. The balance is never saved.',
    saved,
  ];
}

/** About this data, for the current source: which parts are real and which are sample. */
export function aboutLines(source: DataSourceView, persist = true, inEvenApp = false): readonly string[] {
  if (source.kind === 'wallet') return ['Estimated wallet fiat balance: native coin and tracked USDC (USDG on Robinhood Chain) only. Other assets excluded. Bills and goals remain sample. Address and balance never saved.'];
  if (source.kind === 'sample') return persist && !inEvenApp ? PHONE_LIMITATIONS : PHONE_LIMITATIONS.map((t) => (t === ENCRYPTED_LINE ? savedLine(persist, inEvenApp) : t));
  if (source.kind === 'exchange') {
    const name = PROVIDER_NAME[source.provider];
    return [
      `Balance is the available fiat and USDC/USDT in your ${name} account (USDC and USDT count as USD). Other crypto is not counted.`,
      ...(source.spending
        ? [`Card spending is this month’s ${name} card activity. Only settled card purchases count; pending ones are shown but not counted, and declined, refunded and other activity never counts.`]
        : []),
      'Bills, payday, goals and limits are still a sample month until you change them.',
      `${LIVE_AI_LINE} ${inEvenApp ? 'Your read-only key is saved in the Even app on this phone' : 'Your read-only key is kept encrypted on this phone'}, and each request is signed here.`,
      ...(source.provider === 'bitpanda' ? [] : [`${PROVIDER_SHORT[source.provider]} support is beta: not yet tested with a real account.`]),
      savedLine(persist, inEvenApp),
      'Asking your glasses about a price never logs spending.',
    ];
  }
  return [
    source.sample
      ? 'Bank balance comes from a sample ether.fi account for this preview, not your money.'
      : 'Bank balance is what you own on ether.fi: your balance minus what you’ve borrowed.',
    ...(source.spending
      ? [
          source.sample
            ? 'Card spending is sample card activity for this preview. Only completed card purchases count; top-ups, withdrawals, borrows, repayments and cashback never do.'
            : 'Card spending is this month’s ether.fi card activity. Only completed card purchases count; top-ups, withdrawals, borrows, repayments and cashback never do, and anything unrecognised is listed as not counted.',
        ]
      : []),
    'Bills, payday, goals and limits are still a sample month until you change them.',
    `${LIVE_AI_LINE} Only your ether.fi sign-in is kept, so you stay connected.`,
    savedLine(persist, inEvenApp),
    'Asking your glasses about a price never logs spending.',
  ];
}

/** The Home chip (and its short form in About this data). */
export function sourceChipText(source: DataSourceView): string {
  if (source.kind === 'wallet') return 'Wallet · estimated balance';
  if (source.kind === 'sample') return 'Sample data';
  if (source.kind === 'exchange') return `Live · ${PROVIDER_SHORT[source.provider]}`;
  // Short on purpose: the header pill must stay on one line on a 390 px phone.
  return source.sample ? 'Sample · ether.fi' : 'Live · ether.fi';
}

export function aboutMetaText(source: DataSourceView): string {
  if (source.kind === 'wallet') return 'Wallet · estimated balance';
  if (source.kind === 'sample') return 'Sample month, nothing connected';
  if (source.kind === 'exchange') {
    return source.spending ? `Live balance and card spending · ${PROVIDER_SHORT[source.provider]}` : `Live ${PROVIDER_SHORT[source.provider]} balance, sample bills and goals`;
  }
  if (source.sample) return source.spending ? 'Sample ether.fi balance and spending, sample bills and goals' : 'Sample ether.fi balance, sample bills and goals';
  return source.spending ? 'Live balance and card spending · ether.fi' : 'Live ether.fi balance, sample bills and goals';
}

/** Settings > Sample profile note. */
export function profileNoteText(source: DataSourceView): string {
  if (source.kind === 'wallet') return 'Wallet · estimated balance';
  if (source.kind === 'sample') return 'Made-up numbers. Change them to see how answers on your glasses change.';
  if (source.kind === 'exchange') return `Bank balance comes from ${PROVIDER_NAME[source.provider]} and can’t be edited here. Payday and goal are made up; change them freely.`;
  return source.sample
    ? 'Bank balance comes from the sample ether.fi account. Payday and goal are made up; change them freely.'
    : 'Bank balance comes from ether.fi and can’t be edited here. Payday and goal are made up; change them freely.';
}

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
