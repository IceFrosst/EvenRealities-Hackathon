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
