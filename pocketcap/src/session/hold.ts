/**
 * A pending hold created by a finished spending session ("log as pending"). Pure data and validation, no DOM,
 * no SDK. The shared session state keeps these next to (never inside) the cash ledger and shows them to the
 * engine as ordinary ACTIVE `PendingHold`s, so safe-to-spend drops by their total.
 */
import { assertIsoTimestamp, isSupportedCurrency, type SupportedCurrency } from '../contracts/index.ts';
// The cash ledger has no amount constant of its own: its entries take amounts from the checkout parser, whose
// one-amount maximum (99_999_999 minor units) is reused here.
import { MAX_AMOUNT_CENTS } from '../checkout/parse.ts';

export interface SessionHold {
  /** Derived from the session id, so logging the same session twice is a replay, never a second hold. */
  readonly id: string;
  /** Shown on the phone, e.g. "Trip". */
  readonly label: string;
  /** Integer minor units, > 0 and at most one cash entry's maximum. */
  readonly amountCents: number;
  readonly currency: SupportedCurrency;
  readonly createdAtIso: string;
  /** Present only when every item of the session had the same category. */
  readonly categoryId?: string;
}

export const MAX_SESSION_HOLDS = 50;
export const HOLD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
export const CATEGORY_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * True when the snapshot contract accepts the value as a timestamp (full ISO-8601 with a timezone), so a
 * date-only or zone-less string can never reach `snapshot()`.
 */
export function isSnapshotTimestamp(v: unknown): v is string {
  try {
    assertIsoTimestamp(v, 'hold.createdAtIso');
    return true;
  } catch {
    return false;
  }
}

/** The id a session's hold gets (one session, one hold). */
export const holdIdForSession = (sessionId: string): string => `session-hold:${sessionId}`;

/** A well-formed hold, or null. Nothing is coerced: wrong types, floats, control characters and unknown keys are refused. */
export function parseSessionHold(v: unknown): SessionHold | null {
  if (!isObj(v)) return null;
  const { id, label, amountCents, currency, createdAtIso, categoryId } = v;
  const allowed = new Set(['id', 'label', 'amountCents', 'currency', 'createdAtIso', 'categoryId']);
  if (Object.keys(v).some((k) => !allowed.has(k))) return null;
  if (typeof id !== 'string' || !HOLD_ID_RE.test(id)) return null;
  if (typeof label !== 'string' || label.length === 0 || label.length > 40 || CONTROL_RE.test(label) || label.trim() !== label) return null;
  if (typeof amountCents !== 'number' || !Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > MAX_AMOUNT_CENTS) return null;
  if (!isSupportedCurrency(currency)) return null;
  if (!isSnapshotTimestamp(createdAtIso)) return null;
  if (categoryId !== undefined && (typeof categoryId !== 'string' || !CATEGORY_ID_RE.test(categoryId))) return null;
  return { id, label, amountCents, currency, createdAtIso, ...(categoryId !== undefined ? { categoryId } : {}) };
}
