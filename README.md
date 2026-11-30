# Two Cents

<p align="center">
  <a href="https://www.youtube.com/watch?v=t4N-QNBCcrQ"><img src="docs/media/video-thumb.jpg" alt="Two Cents demo video on YouTube (2 minutes)" width="800"></a>
  <br><sub><b>Demo video (2 min, YouTube):</b> click to play.</sub>
</p>

<p align="center">
  <a href="https://two-cents-backend.two-cents-backend.workers.dev/#/demo"><img src="docs/media/two-cents-demo.gif" alt="Two Cents running in the G2 lens simulator: ask about headphones for 150 euros, the lens says NO because a savings goal would come up short, one tap saves it for later, payday arrives and the same question becomes YES" width="800"></a>
  <br><sub>Real recording of the live production demo (sample data). Click to try it yourself.</sub>
</p>

**Ask your glasses "Can I afford this?" and get a yes or no from your own budget, at a glance. The AI decides, from your budget numbers; an on-device engine answers when the AI is off or unreachable.**

Built for **Heads Up: Even Realities Hackathon** (DoraHacks), **Track 04: AI Assistants & Work**, for the **Even Realities G2** smart glasses (576 x 288 monochrome display).

- **Live demo (G2 lens simulator beside the phone app):** <https://two-cents-backend.two-cents-backend.workers.dev/#/demo>
- **Live phone companion app:** <https://two-cents-backend.two-cents-backend.workers.dev/#/app>
- **Even Hub (Even Realities app store):** published to Even Hub and **waiting for review** since 2026-11-30 (package `com.twocents.g2`, version 1.0.0). Once approved it installs from Even Hub inside the Even Realities app. Packaged build: [`store/two-cents-1.0.0.ehpk`](store/two-cents-1.0.0.ehpk). Listing kit in [`store/`](store/LISTING.md). Privacy policy: [`PRIVACY.md`](PRIVACY.md).
- **Demo video (2 min):** <https://www.youtube.com/watch?v=t4N-QNBCcrQ>
- **Architecture:** [ARCHITECTURE.md](ARCHITECTURE.md)

> **Not financial advice.** Two Cents is read-only. It never holds funds, starts payments or places trades. Billing runs in Stripe **test mode** only: no real charges.

Code lives in `pocketcap/`. That was the project's working codename before it was named Two Cents. Some older documents still use the codename. The Even Hub package ID is `com.twocents.g2` (renamed from `com.pocketcap.g2` before publication).

