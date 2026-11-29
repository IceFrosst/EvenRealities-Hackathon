/**
 * The optional "spending note": a short free-text reminder the person writes about their own spending.
 * Stored inside the encrypted document; scrubbed text may be sent with purchase advice or consented chat. Bounded so it cannot bloat the document.
 */
export const SPENDING_NOTE_MAX = 500;
export const SPENDING_NOTE_PRIVACY = 'Stored on this device. Purchase questions send a scrubbed note and bounded budget summary to your selected AI through our server. Chat lets you review and exclude the note. Never include secrets.';
export interface SpendingNoteHooks {
  note(): string | null;
  setNote(value: string | null): Promise<SpendingNoteResult>;
}

/** Outcome of saving the note: durably encrypted, kept in memory only (no encrypted store), or the write failed. */
export type SpendingNoteResult = 'saved' | 'memory-only' | 'failed' | 'invalid';

// Control characters other than tab/newline are never kept.
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/**
 * Normalizes input: trims; '' for blank. Returns null when it is not a string, is too long or has control characters.
 * (Stored documents are parsed with the same rule, so an out-of-bounds stored value reads as no note.)
 */
export function normalizeSpendingNote(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\r\n?/g, '\n').trim();
  if (t.length > SPENDING_NOTE_MAX || CONTROL_RE.test(t)) return null;
  return t;
}

/** A stored note, or undefined when absent, blank or invalid. */
export function parseSpendingNote(v: unknown): string | undefined {
  const n = normalizeSpendingNote(v);
  return n ? n : undefined;
}
