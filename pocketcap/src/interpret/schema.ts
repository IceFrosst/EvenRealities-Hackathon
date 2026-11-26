/**
 * Strict schema of the (untrusted) model output. The model proposes; deterministic code decides.
 * Unknown keys, wrong types, out-of-range numbers and malformed ids are rejected, never repaired.
 */
import { MAX_AMOUNT_CENTS } from '../checkout/parse.ts';

export const MODEL_ACTIONS = ['RESOLVE', 'AMBIGUOUS_CATEGORY', 'CLARIFY'] as const;
export type ModelAction = (typeof MODEL_ACTIONS)[number];

export const MAX_SPAN_CHARS = 80;
const MAX_ID_CHARS = 40;
const MAX_CANDIDATES = 8;

export interface ModelOutput {
  readonly action: ModelAction;
  readonly amountCents: number | null;
  /** RESOLVE only. */
  readonly categoryId?: string;
  /** AMBIGUOUS_CATEGORY only: >= 2 unique ids. */
  readonly candidateCategoryIds?: readonly string[];
  /** Verbatim substring of the transcript that states the amount (required unless CLARIFY). */
  readonly amountSpan?: string;
  /** The item's intrinsic category, independent of any taught place/phrase. */
  readonly itemCategoryId?: string;
  /** The model signals that a taught phrase and the item genuinely disagree. */
  readonly correctionConflict?: boolean;
}

const KEYS = new Set([
  'action', 'amountCents', 'categoryId', 'candidateCategoryIds', 'amountSpan', 'itemCategoryId', 'correctionConflict',
]);

export type SchemaResult = { readonly ok: true; readonly output: ModelOutput } | { readonly ok: false; readonly error: string };

const bad = (error: string): SchemaResult => ({ ok: false, error });
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_ID_CHARS;

/** Accepts a parsed object only (callers JSON.parse a model string themselves inside try/catch). */
export function parseModelOutput(raw: unknown, opts: { readonly requireSpan?: boolean } = {}): SchemaResult {
  const requireSpan = opts.requireSpan !== false; // false only for legacy replays (tools/matcher-ab)
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return bad('not an object');
  if (Object.getPrototypeOf(raw) !== Object.prototype && Object.getPrototypeOf(raw) !== null) return bad('not a plain object');
  const o = raw as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!KEYS.has(k)) return bad(`unknown key ${k}`);
  const action = o['action'];
  if (!(MODEL_ACTIONS as readonly unknown[]).includes(action)) return bad('bad action');
  const amt = o['amountCents'];
  const amtOk = typeof amt === 'number' && Number.isSafeInteger(amt) && amt > 0 && amt <= MAX_AMOUNT_CENTS;
  const amount: number = amtOk ? (amt as number) : 0;
  if (amt !== undefined && amt !== null && !amtOk) return bad('bad amountCents');

  const span = o['amountSpan'];
  if (span !== undefined && (typeof span !== 'string' || span.trim() === '' || Array.from(span).length > MAX_SPAN_CHARS)) {
    return bad('bad amountSpan');
  }
  const item = o['itemCategoryId'];
  if (item !== undefined && !isId(item)) return bad('bad itemCategoryId');
  const conflict = o['correctionConflict'];
  if (conflict !== undefined && typeof conflict !== 'boolean') return bad('bad correctionConflict');
  const cat = o['categoryId'];
  if (cat !== undefined && !isId(cat)) return bad('bad categoryId');
  const cands = o['candidateCategoryIds'];
  let candidateCategoryIds: string[] | undefined;
  if (cands !== undefined) {
    if (!Array.isArray(cands) || cands.length > MAX_CANDIDATES || !cands.every(isId)) return bad('bad candidateCategoryIds');
    candidateCategoryIds = Array.from(new Set(cands as string[]));
  }

  const common = {
    ...(item !== undefined ? { itemCategoryId: item } : {}),
    ...(conflict !== undefined ? { correctionConflict: conflict } : {}),
  };
  if (action === 'CLARIFY') {
    return { ok: true, output: { action, amountCents: amtOk ? amount : null, ...common } };
  }
  if (!amtOk) return bad(`${action} needs positive integer amountCents`);
  if (span === undefined && requireSpan) return bad(`${action} needs amountSpan`);
  if (action === 'RESOLVE') {
    if (cat === undefined) return bad('RESOLVE needs categoryId');
    if (candidateCategoryIds !== undefined) return bad('RESOLVE must not carry candidateCategoryIds');
    return { ok: true, output: { action, amountCents: amount, categoryId: cat, ...(span !== undefined ? { amountSpan: span } : {}), ...common } };
  }
  if (candidateCategoryIds === undefined || candidateCategoryIds.length < 2) return bad('need >= 2 unique candidateCategoryIds');
  if (cat !== undefined && !candidateCategoryIds.includes(cat)) return bad('categoryId not among candidates');
  return {
    ok: true,
    output: { action: 'AMBIGUOUS_CATEGORY', amountCents: amount, candidateCategoryIds, ...(span !== undefined ? { amountSpan: span } : {}), ...common },
  };
}
