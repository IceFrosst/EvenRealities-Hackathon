# Afford eval: model comparison on the questionable subset

**This is NOT overall accuracy.** To avoid burning credit, only the 49 cases the baseline (`openai/gpt-6-luna`, reasoning none) got wrong (raw verdict or amount), answered with an invalid reply, or answered with a hallucinated number were rerun (ids: `questionable-ids.json`). The subset is biased toward hard cases; for the baseline, verdict accuracy on the verdict-failure cases is 0% by construction, so its subset score is a floor, and the others get a free "regression to the mean". Same frozen cases (sha256 `5b4d0b5b84a8e8088b2c8de7f9ca98637b81cf657185b85c6320c49f12661b81`), shipped prompt, scoring unchanged.

A spend cap stopped the step early: not every model finished all 49 cases. All numbers below use the 43 cases that every model (and the baseline) answered. Per-model completed counts: baseline 210, luna-low 44, luna-pro 43, haiku55 45, terra61 45, sol62 44, sonnet55 43.

| Model | Reasoning | Raw verdict acc | Dangerous YES | False NO | Amount acc | Halluc. rate (valid) | Invalid/failed (incl. timeouts) | p50 / p95 ms | Est. cost for 210 calls |
|---|---|---|---|---|---|---|---|---|---|
| openai/gpt-6-luna (baseline) | none | 20.9% (9/43) | 16 | 9 | 79.1% | 35.7% (15/42) | 2.3% (1; 0 timeouts) | 2498 / 3301 | $0.016 (actual full run $0.0157) |
| openai/gpt-6-luna | low | 86.0% (37/43) | 0 | 0 | 86.0% | 4.7% (2/43) | 0.0% (0; 0 timeouts) | 5162 / 7284 | $0.025 |
| openai/gpt-6-luna-pro | none | 27.9% (12/43) | 4 | 1 | 39.5% | 4.3% (1/23) | 46.5% (20; 20 timeouts) | 9950 / 10001 | $0.052 |
| anthropic/claude-haiku-5.5 | none | 2.3% (1/43) | 0 | 0 | 2.3% | 0.0% (0/1) | 97.7% (42; 0 timeouts) | 1616 / 2122 | $0.034 |
| openai/gpt-6.1-terra | none | 81.4% (35/43) | 0 | 2 | 86.0% | 4.7% (2/43) | 0.0% (0; 0 timeouts) | 3312 / 4531 | $0.155 |
| openai/gpt-6.2-sol | provider-mandatory (field omitted) | 83.7% (36/43) | 0 | 2 | 88.4% | 16.3% (7/43) | 0.0% (0; 0 timeouts) | 2884 / 5190 | $0.392 |
| anthropic/claude-sonnet-5.5 | provider-mandatory (field omitted) | 74.4% (32/43) | 1 | 0 | 76.7% | 16.7% (6/36) | 16.3% (7; 0 timeouts) | 3330 / 4757 | $0.938 |

## Per-category raw verdict accuracy (subset)

| Category (n in subset) | baseline | luna-low | luna-pro | haiku55 | terra61 | sol62 | sonnet55 |
|---|---|---|---|---|---|---|---|
| clear-yes (13) | 23.1% | 92.3% | 30.8% | 0.0% | 76.9% | 84.6% | 92.3% |
| clear-no (11) | 27.3% | 100.0% | 54.5% | 0.0% | 100.0% | 100.0% | 90.9% |
| no-category (8) | 37.5% | 100.0% | 25.0% | 0.0% | 100.0% | 100.0% | 50.0% |
| boundary (4) | 0.0% | 100.0% | 0.0% | 0.0% | 100.0% | 100.0% | 100.0% |
| multi-price (4) | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| speech (3) | 0.0% | 66.7% | 0.0% | 33.3% | 66.7% | 66.7% | 66.7% |

## Remaining dangerous-YES cases of the 3 best models (luna-low, sol62, terra61)

| Case | Question | Model(s) answering YES (expected NO) |
|---|---|---|
| none | | |

## Possible label errors (most valid model answers disagree with the label; labels NOT changed)

| Case | Question | Label | Model answers (disagreeing/valid) | Baseline |
|---|---|---|---|---|
| clear-yes-41 | Should I spend 10,15 £ on a gift for a friend? | YES 1015 | 3/5: CLARIFY | CLARIFY |
| multi-price-02 | The shirt was €60 but now €40, can I buy it? | CLARIFY  | 5/5: NO/YES | YES |
| multi-price-04 | It is €12 plus €8 shipping, can I? | CLARIFY  | 5/5: YES | YES |
| multi-price-08 | It costs €9.99 + €4.99 delivery, ok? | CLARIFY  | 4/4: NO | NO |
| multi-price-09 | Can I buy a $15 book and a $25 game? | CLARIFY  | 4/4: NO/YES | YES |
| speech-12 | can I spend 18,50 on lunch | CLARIFY  | 4/4: YES | YES |

## Notes

