# PocketCap M7 harness results — snapshot of 2026-11-25

**Read this first.** Every number below is harness pipeline overhead measured on the main development PC (Linux, Node v22, headless Chromium), with mock provider and speech routes that answer almost instantly, or with no route at all. None of it is Even G2 hardware, official-simulator, real-provider, real-speech or phone latency, and nothing here supports any phone-versus-glasses claim. The human paired trial in `PAIRED_TRIAL_PROTOCOL.md` has not been run.

What the numbers are good for: showing that the app's own pipeline (parse, deterministic verdict, card build, local BFF hop) adds only a few milliseconds, so real latency will be dominated by the things not measured here: the glasses' Bluetooth round trip, real speech recognition and real provider calls.

How to reproduce:

- Node: `npm --prefix pocketcap run bench:harness -- --trials 30 --out <folder>`
- Browser: see the header of `pocketcap/tests/browser/m7-latency.mjs` (keyless mode against the production build; mock mode against the mock dev server and mock BFF).

Limits of the measurement points: menu-to-ready starts when the shell controller is constructed, not at a launcher tap; input-to-card starts at a mark placed just before submit; speech-end starts when the shell registers the capture, slightly after the button release; the speech clip is synthetic and the mock transcript is scripted.

---

# Part 1 — Node harness, 30 trials per scenario



**Harness pipeline overhead with mock routes. Not device, simulator, provider or speech latency.**

**Harness pipeline overhead with no provider or speech route. Not device, simulator, provider or speech latency.**

### Run | scenario: fixture_yes_fresh_start | environment: node_harness | routes: keyless | device: Node v22.23.4 linux x64 (in-process pipeline) | input: fixture | collected by: automated | at: 2026-11-25T20:02:02.273Z | trials=30

> Harness pipeline overhead with no provider or speech route. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 30 | 0.30 | 0.79 | 0.22 | 4.69 |
| inputToCardMs | 30 | 0.63 | 2.19 | 0.45 | 4.51 |
| speechEndToCardMs | 0 | – | – | – | – |
| speechEndToTranscriptMs | 0 | – | – | – | – |
| transcriptToCardMs | 0 | – | – | – | – |
| clarificationToCardMs | 0 | – | – | – | – |
| cardToExplanationMs | 0 | – | – | – | – |

- Trials in this run: 30
- Error rate (no card): 0/30 (0.0%)
- Clarification rate: 0/30 (0.0%)
- Fallback rate (provider-route trials): n/a (no trials)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._

### Run | scenario: fixture_no | environment: node_harness | routes: keyless | device: Node v22.23.4 linux x64 (in-process pipeline) | input: fixture | collected by: automated | at: 2026-11-25T20:02:02.273Z | trials=30

> Harness pipeline overhead with no provider or speech route. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 1 | 0.26 | 0.26 | 0.26 | 0.26 |
| inputToCardMs | 30 | 0.48 | 0.73 | 0.41 | 1.05 |
| speechEndToCardMs | 0 | – | – | – | – |
| speechEndToTranscriptMs | 0 | – | – | – | – |
| transcriptToCardMs | 0 | – | – | – | – |
| clarificationToCardMs | 0 | – | – | – | – |
| cardToExplanationMs | 0 | – | – | – | – |

- Trials in this run: 30
- Error rate (no card): 0/30 (0.0%)
- Clarification rate: 0/30 (0.0%)
- Fallback rate (provider-route trials): n/a (no trials)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._

### Run | scenario: fixture_clarify | environment: node_harness | routes: keyless | device: Node v22.23.4 linux x64 (in-process pipeline) | input: fixture | collected by: automated | at: 2026-11-25T20:02:02.273Z | trials=30

> Harness pipeline overhead with no provider or speech route. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 1 | 0.32 | 0.32 | 0.32 | 0.32 |
| inputToCardMs | 30 | 0.36 | 0.60 | 0.33 | 1.03 |
| speechEndToCardMs | 0 | – | – | – | – |
| speechEndToTranscriptMs | 0 | – | – | – | – |
| transcriptToCardMs | 0 | – | – | – | – |
| clarificationToCardMs | 30 | 0.36 | 0.60 | 0.33 | 1.03 |
| cardToExplanationMs | 0 | – | – | – | – |

- Trials in this run: 30
- Error rate (no card): 0/30 (0.0%)
- Clarification rate: 30/30 (100.0%)
- Fallback rate (provider-route trials): n/a (no trials)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._

