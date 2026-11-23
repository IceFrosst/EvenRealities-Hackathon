# Project status

_Last updated: 2026-11-23_

## Implemented
- Repository scaffold (README, status file, `.gitignore`, pending architecture-council record). No application code yet.
- Hackathon brief documented from the DoraHacks page (retrieved 2026-11-23 23:40 EET):
  - `docs/HACKATHON_BRIEF.md`: tracks, prizes, schedule, judging weights, submission requirements, rules, G2 platform constraints, setup steps, snapshot of builds already submitted.
  - `docs/HACKATHON_QA.md`: organizer answers from all 17 Q&A threads, plus the questions still unanswered.

## Validation
- Docs only; no code, tests, lint, or build exist.
- Brief cross-checked within the page: prize rows sum to $10,000; the sidebar deadline (Nov 29, 21:59 UTC+2) matches the schedule (Nov 29, 23:59 Dubai).

## Blockers / risks
- **Deadline: Nov 29, 2026, 23:59 Dubai (21:59 EET).** Six days from today.
- Project idea and track are not chosen.
- Architecture council (`.pi/architecture-council.json`) is pending: no requirements brief, no seats run.
- Not confirmed here whether the owner has registered for the hackathon on DoraHacks.
- The DoraHacks page can change (more sponsor prizes, Q&A answers). The docs are a snapshot; re-check before submitting.
- Field is crowded in Telegram triage and crypto tickers (see the snapshot in the brief); no Track 04 build was visible.

## Next
1. Owner: confirm DoraHacks registration; choose the idea and main track.
2. Write the requirements brief, then run the architecture council (or record an owner waiver) and write `SPEC.md` and `.pi/INVARIANTS.md`.
3. Install the Even Hub CLI and simulator, start from the official minimal template, and prove one line of text and one input work.
4. Re-check the Q&A tab for the unanswered items (simulator mic input, kickoff recording, community channel).
