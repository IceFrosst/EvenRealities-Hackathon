/**
 * The words of every personalise lens card (English only). Pure: three lines as text. The lens flow
 * (shell/personalise.ts) builds the card through `buildG2CardViewModel`, which sanitises and clips every line to 36
 * display units. Goal names are the person's own words: they are shortened here and sanitised there.
 */
import type { NoneReason } from './resolve.ts';
import type { Proposal } from './effect.ts';

export interface CardText {
  readonly headline: string;
  readonly reason: string;
  readonly hint: string;
}

export const HINT_SPEAK = 'Hold to speak';
export const HINT_PROPOSED = 'Tap: apply · Hold: say again';
export const HINT_APPLIED = 'Tap: undo (5 s)';
/** The example the lens gives (the ready card, shell/constants.ts READY_SAY_HINT, says it too). */
export const EXAMPLE_PHRASE = 'dining limit 200 euros';

export const proposedCard = (p: Proposal): CardText => ({ headline: `CHANGE · ${p.title}`, reason: p.effectLine, hint: HINT_PROPOSED });

/** After the tap: `expired` is the card once the 5 seconds to undo are over. */
export const appliedCard = (p: Proposal, expired = false): CardText => ({
  headline: `DONE · ${p.title}`,
  reason: p.effectLine,
  hint: expired ? HINT_SPEAK : HINT_APPLIED,
});

export const undoneCard = (): CardText => ({ headline: 'UNDONE · nothing changed', reason: 'Your setup is as it was', hint: HINT_SPEAK });

export const nothingFoundCard = (): CardText => ({ headline: "Didn't catch a change", reason: `Try: ${EXAMPLE_PHRASE}`, hint: HINT_SPEAK });

export const cancelledCard = (): CardText => ({ headline: 'Cancelled', reason: 'Nothing was changed', hint: HINT_SPEAK });

export const askGoalCard = (names: readonly string[]): CardText => ({
  headline: 'Which goal?',
  reason: names.slice(0, 3).join(' · '),
  hint: 'Hold to say its name',
});

export const noGoalCard = (): CardText => ({ headline: 'No goal yet', reason: 'Try: goal bike 400 euros by June', hint: HINT_SPEAK });

export const noChangeCard = (reason: NoneReason, name?: string): CardText => {
  switch (reason) {
    case 'SAME':
      return { headline: 'Already set', reason: name !== undefined ? `${name} is already like that` : 'It is already like that', hint: HINT_SPEAK };
    case 'ALREADY_PAUSED':
      return { headline: 'Already paused', reason: name !== undefined ? `${name} is not protected` : 'That goal is not protected', hint: HINT_SPEAK };
    case 'BELOW_SAVED':
      return { headline: "Can't go that low", reason: 'The goal has more saved than that', hint: HINT_SPEAK };
    case 'BAD_DATE':
      return { headline: 'That date does not work', reason: 'Try: move my goal to March', hint: HINT_SPEAK };
    case 'DUPLICATE_GOAL':
      return { headline: 'That goal exists', reason: name !== undefined ? `${name} is already a goal` : 'A goal has that name', hint: HINT_SPEAK };
    case 'BAD_NAME':
    case 'INVALID':
    case 'NOT_A_CHANGE':
      return nothingFoundCard();
  }
};

export const undoRefusedCard = (why: 'LATE' | 'CHANGED'): CardText => ({
  headline: "Can't undo",
  reason: why === 'LATE' ? 'The 5 seconds are over' : 'Your setup changed since',
  hint: HINT_SPEAK,
});

export const setupChangedCard = (): CardText => ({ headline: 'Setup changed', reason: 'Say the change again', hint: HINT_SPEAK });

export const notAppliedCard = (): CardText => ({ headline: "Couldn't apply that", reason: 'Nothing was changed', hint: HINT_SPEAK });
