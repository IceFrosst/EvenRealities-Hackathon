import type { SupportedCurrency } from '../contracts/index.ts';

/** One spoken item of a session. Integer minor units only. */
export interface SessionItem {
  readonly id: string;
  /** Short, sanitised, lower case: the spoken words without the amount. */
  readonly label: string;
  readonly amountCents: number;
  readonly categoryId?: string;
}

/** ACTIVE: items can be added or dropped. END: waiting for "log it" or "discard". */
export type SessionPhase = 'ACTIVE' | 'END';

export const SESSION_CUES = ['tonight', 'today', 'this evening', 'night out', 'trip'] as const;
export type SessionCue = (typeof SESSION_CUES)[number];
/** The label of a session is its cue in upper case. */
export type SessionLabel = Uppercase<SessionCue>;

export interface SpendingSession {
  readonly id: string;
  readonly label: SessionLabel;
  /** Budget in integer minor units, > 0. */
  readonly budgetCents: number;
  readonly currency: SupportedCurrency;
  readonly phase: SessionPhase;
  readonly items: readonly SessionItem[];
  /** Next item number (ids are `${session.id}:${seq}`), so an id is never reused after a drop. */
  readonly seq: number;
  readonly createdAtIso: string;
}

export const MAX_SESSION_ITEMS = 50;
