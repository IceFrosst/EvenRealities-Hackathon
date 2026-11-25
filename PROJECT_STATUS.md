# Project status

_Last updated: 2026-11-25_

## Implemented
- Repository scaffold and PocketCap M1–M2 under `pocketcap/` (see build milestones below).
- Hackathon brief documented from the DoraHacks page (retrieved 2026-11-23 23:40 EET):
  - `docs/HACKATHON_BRIEF.md`: tracks, prizes, schedule, judging weights, submission requirements, rules, G2 platform constraints, setup steps.
  - `docs/HACKATHON_QA.md`: organizer answers from all 17 Q&A threads, plus the questions still unanswered.
- `docs/EVEN_HUB_CATALOGUE.md`: the 980 published G2 apps counted by track, with reviewed findings (see "Catalogue scan" below).
- Field watch (`tools/field-watch/`): reads the DoraHacks builds list, writes `docs/FIELD_WATCH.md` (track, app and theme concentration, new builds, overlap with our idea, trend) and `docs/field/*.json`, commits and pushes on `main`.
  - Scheduled on the main PC as systemd user timer `er-field-watch.timer`, daily at 09:00 Vilnius time. Stops doing anything after Dec 1 (end of judging).
  - It uses the pi agent's visible Chrome. If DoraHacks shows a human check it waits 3 minutes for someone to solve it, then gives up for that run and marks the report as failed. It never solves the check itself.

## Validation
- `node --test tools/field-watch/lib.test.mjs tools/catalogue-scan/report.test.mjs`: 14 of 14 pass.
- Field watch: live runs on 2026-11-23 and 2026-11-24 read 26 builds, matching the page counter; the systemd service ran end to end (browser start, scrape, commit, push).
- Catalogue report: generated from data, with pattern tests for look-alike words. Counts in its tables are keyword matches and are labelled as such.
- PocketCap has TypeScript and Vite build gates plus a client secret-pattern test; no standalone lint script.

## Field at a glance (2026-11-24 09:00, 26 builds, 460 registered)
- Messaging & News 14, Crypto & DeFi 12, AI Assistants & Work 4, Exchanges & Stocks 2 (two-track builds counted twice).
- 14 builds use Telegram; 5 Hyperliquid; 4 Polymarket; 2 Binance. No build mentions Discord, Slack, TON, Trust Wallet, OKX, Bybit, Coinbase, Interactive Brokers, Claude, ChatGPT, OpenRouter, Notion, Gmail, Calendar or Drive.

## Catalogue scan (finished 2026-11-24)
- `tools/catalogue-scan/`: `scan.mjs` (resumable; unions 341 track keywords and 698 letter-prefix searches, then fetches every description), `report.mjs` (generates `docs/EVEN_HUB_CATALOGUE.md`), `themes.mjs` (what is counted), `stats.mjs`.
- 980 apps with full descriptions in `docs/catalogue/apps.json`; two-sample estimate of the public catalogue about 1,030.
- Reviewed by four Gemini 4 Neon runs at high thinking (model confirmed in the proxy log), then every "not found" re-checked by full-text search. Conclusions are in the Findings section of `docs/EVEN_HUB_CATALOGUE.md`; the verbatim reports and the corrections are in `docs/research/catalogue-review-gemini.md`.
- Open ground by strength of evidence: Google Calendar actions (accept, decline, move); exchange account actions on testnet; Interactive Brokers, Gram Wallet, Trust Wallet; Discord triage; Google Docs comments and Notion capture.

