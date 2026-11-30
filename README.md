# Two Cents

<p align="center">
  <a href="https://two-cents-backend.two-cents-backend.workers.dev/#/demo"><img src="docs/media/two-cents-demo.gif" alt="Two Cents in the G2 lens simulator: headphones for 150 euros give NO (the headphones exceed your 50 euro safe-to-spend amount), one tap saves it, payday arrives, the same question gives YES (leaving 100 euros until payday)" width="780"></a>
  <br><sub>Recording of the live demo (sample data, 2026-11-30). Click to try it.</sub>
</p>

**Ask your glasses "Can I afford this?" and get YES or NO, with the reason, from your own budget in one look.**

Built for **Heads Up: Even Realities Hackathon** (DoraHacks), **Track 04: AI Assistants & Work**, for the **Even Realities G2** (576 x 288 monochrome display).

- **Live demo (G2 lens simulator beside the phone app):** <https://two-cents-backend.two-cents-backend.workers.dev/#/demo>
- **Demo video (2 min):** <https://www.youtube.com/watch?v=t4N-QNBCcrQ> (recorded before the AI-first change; see the note below)
- **Even Hub status:** build 1.0.0 (`com.twocents.g2`) **submitted for review on 2026-11-30**, not yet approved. Package: [`store/two-cents-1.0.0.ehpk`](store/two-cents-1.0.0.ehpk). Listing: [`store/LISTING.md`](store/LISTING.md). Privacy: [`PRIVACY.md`](PRIVACY.md).
- Phone companion app: <https://two-cents-backend.two-cents-backend.workers.dev/#/app>

**What it does (read and write in seconds):**

1. **Ask by voice.** Say "headphones for 150 euros" (or "$150": foreign prices are converted with live rates).
2. **Read one thing.** The lens shows `NO · €150`, one line of reason and the next action. Three short lines.
3. **Write with one tap.** Tap saves a NO for later. After payday, hold to ask again and the answer can turn YES.

