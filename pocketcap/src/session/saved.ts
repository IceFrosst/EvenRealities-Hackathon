/**
 * What the app remembers of the spending session across launches: the session itself (ACTIVE or on its END
 * card) and the pending holds that logged sessions left. Parsing is strict: a malformed value is dropped (the
 * caller keeps the rest of the document), nothing is coerced or repaired. The session and the holds are parsed
 * independently, so a broken part never takes a valid one with it.
 */
import { isSupportedCurrency } from '../contracts/index.ts';
import { CATEGORY_ID_RE, HOLD_ID_RE, MAX_SESSION_HOLDS, isSnapshotTimestamp, parseSessionHold, type SessionHold } from './hold.ts';
import { MAX_SESSION_ITEMS, SESSION_CUES, type SessionItem, type SessionLabel, type SpendingSession } from './types.ts';

export interface SavedSpendingSession {
  readonly session: SpendingSession | null;
  readonly holds: readonly SessionHold[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const LABELS: readonly string[] = SESSION_CUES.map((c) => c.toUpperCase());
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/;
const posInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

function parseItem(v: unknown): SessionItem | null {
  if (!isObj(v) || Object.keys(v).some((k) => !['id', 'label', 'amountCents', 'categoryId'].includes(k))) return null;
  const { id, label, amountCents, categoryId } = v;
  if (typeof id !== 'string' || id.length === 0 || id.length > 120) return null;
  if (typeof label !== 'string' || label.length === 0 || label.length > 40 || CONTROL_RE.test(label)) return null;
  if (!posInt(amountCents)) return null;
  if (categoryId !== undefined && (typeof categoryId !== 'string' || !CATEGORY_ID_RE.test(categoryId))) return null;
  return { id, label, amountCents, ...(categoryId !== undefined ? { categoryId } : {}) };
}

export function parseSavedSession(v: unknown): SpendingSession | null {
  if (!isObj(v)) return null;
  const allowed = ['id', 'label', 'budgetCents', 'currency', 'phase', 'items', 'seq', 'createdAtIso'];
  if (Object.keys(v).some((k) => !allowed.includes(k))) return null;
  const { id, label, budgetCents, currency, phase, items, seq, createdAtIso } = v;
  if (typeof id !== 'string' || !HOLD_ID_RE.test(id)) return null;
  if (typeof label !== 'string' || !LABELS.includes(label)) return null;
  if (!posInt(budgetCents) || !isSupportedCurrency(currency)) return null;
  if (phase !== 'ACTIVE' && phase !== 'END') return null;
  if (!Array.isArray(items) || items.length > MAX_SESSION_ITEMS) return null;
  const parsed = items.map(parseItem);
  if (parsed.some((i) => i === null)) return null;
  const list = parsed as SessionItem[];
  if (new Set(list.map((i) => i.id)).size !== list.length) return null;
  if (!posInt(seq) || seq <= list.length) return null;
  if (!isSnapshotTimestamp(createdAtIso)) return null;
  // An END session always has something to log.
  if (phase === 'END' && list.length === 0) return null;
  return { id, label: label as SessionLabel, budgetCents, currency, phase, items: list, seq, createdAtIso };
}

/**
 * `{ session, holds }`, or undefined when nothing usable is left. A malformed session keeps the valid holds; a
 * malformed hold list (not an array, too many, duplicate ids) keeps a valid session; inside a well-formed list
 * only the invalid entries are dropped. Unknown top-level keys make the whole value undefined.
 */
export function parseSavedSpending(v: unknown): SavedSpendingSession | undefined {
  if (!isObj(v) || Object.keys(v).some((k) => k !== 'session' && k !== 'holds')) return undefined;
  const session: SpendingSession | null = v.session === null || v.session === undefined ? null : parseSavedSession(v.session);
  let holds: SessionHold[] = [];
  const rawHolds = v.holds === undefined ? [] : v.holds;
  if (Array.isArray(rawHolds) && rawHolds.length <= MAX_SESSION_HOLDS) {
    const parsed = rawHolds.map(parseSessionHold).filter((h): h is SessionHold => h !== null);
    if (new Set(parsed.map((h) => h.id)).size === parsed.length) holds = parsed; // duplicate ids: the list is not trusted
  }
  if (session === null && holds.length === 0) return undefined;
  return { session, holds };
}