## Idea research (2026-11-24)
- `docs/research/attention-desk-review.md`: two independent reviews (Claude Fable 5.2, and a run that requested Gemini 4 Neon; the serving model for that run could not be confirmed because the log was lost in a restart) of the proactive agents-and-mail queue idea. Both: go with changes, about 6.6 of 10 as pitched. A follow-up check of full catalogue descriptions found the product largely exists already (AI Second Brain; agent approvals in COS Glasses, GlanceCode, BetterCC), so it is not recommended as pitched.
- `docs/research/COMPETITOR_GLASSES.md`: apps on Meta and other glasses, and hackathon winners elsewhere, cross-checked against the Even Hub scan. Coverage is partial and many hackathon rows are unverified.
- `docs/research/BRAINSTORM.md` (2026-11-24 evening): six independent idea generators (3 Gemini 4 Neon, 3 Claude Opus 5.5), 30 ideas in nine groups, with the leading ones re-checked against all 980 app descriptions. Convergence: calendar late/move/offer-slots (all six, picked by three), margin rescue on an exchange demo account (five), scam-raid moderation on Telegram and Discord (four), Google Docs comment sign-off (four), ambient speech-to-Polymarket match (two).
- `docs/research/BRAINSTORM_WILD.md` (2026-11-24 evening): six more Gemini 4 Neon generators with wild provocations, 30 ideas, checked against all 980 apps. Recurring ground: a hidden second channel in a face-to-face negotiation, the room playing against the wearer through Telegram, and an exchange app that refuses its owner's impulsive trades.
- Same file, seventh generator (waiting windows such as queues and commutes): cancel forgotten subscriptions from receipts, chase threads where you are the one waiting, finish a document by answering questions on a walk, estimate a Polymarket question before seeing the odds. None of these exists in the catalogue.
- Platform facts found while checking (Even Hub docs): the simulator accepts microphone input (`--aid <device>`), which the organizers had not answered; the simulator has no IMU or ring-versus-temple input, so head-gesture ideas cannot be shown without glasses.
- `docs/research/BRAINSTORM_R3.md` (2026-11-24 evening): third round, three Gemini 4 Neon generators (a daily habit, what earlier rounds missed, people who are not founders or traders). Twelve final ideas and eighteen dropped contenders, plus one list of the strong round 1 and 2 ideas that earlier summaries left out, with reasons. Generators' picks: Knock (urgent-only messaging gate), SignSight (Trust Wallet transaction check), DoseGuard (shared medication log for carers).
- `docs/research/DEEP_DIVE.md` (2026-11-24 evening): the owner's three candidates examined against the platform docs. PocketCap (daily spend number, whisper to log, "can I afford it?") is the most buildable and the least affected by the foreground-only rule. Knock's core already exists in Slack and Apple Focus; Telegram business bots make it possible without Premium. Dead Man's Ring cannot use hand movement (the ring exposes only its touchpad); usable triggers are hold-and-release, a press pattern, a code phrase and a missed check-in.
- Platform fact confirmed in the Even Hub FAQ: apps are foreground-only, get no push notifications and make no network calls in the background.
- Follow-ups added to `docs/research/DEEP_DIVE.md`: a bank feed for PocketCap is possible through an account-information provider (Enable Banking offers free access to your own linked accounts; GoCardless closed to new accounts in July 2025); no judges are named anywhere; Dead Man's Ring cannot run in the background, and the workaround is a server-side timer plus Telegram's own live location and the glasses' built-in notification display.
- **Direction: PocketCap personal budgeting first.** One daily allowance, purchase preview/coaching, and voice logging. No household Telegram bot; wallet/TON and user-defined trade checks are deferred until the core is solid. [Budget-app research](docs/research/POCKETCAP_BUDGET_RESEARCH.md) includes independent Fable 5.2 and verified Gemini 4 Neon high reviews. No code written; read-only personal Revolut test is possible per provider docs but not performed.
- Dead Man's Ring dropped for this hackathon (needs background running); its analysis is kept in `docs/research/DEEP_DIVE.md` for a later event. Knock is not being pursued now.
- [PocketCap proposed feature spec](docs/research/POCKETCAP_FEATURE_SPEC_DRAFT.md): independent Fable 5.2 and verified Gemini 4 Neon High reviews. [Revolut-first update](docs/research/POCKETCAP_REVOLUT_SCOPE.md) supersedes earlier CSV/verdict defaults: read-only Revolut, early goal warnings, yes/no verdicts on valid inputs, multilingual quality gates, bar/pie comparison, and no retained bank statements. Encryption at rest and Save for later are approved. Contest requirements: Claude by default with ChatGPT and OpenRouter options, at least seven languages (no Lithuanian), and a timed phone-vs-G2 checkout comparison. Target Nov 26, with Nov 27 as the internal deadline. A lightweight semantic classifier proposes categories; deterministic rules compute eligibility; the selected LLM explains verified trade-offs. Proposed menu-to-ready p95 is ≤1 s, unmeasured. Secure device key storage is not yet validated. No bank account access.
- [LLM budgeting competitor research](docs/research/POCKETCAP_LLM_COMPETITORS.md): two verified Gemini 4 Neon High passes. Bilance already offers bank-grounded coaching in Lithuania; thrust and Vylor overlap on voice and affordability. Even Balance is a community G2 ledger HUD. PocketCap must prove that its eyes-up decision and confirmation loop beats a phone/watch, including launch time; no first-ever claim.
- `docs/research/ORGANIZER_QUESTION_DRAFT.md`: asks whether live AI explanations and confirmed writes count for Track 04, whether optional read-only bank import is allowed, and whether user-set goals may drive pass/fail. Drafted, not sent.
- Verified by a direct read-only call: TON wallet balances and token balances with prices can be read without a key (toncenter, tonapi).

