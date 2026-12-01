/**
 * The sentences that say where a saved key lives, for the two places a document can be kept.
 *
 *  - Website (and the package build when it falls back to the browser store): the encrypted browser store. The existing
 *    sentences are used exactly as they are; nothing here rewrites them.
 *  - Even Hub package with the Even app's storage in use (`memory.storage.mode() === 'bridge'`): the document is plain
 *    JSON there (docs/research/EVEN_HUB_PACKAGE_SPEC.md, D6), so no sentence may say "encrypted". Each one says instead,
 *    plainly, that it is saved in the Even app on this phone.
 *
 * The line for the saved document as a whole (About this data, Your data) is `EVEN_APP_SAVED_LINE` in
 * src/phone/messages.ts. The sentences here are about a KEY (the person's own AI key, a read-only exchange key). A key is
 * passed on through the Two Cents server with each request it is used for, and never stored there; the sentences that
 * already say so stay next to it. So the key sentences say where the key is SAVED and do not add "Not sent to the Two
 * Cents server", which would be untrue for a key.
 */
import { EXCHANGE_COPY } from '../onboarding/exchangeCopy.ts';
import { BYOK_BILLING_NAME, BYOK_COPY, type ByokProviderId } from './byok.ts';
import { PLAN_COPY } from './plan.ts';

/** Where a key is saved, in the Even app's storage. */
export const EVEN_APP_KEY_SAVED = 'Saved in the Even app on this phone.';

export interface StoredCopy {
  /** Under the own-AI-key field (Settings and the last first-run step). */
  readonly byokPrivacy: (p: ByokProviderId) => string;
  /** After Save key in Settings. */
  readonly byokSaved: string;
  readonly byokNotSaved: string;
  /** The "Use my own AI key" card of the last first-run step. */
  readonly ownKeyDetail: string;
  /** Saving the key on that step failed. */
  readonly ownKeyNotSaved: string;
  /** Under the exchange key fields. */
  readonly exchangeStoredNote: string;
  /** After the masked exchange key in the Money source summary: "ab…yz · <this>". */
  readonly exchangeMaskedNote: string;
}

const BROWSER_COPY: StoredCopy = {
  byokPrivacy: (p) => BYOK_COPY.privacy(p),
  byokSaved: 'Saved on this phone, encrypted.',
  byokNotSaved: 'The key could not be saved encrypted on this phone, so it was not kept or used.',
  ownKeyDetail: PLAN_COPY.ownKeyDetail,
  ownKeyNotSaved: 'The key could not be saved encrypted on this phone. Storage may be blocked.',
  exchangeStoredNote: EXCHANGE_COPY.storedNote,
  exchangeMaskedNote: 'saved encrypted on this phone',
};

const EVEN_APP_COPY: StoredCopy = {
  byokPrivacy: (p) =>
    `${EVEN_APP_KEY_SAVED} Two Cents passes it to ${BYOK_BILLING_NAME[p]} for each explanation and each purchase it reads, and never stores it on a server. Usage is billed to your ${BYOK_BILLING_NAME[p]} account.`,
  byokSaved: EVEN_APP_KEY_SAVED,
  byokNotSaved: 'The key could not be saved on this phone, so it was not kept or used.',
  ownKeyDetail: 'Pay your AI provider directly. Your key is saved in the Even app on this phone.',
  ownKeyNotSaved: 'The key could not be saved on this phone. Storage may be blocked.',
  exchangeStoredNote: `${EVEN_APP_KEY_SAVED} Two Cents signs each request here; the server only passes it on and never stores it.`,
  exchangeMaskedNote: 'saved in the Even app on this phone',
};

/** The key sentences for where the document is kept. `inEvenApp` is `memory.storage.mode() === 'bridge'`. */
export function storedCopy(inEvenApp: boolean): StoredCopy {
  return inEvenApp ? EVEN_APP_COPY : BROWSER_COPY;
}
