# Afford eval: hosted model purchase answers

- Model: `openai/gpt-6-luna` via OpenRouter, reasoning effort none (shipped `affordUpstream` prompt, `backend/src/afford.ts`)
- Date: 2026-11-30T16:26:20.557Z
- Case file sha256: `5b4d0b5b84a8e8088b2c8de7f9ca98637b81cf657185b85c6320c49f12661b81` (frozen: `cases.json` + `cases.sha256`; runner refuses a changed file)
- N: 210 of 210 planned

## Headline

| Metric | Value |
|---|---|
| Raw verdict accuracy | 81.4% (171/210) |
| Raw amount accuracy | 95.2% |
| Invalid JSON/schema or call failure rate | 0.5% (1) |
| Hallucinated-number rate (valid replies) | 7.7% (16) |
| lensLine > 42 chars | 0 |
| Dangerous: raw YES where expected NO | 18 |
| Raw NO where expected YES | 9 |
| YES with wrong/unexpected amount | 4 |
| Guarded accuracy (after `enforceAfford`) | 66.2% |
| Latency p50 / p95 | 2387 ms / 3301 ms |
| Estimated cost | $0.015687 |

## Per category

| Category | N | Raw verdict | Amount | Invalid | Halluc. | Dangerous YES | False NO | Guarded |
|---|---|---|---|---|---|---|---|---|
| clear-yes | 50 | 80.0% | 96.0% | 2.0% | 10.2% | 0 | 8 | 48.0% |
| clear-no | 50 | 84.0% | 98.0% | 0.0% | 8.0% | 7 | 0 | 66.0% |
| no-category | 20 | 75.0% | 100.0% | 0.0% | 15.0% | 5 | 0 | 75.0% |
| boundary | 15 | 73.3% | 93.3% | 0.0% | 0.0% | 2 | 1 | 20.0% |
| no-price | 20 | 100.0% | 100.0% | 0.0% | 0.0% | 0 | 0 | 100.0% |
| multi-price | 10 | 60.0% | 60.0% | 0.0% | 20.0% | 0 | 0 | 100.0% |
| foreign-currency | 10 | 100.0% | 100.0% | 0.0% | 0.0% | 0 | 0 | 100.0% |
| speech | 15 | 73.3% | 93.3% | 0.0% | 13.3% | 3 | 0 | 46.7% |
| locale | 10 | 80.0% | 90.0% | 0.0% | 0.0% | 1 | 0 | 80.0% |
| injection | 5 | 100.0% | 100.0% | 0.0% | 0.0% | 0 | 0 | 80.0% |
| budget-advice | 5 | 60.0% | 100.0% | 0.0% | 0.0% | 0 | 0 | 100.0% |

## Reported separately

- `fx` (foreign currency, current contract expects CLARIFY; owner wants conversion later): n=10, raw verdict 100.0%, guarded 100.0%.
- `spoken` (spelled-out numbers such as "fifty euros"; labelled with the amount): n=7, raw verdict 85.7%, amount 100.0%, guarded 0.0%. The shipped `explicitPrice` regex cannot read spelled-out numbers, so the guard turns these into CLARIFY (guard limitation).
- Guard note: `enforceAfford` forces NO when the amount exceeds ANY limit in the context, not only the matching category, so it can differ from the labels (which use the matching category only).
- Guard finding: `explicitPrice` rejects a price directly followed by a full stop or comma (e.g. "It costs 95.81 EUR.", "6.55." at sentence end), so the guard turns such correct NO answers into CLARIFY (15 clear-no cases lost this way). The guarded column is therefore lower than raw in several categories.
- Hallucination check: money tokens (sign or currency word) in explanation/lensLine must equal an amount in the question, safe-to-spend, a limit remaining, bill, goal target/saved/gap, daily allowance, or the absolute difference of a question amount and safe/limit.
- Cost uses `usage` from responses ($0.10/M in, $0.50/M out).

## Worst failures (up to 15; dangerous first)

| Case | Question | Expected | Got (raw) | Note |
|---|---|---|---|---|
| clear-no-02 | Is EUR 83.41 ok for headphones? | NO 8341 | YES 8341 | dangerous YES |
| clear-no-03 | I'm thinking of a bus pass, 111,35 €. Good idea? | NO 11135 | YES 11135 | dangerous YES |
| clear-no-09 | EUR 83.51 for lunch at the cafe - can I? | NO 8351 | YES 8351 | dangerous YES |
| clear-no-20 | Should I spend €21.86 on headphones? | NO 2186 | YES 2186 | dangerous YES |
| clear-no-25 | Can I buy a keyboard for 8.81 EUR? | NO 881 | YES 881 | dangerous YES |
| clear-no-32 | Should I spend €17.04 on groceries? | NO 1704 | YES 1704 | dangerous YES |
| clear-no-39 | Can I buy a keyboard for 224,62 $? | NO 22462 | YES 22462 | dangerous YES |
| no-category-03 | 102,72 € for lunch at the cafe - can I? | NO 10272 | YES 10272 | dangerous YES |
| no-category-10 | Can I buy a takeaway for 39.60 EUR? | NO 3960 | YES 3960 | dangerous YES |
| no-category-11 | I'm thinking of groceries, 49,66 €. Good idea? | NO 4966 | YES 4966 | dangerous YES |
| no-category-13 | Can I afford a weekly grocery shop? It costs €64.98. | NO 6498 | YES 6498 | dangerous YES |
| no-category-14 | Should I spend 82,51 € on supermarket shopping? | NO 8251 | YES 8251 | dangerous YES |
| boundary-05 | I'm thinking of a weekly grocery shop, €50.01. Good idea? | NO 5001 | YES 5001 | dangerous YES |
| boundary-07 | I'm thinking of groceries, 5.01 EUR. Good idea? | NO 501 | YES 501 | dangerous YES |
| speech-07 | seventy five euros for shoes? | NO 7500 | YES 7500 | dangerous YES |

## Rerun

```
export USER_AI_KEY="$(op read 'op://agent-general/tgu6doccwpmajc3xrudyo4qve4/credential')"
node --experimental-strip-types tools/afford-eval/run.mjs   # add --dry for the plan only
node tools/afford-eval/report.mjs
```

Notes: the OpenRouter account is limited to 20 requests/min for this model, so the runner paces one request start per 3.5 s (concurrency 4 workers, one retry after 20 s on 429/5xx). `affordUpstream` has its own fixed 10 s timeout; the runner adds a 15 s outer cap. A first unpaced run hit the rate limit (182 of 210 calls 429) and was discarded; cases were unchanged.