> **After the deadline (Nov 29-30).** The hackathon deadline was 2026-11-29 23:59 Dubai (19:59 UTC). The code at the deadline is the git tag [`submission-2026-11-29`](https://github.com/IceFrosst/EvenRealities-Hackathon/tree/submission-2026-11-29) (commit `2c6f572`). The live demo runs a **newer build**. Everything below was done after the tag. Judges who score only pre-deadline work should use the tag.
>
> - Wallet balances on all seven networks fixed (key-less RPC fallbacks, Solana USDC account, price-quote fallbacks).
> - Even Hub submission: package `com.twocents.g2` 1.0.0, listing kit, privacy policy; submitted for review 2026-11-30.
> - **AI-first purchase answer:** one `/v1/afford` call on `openai/gpt-6.1-terra` decides; the on-device engine is the silent fallback. Live FX for foreign prices. Demo AI on the untouched sample without a plan.
> - Limits apply only to the matching category; stale data shows REFRESH without an AI call.
> - Lens flows: spending session, personalise by voice (`/v1/personalise`), demo Speak button (browser speech).
> - Model eval in [`tools/afford-eval/`](tools/afford-eval/COMPARISON.md); test fixes; this README and the demo media.
>
> Full list: `git log --format='%h %ci %s' submission-2026-11-29..HEAD`.

> **Not financial advice.** Two Cents is read-only. It never holds funds, starts payments or places trades. Billing is Stripe **test mode** only.

Code lives in `pocketcap/`, the project's working codename before it was named Two Cents. Some older documents still use it.

**Contents:** [What the lens shows](#what-the-lens-shows) | [Judging criteria map](#how-it-maps-to-the-judging-criteria) | [Try it in 60 seconds](#try-it-in-60-seconds) | [Architecture](#architecture) | [For reviewers](#for-reviewers-human-or-ai) | [Disclosures and limits](#disclosures-and-honest-limits) | [Roadmap](#roadmap) | [Feature requests](#feature-requests-for-even-hub) | [Licence](#licence)

---

## Why it belongs on glasses

Picture Lina, 29: paid once a month, saving for a laptop, about €50 free to spend before payday. At the till her question is not "what is my balance?" but "does this break my plan?". Lina is an illustrative persona, not a real user, and no tester count is claimed. The thin cushion behind her question is common: in 2025, 29.2% of people in the EU could not cover an unexpected expense ([Eurostat, 11 November 2026](https://ec.europa.eu/eurostat/en/web/products-eurostat-news/w/ddn-20261111-1)). That figure measures the cushion, not impulse buying. On impulse buying itself: in a US survey, 81% of consumers had made at least one impulse purchase so far in 2026, and 62% regret their purchases at least some of the time ([PartnerCentric, 1,007 consumers, late March 2026](https://partnercentric.com/blog/impulse-buying-statistics/)).

The moment is small and your hands are full. The answer is the verdict line, the model's reason wrapped over the free lines, then the hint. Nothing needs long dictation. Setup, reports and read-only chat live on the phone.

## What the lens shows

Screenshots of the live demo's lens simulator on sample data, 2026-11-30. AI wording varies between runs ([`docs/media/MEDIA_NOTES.md`](docs/media/MEDIA_NOTES.md) has the steps).

| You do | The lens shows |
|---|---|
| Ask "headphones for $150" (foreign price) | <img src="docs/media/lens-ai-no-fx.png" alt="NO · $150 ≈ €137.69 / $150 is about €137.69, exceeding your €50 safe-to-spend balance. / Tap: Save for later" width="420"> |
| Ask "headphones for 150 euros" | <img src="docs/media/lens-ai-no.png" alt="NO · €150 / The headphones exceed your €50 safe-to-spend balance. / Tap: Save for later" width="420"> |
| Tap to save the NO | <img src="docs/media/lens-ai-saved.png" alt="NO · €150 / The headphones exceed your €50 safe-to-spend balance. / Saved for later" width="420"> |
| Ask "groceries 18.50" | <img src="docs/media/lens-ai-yes.png" alt="YES · €18.50 / It fits your safe-to-spend balance and grocery limit, though it exceeds one day's allowance. / Hold to ask again" width="420"> |
| Say "seventy five euros for shoes" | <img src="docs/media/lens-ai-spoken.png" alt="NO · €75 / The shoes cost €25 more than your €50 safe-to-spend balance. / Tap: Save for later" width="420"> |
| Ask "birthday gift 25 euros" (category limit) | <img src="docs/media/lens-ai-limit.png" alt="NO · €25 / The gift exceeds your €20 remaining Treats & fun limit by €5. / Tap: Save for later" width="420"> |
| Payday +€200, ask the headphones again | <img src="docs/media/lens-yes-payday.png" alt="YES · €150 / It fits your safe-to-spend balance and electronics limit, leaving €100 until payday. / Hold to ask again" width="420"> |
| Ask while bank data is stale (no AI call) | <img src="docs/media/lens-refresh.png" alt="REFRESH · €3.00 · Dining / Data uncertain: refresh first / Hold to ask again" width="420"> |
| Say "headphones" (no price) | <img src="docs/media/lens-clarify.png" alt="CLARIFY · price? / How much do the headphones cost? / Hold to ask again" width="420"> |
| Spending session: "tonight, fifty euros", then items | <img src="docs/media/lens-session.png" alt="NO · €7 over / + taxi €45.00 / Tap: drop · Double tap: end" width="420"> |
| Personalise: "dining limit 200 euros" | <img src="docs/media/lens-personalise.png" alt="CHANGE · Dining limit €200 / Cost: €80 more a month / Tap: apply · Hold: say again" width="420"> |
| Tap to apply (5 s undo) | <img src="docs/media/lens-personalise-done.png" alt="DONE · Dining limit €200 / Cost: €80 more a month / Tap: undo (5 s)" width="420"> |

The lens figures are not photos of glasses. The whole demo page is in [`docs/media/demo-page.png`](docs/media/demo-page.png). Phone app screenshots (sample data):

| Home | Spending | AI chat |
|---|---|---|
| <img src="docs/media/app-home.png" alt="Home: safe to spend €50 until payday, quick actions, seven-day spending" width="260"> | <img src="docs/media/app-spending.png" alt="Spending: the month by category with limits" width="260"> | <img src="docs/media/app-chat.png" alt="AI chat: asks for consent, then answers from your own numbers" width="260"> |

### Lens flows (live since 2026-11-30, after the deadline; English only; not tested on glasses)

- **Spending session.** Say `tonight, fifty euros`, then `drinks, twelve`. A tap removes the last item, a double tap ends the session and offers to log the total as one pending hold. Code: `pocketcap/src/session/`, `pocketcap/src/shell/spendingSession.ts`.
- **Personalise by voice.** One setup change per sentence (a limit, a goal, payday). An on-device grammar reads it first; only if it finds nothing and an AI route is on, `POST /v1/personalise` is asked. A tap applies; a tap within 5 seconds undoes. Code: `pocketcap/src/personalise/`, `handlePersonalise` in `backend/src/index.ts`.
- **Demo Speak button.** Browser speech recognition on `#/demo`; the text then goes the same way as typed text. Code: `pocketcap/src/app/demoVoice.ts`.

---

## How it maps to the judging criteria

Tags: **(deadline)** is in the tagged submission; **(after deadline)** was added after it.

| Criterion (weight) | Evidence | Where to check |
|---|---|---|
| **Usefulness on G2 (30%)** | One everyday question answered in three lens lines: verdict, reason, next action. A NO states the reason in the model's words (for example the amount over). Foreign prices are converted live (after deadline). The tagged build answered with the on-device engine (deadline). Not tested on hardware. | [Live demo](https://two-cents-backend.two-cents-backend.workers.dev/#/demo), `pocketcap/src/shell/checkoutSession.ts`, `pocketcap/tests/m3.shell.test.ts` |
| **Read and write (25%)** | Read: a short spoken or typed phrase gives YES, NO, CLARIFY or REFRESH. Write: one tap **Save for later**, then **Recheck** after payday; cash entries use preview, confirm and undo with idempotency keys (deadline). Session holds and voice setup changes with a 5 s undo (after deadline). | `pocketcap/src/checkout/wishlist.ts`, `pocketcap/src/cash/ledger.ts`, `pocketcap/src/session/`, `pocketcap/src/personalise/`, `pocketcap/tests/m4.cash.test.ts` |
| **Technical execution (20%)** | Deployed on a Cloudflare Worker with a static front end (deadline). AI-first `/v1/afford` with schema validation, scrubbing and silent engine fallback (after deadline). Model eval on 210 frozen cases: [`COMPARISON.md`](tools/afford-eval/COMPARISON.md) (after deadline). Tests: **85 app files, 3,274 tests (3,273 pass, 1 fail)**, **17 backend files, 1,159 tests (all pass)**; typecheck clean in both packages. Zero runtime dependencies in the Worker; 2 in the app. | `backend/src/index.ts`, `backend/test/`, `pocketcap/tests/`, [commands](#verify-it-yourself) |
| **UX for display and voice (15%)** | Layout rules for 576 x 288: coordinates inside the display, a 999 UTF-8 byte cap per container, a 36-unit line heuristic, checked across seven scripts (deadline). Seven input languages with bidi isolation (deadline). AI lines wrap over at most three lines (after deadline). Voice works: the demo Speak button was tested with a real voice (owner, 2026-11-30, after deadline) and the spoken phrase went through the same path as typed text; 108 automated voice tests pass (`demoVoice`, `m5.speech`, `m5.stt`, `stt.live`). Glyph shaping and pixel fit are not tested. | `pocketcap/src/shell/layout576x288.ts`, `pocketcap/src/i18n/bidi.ts`, `pocketcap/tests/m1.i18n-layout.test.ts` |
| **Business potential and safety (10%)** | Read-only, no funds held, no advice; the answer is labelled AI or on-device; a fail-closed egress boundary sends only allowlisted fields; stored data is encrypted on the device; responses are `no-store`; billing is test mode (deadline). Demo AI is capped at 300 requests a day plus a per-IP limit (after deadline). $2/month plan with a 14-day trial (test mode) or bring-your-own-key. No user numbers or demand evidence yet. | `ARCHITECTURE.md` (sections 2 and 4), `PRIVACY.md`, `backend/BILLING.md`, `pocketcap/src/interpret/egress.ts`, `docs/research/POCKETCAP_LLM_COMPETITORS.md` |

---

## Try it in 60 seconds

No setup, no account. Open the [live demo](https://two-cents-backend.two-cents-backend.workers.dev/#/demo). It shows a simulated G2 lens next to the phone app on **sample data**: €50.00 free to spend before payday and a protected savings goal. The first four steps use the AI, so wording varies. Steps 1 to 5 were run against the live site on 2026-11-30 (5 questions, at least 4 s apart).

1. **Ask a NO.** Tap **Headphones, €150**. The lens showed `NO · €150`, "The headphones exceed your €50 safe-to-spend balance by €100." and `Tap: Save for later`.
2. **Save it.** Tap the **Tap** chip (Session row; on glasses, tap the temple). The lens showed `Saved for later`; the line under the phone said "Saved items: 1".
3. **Ask a YES.** Tap **Groceries, €18.50**. The lens showed `YES · €18.50` and a reason that it fits your safe-to-spend balance and groceries limit.
4. **Leave out the price.** Tap **Headphones, no price said**. The lens showed `CLARIFY · price?` and "How much do the headphones cost?".
5. **Change the situation.** Tap **Payday came early: +€200**, then **Headphones, €150**. The lens showed `YES · €150` and "It fits your safe-to-spend balance and electronics limit, with bills and goals already reserved." (the screenshot run said "leaving €100 until payday"). Tap **Bank data is out of date**, type `coffee for 3 euros` and Ask: `REFRESH · €3.00 · Dining`, "Data uncertain: refresh first". No AI call is made for stale data. **Back to the start** resets.
6. **Try your own phrase,** such as `headphones for $150` (`NO · $150 ≈ €137.69` in the screenshot run; the rate changes), `coffee 4 euros`, or press **Speak** and say it (tested with a real voice; needs Chrome, Edge or Safari; typing always works).

Please keep to about one question every few seconds: the AI account allows 20 requests a minute per model. Over that, the demo answers with the on-device engine, so a verdict may look different and plain.

Phone app (optional): the first run asks you to pick the plan or your own AI key. The plan opens a Stripe **sandbox** page that was not completed for this guide.

---

## Architecture

Two Cents is **AI-first with a deterministic fallback**. The AI is trusted to decide the purchase answer, so the guard rails are around it, not over it:

1. **AI decides when a route is on.** One `/v1/afford` call (`openai/gpt-6.1-terra`, reasoning off) gets the question and a bounded budget summary and returns verdict, amount, item, lens line and explanation under a strict schema with secret/PII scrubbing. The app shows that answer as received; there is no deterministic override. Foreign prices are converted by the model with live ECB rates the Worker adds. In the eval it was the fastest of the models that were accurate enough (p50 1.8 s, p95 2.6 s on the hard subset, final run), and it can still be wrong. The AI-first path is new since the deadline; the tagged build answered with the engine.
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

Worker routes (from `backend/src/index.ts`): `GET /health`, `POST /v1/interpret`, `/v1/personalise`, `/v1/explain`, `/v1/afford`, `/v1/chat` (enabled by `CHAT_ENABLED=1`), `/v1/stt`, `GET /v1/fx/rates`, `/v1/billing/{config,checkout,confirm,status,cancel,portal}`, `/v1/etherfi/{register,token,refresh,balance,transactions}`, `/v1/onchain/balance`, `/v1/connect/{bitpanda,coinbase,bybit}/{verify,balances,transactions}`.

### Verify it yourself

Requirements: Node.js 22+ and npm.

```bash
npm run install:all   # installs pocketcap/ and backend/
npm run typecheck     # both packages
npm run build         # builds pocketcap/dist; run this before the app tests
npm run test:backend  # 17 files, 1,159 tests
npm run test:app      # 85 files, 3,274 tests; one known failure below
npm run dev           # local demo at http://localhost:5173/#/demo
npm --prefix backend run dev   # Worker locally via Wrangler
```

Counts: `find pocketcap/tests -name '*.test.ts' | wc -l` and `find backend/test -name '*.test.ts' | wc -l`. Without `npm run build`, the bundle-scan tests fail because `pocketcap/dist/` does not exist. Eval: `tools/afford-eval/` (frozen `cases.json`, results in `runs/`, method in `COMPARISON.md`; a run needs an OpenRouter key).

### Known failing tests

One test fails, as found on a full Linux run on 2026-11-30 (counts above):

- `pocketcap/tests/m8.submission.test.ts`, "the full submission audit passes on this repository". It needs owner sign-off fields in `submission.json`, and invariants IA-03 to IA-07 are not marked passed because they are only partly met. Its keyless-bundle guard also predates the hosted AI. It is expected to fail until the owner signs off.

### Other files you may notice

- `PROJECT_STATUS.md` is a long working log kept by the owner. Treat this README as the current summary; test counts in the log were true on the date written and have since changed.
- `SPEC.md` is the original M1 to M8 design under the old codename PocketCap. `.pi/` holds internal planning and review records. `run-eval.sh` and `tools/` are owner scripts for offline evaluation experiments and a catalogue scan; the app does not need them.
- `pocketcap/README.md` was written for an earlier synthetic-only build (it says provider routes are mocks). Where it differs from this file, this file and `ARCHITECTURE.md` are newer.

---

## Disclosures and honest limits

### Prior work
No project work on Two Cents existed before **November 23, 2026**: the first commit in this repository is dated 2026-11-23 (`git log --reverse`). The hackathon rule counts only work done Nov 23-29 ([`docs/HACKATHON_QA.md`](docs/HACKATHON_QA.md)); work after the deadline is listed at the top of this file.

### AI-assisted coding
Code in this repository was written with AI coding agents under the owner's direction, with second-model reviews and automated test and security gates.

### Demo data and safety
The live demo uses a sample profile. Billing is Stripe test mode. No funds are held and nothing starts a payment or a trade. No keys or secrets are committed; production secrets live in Cloudflare Worker secrets. Test files contain fake key-shaped strings to test the scrubbers.

### Honest limits (not claimed as verified)
- **The AI decides and can be wrong.** By owner decision there is no engine veto. Eval (frozen 210 cases, sha256 `5b4d0b5b...`): the old model `gpt-6-luna` had 81.4% raw verdict accuracy and 18 wrong YES. On the 49-case hard subset (cases that model got wrong) the shipped `gpt-6.1-terra` got 44 of 49 (89.8%) after the limits fix, with 0 wrong YES and 0 wrong NO. Remaining misses: multi-price questions ("€12 plus €8 shipping") that the model sums while our label expected CLARIFY, and two spoken prices without a currency. Ten foreign-currency conversions were exact. This is not overall accuracy, the labels are ours, and no real user was involved. Total eval spend was under $1. Details: [`tools/afford-eval/COMPARISON.md`](tools/afford-eval/COMPARISON.md).
- **Rate limit and fallback:** the OpenRouter account allows 20 requests a minute per model. A 429, timeout or invalid reply falls back silently to the on-device engine, which can answer differently.
- **What the AI sees:** the demo AI sends your question and the sample budget summary to the Worker, which calls the model. It runs without a plan only while the sample is untouched, under a daily cap of 300 requests and a per-IP limit.
- **Phone and glasses can differ:** the phone's recheck and wishlist rows use the engine, so they can differ from the AI answer on the lens.
- **Physical G2 hardware:** not tested. The ring and temple press are not tested.
- **Simulator (EvenHub 0.9.5 on WSL):** English, Chinese, Spanish and French lens cards rendered; Hindi, Arabic and Bengali glyphs were missing; PulseAudio returned zero PCM bytes; the touchpad Save did not fire in the tested flow. The AI answer card (verdict, up to three wrapped lines, hint) was checked only in the demo lens simulator, not the official one.
- **Voice:** it works in the browser demo. The owner tested the Speak button with a real voice on 2026-11-30 (Windows): "headphones for $150" was heard exactly and answered on the lens. The 108 automated voice tests pass (`pocketcap/tests/demoVoice.test.ts`, `m5.speech.test.ts`, `m5.stt.test.ts`, `stt.live.test.ts`). Still open: the Speak button needs a browser with a speech service (Chrome, Edge or Safari; Firefox gets a disabled button, and a browser that cannot reach its speech service shows an error and typing still works), the browser may send the audio to its vendor, the app's own `/v1/stt` route was checked with a test tone and not with real speech, and voice on physical glasses is not tested.
- **Lens flows:** session, personalise and the Speak button are English only. The phone shows and edits only the first protected goal; a voice-added goal counts in safe to spend but is not listed on the phone.
- **i18n:** non-English copy was drafted with AI help and not checked by native speakers.
- **Billing:** Stripe test mode only. Completing the Stripe page, the portal and cancellation are not verified.
- **Exchange connectors:** Coinbase, Bitpanda and Bybit are tested against documented specs only (`backend/CONNECTORS.md`).
- **Wallet balances:** `/v1/onchain/balance` worked for all seven networks on 2026-11-30 (EUR, USD, GBP) using free public providers; if all refuse it returns `502 balance_unavailable`.
- **Even Hub:** submitted, not approved.
- **Demand:** no user numbers or customer research. Similar apps exist (`docs/research/POCKETCAP_LLM_COMPETITORS.md`). This is not claimed as first.

---

## Roadmap

**Where we are**

- **The beta is live.** Anyone can try it today: the [live demo](https://two-cents-backend.two-cents-backend.workers.dev/#/demo) and the [phone app](https://two-cents-backend.two-cents-backend.workers.dev/#/app) run the current build with read-only ether.fi and exchange connectors, public wallets on seven networks, and a sample profile.
- **Submitted to Even Hub.** Build 1.0.0 (`com.twocents.g2`) was submitted for review on 2026-11-30. It is not approved yet.

**What is next**

- **Everyday banks.** Read-only connection to the banks people already use (for example Revolut, Swedbank, SEB, Luminor and Paysera) through a licensed open-banking provider, so the answer runs on your real current account. Production access to bank data needs provider review, business verification and a contract, which did not fit in the hackathon week.
- **Real-device checks.** Test on physical G2 glasses and the ring, and run the paired phone-versus-glasses timing trial (`docs/research/bench/PAIRED_TRIAL_PROTOCOL.md`).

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
| `pocketcap/` | Even G2 lens shell and phone companion app, deterministic engine, 7-locale i18n, 85 test files | [pocketcap/README.md](pocketcap/README.md) |
| `backend/` | Cloudflare Worker API (`/v1/*`, `/health`) and static asset host, 17 test files | [backend/README.md](backend/README.md) |
| `relay/` | Zero-dependency Vercel serverless relay for ether.fi OAuth and MCP egress | [relay/README.md](relay/README.md) |
| `docs/` | Brand assets, hackathon brief and Q&A, research notes and design specs | [docs/brand/README.md](docs/brand/README.md) |
| `ARCHITECTURE.md` | System topology, privacy and egress matrix, module map | [ARCHITECTURE.md](ARCHITECTURE.md) |
| `SPEC.md` | Original M1 to M8 baseline specification (codename PocketCap) | [SPEC.md](SPEC.md) |

---

## Licence

**GNU Affero General Public License v3.0 only** ([LICENSE](LICENSE), SPDX `AGPL-3.0-only`).

You may use, study, modify and share this code. If you run a modified version as a network service, the AGPL requires you to offer your users the corresponding source code of that version. Third-party dependencies keep their own licences (the two runtime dependencies, `@evenrealities/even_hub_sdk` and `jose`, are MIT and compatible). The AGPL does not grant any trademark rights in the "Two Cents" name or logo.
