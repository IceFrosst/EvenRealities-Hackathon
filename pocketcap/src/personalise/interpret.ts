/**
 * Reads ONE spoken setup change: the local English grammar first, the model only when the grammar finds no change.
 *
 *  1. `parseLocally` (no network). Its answer goes through `validatePersonalise` like a model's would.
 *  2. Only when that gives no change AND an AI mode is on (the plan or the person's own key, decided by the caller's
 *     `aiAvailable`) is POST /v1/personalise called, with a timeout. A transport error, a timeout, a 402, an invalid
 *     reply or a failed validation all mean the same thing: no change found (null). A transcript with an injection cue
 *     or one over 300 characters never leaves the device.
 *
 * Without an AI mode the local parser is all there is, and no request is ever made.
 */
import type { SupportedCurrency } from '../contracts/index.ts';
import { hasInjectionCue } from '../interpret/guards.ts';
import { KNOWN_CATEGORY_IDS } from '../checkout/categories.ts';
import { buildPersonaliseDto, PERSONALISE_ALLOWED_CATEGORY_IDS, type PersonaliseModelClient } from './egress.ts';
import { parseLocally } from './parse.ts';
import { validatePersonalise } from './validate.ts';
import type { PersonaliseAnswer } from './types.ts';

/** Like /v1/interpret: longer than the Worker's own upstream timeout, so the server answers first. */
export const PERSONALISE_TIMEOUT_MS = 4000;

export interface InterpretPersonaliseDeps {
  readonly client?: PersonaliseModelClient | undefined;
  /** True while an AI mode (Two Cents Plan or own key) is set up. Read at call time. */
  readonly aiAvailable?: (() => boolean) | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface InterpretPersonaliseInput {
  /** Exactly what was said, trimmed. */
  readonly transcript: string;
  readonly home: SupportedCurrency;
  /** Categories this setup already has a limit for (used by the LOCAL parser only; never sent). */
  readonly capCategories: readonly { readonly categoryId: string; readonly label: string }[];
}

/** The validated answer, or null for "no change found". Never throws. */
export async function interpretPersonalise(input: InterpretPersonaliseInput, deps: InterpretPersonaliseDeps = {}): Promise<PersonaliseAnswer | null> {
  const { transcript, home } = input;
  const categories = [...KNOWN_CATEGORY_IDS.map((categoryId) => ({ categoryId })), ...input.capCategories.filter((c) => !(KNOWN_CATEGORY_IDS as readonly string[]).includes(c.categoryId))];
  try {
    const local = parseLocally(transcript, { home, categories });
    if (local !== null) {
      const v = validatePersonalise(local, { transcript, home, allowedCategoryIds: categories.map((c) => c.categoryId) });
      if (v.ok && v.answer.action !== 'NONE') return v.answer;
    }
  } catch {
    /* the local parser never decides alone: fall through to "no change" or the model */
  }

  if (deps.client === undefined || deps.aiAvailable?.() !== true) return null;
  if (hasInjectionCue(transcript)) return null;
  let dto;
  try {
    dto = buildPersonaliseDto({ locale: 'en', transcript, homeCurrency: home });
  } catch {
    return null; // empty or over-long: refused, never cut
  }
  const ac = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let raw: unknown;
  try {
    raw = await Promise.race([
      deps.client(dto, { signal: ac.signal }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          ac.abort();
          reject(new Error('personalise timeout'));
        }, deps.timeoutMs ?? PERSONALISE_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  const v = validatePersonalise(raw, { transcript: dto.transcript, home, allowedCategoryIds: PERSONALISE_ALLOWED_CATEGORY_IDS });
  return v.ok && v.answer.action !== 'NONE' ? v.answer : null;
}