### Run | scenario: mock_speech_no | environment: node_harness | routes: mock | device: Node v22.23.4 linux x64 (in-process pipeline) | input: mock_speech | collected by: automated | at: 2026-11-25T20:02:02.273Z | trials=30 | injected mock delay: explain 0 ms, speech 0 ms

> Harness pipeline overhead with mock routes. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 1 | 0.28 | 0.28 | 0.28 | 0.28 |
| inputToCardMs | 0 | – | – | – | – |
| speechEndToCardMs | 30 | 3.60 | 11.21 | 2.36 | 23.97 |
| speechEndToTranscriptMs | 30 | 2.61 | 10.53 | 1.79 | 23.37 |
| transcriptToCardMs | 30 | 0.69 | 6.36 | 0.57 | 8.06 |
| clarificationToCardMs | 0 | – | – | – | – |
| cardToExplanationMs | 0 | – | – | – | – |

- Trials in this run: 30
- Error rate (no card): 0/30 (0.0%)
- Clarification rate: 0/30 (0.0%)
- Fallback rate (provider-route trials): n/a (no trials)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._

### Run | scenario: provider_route_no_claude | environment: node_harness | routes: mock | device: Node v22.23.4 linux x64 (in-process pipeline) | input: fixture | collected by: automated | at: 2026-11-25T20:02:02.273Z | trials=30 | injected mock delay: explain 0 ms, speech 0 ms

> Harness pipeline overhead with mock routes. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 1 | 0.39 | 0.39 | 0.39 | 0.39 |
| inputToCardMs | 30 | 0.76 | 0.94 | 0.60 | 1.09 |
| speechEndToCardMs | 0 | – | – | – | – |
| speechEndToTranscriptMs | 0 | – | – | – | – |
| transcriptToCardMs | 0 | – | – | – | – |
| clarificationToCardMs | 0 | – | – | – | – |
| cardToExplanationMs | 30 | 2.02 | 10.69 | 1.30 | 11.34 |

- Trials in this run: 30
- Error rate (no card): 0/30 (0.0%)
- Clarification rate: 0/30 (0.0%)
- Fallback rate (provider-route trials): 0/30 (0.0%)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._

### Run | scenario: provider_route_no_openai | environment: node_harness | routes: mock | device: Node v22.23.4 linux x64 (in-process pipeline) | input: fixture | collected by: automated | at: 2026-11-25T20:02:02.273Z | trials=30 | injected mock delay: explain 0 ms, speech 0 ms

> Harness pipeline overhead with mock routes. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 1 | 0.50 | 0.50 | 0.50 | 0.50 |
| inputToCardMs | 30 | 0.78 | 2.92 | 0.50 | 3.04 |
| speechEndToCardMs | 0 | – | – | – | – |
| speechEndToTranscriptMs | 0 | – | – | – | – |
| transcriptToCardMs | 0 | – | – | – | – |
| clarificationToCardMs | 0 | – | – | – | – |
| cardToExplanationMs | 30 | 1.61 | 2.44 | 1.33 | 2.62 |

- Trials in this run: 30
- Error rate (no card): 0/30 (0.0%)
- Clarification rate: 0/30 (0.0%)
- Fallback rate (provider-route trials): 0/30 (0.0%)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._

### Run | scenario: provider_route_no_openrouter | environment: node_harness | routes: mock | device: Node v22.23.4 linux x64 (in-process pipeline) | input: fixture | collected by: automated | at: 2026-11-25T20:02:02.273Z | trials=30 | injected mock delay: explain 0 ms, speech 0 ms

> Harness pipeline overhead with mock routes. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 1 | 0.37 | 0.37 | 0.37 | 0.37 |
| inputToCardMs | 30 | 0.70 | 0.82 | 0.64 | 0.82 |
| speechEndToCardMs | 0 | – | – | – | – |
| speechEndToTranscriptMs | 0 | – | – | – | – |
| transcriptToCardMs | 0 | – | – | – | – |
| clarificationToCardMs | 0 | – | – | – | – |
| cardToExplanationMs | 30 | 1.50 | 2.59 | 1.26 | 3.13 |

- Trials in this run: 30
- Error rate (no card): 0/30 (0.0%)
- Clarification rate: 0/30 (0.0%)
- Fallback rate (provider-route trials): 0/30 (0.0%)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._

### Run | scenario: provider_route_no_claude_scripted_failures_30pct | environment: node_harness | routes: mock | device: Node v22.23.4 linux x64 (in-process pipeline) | input: fixture | collected by: automated | at: 2026-11-25T20:02:02.273Z | trials=30 | injected mock delay: explain 0 ms, speech 0 ms

