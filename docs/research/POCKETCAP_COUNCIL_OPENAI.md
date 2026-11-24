# PocketCap architecture council — OpenAI seat

Independent read-only critique, `openai-codex/gpt-6.1-sol`, run `c4d65beb-263c-4d41-aeda-0b95a3ae2c4b`, on the requirements recorded in [the council brief](POCKETCAP_COUNCIL_BRIEF.md). This is the coordinator’s summary of the completed seat, not a council decision. No SDK, device, provider or test execution was verified by the reviewer.

## Design recommendations

- Keep the foreground checkout loop usable without a provider: parse and confirm exact integer EUR cents; evaluate a versioned immutable budget snapshot; render verified verdict and facts. Explain in parallel once those facts are known. Do not let a model change the verdict, figures or ledger. Consider letting the model select and order verified facts, then render exact amounts locally; how much AI-authored wording to allow is still a design decision.
- Compute solvency at each relevant event time and by funding scope, not just the end-of-month total. Define which inflows qualify. Own-account transfers are not expenses but can affect available cash in the funding account. Track both preexisting and incremental goal shortfalls; whether an unrelated unprotected bucket may be spent from during a preexisting shortfall remains open.
- Establish balance basis and represent plausible reconciliation alternatives if a hold, debit and bill reserve might refer to the same payment. If every bounded scenario supports the same verdict, use it; if the verdict changes or the unknowns are unbounded, clarify or refresh. Never infer stable transaction identities from amount alone.
- Keep reads separate from writes. Save-for-later affects no money. Cash preview is non-mutating; confirm and undo use operation IDs with replay-safe results, rejecting reuse with different input. A cash purchase uses the cash ledger; don't deduct it from the bank account a second time.
- Measure menu-to-PTT, speech-end-to-authoritative-card, clarification and AI explanation/fallback independently. Compare identical cold-start tasks against the phone, distinguishing simulator from hardware. Treat tail percentile estimates as uncertain on small samples. Capture speech duration, token usage and failed attempts when estimating cost. Don't treat the reviewer's suggested trial count as a release requirement.
- Use labeled synthetic EUR fixtures and no bank credentials for the contest. If no secure storage is proven, label fixture mode session-only. Before any live pilot verify consent, approved retained fields, key lifecycle, logs/backups and deletion. Never silently reroute the selected model or expose raw bank history.

## Regression cases to carry into the council synthesis

| Fixture | Expected result |
|---|---|
| €1,000 booked, €100 hold and €100 bill that may be one or two payments, €700 floor, €150 candidate | €750 after purchase if one payment, €650 if two; clarify/refresh before a verdict. |
| €100 available, €120 bill tomorrow, €100 payday after the bill | Cannot approve on the basis of a positive end-of-window balance. |
| Goal needs €200; baseline covers €180, purchase reduces capacity by €10 | Show a €20 existing shortfall worsening to €30; NO. |
| €10 candidate, category A has €5 left and B has €50 | Clarify the category before deciding. |
| Confirm €12 cash twice, undo twice | One expense and one compensating entry; no duplicate debits. |
| Withdraw €100 to cash, then spend €12 from cash | Transfer spend €0; reported spend €12; consolidated assets decrease only €12. |
| Save/recheck the same item; explanation provider fails or returns unsupported claims | No spend or reserve from saving/rechecking; unchanged verdict and figures; verified-facts fallback and no provider switch. |

The above are proposed tests, not passing results. Full council acceptance remains pending.