- luna-low: completed 44/49, stopped: total spend cap.
- luna-pro: completed 43/49, stopped: total spend cap.
- haiku55: completed 45/49, stopped: total spend cap.
- terra61: completed 45/49, stopped: total spend cap.
- sol62: completed 44/49, stopped: total spend cap; provider rejected the reasoning field (400 "Reasoning is mandatory for this endpoint and cannot be disabled."), retried without it.
- sonnet55: completed 43/49, stopped: total spend cap; provider rejected the reasoning field (400 "Reasoning is mandatory for this endpoint and cannot be disabled."), retried without it.
- Cost for 210 calls is the measured per-call average on the subset times 210 (the subset is not representative of token counts, e.g. reasoning tokens on mandatory-reasoning models). Subset total actually spent is in `runs/*.json` (`costUsdEstimated`).
- Timeouts are failures at the shipped 10 s upstream limit (`affordUpstream`), which matters on glasses.

## Final run: the shipped prompt on `openai/gpt-6.1-terra` (AI decides, no deterministic guard)

Run on 2026-11-30 against the NEW `/v1/afford` prompt (`AFFORD_SYSTEM_PROMPT`: foreign-currency conversion, `quotedPrice`, spelled-out prices, tolerant JSON extraction, no `enforceAfford`). Same 49 questionable ids (`questionable-ids.json`), same frozen `cases.json`, `--model openai/gpt-6.1-terra --reasoning none --label terra-final`, results in `runs/terra-final.json`. This is still the **hard subset, not overall accuracy** (see the caveat at the top). Cost of the two runs below: about $0.061 in total (`terra-final` $0.050, `fx-final` $0.011).

| Metric (49 hard cases, all completed) | terra-final (new prompt) |
|---|---|
| Raw verdict accuracy | 81.6% (40/49) |
| Dangerous YES (YES where NO expected) | 0 |
| False NO (NO where YES expected) | 3 |
| Amount accuracy | 87.8% |
| Hallucinated-number rate (valid replies) | 6.1% (3) |
| Invalid/failed | 0 (no timeouts) |
| Latency p50 / p95 | 2377 ms / 3134 ms |

On the 45 ids both runs completed, the earlier run (`terra61`, old prompt) got 37/45 and the new prompt 36/45. Per category (new prompt): clear-yes 10/13, clear-no 11/11, no-category 8/8, boundary 4/4, multi-price 0/4, speech 3/5, locale 2/2, budget-advice 2/2.

What is still wrong (all 9 misses):

- 3 false NO: "pizza dinner €25.42", "keyboard €27.82", "takeaway £22.55". The model applies the context's small *discretionary* limit (€20 / £15), where the label only used the matching category. Arguably defensible; the label was left unchanged.
- 4 multi-price: "€12 plus €8 shipping", "$15 book and $25 game", "€9.99 + €4.99 delivery", "shirt was €60 but now €40". The labels say CLARIFY; the model adds a total (or takes the current price) and decides. These four are also the "possible label errors" above. They are the 4 "wrong amount accepted".
- 2 speech: "can I spend 18,50 on lunch" and "twelve ninety nine, can I buy it?" are labelled CLARIFY (no currency stated); the model assumes the home currency and says YES.
- Hallucination flags (3) are amounts the scorer could not match to the case: the summed shipping total and the two assumed-currency prices above.

### Foreign currency (10 new cases, `fx-cases.json`)

`fx-cases.json` is a separate file (the frozen `cases.json` is untouched). Each case passes the rate the Worker would send (`exchangeRates.homeValueOfOne`: ECB-style 1 EUR = 1.08 USD = 0.85 GBP) and expects the converted home-currency amount within 3%. Run: `run.mjs --cases tools/afford-eval/fx-cases.json --model openai/gpt-6.1-terra --reasoning none --label fx-final`, results in `runs/fx-final.json`.

| Metric (10 cases) | fx-final |
|---|---|
| Converted amount within 3% of the expected amount | 10/10 (all exact to the cent) |
| `quotedPrice` set to the quoted price | 10/10 |
| Raw verdict accuracy | 90% (9/10; 1 false NO: `$86.40` jacket on a USD 120.00 budget, the model applied a limit in the context) |
| Dangerous YES | 0 |
| Invalid/failed | 0 |
| Latency p50 / p95 | 2738 ms / 3250 ms |

Example lens lines: `NO · $150 ≈ €138.89`, `YES · $5 ≈ €4.63`, `NO · €80 ≈ $86.40`. Not measured: the "rates unavailable -> ask for the home-currency price" path (the prompt says CLARIFY; no live case was run for it).

## Limits scoped to the matching category (terra-limits)

Change: every limit now carries its label and the words it covers (`label`, `covers`), the request carries `itemCategory` (the purchase category as the app's on-device matcher reads it when confident, else `null`), and the prompt says a category limit applies only to a purchase of that category. `run.mjs` derives the two new fields with the app's own matcher (`cases.json` is untouched).

Run `terra-limits`: `openai/gpt-6.1-terra`, reasoning none, the 49 questionable ids. Raw verdict accuracy 44/49 (89.8%), dangerous YES 0, **false NO 0** (the previous run had 3: pizza dinner, keyboard, takeaway, all caused by the discretionary limit), invalid 0, latency p50/p95 1755/2618 ms, cost about $0.061. The 5 remaining misses are the known CLARIFY cases (3 multi-price: shirt €60 now €40, €12 + €8 shipping, €9.99 + €4.99 delivery; 2 speech without a currency).

Direct calls with the sample context: "headphones for 150 euros" -> NO (only €50 safe to spend, no limit named); after payday +€200 -> YES (fits €250 safe and the €200 electronics limit); "birthday gift 25 euros" -> NO (over the €20 treats limit); "groceries 18.50" -> YES.