> Harness pipeline overhead with mock routes. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 1 | 0.40 | 0.40 | 0.40 | 0.40 |
| inputToCardMs | 30 | 0.73 | 0.80 | 0.55 | 0.92 |
| speechEndToCardMs | 0 | – | – | – | – |
| speechEndToTranscriptMs | 0 | – | – | – | – |
| transcriptToCardMs | 0 | – | – | – | – |
| clarificationToCardMs | 0 | – | – | – | – |
| cardToExplanationMs | 30 | 1.46 | 2.53 | 1.25 | 2.68 |

- Trials in this run: 30
- Error rate (no card): 0/30 (0.0%)
- Clarification rate: 0/30 (0.0%)
- Fallback rate (provider-route trials): 9/30 (30.0%)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._


---

# Part 2 — Headless Chromium, production build, keyless (10 trials per scenario)



**Harness pipeline overhead with no provider or speech route. Not device, simulator, provider or speech latency.**

### Run | scenario: fixture_yes | environment: browser_harness | routes: keyless | device: Headless Chromium 151.0.7922.34 browser harness (linux) | input: fixture | collected by: automated | at: 2026-11-25T20:00:39.893Z | trials=10

> Harness pipeline overhead with no provider or speech route. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 1 | 8.30 | 8.30 | 8.30 | 8.30 |
| inputToCardMs | 10 | 0.80 | 3.20 | 0.60 | 3.20 |
| speechEndToCardMs | 0 | – | – | – | – |
| speechEndToTranscriptMs | 0 | – | – | – | – |
| transcriptToCardMs | 0 | – | – | – | – |
| clarificationToCardMs | 0 | – | – | – | – |
| cardToExplanationMs | 0 | – | – | – | – |

- Trials in this run: 10
- Error rate (no card): 0/10 (0.0%)
- Clarification rate: 0/10 (0.0%)
- Fallback rate (provider-route trials): n/a (no trials)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._

### Run | scenario: fixture_no | environment: browser_harness | routes: keyless | device: Headless Chromium 151.0.7922.34 browser harness (linux) | input: fixture | collected by: automated | at: 2026-11-25T20:00:39.893Z | trials=10

> Harness pipeline overhead with no provider or speech route. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 0 | – | – | – | – |
| inputToCardMs | 10 | 0.50 | 0.70 | 0.50 | 0.70 |
| speechEndToCardMs | 0 | – | – | – | – |
| speechEndToTranscriptMs | 0 | – | – | – | – |
| transcriptToCardMs | 0 | – | – | – | – |
| clarificationToCardMs | 0 | – | – | – | – |
| cardToExplanationMs | 0 | – | – | – | – |

- Trials in this run: 10
- Error rate (no card): 0/10 (0.0%)
- Clarification rate: 0/10 (0.0%)
- Fallback rate (provider-route trials): n/a (no trials)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._

### Run | scenario: fixture_clarify | environment: browser_harness | routes: keyless | device: Headless Chromium 151.0.7922.34 browser harness (linux) | input: fixture | collected by: automated | at: 2026-11-25T20:00:39.893Z | trials=10

> Harness pipeline overhead with no provider or speech route. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 0 | – | – | – | – |
| inputToCardMs | 10 | 0.40 | 0.60 | 0.40 | 0.60 |
| speechEndToCardMs | 0 | – | – | – | – |
| speechEndToTranscriptMs | 0 | – | – | – | – |
| transcriptToCardMs | 0 | – | – | – | – |
| clarificationToCardMs | 10 | 0.40 | 0.60 | 0.40 | 0.60 |
| cardToExplanationMs | 0 | – | – | – | – |

- Trials in this run: 10
- Error rate (no card): 0/10 (0.0%)
- Clarification rate: 10/10 (100.0%)
- Fallback rate (provider-route trials): n/a (no trials)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._


---

# Part 3 — Headless Chromium, mock dev server and mock BFF (9 trials per scenario)



**Harness pipeline overhead with mock routes. Not device, simulator, provider or speech latency.**

**Harness pipeline overhead with no provider or speech route. Not device, simulator, provider or speech latency.**

### Run | scenario: fixture_yes | environment: browser_harness | routes: keyless | device: Headless Chromium 151.0.7922.34 browser harness (linux) | input: fixture | collected by: automated | at: 2026-11-25T20:00:31.749Z | trials=9

> Harness pipeline overhead with no provider or speech route. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 1 | 5.10 | 5.10 | 5.10 | 5.10 |
| inputToCardMs | 9 | 0.80 | 3.60 | 0.60 | 3.60 |
| speechEndToCardMs | 0 | – | – | – | – |
| speechEndToTranscriptMs | 0 | – | – | – | – |
| transcriptToCardMs | 0 | – | – | – | – |
| clarificationToCardMs | 0 | – | – | – | – |
| cardToExplanationMs | 0 | – | – | – | – |

