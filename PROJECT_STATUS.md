# Project status

_Last updated: 2026-11-24_

## Implemented
- Repository scaffold (README, status file, `.gitignore`, pending architecture-council record). No application code yet.
- Hackathon brief documented from the DoraHacks page (retrieved 2026-11-23 23:40 EET):
  - `docs/HACKATHON_BRIEF.md`: tracks, prizes, schedule, judging weights, submission requirements, rules, G2 platform constraints, setup steps.
  - `docs/HACKATHON_QA.md`: organizer answers from all 17 Q&A threads, plus the questions still unanswered.
- `docs/EVEN_HUB_CATALOGUE.md`: apps already published for G2, by track (front page plus 42 keyword searches; the search caps at 6 results, so it is a sample).
- Field watch (`tools/field-watch/`): reads the DoraHacks builds list, writes `docs/FIELD_WATCH.md` (track, app and theme concentration, new builds, overlap with our idea, trend) and `docs/field/*.json`, commits and pushes on `main`.
  - Scheduled on the main PC as systemd user timer `er-field-watch.timer`, daily at 09:00 Vilnius time. Stops doing anything after Dec 1 (end of judging).
  - It uses the pi agent's visible Chrome. If DoraHacks shows a human check it waits 3 minutes for someone to solve it, then gives up for that run and marks the report as failed. It never solves the check itself.

## Validation
- `node --test tools/field-watch/lib.test.mjs`: 9 of 9 pass (classification, snapshot merge, history, markup escaping, report).
- Live run on 2026-11-23: 26 builds read, matching the page counter of 26; two-track builds captured.
- Timer service run end to end through systemd (browser start, scrape, commit, push); see the `Field watch:` commit.
- No lint, typecheck or build exists yet in this repo.

## Field at a glance (2026-11-23, 26 builds)
- Messaging & News 14, Crypto & DeFi 12, AI Assistants & Work 4, Exchanges & Stocks 2 (two-track builds counted twice).
- 14 builds use Telegram; 5 Hyperliquid; 4 Polymarket; 2 Binance. No build mentions Discord, Slack, TON, Trust Wallet, OKX, Bybit, Coinbase, Interactive Brokers, Claude, ChatGPT, OpenRouter, Notion, Gmail, Calendar or Drive.

## In progress: wider catalogue scan (paused 2026-11-24 00:45, PC switched off)
- `tools/catalogue-scan/scan.mjs` unions many catalogue searches (the search caps at 6 results, no paging). It is resumable.
- Done: 341 track keywords and 560 of 702 letter-prefix queries. 960 distinct apps in `docs/catalogue/apps.json`. Two-sample estimate of the whole catalogue: about 1,000 or more.
- Not done: the remaining 142 prefix queries; descriptions, categories and tags for all apps (0 of 960 fetched); the rewrite of `docs/EVEN_HUB_CATALOGUE.md` from this data. Until then that file is still the old 42-keyword sample.
- Not done: the owner asked for the analysis to be run with Gemini 4 Neon at high thinking (`antigravity-acp/gemini-4-neon`). No Gemini run has happened yet.
- Resume: `SCAN_SPACING_MS=1300 SCAN_BACKOFF_MS=20000 node tools/catalogue-scan/scan.mjs prefixes details` (about 40 minutes, the API rate-limits at roughly 30 requests a minute), then `node tools/catalogue-scan/stats.mjs --compact /tmp/catalogue.jsonl` and hand that file to the Gemini reviewer.
- Open question from the owner: can WonderWhy (Junction 2026, Meta Ray-Ban Display) or playground/FieldSight be adapted to a track. First answer given in chat from their READMEs only; not yet written up or checked against their code.

## Idea research (2026-11-24)
- `docs/research/attention-desk-review.md`: two independent reviews (Claude Fable 5.2, Gemini 4 Neon) of the proactive agents-and-mail queue idea. Both: go with changes, about 6.6 of 10 as pitched. A follow-up check of full catalogue descriptions found the product largely exists already (AI Second Brain; agent approvals in COS Glasses, GlanceCode, BetterCC), so it is not recommended as pitched.
- `docs/research/COMPETITOR_GLASSES.md`: apps on Meta and other glasses, and hackathon winners elsewhere, cross-checked against the Even Hub scan. Coverage is partial and many hackathon rows are unverified.
- No idea is chosen yet.

## Blockers / risks
- **Deadline: Nov 29, 2026, 23:59 Dubai (21:59 EET).**
- Project idea and track are not chosen.
- Architecture council (`.pi/architecture-council.json`) is pending: no requirements brief, no seats run.
- Not confirmed here whether the owner has registered for the hackathon on DoraHacks.
- The submission repo must be public. This repo is private and now holds notes on competitors (`docs/FIELD_WATCH.md`, `docs/field/`). Decide before publishing whether to submit from a fresh public repo or remove those files (they stay in git history).
- The field watch only runs while the main PC and WSL are up; a missed 09:00 run happens at the next start.
- App and theme detection reads only each build's title, short description and tags, so it undercounts. Open a build's page before ruling out overlap.
- The DoraHacks page can change (more sponsor prizes, Q&A answers). The brief is a snapshot; re-check before submitting.

## Next
1. Owner: confirm DoraHacks registration; choose the idea and main track, using `docs/FIELD_WATCH.md` and `docs/EVEN_HUB_CATALOGUE.md`.
2. Put the idea's keywords in `tools/field-watch/our-idea.json` so the daily report flags similar builds.
3. Write the requirements brief, then run the architecture council (or record an owner waiver) and write `SPEC.md` and `.pi/INVARIANTS.md`.
4. Install the Even Hub CLI and simulator, start from the official minimal template, and prove one line of text and one input work.
5. Re-check the Q&A tab for the unanswered items (simulator mic input, kickoff recording, community channel).