## Blockers / risks
- **Deadline: Nov 29, 2026, 23:59 Dubai (21:59 EET).**
- Architecture council (`.pi/architecture-council.json`) is accepted with explicit owner waiver of the deferred Claude (`claude-fable-5-2`) seat (OpenAI `gpt-6.1-sol` and verified Gemini `gemini-4-neon:high` completed; `SPEC.md` and `.pi/INVARIANTS.md` synthesized; DP-1 & DP-2 passed).
- Not confirmed here whether the owner has registered for the hackathon on DoraHacks.
- The submission repo must be public. This repo is private and now holds notes on competitors (`docs/FIELD_WATCH.md`, `docs/field/`). Decide before publishing whether to submit from a fresh public repo or remove those files (they stay in git history).
- The field watch only runs while the main PC and WSL are up; a missed 09:00 run happens at the next start.
- App and theme detection reads only each build's title, short description and tags, so it undercounts. Open a build's page before ruling out overlap.
- The DoraHacks page can change (more sponsor prizes, Q&A answers). The brief is a snapshot; re-check before submitting.

## Next
1. Proceed with the owner-selected Track 04 submission plan. [Track fit and G2 checkout value](docs/research/POCKETCAP_SUBMISSION_PLAN.md) are documented; no PocketCap-specific organizer ruling recorded. Confirm DoraHacks registration and keep the demo focused on the listed AI providers, user-set budget rules and confirmed writes. The organizer draft is unsent; Even Realities live Q&A: Nov 25, 18:00 Vilnius.
2. **Active build (M1–M8):** [SPEC.md](SPEC.md) and [.pi/INVARIANTS.md](.pi/INVARIANTS.md) are accepted (OpenAI `c4d65beb` + verified Gemini Neon High `125b2688` + explicit owner waiver of Claude Fable).
   - **M1 — DONE & REVIEWED (`IA-01` passed):** Workspace under `pocketcap/`, frozen contracts (`src/contracts/`), zero-network Even Hub shell (`@evenrealities/even_hub_sdk@0.0.16` + `browser_harness`, `menuToPttMs`, startup-page-before-mic PCM capture, `576×288` layout/999-byte ceiling/bidi sanitizer), 7-script spike fixtures, `evenhub pack` verified (`.ehpk`), `typecheck` + `build` + `18/18` `test:m1` passing, and Gemini 4 Neon High re-review `b93ddd7e` (`PASS`, proxy-verified `gemini-4-neon-high`). Note: local simulator GUI blocked by missing `libwebkit2gtk-4.1.so.0` (unverified); `app.json` `supported_languages` limited by CLI to `en,zh,es,fr` while app supports all 7 locales.
   - **M2 — DONE & REVIEWED (`IA-02` passed):** Pure EUR-cent affordability engine, event-time solvency, goal protection, hold/bill reconciliation, category caps and uncertainty handling. Typecheck, build, 22/22 engine tests and 18/18 affected M1 tests passed. Independent Gemini 4 Neon High review passed (proxy-verified); notes in `docs/research/reviews/M2_ACCEPTANCE.md`. Synthetic only.
   - **M3 — DONE FOR KEYLESS PREVIEW (`IA-03` passed):** English typed/simulated checkout, exact EUR verdict in G2 layout, verified-facts fallback, Save/Recheck. Verified Neon High accepted the core and shell; 34 targeted shell tests and live desktop/mobile scenarios passed. See `docs/research/reviews/M3_SHELL_ACCEPTANCE.md`. Official simulator, physical G2, live STT and three scripts showing missing glyphs on the test host are not verified.
   - **M4 — CASH CORE ACCEPTED; UI IN PROGRESS:** Synthetic EUR cash preview, explicit idempotent confirm and compensating undo. Typecheck, build, all 28 cash tests and verified Neon High review passed. IA-04 stays pending until phone setup/review is integrated and verified.
   - **Parallel on the main PC:** Phone/cash UI (`pocketcap/ui`, Opus 5.5 High); M5 speech/provider adapters (`pocketcap/provider`, Sonnet 5.5); M6 locale fixtures and parsing (`pocketcap/language`, Sonnet 5.5). Isolated worktrees; focused checks and Neon High review for each, then integration. No live credentials or deployment.
3. With separate owner authorization, prove the read-only Revolut consent/import path privately; measure pending visibility, settlement lag, and deduplication. Resolve key storage and approve retained fields first.
4. Prove the simulator decision and cash-confirmation loop with synthetic data; test language accuracy/latency and compare chart variants.
5. Add PocketCap overlap terms to `tools/field-watch/our-idea.json` when the scope is accepted.
6. DoraHacks Details, Tracks, Announcements, Builds and Q&A re-checked Nov 24 evening. No PocketCap ruling found. The Nov 29 deadline is unchanged. Simulator mic input is supported per Even Hub docs.