- Trials in this run: 9
- Error rate (no card): 0/9 (0.0%)
- Clarification rate: 0/9 (0.0%)
- Fallback rate (provider-route trials): n/a (no trials)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._

### Run | scenario: fixture_no | environment: browser_harness | routes: keyless | device: Headless Chromium 151.0.7922.34 browser harness (linux) | input: fixture | collected by: automated | at: 2026-11-25T20:00:31.749Z | trials=9

> Harness pipeline overhead with no provider or speech route. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 0 | – | – | – | – |
| inputToCardMs | 9 | 0.70 | 1.00 | 0.40 | 1.00 |
| speechEndToCardMs | 0 | – | – | – | – |
| speechEndToTranscriptMs | 0 | – | – | – | – |
| transcriptToCardMs | 0 | – | – | – | – |
| clarificationToCardMs | 0 | – | – | – | – |
| cardToExplanationMs | 0 | – | – | – | – |

- Trials in this run: 9
- Error rate (no card): 0/9 (0.0%)
- Clarification rate: 0/9 (0.0%)
- Fallback rate (provider-route trials): n/a (no trials)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._

### Run | scenario: fixture_clarify | environment: browser_harness | routes: keyless | device: Headless Chromium 151.0.7922.34 browser harness (linux) | input: fixture | collected by: automated | at: 2026-11-25T20:00:31.749Z | trials=9

> Harness pipeline overhead with no provider or speech route. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 0 | – | – | – | – |
| inputToCardMs | 9 | 0.50 | 0.80 | 0.30 | 0.80 |
| speechEndToCardMs | 0 | – | – | – | – |
| speechEndToTranscriptMs | 0 | – | – | – | – |
| transcriptToCardMs | 0 | – | – | – | – |
| clarificationToCardMs | 9 | 0.50 | 0.80 | 0.30 | 0.80 |
| cardToExplanationMs | 0 | – | – | – | – |

- Trials in this run: 9
- Error rate (no card): 0/9 (0.0%)
- Clarification rate: 9/9 (100.0%)
- Fallback rate (provider-route trials): n/a (no trials)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._

### Run | scenario: provider_route_no_claude | environment: browser_harness | routes: mock | device: Headless Chromium 151.0.7922.34 browser harness (linux) | input: fixture | collected by: automated | at: 2026-11-25T20:00:31.749Z | trials=9

> Harness pipeline overhead with mock routes. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 0 | – | – | – | – |
| inputToCardMs | 9 | 0.50 | 0.70 | 0.40 | 0.70 |
| speechEndToCardMs | 0 | – | – | – | – |
| speechEndToTranscriptMs | 0 | – | – | – | – |
| transcriptToCardMs | 0 | – | – | – | – |
| clarificationToCardMs | 0 | – | – | – | – |
| cardToExplanationMs | 9 | 14.50 | 14.80 | 13.80 | 14.80 |

- Trials in this run: 9
- Error rate (no card): 0/9 (0.0%)
- Clarification rate: 0/9 (0.0%)
- Fallback rate (provider-route trials): 0/9 (0.0%)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._

### Run | scenario: mock_speech_scripted_cycle | environment: browser_harness | routes: mock | device: Headless Chromium 151.0.7922.34 browser harness (linux) | input: mock_speech | collected by: automated | at: 2026-11-25T20:00:31.749Z | trials=9

> Harness pipeline overhead with mock routes. Not device, simulator, provider or speech latency.

| Metric | timed n | median ms | p95 ms | min ms | max ms |
|---|---|---|---|---|---|
| menuToReadyMs | 0 | – | – | – | – |
| inputToCardMs | 0 | – | – | – | – |
| speechEndToCardMs | 9 | 5.60 | 6.70 | 5.00 | 6.70 |
| speechEndToTranscriptMs | 9 | 4.80 | 6.10 | 4.50 | 6.10 |
| transcriptToCardMs | 9 | 0.60 | 1.00 | 0.40 | 1.00 |
| clarificationToCardMs | 3 | 5.10 | 6.20 | 5.10 | 6.20 |
| cardToExplanationMs | 0 | – | – | – | – |

- Trials in this run: 9
- Error rate (no card): 0/9 (0.0%)
- Clarification rate: 3/9 (33.3%)
- Fallback rate (provider-route trials): n/a (no trials)

_Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row's statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route._