**Contents:** [Try it in 60 seconds](#try-it-in-60-seconds) | [Judging criteria map](#how-it-maps-to-the-judging-criteria) | [Architecture](#architecture) | [For reviewers](#for-reviewers-human-or-ai) | [Disclosures and limits](#disclosures-and-honest-limits) | [Roadmap](#roadmap) | [Feature requests](#feature-requests-for-even-hub) | [Licence](#licence)

---

## Why it belongs on glasses

**Who it is for.** Picture Lina, 29: paid once a month, saving for a laptop, with about €50 free to spend before payday. At the till her question is not "what is my balance?" but "does this break my plan?". Lina is an illustrative persona, not a real user, and no tester count is claimed. The thin cushion behind her question is common: in 2025, 29.2% of people in the EU could not cover an unexpected expense ([Eurostat, 11 November 2026](https://ec.europa.eu/eurostat/en/web/products-eurostat-news/w/ddn-20261111-1)). That figure measures the cushion, not impulse buying.

The moment is small and happens with your hands full: you are at a till or a shop shelf and wonder if you can spend this. Two Cents answers on the lens in three short lines, for example:

```text
NO · €150.00 · Electronics
Goal €100.00 short
Tap: Save for later
```

With an AI route on (the demo page, the plan, or your own key), **one AI call decides**: the verdict, the amount, the item and the short explanation are the model's, and the lens shows the verdict line first, then the explanation wrapped over the free lines, then the hint. A price in another currency is converted with live ECB rates and shows both (`NO · $150 ≈ €138.89`). The AI can be wrong: on a hard subset of 49 test questions the model we ship got 40 right, with no wrong YES, and a few NOs that were arguably too strict (see [`tools/afford-eval/COMPARISON.md`](tools/afford-eval/COMPARISON.md); that is not overall accuracy). If no AI route is set up, or the call fails (offline, timeout, rate limit, invalid reply), the on-device engine answers silently with a template sentence, and the answer is labelled on-device.

A "no" can be parked with one tap and rechecked after payday. A cash purchase is logged in two steps (preview, then confirm) and can be undone. Nothing here needs long dictation.

Three more lens flows are built on the `feat/lens-flows` branch (not merged to `main`, not deployed, not tested on glasses; English only):

- **Spending session.** Say `tonight, fifty euros`, then items such as `drinks, twelve`. A tap removes the last item, a double tap ends the session and offers to log the total as one pending hold that lowers safe to spend. The session and its holds survive app switches, and the phone lists pending session holds with Remove. Code: `pocketcap/src/session/`, `pocketcap/src/shell/spendingSession.ts`, `pocketcap/src/shell/lensRouter.ts`.
- **Personalise by voice.** Change one setup item per sentence: a category limit, a goal target, a goal date, add a goal, pause a goal, or payday. An on-device grammar reads the sentence first. Only when it finds nothing, and a plan or own key is set, the app asks `POST /v1/personalise`. The lens shows the change and its cost or effect; a tap applies it and a tap within 5 seconds undoes it. Code: `pocketcap/src/personalise/`, `pocketcap/src/shell/personalise.ts`, `handlePersonalise` in `backend/src/index.ts`.
- **Demo Speak button.** On `#/demo` a Speak button beside the Say box uses the browser's own speech recognition; the recognised text goes the same way as typed text. Code: `pocketcap/src/app/demoVoice.ts`, `demoVoiceView.ts`.

### What the lens shows

The on-device answer fits in three short lines on the 576 x 288 monochrome display; an AI answer is the verdict line, up to three wrapped lines of the model's explanation (an ellipsis when it is longer) and the hint line. These are screenshots of the live demo's lens simulator on sample data, taken **before the AI-first change**, so they show the on-device engine's answer; with the AI the verdict line is the same style and the lines below it are the AI's own words.

| You ask | The lens answers |
|---|---|
| "headphones for 150 euros" | <img src="docs/media/lens-no.png" alt="NO · €150.00 · Electronics / Goal €100.00 short / Tap: Save for later" width="420"> |
| One tap on the temple or ring | <img src="docs/media/lens-saved.png" alt="NO · €150.00 · Electronics / Goal €100.00 short / Saved for later" width="420"> |
| "groceries 18.50" | <img src="docs/media/lens-yes-groceries.png" alt="YES · €18.50 · Groceries / Leaves €31.50 safe / Hold to ask again" width="420"> |
| "headphones" (no price) | <img src="docs/media/lens-clarify.png" alt="CLARIFY / Say the price, e.g. 40 euros / Hold to ask again" width="420"> |
| The same headphones after payday | <img src="docs/media/lens-yes-payday.png" alt="YES · €150.00 · Electronics / Leaves €100.00 safe / Hold to ask again" width="420"> |
| Groceries while bank data is stale | <img src="docs/media/lens-refresh.png" alt="REFRESH · €18.50 · Groceries / Data uncertain: refresh first / Hold to ask again" width="420"> |

### The phone app

Setup, reports and the read-only AI chat live on the phone. Screenshots from production with sample data.

| Home | Spending | AI chat |
|---|---|---|
| <img src="docs/media/app-home.png" alt="Home: safe to spend €50 until payday, quick actions, seven-day spending" width="260"> | <img src="docs/media/app-spending.png" alt="Spending: the month by category with limits" width="260"> | <img src="docs/media/app-chat.png" alt="AI chat: asks for consent, then answers from your own numbers" width="260"> |


---

## Try it in 60 seconds

No setup, no account. Open the [live demo](https://two-cents-backend.two-cents-backend.workers.dev/#/demo). It shows a simulated G2 lens (576 x 288) on **sample data** next to the phone app. The sample profile has €50.00 free to spend before payday and a protected savings goal. The steps below were run against the live site on 2026-11-29.

> The steps below were written and run against the on-device engine. With the demo AI reachable, the verdicts and amounts should match for these phrases, but the lens wording (`Goal €100.00 short`, `Leaves €31.50 safe`) is the AI's own and will differ; the on-device wording appears when the AI is not reachable. The AI can be wrong.

1. **Ask a "no".** Tap **Headphones, €150** (or type `headphones for 150 euros` in *Say* and press *Ask*). The lens shows `NO · €150.00 · Electronics`, then `Goal €100.00 short` and `Tap: Save for later`. Below it, a card explains why in plain words.
2. **Save it for later.** Tap **Save for later**. The line under the lens reads "Saved items: 1".
3. **Ask a "yes".** Tap **Groceries, €18.50**. The lens shows `YES · €18.50 · Groceries` and `Leaves €31.50 safe`.
4. **See a missing price.** Tap **Headphones, no price said**. The lens shows `CLARIFY` and asks you to say the price. The app never guesses an amount.
5. **Change the situation.** Tap **Payday came early: +€200**, then ask the €150 headphones again. The same question now gives `YES · €150.00 · Electronics`, `Leaves €100.00 safe`. Tap **Bank data is out of date**, then ask groceries: the lens shows `REFRESH` and `Data uncertain: refresh first`, because stale data is never trusted. **Back to the start** resets the sample.
6. **Try your own phrase.** Type something like `coffee 4 euros` or `taxi 35 euros`. The answer comes from the demo AI when the server is reachable, and from the on-device engine otherwise. The exact output for custom phrases was not checked for this guide, so expect a YES, NO or CLARIFY, not a specific one.
7. **Phone app (optional).** The first run of the phone app asks you to pick the Two Cents plan or your own AI key. The plan button opens a Stripe **sandbox** page (test mode, no card, email prefilled). That page was not completed for this guide, so the next screens are described from the test suite, not from a live run. Per `pocketcap/tests/browser/shell-ui.actions.mjs`, Home then offers three tiles: **Check a purchase**, **Log cash** and **Saved for later**. In the sample profile, **Log cash** with `12.50` previews `Cash on hand €50.00 → €37.50` and shows one button, `Log €12.50 cash`. Nothing is logged until you press it. After logging, an **Undo** toast appears; the ledger never undoes the same entry twice (`pocketcap/tests/m4.cash.test.ts`).

Voice: on glasses you hold the temple or ring and speak. The browser demo uses typed text instead. Real speech and real hardware are not verified (see [limits](#disclosures-and-honest-limits)).

---

## How it maps to the judging criteria

| Criterion (weight) | Evidence | Where to check |
|---|---|---|
| **Usefulness on G2 (30%)** | One everyday question ("Can I afford this?") answered in three lens lines. The verdict is YES, NO, CLARIFY or REFRESH_REQUIRED, and a NO carries the exact shortfall. Hands-free by design: voice in, no typing. Not tested on hardware. | [Live demo](https://two-cents-backend.two-cents-backend.workers.dev/#/demo), `pocketcap/src/shell/checkoutSession.ts`, `pocketcap/tests/m3.shell.test.ts` |
| **Read and write (25%)** | Read: verdict from a short phrase, with a local parser and an optional AI parse. Write: one-tap **Save for later**, then **Recheck**; cash entries use preview, confirm and undo, with idempotency keys so a repeated tap never double-counts. Smart defaults: a phrase with a price but no recognisable category is still answered (falls back to a shopping category). | `pocketcap/src/cash/ledger.ts`, `pocketcap/src/checkout/wishlist.ts`, `pocketcap/tests/m4.cash.test.ts`, `pocketcap/tests/m4.integration.test.ts`, `pocketcap/src/interpret/` |
| **Technical execution (20%)** | Deployed end to end on a Cloudflare Worker with a static front end. Typecheck passes in both packages. 90 Vitest files (74 app + 16 backend): 2,848 app tests (2,842 pass, 6 fail, see [Known failing tests](#known-failing-tests)) and 907 backend tests (all pass). Zero-dependency Worker and relay; 2 runtime dependencies in the app. | `backend/src/index.ts`, `backend/test/`, `pocketcap/tests/`, [commands](#verify-it-yourself) |
| **UX for display and voice (15%)** | Layout rules for 576 x 288: container coordinates inside the display, a 999 UTF-8 byte cap per text container and a 36 display-unit line heuristic, checked across seven scripts. Seven input languages (en, zh, hi, es, ar, fr, bn) with Unicode bidi isolation for Arabic amounts. Glyph shaping and pixel fit are not tested, and Hindi, Arabic and Bengali glyphs were missing in simulator screenshots. | `pocketcap/src/shell/layout576x288.ts`, `pocketcap/src/i18n/bidi.ts`, `pocketcap/tests/m1.i18n-layout.test.ts`, `pocketcap/tests/m6.integration.test.ts` |
| **Business potential and safety (10%)** | Safety: read-only by design, no funds held, no advice; an AI never moves money, and the answer is labelled with who gave it (AI or on-device); a fail-closed egress boundary sends only allowlisted fields; setup, bills, cash entries and any own key are encrypted on the device; Worker responses are `no-store`; billing is test mode. Business: a $2/month plan with a 14-day trial (test mode) or bring-your-own-key; the plan is the only revenue idea. There are no user numbers and no demand evidence yet. Overlap with existing apps is documented, not hidden. | `ARCHITECTURE.md` (sections 2 and 4), `backend/BILLING.md`, `pocketcap/src/interpret/egress.ts`, `pocketcap/src/checkout/guard.ts`, `docs/research/POCKETCAP_LLM_COMPETITORS.md` |

---

## Architecture

Two Cents is **AI-first with a deterministic fallback**. The AI is trusted to decide the purchase answer, so the guard rails are around it, not over it:

1. **AI decides when a route is on.** One `/v1/afford` call (`openai/gpt-6.1-terra`, reasoning off) gets the question and a bounded budget summary and returns verdict, amount, item, lens line and explanation under a strict schema with secret/PII scrubbing. The app shows that answer as received; there is no deterministic override. Foreign prices are converted by the model with live ECB rates the Worker adds. It is the fastest of the models that were accurate enough in the eval (p50 about 2.4 s, p95 about 3.1 s in the final run), and it can still be wrong.
2. **Deterministic on-device engine as the fallback.** Safe-to-spend, event-time solvency (every bill due before payday is checked in date order), protected savings goals, category caps and bounded reconciliation (`safeMin` / `safeMax`; if the two bounds disagree the answer is CLARIFY) run on the device in integer minor units (cents) for `EUR`, `USD` and `GBP`, with no floating-point money math. It answers when no AI route is set up or the AI call fails (network, timeout, 429/402/5xx, invalid reply), silently and labelled on-device. It also computes the safe-to-spend numbers the AI is given.
3. **Two optional AI modes and a fail-closed privacy boundary.**
   - **Two Cents Plan** ($2/month after a 14-day trial; Stripe **test mode** in this build): the Worker's AI answers purchases, reads what you say, answers read-only chat questions and transcribes voice. On the public demo page the sample data is answered without a plan (capped per day).
   - **Your own API key (BYOK):** OpenAI, Anthropic or OpenRouter, no subscription, same features. Purchase answers need the session consent because the budget summary leaves the phone.
   - Neither is required. The engine still answers every purchase.
   - **What leaves the device:** only what a feature needs, and only after a mode is chosen. A purchase answer sends the question and the budget summary (safe to spend, bills, goals, limits, optional note), never raw transactions or account identifiers; without the consent only the words are sent for parsing. AI chat and voice ask for permission each session. Read-only bank and exchange credentials never go to an AI.
   - **Stateless and encrypted:** Worker responses use `Cache-Control: no-store`, and the Worker never logs prompts, transcripts, keys or balances.

```text
[ Even G2 576x288 Lens (Even Hub SDK) ] <---> [ Phone Companion Web App (pocketcap/) ]
                    \                                         /
                     v                                       v
    +---------------------------------------------------------------------+
    |  On-Device Core and Fallback Engine (Integer Minor Units, No Network)|
    |  - Event-time solvency, protected goals, category caps, cash ledger |
    |  - Local 7-language parser + verified-facts templates + bidi/RTL    |
    |  - Read-only Checkout & Wishlist | Idempotent Cash Confirm / Undo   |
    +----------------------------------+----------------------------------+
                                       | (optional, explicit consent)
                  +--------------------+--------------------+
                  v                                         v
  [ Cloudflare Worker (backend/) ]              [ Vercel Relay (relay/) ]
  - Serves static SPA + /v1/* API               - Zero-dep egress proxy for
  - /v1/interpret & /v1/explain (strict schema)   ether.fi MCP (403 on CF)
  - /v1/afford, /v1/chat (plan or BYOK)
  - /v1/stt (opt-in PCM -> WAV)
  - /v1/fx/rates, /v1/billing/*
  - /v1/etherfi/*, /v1/connect/*, /v1/onchain/balance
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the module map, the egress matrix and the security invariants.

**Data sources.** The demo runs on a sample profile. The build also contains read-only connectors for ether.fi (through the relay) and for Bitpanda, Coinbase and Bybit (`backend/CONNECTORS.md`). The exchange connectors are checked only against documented specs, not live accounts (see limits). Nothing here connects to a bank.

---

## For reviewers (human or AI)

### Where to look first

| Topic | File or folder |
|---|---|
| Verdict engine (pure math) | `pocketcap/src/engine/evaluatePurchase.ts`, `solvency.ts`, `reconcile.ts` |
| Lens shell (576 x 288, mic, taps) | `pocketcap/src/shell/layout576x288.ts`, `shellController.ts`, `checkoutSession.ts`, `micCapture.ts` |
| Save for later and cash ledger | `pocketcap/src/checkout/wishlist.ts`, `pocketcap/src/cash/ledger.ts` |
| Privacy boundary (what AI may see) | `pocketcap/src/interpret/egress.ts`, `pocketcap/src/checkout/guard.ts`, `backend/src/guard.ts`, `backend/src/validate.ts` |
| Worker routes | `backend/src/index.ts` (router), `backend/README.md` (route table) |
| Even Hub manifest and permissions | `pocketcap/app.json` |
| Tests | `pocketcap/tests/` (`m2.engine`, `m3.*`, `m4.*`, `m6.*`, `interpret.egress`), `backend/test/` |
| Claims with evidence links | `pocketcap/claims.json`, `pocketcap/README.md` |

Worker routes (from `backend/src/index.ts`): `GET /health`, `POST /v1/interpret`, `/v1/personalise` (on the `feat/lens-flows` branch), `/v1/explain`, `/v1/afford`, `/v1/chat` (enabled by `CHAT_ENABLED=1`), `/v1/stt`, `GET /v1/fx/rates`, `/v1/billing/{config,checkout,confirm,status,cancel,portal}`, `/v1/etherfi/{register,token,refresh,balance,transactions}`, `/v1/onchain/balance`, `/v1/connect/{bitpanda,coinbase,bybit}/{verify,balances,transactions}`.

### Verify it yourself

Requirements: Node.js 22+ and npm.

```bash
npm run install:all   # installs pocketcap/ and backend/
npm run typecheck     # both packages; passes
npm run build         # builds pocketcap/dist; run this before the app tests
npm run test:backend  # 16 files, 907 tests; all pass
npm run test:app      # 74 files, 2,848 tests; see the known failures below
npm run dev           # local demo at http://localhost:5173/#/demo
npm --prefix backend run dev   # Worker locally via Wrangler
```

Counts: `find pocketcap/tests -name '*.test.ts' | wc -l` gives 74 and `find backend/test -name '*.test.ts' | wc -l` gives 16. Without `npm run build`, four more bundle-scan tests fail because `pocketcap/dist/` does not exist.

### Known failing tests

After a build, `npm run test:app` reports 6 failing files (2,842 of 2,848 tests pass). They are listed here as found; this README change did not touch code or tests.

- `pocketcap/tests/m8.submission.test.ts` ("full submission audit passes on this repository") is **expected** to fail. It audits owner-supplied submission inputs and internal evidence that is not in the public tree.
- Five more fail on this tree: `exchange.onboarding.test.ts`, `hostedAi.test.ts`, `m4.integration.test.ts` (a regex over `main.ts` wiring), `product.ui.test.ts` (disclaimer count) and `shell.ui.test.ts`. `PROJECT_STATUS.md` records three of them (hostedAi, M4 wiring, product.ui) as failing on `main` before this change. They look like tests that lag the UI copy, not engine faults, but they have not been investigated one by one.

### Other files you may notice

- `PROJECT_STATUS.md` is a long working log kept by the owner. Treat this README as the current summary; test counts in the log were true on the date written and have since changed.
- `SPEC.md` is the original M1 to M8 design under the old codename PocketCap. `.pi/` holds internal planning and review records. `run-eval.sh` and `tools/` are owner scripts for offline evaluation experiments and a catalogue scan; the app does not need them.
- `pocketcap/README.md` was written for an earlier synthetic-only build (it says provider routes are mocks). Where it differs from this file, this file and `ARCHITECTURE.md` are newer.

---

## Disclosures and honest limits

### Prior work
No project work on Two Cents existed before **November 23, 2026**. All code, tests and design assets were created during the hackathon window.

### AI-assisted coding
Code in this repository was authored with AI coding agents under the owner's direction, with independent second-model reviews across milestones and automated test and security gates.

### Demo data and safety
The live demo uses a sample profile. Billing is Stripe test mode, so no real charge happens. No user funds are held, and nothing in the build starts a payment or a trade. No API keys or secrets are committed; production secrets live in Cloudflare Worker secrets. Test files contain fake key-shaped strings to test the scrubbers.

### Honest limits (not claimed as verified)
- **The AI decides and can be wrong.** With an AI route on, the verdict is the model's and nothing overrides it. On the eval's hard subset (49 questions picked because an earlier model failed them) the shipped model was right on 40 (81.6%) with no wrong YES, 3 false NOs, and it adds totals or assumes a currency on ambiguous multi-price questions. Ten foreign-currency questions converted correctly. This is not overall accuracy, the labels are ours, and nothing was run with a real user. Numbers and method: [`tools/afford-eval/COMPARISON.md`](tools/afford-eval/COMPARISON.md). The engine answers only as the fallback, so it is not a safety net behind the AI.
- **Latency and rate limits:** the AI answer took about 2.4 s (p50) in the eval and the OpenRouter account allows 20 requests per minute per model; a 429 falls back silently to the engine.
- **Demo AI cost control:** the demo page's AI runs without a plan under a daily cap of 300 requests plus a per-IP limit; when it is spent the demo answers with the engine.
- **Physical G2 hardware:** not yet tested on physical Even G2 glasses. The ring and the temple press are not tested.
- **EvenHub Simulator (0.9.5 on WSL):** English, Chinese, Spanish and French lens cards rendered on 576 x 288. Hindi, Arabic and Bengali glyphs were missing in sampled screenshots, WSL PulseAudio returned zero PCM bytes, and the touchpad Save did not fire in the tested simulator flow.
- **Lens flows (branch only):** the spending session, personalise by voice and the demo Speak button are built on `feat/lens-flows`, which is not merged or deployed. `/v1/personalise` exists only after the Worker is deployed; until then personalise runs on the on-device grammar alone. The personalise app side has an open independent review with must-fix items (see `PROJECT_STATUS.md`). The demo Speak button has not had an independent review.
- **Lens flows, English only:** session cues, personalise and the two new lens lines (`Or say: dining limit 200 euros`, `Tap: save · Hold: change limit`) work in English only.
- **Phone and goals:** the phone shows and edits only the first protected goal. A goal added by voice counts in safe to spend but is not listed on the phone. Pausing the only goal leaves no goal on the phone and there is no resume; only the 5-second undo restores it.
- **Demo Speak button:** it uses the browser's speech service, and the browser may send the audio to its own vendor. Firefox gets a disabled button. Real speech was not tested with it.
- **Real speech:** the voice route (`/v1/stt`) reached its upstream transcriber with a test tone, but real speech was not tested.
- **Paired timing trial:** latency harness numbers come from desktop browser runs, not a human phone-versus-glasses study.
- **i18n review:** non-English copy was drafted with AI assistance and has not been checked by native speakers. Some non-English lens reason lines fall back to the verdict word, while action hints and explanations remain English.
- **Billing mode:** the optional $2/month plan (14-day trial) runs in Stripe **test mode** only (`STRIPE_MODE=test`). Completing the Stripe page, the customer portal and cancellation with a card are not verified.
- **Exchange connectors:** the live read-only wire formats for Coinbase, Bitpanda and Bybit have unit tests against documented specs and remain flagged for live-account verification (`backend/CONNECTORS.md`).
- **Public wallet balance:** `/v1/onchain/balance` works on production for all seven networks (checked 2026-11-30 in EUR, USD and GBP). It relies on free public data providers with fallbacks; if all of them refuse, it returns `502 balance_unavailable` rather than a guessed number.
- **Test suite:** 6 app test files fail on this tree (see [Known failing tests](#known-failing-tests)).
- **Package:** the packaged Even Hub build is committed: [`store/two-cents-1.0.0.ehpk`](store/two-cents-1.0.0.ehpk) (package `com.twocents.g2`, built with `evenhub pack app.json dist --sdk-ver 0.0.16`). The same build is submitted for review on Even Hub.
- **Demand:** no user numbers or customer research exist. Similar apps exist; see `docs/research/POCKETCAP_LLM_COMPETITORS.md`. This submission does not claim to be first.

---

## Roadmap

- **Everyday bank accounts.** Next is read-only connection to the banks people already use (for example Revolut, Swedbank, SEB, Luminor and Paysera) through a licensed open-banking provider, so the verdict runs on your real current account. Production access to bank data needs provider review, business verification and a contract, and there was not enough time to complete that within the hackathon week. This build therefore ships with read-only ether.fi and exchange connectors, public wallets on seven networks, and a sample profile.
- **Reaching everyday users.** Beta testers now, everyday banks next, then publication on Even Hub (`com.twocents.g2`) for every G2 owner.
- **Real-device checks.** Test on physical G2 glasses and the ring, and run the paired phone-versus-glasses timing trial (`docs/research/bench/PAIRED_TRIAL_PROTOCOL.md`). Both are listed as outstanding in `PROJECT_STATUS.md`.

---

## Feature requests for Even Hub

Things we ran into while building. Each one cites where it was recorded, and each may have a cause on our side that we did not rule out.

1. **Simulator touchpad click.** In our tested flow a touchpad click reached the bridge but did not trigger Save. Source: `PROJECT_STATUS.md`, "EvenHub Simulator 0.9.5 booted PocketCap on WSL".
2. **Simulator microphone on WSL.** PulseAudio returned no PCM bytes, so voice could not be tested end to end. The docs say the simulator accepts microphone input; a documented Linux and WSL setup would help. Source: `PROJECT_STATUS.md` (same section) and "Platform facts found while checking".
3. **Simulator fonts.** Hindi, Arabic and Bengali glyphs were missing in 576 x 288 screenshots while English, Chinese, Spanish and French rendered. Source: `PROJECT_STATUS.md` (same section).
4. **Simulator ring and temple input.** The simulator has no IMU and no ring-versus-temple input, so those paths cannot be shown without glasses. Source: `PROJECT_STATUS.md`, "Platform facts found while checking".
5. **Wake word to open an app.** Apps are foreground-only, so you must open Two Cents before asking. A trigger phrase spoken by the wearer that launches a chosen app would make the checkout moment fully hands-free. Source: owner request; foreground-only rule in the Even Hub FAQ.

---

## Repository structure

| Path | Role | Docs |
|---|---|---|
| `pocketcap/` | Even G2 lens shell and phone companion app, deterministic engine, 7-locale i18n, 74 test files | [pocketcap/README.md](pocketcap/README.md) |
| `backend/` | Cloudflare Worker API (`/v1/*`, `/health`) and static asset host, 16 test files | [backend/README.md](backend/README.md) |
| `relay/` | Zero-dependency Vercel serverless relay for ether.fi OAuth and MCP egress | [relay/README.md](relay/README.md) |
| `docs/` | Brand assets, hackathon brief and Q&A, research notes and design specs | [docs/brand/README.md](docs/brand/README.md) |
| `ARCHITECTURE.md` | System topology, privacy and egress matrix, module map | [ARCHITECTURE.md](ARCHITECTURE.md) |
| `SPEC.md` | Original M1 to M8 baseline specification (codename PocketCap) | [SPEC.md](SPEC.md) |

---

## Licence

**GNU Affero General Public License v3.0 only** ([LICENSE](LICENSE), SPDX `AGPL-3.0-only`).

You may use, study, modify and share this code. If you run a modified version as a network service, the AGPL requires you to offer your users the corresponding source code of that version. Third-party dependencies keep their own licences (the two runtime dependencies, `@evenrealities/even_hub_sdk` and `jose`, are MIT and compatible). The AGPL does not grant any trademark rights in the "Two Cents" name or logo.
