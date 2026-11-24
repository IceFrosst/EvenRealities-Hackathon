# Brainstorm: Grand Prize ideas that are not done yet

Date: 2026-11-24 (evening). Six independent idea generators, none of which saw another's answer:

| | Moment-first | Capability-first | Moonshot-first |
|---|---|---|---|
| Gemini 4 Neon, high thinking | G1 | G2 | G3 |
| Claude Opus 5.5, high thinking | O1 | O2 | O3 |

- Task given to all six: [brainstorm-task.md](brainstorm-task.md). Each had the hackathon brief, the organizer Q&A, the G2 platform limits, the catalogue findings, the 26 hackathon builds, the list of all 980 published apps and the per-area app descriptions.
- Model check: the Antigravity proxy log shows the Gemini requests served by `gemini-4-neon-high` (52 lines in total today, 29 from these runs). The Opus run records show `anthropic/claude-opus-5-5:high`.
- Limits of the runs: none of the six could use web search, so every API claim in their answers is from model knowledge. Two of the three Gemini runs (G1, G3) could not open the per-area description files and checked against the 980-app name and tagline list only.
- After the runs, the orchestrator re-checked the leading ideas against the full descriptions of all 980 apps, opened two hackathon build pages that the generators flagged, and looked up two API facts. Those results are in the "Checked" column and in the notes below.

## Where the six converged

30 ideas came back. They fall into nine groups.

| # | Idea group | Track and core apps | Proposed by | Picked as best by | Checked against all 980 full descriptions | Hackathon builds that overlap |
|---|---|---|---|---|---|---|
| 1 | **Running late or asked to meet: move the meeting, tell the attendees, or offer real free slots, in one tap** | 04: Google Calendar, Gmail, Claude. Optional 01: Telegram | all six (G1 Runway, G2 SlotShift, G3 QuietCommit, O1 Late Pass, O2 Slot Reply, O3 Slot and Late Reflex) | G1, G3, O1 | No app mentions running late, free/busy, open slots, conflicts, accepting, declining or rescheduling | None. No build uses Calendar or Gmail |
| 2 | **Margin rescue: add margin, cut half, or flatten a position about to be liquidated** | 03: Bybit or OKX demo trading | five (G1, G2, G3, O1, O2) | G2 | No app mentions margin, liquidation or testnet | Same concept exists on Hyperliquid in Track 02: PerpWatch (read-only monitor), GlanceDesk (stop-loss and take-profit). None on a Track 03 exchange |
| 3 | **Scam-raid moderation: delete, time out or ban in your Telegram and Discord community with one tap** | 01: Telegram, Discord | four (G2 ModGlass, O1 Raid Shield, O2 Mod Shield, O3 Mod Ring) | O2 | No app moderates Telegram or Discord. Moderation exists only for Twitch chat | Partial: OpticSentry OS detects phishing links in Telegram channels the wearer follows and lets them silence a flagged item. Its page describes no delete, ban or other admin action |
| 4 | **Google Docs comment sign-off: read the quoted passage and the question, tap to approve and resolve** | 04: Google Drive / Docs, Claude | four (G1, G2, G3, O2) | none | No app reads or resolves Docs comments | None |
| 5 | **Ambient market match: the glasses hear a speech or see a channel post and show the Polymarket market it moves, with a one-tap paper bet** | 02: Polymarket. Optional 01: Telegram | two (G3 OddsEar, O3 Earshot) | O3 | No app links heard speech to a market | Four Polymarket builds show odds or take paper bets. By their summaries none listens; their pages were not opened |
| 6 | **TON flows: co-sign a multisig payout, escrow a spoken deal, or settle a request made in a Telegram chat** | 02: Gram Wallet / TON, plus 01: Telegram | three (G2, G3, O2) | none | No app mentions TON or Gram Wallet | Glass Wallet does balance, send and tap-confirm, but on BNB Chain (page opened). Nothing on TON |
| 7 | **On-call incident: the first five minutes of a production incident in Slack** | 01: Slack, Claude | two (G1, O1) | none | No app covers incidents or on-call | None. No build uses Slack |
| 8 | **Notion as a work database: gloved-hands inspection rows, or a spoken verdict after a meeting that updates a deal** | 04: Notion, Claude, Gmail | two (G1, O1) | none | Workflow and FieldLog do hands-free inspections without Notion. No app writes a status into a general Notion database | None |
| 9 | **Earnings call heard against Interactive Brokers paper positions** | 03: Interactive Brokers | one (O3) | none | No app mentions Interactive Brokers | None |

## Notes on the four strongest

### 1. Calendar: late, move, offer slots (six of six)

- Why the generators liked it: nearly everyone has the moment; "move a meeting by voice" is an organizer example; nothing published does it; the demo shows an invite changing in someone else's inbox.
- The variants differ in the trigger. Late Pass and Runway start from the wearer running late. Slot Reply starts from a scheduling email. Slot (O3) starts from "free for a call?" in a Telegram chat, creates the Calendar event and sends the Telegram reply with one tap: two writes in two tracks, and eligible for Best Telegram. QuietCommit listens to live conversation for commitments, which is the most ambitious and the most fragile.
- API fact looked up (search summaries of Google's developer pages, pages not opened): an OAuth app in "Testing" status works for up to 100 listed test users without verification, including the sensitive scopes `calendar.events` and `gmail.send`. Its refresh tokens expire after 7 days. That is enough for a demo and for judges added as test users.
- Risks the generators named: free/busy is only visible for attendees who share their calendars, usually the same Workspace; only the organiser can move an event, so for other meetings it falls back to declining or sending a note; the app must be open to notice anything; EyeCues already gives an arrival time to "my 3 o'clock" and creates invites, so the difference has to be the move and the notice.
- One generator (O2) dropped the "running late" version as too close to EyeCues and kept the scheduling-email version instead.

### 2. Margin rescue on an exchange demo account (five of six)

- Why: Track 03 is the least crowded (2 builds, both read-only), and "Move $500 from spot to margin? Yes / No" is the organizers' own example.
- API fact looked up (search summary of Bybit's API documentation, page not opened): Bybit Demo Trading at `api-demo.bybit.com` supports a limited set of endpoints that includes "Add Or Reduce Margin" and "Set Trading Stop". Inter-account transfer is not in the supported list, and order entry over WebSocket is not supported in demo. So adding margin and moving a stop are demoable on Bybit; the literal spot-to-margin transfer may not be. OKX demo trading was not checked.
- The concept is not new to this hackathon: two Hyperliquid builds already do liquidation monitoring and stop management. The novelty would be a listed Track 03 exchange and real account writes.

### 3. Scam-raid moderation (four of six)

- Why: the judges from TVM Ventures and Daos Hub run crypto communities; scams do their damage in minutes; and it is the only idea the audience can take part in live, by posting into a test group while the presenter removes it from the glasses.
- Telegram's bot API (delete message, ban or restrict a member, approve join requests) and Discord's (delete, time out, ban, slow mode) were described from model knowledge by four generators independently. Not looked up.
- Overlap to respect: OpticSentry OS already pitches phishing detection on Telegram with a one-tap response. The difference is admin action on other people's messages in a community you run, plus Discord, which no build uses.
- Risks: a wrong ban hurts a real member, so the default should be delete and restrict with an undo; members' messages pass through a model; Track 01 already has 14 builds.

### 4. Ambient market match (two of six, the most original)

- Why: it is proactive instead of a ticker, and the Demo Day moment is strong: play a press-conference clip and the matching market appears.
- It builds on experience the builder has (Polymarket, speech-to-text plus Claude).
- Risks: matching precision and a delay of a few seconds; Track 02 already has 12 builds, 4 of them on Polymarket; whether the simulator accepts microphone input is still unanswered by the organizers, so the demo may need a recorded clip fed to the backend; the app must never suggest a side.

## Ideas the generators dropped because they already exist

Collected from all six: Gmail triage in 30 seconds (Soveli Mail, LensMail); adding a task by voice (TodoLens, RTM Connect); Notion task rescheduling (Ultimate Brain); live fact check (G2 Fact Check, VeritasLens, AI Assistant); audience Q&A queue for a speaker (Audience QA Cue); song-request queue (Song Request Queue); step-by-step field procedures (Workflow, FlowList, FieldLog, LabPal); claiming delivery jobs from Telegram (Kerbcue build); wallet send with tap confirm (Glass Wallet build); Hyperliquid liquidation guard (PerpWatch and GlanceDesk builds); Polymarket paper bets (PaperPoly and PolyGlance builds); GitHub and Jira actions (github-glass, Atlassian Viewer, and not listed apps); pre-meeting brief from personal memory (EyeCues, AI Second Brain); conversation reply prompter (Sayvi, VelvetSpeak, Conversate ++); restaurant floor tool (ER Copilot, and Even's earlier contest winner); nod to confirm (Fluent, Nod Runner); bill split (Tip & Split).

## Not yet verified

- No idea has been tested against a real API. The two facts above come from search summaries.
- Whether a pairing page can complete Google sign-in from the Even Realities WebView flow was not tried.
- OKX demo trading, Interactive Brokers paper access, TON Connect on testnet and which product "Gram Wallet" means: not checked.
- The hackathon list still shows 26 builds (460 registered at the 09:00 check). Teams that submit later, and builds awaiting organizer review, are not visible.

---

# Appendix G1 Gemini 4 Neon, moment-first (as returned; only heading levels and file links adjusted; run `f7b2c72c-c4b3-4713-952a-d5ad01c83ac3`)

#### 1. Files read

- **Read in full:** `0_TASK.md`, `1_HACKATHON_BRIEF.md`, `2_ORGANIZER_QA.md`, `3_G2_PLATFORM_LIMITS.md`, `4_CATALOGUE_REPORT_AND_FINDINGS.md`, `5_HACKATHON_BUILDS_SO_FAR.md`, `6_ALL_980_PUBLISHED_APPS.tsv`, `7_OTHER_GLASSES_SUMMARY.md`.
- **Not searched:** `packs/*.jsonl` (directory listing was blocked by read-only tool hooks; web search was also unavailable, so unverified API details are marked *needs check*).

---

#### 2. Five ideas, ranked best first

##### 1. Runway — One-tap overrunning-meeting rescheduler & doorway brief
- **Track and core app(s):** Track 04 (AI Assistants & Work) — **Google Calendar**, **Gmail**, **Claude**. Optional Track 01 / Best Telegram bonus: **Telegram** bot to ping waiting contacts.
- **Who and when:** Founders, VCs, sales leads, or consultants trapped at T-4 minutes in a meeting running hot (where checking a phone is visibly rude) or briskly walking between rooms with hands full.
- **On the lens:** `IN 4m: Maya (Series A)` / `Last mail: "Need pricing sheet"` / `Free: 15:15 | 16:00` / `> +15m & notify | Move 16:00 | 5m late`
- **Read and write:** Sees next attendee, a 1-line Claude summary of their latest Gmail thread, and real free slots. One ring tap pushes the Google Calendar event and emails/Telegrams a heads-up; or hold ring + 5 words (*"Move Maya to tomorrow afternoon"*) → confirm slot with 1 tap.
- **Why it could win the Grand Prize:** Solves a painful daily moment every judge lives personally, hits two organizer examples ("short brief before the next meeting" + "move a meeting by voice") in one flow, and matches a proven Meta first-party feature.
- **Existing-app check:** Closest published: `Agenda G2`, `Calendar G2`, `G2 Calendar`, `Calendar for G2`, `InFocusGlance` (all read-only viewers); `EyeCues` (creates invites by voice and briefs from its own memory, does not accept/decline/reschedule existing Google Calendar events or pull live Gmail context); `Soveli Mail` (Gmail triage only). Closest builds: none (0 calendar/meeting builds).
- **Smallest convincing demo & hardest risk:** Pairing-code Google OAuth outside WebView + Node bridge + simulator next to live Google Calendar/Gmail; clear a clash in 1 tap and voice-move a second invite. Hardest risk: Google OAuth sensitive-scope setup for `calendar.events` + `gmail.send` in Testing mode (*needs check*).
- **Rule or safety risk:** Accidental external invite/email sends—require a 1-line target-time confirmation screen before writing and keep tokens strictly server-side.

##### 2. MarginGuard — Away-from-desk leveraged risk cockpit
- **Track and core app(s):** Track 03 (Exchanges & Stocks) — **Bybit**, **Binance**, or **OKX** testnet/demo API (*needs check* on exact endpoints). Optional Track 01 / Best Telegram: **Telegram** execution receipt log.
- **Who and when:** Active leveraged traders who step away from their monitors (cooking, commuting, dinner) during macro prints or overnight moves. Unlocking a phone broker under adrenaline invites slow 2FA and fatal fat-finger orders.
- **On the lens:** `ETH-PERP 5x | -$380 | LiQ 4.1%` / `Margin 78% · SL: NONE` / `> Trim 50% (RO) | SL -> BE` / `  +500 Margin | Flatten`
- **Read and write:** Watches live open positions, liquidation distance, and margin health while open. Scroll to select a defensive action, tap to arm (`SELL 1.25 ETH MKT REDUCE-ONLY? Tap=YES`), tap again to execute on testnet.
- **Why it could win the Grand Prize:** Enters the least crowded track (2 builds, both read-only), nails the organizer's own quote (*"Move $500 from spot to margin? Yes / No"*), and frames hands-free trading around strict risk-reduction rather than reckless voice market-orders.
- **Existing-app check:** Closest published: `Robinhood Trading` (unlisted broker; voice-prepared stock orders); `Candles`, `Baykaldi Trading App`, `Crypto Ticker`, `Nexcore Markets`, `BTC Maxi`, `ER Market`, `Stock Tracker Pro` (read-only prices). Closest builds: `TickGlance`, `Binance Session` (Track 03 public Binance prices only); `GlanceDesk`, `PerpWatch`, `GlanceFi`, `GlanceFi G2` (Track 02 Hyperliquid only; `PerpWatch` is read-only).
- **Smallest convincing demo & hardest risk:** Authenticated testnet account beside the simulator executing live `Move SL -> BE`, `Trim 50% (reduceOnly)`, and `Spot -> Margin` transfer. Hardest risk: confirming which listed exchange's testnet supports both futures/margin orders and spot-to-margin transfers without KYC or geo-blocks (*needs check*).
- **Rule or safety risk:** Testnet/paper API only, no custody, no financial advice, no committed keys; enforce `reduceOnly` and 2-step arm+confirm against stray temple taps.

##### 3. PagerBridge — Away-from-keyboard SEV-1 incident bridge on Slack
- **Track and core app(s):** Track 01 (Messaging & News) — **Slack**; optional Track 04 — **Claude**.
- **Who and when:** On-call SREs or startup CTOs away from their laptop (commuting, groceries, dinner) when a production incident erupts in `#incidents`. Scrolling 40 panicked Slack + bot messages on a phone wastes SLA minutes.
- **On the lens:** `SEV-1 checkout-api | 04:18 | UNACK` / `db-cpu 99% · @ana on #482` / `> Ack & Claim IC | Page DB` / `  Ask Rollback | Voice Status`
- **Read and write:** Claude distills live Slack alerts and thread replies into one situation line + outage clock. One tap writes structured war-room actions to Slack (`Ack & Claim IC`, ping `@db-oncall`, ask deployer to confirm rollback) or turns a 5-word spoken note into a formatted `#status` update.
- **Why it could win the Grand Prize:** Track 01 has 14 Telegram builds and 0 Slack builds. Unlike chat-reply clients, this is a state-machine command HUD for high-stakes ops with clear B2B VC appeal.
- **Existing-app check:** Closest published: `Slack Lens` (read-only unread sorter), `G2 Slack Viewer` (Japanese reader), `Chesly: All Messages` (generic inbox), `Dot Remote` (ChatGPT Dot to Slack requests); `G2Secure Radio` / `Mission HUD` (physical security radio over Telegram/Meshtastic). Closest builds: none (0 Slack builds).
- **Smallest convincing demo & hardest risk:** Real Slack workspace + alert simulator script beside G2 simulator; claim IC, page DB, and voice-post a `#status` update in 30 seconds. Hardest risk: avoiding LLM hallucination of incident owners—extract mentions/metadata deterministically before summarizing.
- **Rule or safety risk:** Never execute infrastructure rollbacks from a glass tap—only post human-confirmed Slack coordination prompts.

##### 4. DocUnblock — 30-second Google Docs comment sign-off on the move
- **Track and core app(s):** Track 04 (AI Assistants & Work) — **Google Drive (Docs)**, **Claude**.
- **Who and when:** Managers, lawyers, or editors commuting one-handed on transit while teammates are blocked waiting on 6 open Google Docs comments before shipping a spec or contract. Pinch-zooming Docs margin bubbles on a phone is miserable.
- **On the lens:** `Q4 MSA.gdoc (2/6) · @lena` / `"...net-60 payment terms..."` / `Q: OK to accept net-45?` / `> Approve & Resolve | Voice Reply`
- **Read and write:** Lists open comment threads with anchored quotes + 1-line Claude decision prompts via Drive API. One tap posts `"Approved"` and resolves the thread; or speak 6 words → confirm polished reply → post directly to that comment thread.
- **Why it could win the Grand Prize:** Purest `"inbox in 30 seconds"` experience on a genuinely broken mobile UX and a completely untouched listed app (Google Drive/Docs write access).
- **Existing-app check:** Closest published: `Docs Reader` (read-only Google Docs viewer), `ReadDocs`, `Visor PDF`, `DocuLens` (read-only); `PR Lens` / `My GitHub` (GitHub PRs, not Docs). Closest builds: none (0 Google Drive/Docs builds).
- **Smallest convincing demo & hardest risk:** Pairing-code OAuth + live Google Doc with 4 open comments cleared in 30 seconds while bubbles resolve live. Hardest risk: checking Drive API v3 `comments.list` `quotedFileContent` limits and exact OAuth scope needed to resolve comments (*needs check*).
- **Rule or safety risk:** Accidental resolution—show explicit confirm line and 1-tap undo/reopen; respect Google user-data rules.

##### 5. Walkthrough — Gloved-hands live Notion inspection & defect logger
- **Track and core app(s):** Track 04 (AI Assistants & Work) — **Notion**, **Claude**. Optional Track 01 / Best Telegram: **Telegram** alert on high-severity defects.
- **Who and when:** Property inspectors, lab techs, or warehouse auditors wearing gloves or holding tools during physical walkthroughs tracked in a live Notion database, where unlocking a phone to tap tiny Notion dropdowns breaks flow.
- **On the lens:** `3/15: HVAC Unit 4B [Pending]` / `Check: Belt tension & filter` / `> PASS | Hold: Speak Defect`
- **Read and write:** Steps through a live Notion database view one row at a time. One tap sets `Status=Pass` in Notion; holding the ring and speaking a messy defect lets Claude map speech to the database's exact Notion properties (`Fail`, `Severity`, `Owner`, `Notes`) for 1-tap commit (+ optional Telegram dispatch).
- **Why it could win the Grand Prize:** Echoes Even Realities' LA Hacks 1st-place taste (narrow, hands-busy operational workflow) while unlocking real company Notion databases with schema-aware structured writes.
- **Existing-app check:** Closest published: `Notion` and `Notion Vision` (viewers), `Notion Talk` (Q&A/notes), `Ultimate Brain (GTD)` (locked to one GTD template); `FieldLog` and `Workflow` (standalone local inspection/checklist apps, no Notion integration). Closest builds: none (0 Notion builds).
- **Smallest convincing demo & hardest risk:** Live Notion Kanban/Table beside simulator; 1-tap pass 2 rows, speak 1 defect mapped into 4 typed columns + confirm, watching Notion update live. Hardest risk: cleanly mapping spoken values to Notion `select`/`people` IDs—fetch DB schema on launch and constrain Claude's output to valid options.
- **Rule or safety risk:** Store Notion tokens on backend only; require confirmation before committing a defect/escalation.

---

#### 3. Single pick

**Pick: #1 — Runway (Overrunning-Meeting Cascade Rescheduler & Doorway Brief).**
It unites the strongest everyday hands-busy/phone-rude moment, the cleanest #1 verified whitespace (0 published calendar-action apps, 0 calendar builds), direct alignment with two organizer examples, optional Telegram heads-up for Best Telegram eligibility, and the lowest API/testnet uncertainty for a 5.5-day solo build.

**Two facts that, if false, would kill it:**
1. Google Workspace OAuth in Testing mode (via external pairing-code flow) must cleanly allow live `calendar.events` + `gmail.send` writes for demo/judge testing without verification blockers (*needs check*).
2. Even Realities must not already ship native calendar accept/decline/reschedule in G2 OS, and late submissions must not crowd this exact Google Calendar flow before Nov 29.

---

#### 4. Ideas considered and dropped

- **30-second walking Gmail triage** — already done by `Soveli Mail` (and `LensMail` for M365).
- **One-tap courier delivery job claiming in Telegram** — already submitted by hackathon build `Kerbcue`.
- **Hyperliquid liquidation-risk & stop-loss cockpit** — already submitted by `PerpWatch` and `GlanceDesk`.
- **Face-to-face temple-tap crypto send wallet** — already submitted by `Glass Wallet` (and TON Connect still requires phone signing).
- **Live negotiation / meeting fact-checker** — already covered by `G2 Fact Check`, `VeritasLens`, and `AI Assistant`.
- **Live stage audience Q&A moderator cue** — overlaps with published `Audience QA Cue`.
- **Restaurant / service-floor task queue** — overlaps with `ER Copilot` and risks copying Even's LA Hacks 1st-place winner.

---

# Appendix G2 Gemini 4 Neon, capability-first (as returned; only heading levels and file links adjusted; run `aba7afd1-4fea-45d9-81f6-12c04a1e8359`)

##### 1. Files read
- **Read in full:** `0_TASK.md`, `1_HACKATHON_BRIEF.md`, `2_ORGANIZER_QA.md`, `3_G2_PLATFORM_LIMITS.md`, `4_CATALOGUE_REPORT_AND_FINDINGS.md`, `5_HACKATHON_BUILDS_SO_FAR.md`, `6_ALL_980_PUBLISHED_APPS.tsv`, `7_OTHER_GLASSES_SUMMARY.md`, `packs/crypto-defi.jsonl`, `packs/exchanges-stocks.jsonl`.
- **Searched / partially read:** `packs/messaging-news.jsonl` (lines 1–65), `packs/ai-assistants-work.jsonl` (lines 1–239).
- **Web search:** Not used (blocked in this environment); unverified API details are marked *needs check*.

---

##### 2. Five ideas, ranked best first

###### 1. **MarginGuard** — One-tap liquidation rescue and collateral transfer for live exchange positions
- **Track and core app(s):** Track 03 (Exchanges & Stocks) — **OKX** or **Bybit** Demo Trading API (optional Track 01 / Best Telegram via **Telegram** bot alerts & receipts).
- **Who and when:** Active crypto perp/margin trader walking away from their desk when a sudden 3–5% wick threatens liquidation or blows past a key level.
- **On the lens:** `ETH-PERP 10x LONG | LIQ -2.1% | SPOT $1,840` + 3 rescue actions (`1. +$500 MARGIN -> -8.4%`, `2. TRIM 50% MKT`, `3. CANCEL ALL`).
- **Read and write:** Sees the single highest-risk open position and exact post-action liquidation buffer; executes real exchange writes in two taps (select + confirm) or one short phrase (`"Move 500 to margin"`): funding-to-trading transfer, isolated margin top-up, trailing/breakeven SL amend, reduce-only trim, or cancel-all kill switch.
- **Why it could win the Grand Prize:** Directly nails the organizer's signature write example (`"Move $500 from spot to margin? Yes / No"`) inside the least-crowded track (2 read-only builds, 0 published apps). Side-by-side live demo where a ring tap mutates a real OKX/Bybit demo account in <1s is unforgettable.
- **Existing-app check:** Closest published: `Robinhood Trading` (unlisted broker; order prep), `Baykaldi Trading App`, `Crypto Ticker`, `Nexcore Markets`, `BTC Maxi` (read-only public prices). Closest builds: `TickGlance`, `Binance Session` (both read-only Binance tickers); `PerpWatch` (Hyperliquid, read-only); `GlanceDesk` (Hyperliquid candlestick entry HUD). MarginGuard is the first authenticated Track 03 write app focused on collateral/margin defense.
- **Smallest convincing demo & hardest risk:** Node bridge + OKX/Bybit Demo account + simulator + Telegram bot alert/receipt log. Hardest risk: confirming whether OKX simulated mode (`x-simulated-trading: 1`) or Bybit Demo (`api-demo.bybit.com`) enables inter-account transfer and isolated-margin writes (*needs check*).
- **Rule/safety risk:** Must run strictly on Demo/Testnet API, display preview + explicit confirm tap before every write, never give financial advice, and keep API keys server-side.

###### 2. **SlotShift** — Autonomous Google Calendar conflict resolver and "running late" rescheduler
- **Track and core app(s):** Track 04 (AI Assistants & Work) — **Google Calendar**, **Gmail**, **Claude**.
- **Who and when:** Busy founder, manager, or VC whose current meeting runs over or who gets double-booked while walking between rooms.
- **On the lens:** `IN 4m: Product Sync (4 ppl)` / `CONFLICTS w/ 1:1 Ana` / `1. PUSH +15m (ALL FREE)` `2. MOVE 16:00` `3. LATE 10m NOTE`.
- **Read and write:** Sees imminent meeting or pending invite with live conflict flags and pre-computed mutual open slots (`freebusy.query`); taps once to shift the event (`events.patch`, `sendUpdates: "all"`), accept/decline an invite, or fire a 1-line late notice via Gmail/attendee comment.
- **Why it could win the Grand Prize:** Universal daily pain that every judge immediately feels; fulfills an explicit organizer example (`"move a meeting by voice"`) that 0 of 980 apps do, and improves on Meta's first-party accept/decline with automatic mutual-slot finding.
- **Existing-app check:** Closest published: `Agenda G2`, `Calendar G2`, `Calendar for G2`, `InFocusGlance` (all read-only); `EyeCues` (creates new invites by voice, no invite RSVP or conflict rescheduling described). Closest builds: none (0 builds mention Google Calendar).
- **Smallest convincing demo & hardest risk:** External browser Google OAuth + 6-digit pairing code, `freebusy.query` + `events.patch` + Gmail reply-all, simulator UI. Hardest risk: `freebusy.query` visibility for external-domain guests (*needs check* — fall back to wearer's own open slots + email proposal) and Google OAuth test-user setup.
- **Rule/safety risk:** Confirm step before emailing external attendees; OAuth tokens stored server-side.

###### 3. **DocSignoff** — Google Docs/Slides comment resolver and Drive access granter
- **Track and core app(s):** Track 04 (AI Assistants & Work) — **Google Drive** (Docs/Slides/Sheets), **Gmail**, **Claude**.
- **Who and when:** Executive, PM, lawyer, or investor getting `@mentioned` on deck/contract comments and `"Request access"` pings while away from a laptop.
- **On the lens:** `Q4_Deck.gslides · @Maya` / `"ARR $2.4M"` / `Q: Cut to $2.0M?` / `[TAP] OK+RESOLVE  [HOLD] REPLY`.
- **Read and write:** Reads only the highlighted quote + comment question (or pending Drive access request parsed from Gmail) instead of scrolling a whole doc; one tap posts `"Approved"` + resolves (`replies.create` with `action: "resolve"`), short voice phrase posts a tightened reply, or one tap grants Viewer/Editor (`permissions.create`).
- **Why it could win the Grand Prize:** Shockingly native fit for a 576×288 text display — comments are already bite-sized decisions that unblock entire teams while you walk. Completely uncrowded space.
- **Existing-app check:** Closest published: `Docs Reader` (read-only Google Docs viewer), `Soveli Mail` (Gmail triage, no Drive comments/permissions). Closest builds: none (0 builds mention Google Drive/Docs).
- **Smallest convincing demo & hardest risk:** Backend polling Drive `comments.list` + Gmail access-request notifications, simulator card queue writing live replies/resolutions/permissions. Hardest risk: verifying Drive API v3 `quotedFileContent` + `replies.create(action="resolve")` behavior on native Docs/Slides and reliable parsing of Drive access-request emails (*needs check*).
- **Rule/safety risk:** High privilege of `drive` OAuth scope; require confirm tap before granting `writer` permissions.

###### 4. **CoSign TON** — Non-custodial TON multisig co-signer and risk decoder
- **Track and core app(s):** Track 02 (Crypto & DeFi) + Best Telegram — **Gram Wallet** (TON testnet via TON Connect) + **Telegram** bot.
- **Who and when:** DAO treasury signer, Web3 founder, or fund partner away from desktop when a 2-of-3 multisig payout blocks operations.
- **On the lens:** `MULTISIG #14 (1/3)` / `250 TON -> audit.ton [VERIFIED]` / `Memo: Q4 Audit` / `[TAP] CO-SIGN  [SWIPE] REJECT`.
- **Read and write:** Sees human-decoded multisig payload + recipient/contract risk badge; one tap dispatches the pre-built `approve` tx via TON Connect to Gram Wallet for biometric sign (or voice-rejects with a reason) and posts the co-sign status back to the team's Telegram signer group.
- **Why it could win the Grand Prize:** Zero published apps and zero hackathon builds touch Gram Wallet or TON; squarely hits TVM Ventures' own TON ecosystem plus the \$1,000 Best Telegram prize with a genuine security write workflow.
- **Existing-app check:** Closest published: `Fone Protocol` (read-only watch wallets). Closest builds: `Glass Wallet` (single-user balance/send wallet), `GlanceFi G2` (trading/USDT HUD). None decodes or co-signs multisig proposals or syncs signer status to Telegram.
- **Smallest convincing demo & hardest risk:** Deployed TON testnet Multisig v2 contract, decoder + TON Connect bridge, simulator + phone Gram Wallet sign + Telegram signer group. Hardest risk: clarifying which Gram Wallet app supports TON Connect testnet (*needs check*) and keeping the phone-sign handoff to one fast tap.
- **Rule/safety risk:** Must run strictly on TON testnet and stay fully non-custodial (explicitly approved in Q&A #1562281 and #1562305).

###### 5. **ModGlass** — Hands-free Discord & Telegram community raid and incident moderator
- **Track and core app(s):** Track 01 (Messaging & News) + Best Telegram — **Discord** Bot API, **Telegram** Bot API.
- **Who and when:** Crypto/DAO or creator community mod walking a conference floor when a phishing bot, scam link, or raid hits `#general` or a Telegram group.
- **On the lens:** `[DISCORD #general] SCAM 94%` / `@bot88: "Claim -> bit.ly/..."` / `1. DEL+TIMEOUT 1h  2. BAN  3. SLOWMODE 30s`.
- **Read and write:** Sees only AutoMod/scam-flagged messages and Telegram join requests; one tap deletes + times out (`communication_disabled_until`), enables slowmode (`rate_limit_per_user`), locks Telegram chat (`setChatPermissions`), or approves/declines join requests (`approveChatJoinRequest`).
- **Why it could win the Grand Prize:** Stands out sharply in crowded Track 01 (14 personal-chat/digest builds, 0 Discord builds, 0 mod tools); leverages the builder's Discord bot + scam-scanner experience for instant, verifiable live-server writes.
- **Existing-app check:** Closest published: `Discord Lens` (read-only channel viewer), `イーブン` (Japanese news + chat), `Twitch Chat` by `jaku` (Twitch moderation only), `G2Telegram`/`Elegram` (personal chat). Closest builds: `OpticSentry OS` (Telegram sentinel/viewer), `Kerbcue` (delivery jobs). None executes Discord or Telegram admin/moderation writes.
- **Smallest convincing demo & hardest risk:** Discord + Telegram bots on test servers with rule/LLM scam scorer, simulator queue executing live timeouts, slowmode, and join approvals. Hardest risk: preventing accidental bans via clear 2-step confirm and verifying Discord AutoMod gateway event permissions (*needs check*).
- **Rule/safety risk:** Privacy of shown user messages; restrict demo to builder-owned test servers.

---

##### 3. Single pick
**Pick: #1 — MarginGuard (Track 03: OKX/Bybit Demo Trading + Telegram bot).** It combines the widest-open track (2 read-only builds, 0 published apps), true 1-tap authenticated writes with zero phone-unlock friction, the organizer's exact flagship example (`"Move $500 from spot to margin?"`), Telegram prize eligibility, and the builder's trading/bridge speed advantage.

**Two facts that, if false, would kill it:**
1. Neither OKX Demo Trading (`x-simulated-trading: 1`) nor Bybit Demo (`api-demo.bybit.com`) supports live authenticated write calls for margin/collateral transfer, isolated-margin top-up, and SL/reduce-only position edits without real-money deposit (*needs Day-1 check*).
2. Even Hub's simulator cannot convincingly show live WebSocket state + confirm-tap writes side-by-side with the real exchange demo UI (e.g., due to CORS/proxy or API rate-limit blocks on demo endpoints).

---

##### 4. Ideas considered and dropped (already exist)
- **30-second Gmail triage & voice reply:** already covered by `Soveli Mail` (and `LensMail` on M365).
- **Slack unread sorting with bookmarks & emoji acks:** already covered by `Slack Lens`.
- **GitHub PR review, comment, and squash-merge by tap/voice:** already covered by `github-glass` (and GitHub is unlisted).
- **Jira ticket status transitions & comments from glasses:** already covered by `Atlassian Viewer` (and Jira is unlisted).
- **Personal single-signer crypto balance check & 1-tap send wallet:** already submitted as hackathon build `Glass Wallet`.
- **Google Tasks / Todoist / Notion-GTD voice capture & tap-to-complete:** already covered by `Focus Companion`, `TodoLens`, and `Ultimate Brain (GTD)`.

---

# Appendix G3 Gemini 4 Neon, moonshot-first (as returned; only heading levels and file links adjusted; run `3f6f199a-52cd-42e6-ab89-e1b8b20e47a1`)

#### 1. Files read

- **Read in full**: `0_TASK.md`, `1_HACKATHON_BRIEF.md`, `2_ORGANIZER_QA.md`, `3_G2_PLATFORM_LIMITS.md`, `4_CATALOGUE_REPORT_AND_FINDINGS.md`, `5_HACKATHON_BUILDS_SO_FAR.md`, `6_ALL_980_PUBLISHED_APPS.tsv`, `7_OTHER_GLASSES_SUMMARY.md`.
- **Not searched**: `packs/*.jsonl` (directory listing/grep tools were blocked in this environment). Web search was also blocked, so unverified external API details are marked `[needs check]`.

---

#### 2. Five ideas, ranked best first

##### 1. QuietCommit
- **Name and one-line pitch**: **QuietCommit** — Ambient speech and Telegram commitment detector that checks Google Calendar conflicts in real time and reschedules or files follow-ups with one silent R1 ring tap.
- **Track and core app(s)**: Track 04 (AI Assistants & Work: **Google Calendar**, **Claude**, **Notion**, **Gmail**) + Track 01 (Messaging & News: **Telegram**; eligible for Best Telegram).
- **Who and when**: Founders, PMs, and VCs mid-meeting, in hallway chats, or getting "running 20m late" Telegram pings while walking.
- **On the lens**: Blank until triggered; then 3 lines: `CONFLICT Fri 14:00 (Board)` / `Free: 15:30 | Mon 10:00` / `[TAP: Move + Reply TG]`.
- **Read and write**: Sees conflict and conflict-free slots without breaking eye contact; swipes ring to pick a slot, taps once to mutate the Google Calendar invite and confirm on Telegram (or log a spoken promise to Notion + Gmail draft).
- **Why it could win the Grand Prize**: Replaces awkward "Hey AI" voice commands with invisible mid-conversation execution. Hits the #1 verified catalogue gap (0/980 apps reschedule Google Calendar), bridges two tracks cleanly, and creates an unforgettable live Demo Day moment.
- **Existing-app check**: Published `Agenda G2` and `Calendar G2` are read-only; `EyeCues` creates invites by voice but does not reschedule/decline or resolve conflicts silently; `Meeting Map`, `Everwise`, `AI Second Brain`, `Conversate ++`, and `Sensemaker` take notes/cues without calendar mutation. Builds `GlanceReply`, `Glance Desk`, `Heads Up`, and `TG Glance` draft Telegram replies with zero calendar writes.
- **Smallest convincing demo & hardest technical risk**: External browser Google OAuth pairing page + Telegram bot/client webhook + Node STT/Claude extractor. Simulator demo runs one spoken reschedule and one Telegram "20m late" message updating a real Calendar live. Hardest risk: simulator mic input is unconfirmed (Q&A 1562298; needs companion browser-mic/audio-file fallback) and avoiding false triggers during casual chatter.
- **Rule or safety risk**: Speech capture needs explicit participant-consent notice/toggle (rule 5); Google sign-in must happen outside the WebView.

##### 2. RingShield
- **Name and one-line pitch**: **RingShield** — Calm-until-risk exchange session guardian where scrubbing the R1 ring live-recalculates liquidation distance before 1-tap testnet rescue.
- **Track and core app(s)**: Track 03 (Exchanges & Stocks: **Binance**, **Bybit**, or **OKX** testnet `[needs check]`) + optional **Telegram** alerts/receipts (Best Telegram eligible).
- **Who and when**: Active margin/futures traders away from their desk (dinner, gym, commuting) when volatility approaches their liquidation or drawdown threshold.
- **On the lens**: Quiet heartbeat (`SAFE +2.1% LIQ -18%`); on alert: `ETH LIQ $2890 (-4%) | MOVE $500 -> LIQ $2610 | [HOLD: Execute]`.
- **Read and write**: Sees the breached risk metric; swipes ring as an analog dial (`$250/$500/$1k` margin move or `25/50/100%` reduce-only trim) with flicker-free live liquidation math per tick, then holds to execute on testnet and post a Telegram receipt.
- **Why it could win the Grand Prize**: Executes Track 03's exact untouched organizer example ("Move $500 from spot to margin?") in the least crowded track (2 read-only builds), using a tactile ring-scrubbing interaction judges have never seen on G2.
- **Existing-app check**: Published `Robinhood Trading` is not a listed app and lacks a margin-rescue dial; `Baykaldi Trading App`, `Candles`, `Crypto Ticker`, `Nexcore Markets`, and `BTC Maxi` show read-only public prices. Builds `TickGlance` and `Binance Session` are read-only Binance viewers; `PerpWatch` is read-only Hyperliquid; `GlanceDesk`, `GlanceFi`, and `GlanceFi G2` are Hyperliquid entry HUDs, not Track 03 exchange rescue dials.
- **Smallest convincing demo & hardest technical risk**: Exchange testnet backend + WebSocket stream + deterministic liquidation engine + simulated volatility spike in simulator showing ring scrub and real testnet order/transfer + Telegram receipt. Hardest risk: verifying which exchange testnet supports spot-to-margin transfers and authenticated WebSockets without KYC `[needs check]`.
- **Rule or safety risk**: Testnet/demo API only, no custody, no financial advice (pure user-threshold math); hold-to-confirm prevents accidental pocket-taps.

##### 3. OddsEar
- **Name and one-line pitch**: **OddsEar** — Zero-search ambient listener that maps live speeches or breaking Telegram news to live Polymarket orderbooks for 1-tap paper execution.
- **Track and core app(s)**: Track 02 (Crypto & DeFi: **Polymarket**) + Track 01 (Messaging & News: **Telegram**; Best Telegram eligible).
- **Who and when**: Macro/event traders watching live press conferences (FOMC, earnings, debates, keynotes) or following Telegram news channels away from a trading terminal.
- **On the lens**: Dark until matched; then `HEARD: "Holding rates steady"` / `Fed Dec Cut: YES 29c (-6c/60s) 28/30` / `[TAP: Paper $50 NO]`.
- **Read and write**: Sees the verbatim quote beside live CLOB bid/ask and 60s move; swipes ring to pick YES/NO and size, taps once to record a paper fill and optionally post to a Telegram trading group.
- **Why it could win the Grand Prize**: High-theatre Demo Day proof (play a 15s speech clip; glasses auto-discover the matching market with zero manual search), directly leveraging the builder's Polymarket and STT+Claude stack.
- **Existing-app check**: 0 Polymarket apps in 980 published (`Poker Odds`, `Blackjack Coach` are card games); `G2 Fact Check` and `VeritasLens` check web facts, not markets. Builds `PolyGlance`, `PaperPoly`, `GlanceFi G2`, and `HeadsUp Pulse` rely on manual watchlists, top-5 lists, or explicit voice orders — none does ambient audio-to-market discovery.
- **Smallest convincing demo & hardest technical risk**: Cached index of top ~200 active Polymarket markets + live CLOB prices + streaming STT/Claude matcher + paper fill ledger + Telegram listener. Hardest risk: <3s speech-to-card latency without noisy false matches; simulator mic fallback.
- **Rule or safety risk**: Paper trading only (live read-only CLOB prices); display verbatim quotes and neutral odds with zero directional advice.

##### 4. Handshake TON
- **Name and one-line pitch**: **Handshake TON** — Captures spoken deals or splits, launches a 1-tap Telegram Mini App + Gram Wallet non-custodial TON testnet escrow, and releases on Telegram proof.
- **Track and core app(s)**: Track 02 (Crypto & DeFi: **Gram Wallet / TON Connect**) + Track 01 (Messaging & News: **Telegram**; Best Telegram eligible).
- **Who and when**: Freelancers, Web3 founders, or friends agreeing verbally at meetups/dinners (or Telegram DMs) on a bounty, deliverable, or split.
- **On the lens**: `TON ESCROW (Testnet)` / `40 TON -> @mika (Fri, logo)` / `[TAP: Send TG Deal + Sign]` — later `PROOF IN TG | [TAP: Release]`.
- **Read and write**: Reviews parsed deal terms; taps once to post an interactive Telegram Mini App card and trigger phone TON Connect signing, then later 1-tap releases when proof arrives in Telegram.
- **Why it could win the Grand Prize**: Zero published apps and zero submitted builds use TON/Gram Wallet despite TVM Ventures (TON) hosting and paying in TON USDT; turns face-to-face agreements into eyes-up on-chain execution.
- **Existing-app check**: 0 TON/Gram Wallet apps in 980 (`Tip & Split` is offline; `Fone Protocol`, `HUDex` are unrelated). Builds `Glass Wallet` (generic balance/send) and `Kerbcue` (delivery job claims) do not parse spoken deals or run TON escrow. (Q&A 1562305 hints another team explored TON escrow; ambient verbal capture + Telegram proof-triggered release differentiates.)
- **Smallest convincing demo & hardest technical risk**: Minimal Tact/FunC testnet escrow + TON Connect + Telegram Bot/Mini App + STT/Claude parser. Hardest risk: confirming which "Gram Wallet" integrates via TON Connect `[needs check]` and shipping clean contract + wallet signing in 5 days.
- **Rule or safety risk**: Testnet only, non-custodial (approved in Q&A 1562305); speech-consent notice required.

##### 5. RedlineRing
- **Name and one-line pitch**: **RedlineRing** — Live-meeting Google Docs tracker that auto-jumps to the spoken clause, flags verbal-vs-written drift, and posts or resolves comments with one silent ring tap.
- **Track and core app(s)**: Track 04 (AI Assistants & Work: **Google Drive / Google Docs**, **Claude**).
- **Who and when**: Founders, PMs, and counsel on contract, term-sheet, or PRD review calls who want eye contact instead of scrolling laptops.
- **On the lens**: `§4.2 Payment | DRIFT: Doc "Net 30" vs Said "60d"` / `[TAP: Add Comment] [SWIPE: Threads]`.
- **Read and write**: Sees live-matched clause or drift flag; taps once to post a clean Google Doc comment, or swipes to an open thread and taps to resolve it.
- **Why it could win the Grand Prize**: Unlocks an untouched Google Docs write flow (0 Workspace hackathon builds) with a sharp Demo Day moment: glasses catch a spoken contract discrepancy in real time and annotate the live Doc hands-free.
- **Existing-app check**: Published `Docs Reader` is read-only; `G2 Fact Check` and `VeritasLens` check web claims, not live Docs; `Attorney-Assistance`, `Genesis Legal Assist`, `EyeCues`, and `Conversate ++` do not write/resolve Google Docs comments. 0 hackathon builds touch Google Drive/Docs.
- **Smallest convincing demo & hardest technical risk**: External Google OAuth + Docs/Drive API + streaming STT section matcher; demo plays a 45s call catching one drift and resolving one thread live in Docs. Hardest risk: Google Drive API v3 text-span comment anchoring limits `[needs check]` (fallback: reply/resolve existing threads + section-referenced comments) and simulator mic input.
- **Rule or safety risk**: Speech-consent notice; external browser Google OAuth.

---

#### 3. Single pick and two kill facts

**Pick: QuietCommit.** It delivers the broadest everyday value on G2, occupies the cleanest verified open gap (0/980 calendar-action apps, 0/26 Workspace builds), qualifies for Grand Prize + Track 04 + Best Telegram, and plays straight to the builder's STT+Claude+Node strengths with no smart-contract or exchange-testnet unknowns.

**Two facts that would kill it if false:**
1. **Simulator audio path**: The Even Hub simulator (or an organizer-accepted companion mic/audio proxy, pending Q&A 1562298) must support live/injected speech; without it, the ambient spoken-reschedule core cannot be demoed convincingly.
2. **Latency and precision**: Streaming STT + Claude commitment parsing + Google Calendar free/busy lookup must stay under ~4 seconds with near-zero false triggers during normal conversation, or the silent mid-conversation flow breaks.

---

#### 4. Ideas considered and dropped

- **30-second Gmail triage and voice reply** — already done by `Soveli Mail` (and `LensMail` for Microsoft 365).
- **Live mid-conversation web fact-checker** — already done by `G2 Fact Check`, `VeritasLens`, and `AI Assistant`.
- **Hyperliquid liquidation guard with 1-tap breakeven & Telegram sync** — already submitted as `GlanceDesk` and `PerpWatch`.
- **Voice/ring coding-agent approval HUD** — saturated across ~24 apps including `GlanceCode`, `Hrdle`, `BetterCC`, and `Claude Code HUD`.
- **Pre-meeting cue & follow-up email copilot from personal memory** — already covered by `EyeCues` and `AI Second Brain`.
- **Live conversation reply prompter / social-cue assistant** — already done by `Sayvi`, `VelvetSpeak`, and `Conversate ++`.

---

# Appendix O1 Claude Opus 5.5, moment-first (as returned; only heading levels and file links adjusted; run `6c6d8db8-855b-4a82-b3d6-9665eab4dba6`)

#### 1. Files read
- **Read in full:** files 0, 1, 2, 3, 4, 5 and 7. File 7 is 48 lines and holds only the summary; the per-researcher reports it promises are not in it.
- **Searched with grep:** file 6 and all five `packs/*.jsonl`. Search terms included AMA, Q&A, audience, moderation, ban, timeout, scam, incident, on-call, alert, reschedule, decline, running late, ETA, CRM, deal, investor, Notion, Discord, Slack, lab, checklist, song request, margin, liquidation, Bybit, OKX, testnet and invoice.
- **No web search was done.** Every API claim below marked "needs check" is unverified.

#### 2. Five ideas, ranked

##### 1. Late Pass: you're running late, so move the meeting or tell the attendees with one tap
- **Track and core apps:** Track 04, Google Calendar and Gmail, with Claude writing the short message. Telegram can be added as a second channel.
- **Who and when:** someone with back-to-back meetings, on foot or on the train with their hands full (bags, a stroller, a handrail). They realise they will be 10 minutes late, and handling it on a phone takes about six taps.
- **On the lens:** `14:00 Design review · Anna, Raj` / `You arrive ≈14:12` / `[Tell them] [Push 15] [Decline]`.
- **Read and write:**
  - A tap sends "Running ~10 min late" to the attendees.
  - A swipe and tap moves the event, if you organise it. Before moving, the app checks attendees' free/busy times and suggests another slot if the new one clashes.
  - Saying "move to after lunch" also works.
  - The arrival time comes from phone location plus a routing API (needs check), or the wearer just says the number of minutes.
- **Why it could win:** almost everyone has this moment, and the organizers name "move a meeting by voice" as an example. The demo moment judges would remember: one tap, and the invite updates in the other person's inbox on screen.
- **Existing-app check:**
  - **Agenda G2** and **Calendar G2** only display the calendar.
  - **EyeCues** gives directions and an arrival time to "my 3 o'clock" and creates invites, but does not describe moving, declining or sending a late notice.
  - **Ultimate Brain (GTD)** reschedules Notion tasks, not calendar events.
  - Of the 26 hackathon builds, none mentions a calendar.
  - What is new here: noticing you will be late, moving the meeting after a clash check, and notifying attendees.
- **Smallest convincing demo:** pairing-code Google sign-in, two test Google accounts, and a simulator recording that shows a tap, the moved event and the email arriving.
- **Hardest risk:** free/busy only works for attendees whose calendars are visible to you, usually the same Workspace (needs check). You can only move events you organise; for others the app falls back to declining or sending a note.
- **Rule or safety risk:** Gmail sending is a sensitive permission. An unverified Google app is limited to listed test users (needs check), which is fine for the demo.

##### 2. Raid Shield: moderate a scam raid while hosting a live event
- **Track and core apps:** Track 01, Discord and Telegram groups. Eligible for the Best Telegram prize.
- **Who and when:** the manager of a crypto community hosting an AMA or a launch, talking on a microphone, when scam bots flood #general with wallet-drainer links. Every minute a link stays up costs members money.
- **On the lens:** `SCAM? @airdrop_claim · #general` / `"claim $XYZ → link"` / `3 msgs/20s · acct 2h old`.
- **Read and write:**
  - A tap deletes the messages and times the user out for 24 hours.
  - A long press bans.
  - A swipe trusts the user.
  - Saying "slow mode" throttles the channel.
- **Why it could win:** it is live and visible. On Demo Day the audience can post into a test group while the presenter cleans it up from the glasses. Judges from Daos Hub and TVM know this pain first-hand.
- **Existing-app check:**
  - **Discord Lens** is read-only.
  - **Twitch Chat** (by jaku) moderates Twitch chat only.
  - **Chesly: All Messages** is an inbox.
  - The hackathon build **OpticSentry OS**, described as a "Telegram channel sentinel", must be opened to check for overlap.
  - No hackathon build uses Discord.
  - What is new here: flagging likely scams and acting on Discord and Telegram members (delete, timeout, ban) with one tap.
- **Smallest convincing demo:** a scripted raid from two test accounts; tap on the lens and the messages disappear in the Discord client shown beside it.
- **Hardest risk:**
  - Discord's message-content permission is privileged (fine for small, unverified bots; needs check).
  - The Telegram bot must be a group admin to delete, restrict or ban.
- **Rule or safety risk:** banning the wrong person. Scoring is shown as a suggestion, and nothing happens without the wearer's tap.

##### 3. Walk-out Verdict: log your verdict on the walk out of a meeting, get the brief on the walk in
- **Track and core apps:** Track 04, a Notion database, Gmail, Calendar and Claude.
- **Who and when:** an investor, recruiter or sales lead with back-to-back meetings. It covers the 90 seconds after leaving one meeting and before entering the next.
- **On the lens:** `Acme · Notion: First call · say verdict`, then `Next 15:00 Nova · deck v3 sent Tue · ask CAC`.
- **Read and write:**
  - The wearer says "Pass, team too thin, let them down kindly".
  - The app changes the deal's status in Notion and saves a Gmail draft in the same thread.
  - A tap sends the draft or keeps it.
- **Why it could win:** the judges are VCs who live this moment every day. It also turns a meeting into a status change in a structured database, which no published app describes.
- **Existing-app check:**
  - **EyeCues** does briefs and follow-up email drafts, but from its own memory and documents.
  - **AI Second Brain** does meeting prep.
  - **Notion** (by ContionMig) only browses databases; **Notion Talk** works on notes.
  - **AutoCue** offers CRM follow-up for car dealerships.
  - What is new here: writing a status into a Notion database from a spoken verdict, tied to the Gmail thread.
- **Smallest convincing demo:** a Notion deal table, two calendar events and one spoken verdict.
- **Hardest risk:** reliably matching a meeting to its Notion row and email thread.
- **Rule or safety risk:** the other party's data. Drafts are saved and nothing sends without a tap.

##### 4. Margin Call: add margin or cut a position on a testnet exchange account
- **Track and core apps:** Track 03, Bybit or OKX testnet (Binance futures testnet as a fallback).
- **Who and when:** a leveraged trader at the gym or in a meeting while price moves towards their liquidation level.
- **On the lens:** `BTC long 5x · liq 2.1% away · −$412` / `[+300 margin] [Cut ½]`.
- **Read and write:**
  - A tap moves funds from spot into the futures position.
  - A second tap confirms. This is the organizer's own "Move $500 … Yes/No" example.
  - Cutting half is a reduce-only order.
- **Existing-app check:**
  - **PerpWatch** monitors liquidation risk but is read-only and built on Hyperliquid.
  - **GlanceDesk** handles stop-loss and take-profit on Hyperliquid.
  - **GlanceFi**, **Binance Session** and **TickGlance** offer paper trades or public prices with no account.
  - **Robinhood Trading** places orders, but Robinhood is not a listed app.
  - What is new here: real testnet account transfers and margin actions on a listed exchange.
- **Smallest convincing demo:** a testnet position, a forced price move, then a tap and the balance changes.
- **Hardest risk:** whether the testnets support moving funds between spot and futures (needs check).
- **Rule or safety risk:** testnet only, no advice, keys stay on the server.

##### 5. First Five: the first five minutes of an on-call incident in Slack
- **Track and core apps:** Track 01, Slack, with Claude summarising the incident thread.
- **Who and when:** an on-call engineer who gets paged on the subway or at a child's game, 20 minutes from a laptop. The phone notification is mirrored to the glasses, and they open the app.
- **On the lens:** `P1 #inc-checkout · 5xx 12% · deploy #4821 (Ann) 6 min before · no ack`.
- **Read and write:**
  - A tap posts "On it" in the thread.
  - A swipe pages Ann.
  - Saying "rolling back, update in 15" posts a tidied status update.
- **Existing-app check:**
  - **Slack Lens** sorts unread messages but cannot reply.
  - **G2 Slack Viewer** only reads.
  - No published app or hackathon build mentions incidents or on-call.
- **Smallest convincing demo:** a test Slack workspace, an alert bot message and three actions.
- **Hardest risk:** the app cannot alert while it is closed, so the flow depends on the phone notification.

#### 3. Single pick
**Late Pass.** Two facts would kill it:
1. A full description of **EyeCues**, or an app visible only inside the Even Realities phone app, already moves meetings or sends late notices.
2. A pairing-code Google sign-in cannot get calendar-edit and Gmail-send permissions for test users without Google verification.

#### 4. Dropped because they already exist
- A live Q&A queue for a speaker: **Audience QA Cue**.
- A DJ or performer song-request queue: **Song Request Queue**.
- A step-by-step procedure with logged measurements (lab or field work): **Workflow**, **FlowList**, **FieldLog**, **LabPal**.
- Claiming jobs from a Telegram dispatch chat: **Kerbcue**.
- Sending from a wallet with tap confirmation: **Glass Wallet**.
- A Telegram-based field-team radio: **G2Secure Radio**, **Mission HUD**.

---

# Appendix O2 Claude Opus 5.5, capability-first (as returned; only heading levels and file links adjusted; run `f4ead2d8-6ac2-4d19-89b3-70df6597ebc8`)

#### Files read
- **Read in full:** 0_TASK.md, files 1, 2, 3, 4, 5 and 7.
- **Searched (grep):** file 6 and all five `packs/*.jsonl`. Terms included moderat, spam, scam, admin, ban, late, availab, schedul, reschedul, freebusy, testnet, TON, invoice, payment, comment, Bybit, OKX and flatten. I also read the full pack records of the closest competitors.
- **No web search.** The API facts below come from my own knowledge. Each uncertain one is marked **check**.

#### Five ideas, best first

##### 1. Mod Shield: stop a scam raid in your Telegram and Discord groups with one tap
- **Track and core apps:** Track 01, using the Telegram Bot API and a Discord bot. It is eligible for Best Telegram.
- **Who and when:** a crypto community moderator, away from the desk, when a scam bot posts a fake "admin: claim airdrop, DM me" message. These scams do the most damage in their first few minutes.
- **On the lens:** `⚠ SCAM 94% · @adm1n_support · #general` and the message trimmed to two lines. Below it: `Tap: delete+ban · Swipe: keep`.
- **Read and write:** Claude scores each incoming message and only flagged ones reach the lens.
  - A tap deletes the message and bans the sender. On Telegram that is `deleteMessage` plus `banChatMember`; on Discord it is delete plus ban.
  - Long-press opens "mute 24h", "purge their last N messages" (Telegram `deleteMessages`, Discord bulk delete), or "post an AI-drafted warning".
  - Every action can be undone for 60 seconds (`unbanChatMember`).
- **Why it could win:** judges from TVM and Daos Hub run exactly these communities. At Demo Day the audience can join a test group and post a "scam", and the presenter removes it from the glasses live. Very few demos can do that.
- **Existing-app check:**
  - *Twitch Chat* (jaku) calls itself a "moderation app", but it is Twitch only, not a listed app, and describes no ban or delete flow.
  - *Discord Lens* is read-only.
  - *OpticSentry OS* is a "Telegram channel sentinel" with no write action in its summary.
  - *Glance*, *TapBack* and *Glance Desk* triage the wearer's own chats.
  - No published app or build mentions moderating, banning or deleting on Telegram or Discord.
- **Smallest demo:** one Telegram test group and one Discord test server, with a bot that is admin in both. Flagged message appears on the lens, a tap removes it, and the simulator recording shows it vanish on the second screen.
- **Hardest risk:** speed and accuracy of the classifier. A false ban hurts a real member, so the default action should be restrict-and-delete, not ban.
- **Rule or safety risk:** members' messages pass through an LLM, so this needs a privacy note. The bot must have admin rights it was explicitly given.

##### 2. Slot Reply: answer "when are you free?" with a real slot in one tap
- **Track and core apps:** Track 04, using Gmail and Google Calendar (`freeBusy.query`, `events.insert`, and attendee `responseStatus` for accept or decline).
- **Who and when:** a founder or salesperson on the move when a scheduling email arrives. Today that means a thread of back-and-forth.
- **On the lens:** `Dana (Acme): 30 min next week?` followed by `1 Tue 10:00 · 2 Wed 14:30 · 3 Thu 9:00`.
- **Read and write:** a tap picks a slot. The app sends the reply, which Claude drafts in the wearer's style, and creates a hold or the invite.
  - Incoming invites get Accept or Decline.
  - "Push 15" moves events the wearer organizes (`events.patch`).
- **Why it could win:** it hits the organizer's "move a meeting by voice" example, which file 4 lists as open ground. The smart default is computed from the wearer's real free time, not guessed.
- **Existing-app check:**
  - *EyeCues* creates invites by voice.
  - *Agenda G2* and *Calendar G2* are read-only.
  - *Soveli Mail* drafts replies with AI but describes no free/busy lookup.
  - *Ultimate Brain (GTD)* reschedules Notion tasks, not calendar events.
  - No build touches Gmail or Calendar.
- **Smallest demo:** two Google test accounts. An email arrives, three real slots appear, a tap sends the reply and the event shows up in the other account.
- **Hardest risk:** Google sign-in needs a pairing page, and Gmail scopes in testing mode. Natural cases like "next week, mornings" will not always parse well.
- **Rule or safety risk:** low. Show a "Sent" confirmation with undo.

##### 3. Margin Rescue: the organizer's "Yes / No" account action, on exchange testnets
- **Track and core apps:** Track 03, using Bybit testnet or demo trading and OKX demo trading (`x-simulated-trading` header). **Check** that transfer and add-margin endpoints work on both.
- **Who and when:** a perpetual-futures trader away from the screen when a position drifts toward liquidation.
- **On the lens:** `BTC long · Bybit · 4.1% to liq · −$312` and then `Add $500 margin? / Cut 50%?`
- **Read and write:** a tap moves funds and adds margin; a swipe reduces the position. One phrase, "flatten all", closes every position on every connected exchange after a confirm.
- **Why it could win:** it is the least crowded track (2 builds, both read-only), and it is the organizer's own example done with real account endpoints on testnets.
- **Existing-app check:**
  - *PerpWatch* is a read-only Hyperliquid monitor.
  - *GlanceDesk* sets SL/TP on Hyperliquid.
  - *TickGlance* and *Binance Session* are read-only.
  - *Robinhood Trading* is not a listed app.
  - No app or build mentions Bybit or OKX.
- **Smallest demo:** one Bybit testnet account, a position opened on purpose, a price alert, then a tap that adds margin and the change visible in the Bybit testnet UI.
- **Hardest risk:** whether the testnets support these endpoints, and the faucet or demo balance.
- **Rule or safety risk:** testnet only. Avoid language that sounds like advice; the app shows a fact, not a recommendation.

##### 4. Settle Up: pay or request money from a Telegram chat on TON testnet
- **Track and core apps:** Track 02 with Gram Wallet / TON (TON Connect, testnet), plus Track 01 with a Telegram bot.
- **Who and when:** friends splitting a dinner in a Telegram group, when someone writes "you owe me 12 TON".
- **On the lens:** `Alex asks 12 TON · dinner · Pay?`
- **Read and write:**
  - A tap sends a TON Connect request to the phone wallet. The bot then posts "Paid ✓ [tx]" in the chat.
  - Saying "charge Alex 12 for dinner" makes the bot post a `ton://` payment link in the chat.
- **Existing-app check:** *Glass Wallet* does "check your balance, send, and confirm with a temple tap". Settle Up differs in two ways: Claude detects the request inside the chat, and the receipt goes back to the chat. No app names Gram Wallet.
- **Smallest demo:** two testnet wallets (for example Tonkeeper; **check** testnet support), one group, one paid request.
- **Hardest risk:** the organizer never said which product "Gram Wallet" is. Signing on the phone adds a step.
- **Rule or safety risk:** testnet only. The app never holds keys.

##### 5. Comment Clear: resolve Google Docs comments that wait on you
- **Track and core apps:** Track 04, using Google Drive API comments and replies (a reply can carry `action: resolve`).
- **Who and when:** a lawyer, editor or project manager between meetings, with six review comments waiting.
- **On the lens:** the quoted passage, then the comment.
- **Read and write:** a tap resolves the comment. Saying "agreed, make it Q3" posts the reply and resolves it.
- **Existing-app check:** *Docs Reader* is read-only. No app or build mentions comments on Google Docs.
- **Smallest demo:** one doc with three comments, all cleared from the glasses.
- **Hardest risk:** finding "comments for me" means parsing mentions (**check**). The value is narrower than ideas 1 to 3.

#### My single pick: Mod Shield
It is the only idea that can be performed live with the audience taking part. It sits squarely in the judges' Web3 community world, it uses a listed app nobody has touched for this, and it is eligible for both the Grand Prize and Best Telegram.

Two facts that would kill it:
1. **The bot cannot act fast enough.** Bots that are group admins must receive every group message in real time (privacy mode off) and be able to delete messages and ban members. I am confident this is standard Bot API behaviour; it is worth a 10-minute test.
2. **Moderators would not trust it.** If real crypto-community moderators would not accept an LLM flag plus one tap over existing auto-moderation bots, it has no audience. Ask two moderators.

#### Considered and dropped because they already exist
- **Gmail triage in 30 seconds:** *Soveli Mail* and *LensMail* do it.
- **Adding a task by voice:** *TodoLens* and *RTM Connect* do it.
- **Notion task rescheduling:** *Ultimate Brain (GTD)* does it.
- **Hyperliquid liquidation monitor:** *PerpWatch* is already submitted.
- **Sending crypto from the glasses with a tap:** *Glass Wallet* is already submitted.
- **"Running late" ETA to the next meeting:** *EyeCues* already shows the ETA ("Take me to my 3 o'clock"). Notifying attendees is not described anywhere, but the overlap was too large to keep it as its own idea.
- **Paper bets on Polymarket:** *PaperPoly* and *PolyGlance* are already submitted.

---

# Appendix O3 Claude Opus 5.5, moonshot-first (as returned; only heading levels and file links adjusted; run `5e31b625-efa1-4f74-bcde-2a61a56ad7ca`)

#### 1. Files read

I read files 0–5 and 7 in full. I searched file 6 and all five packs by grep, using terms such as calendar, invite, reschedule, nod, IMU, late, ETA, moderation, scam, AMA, Q&A, audience, split, wallet, Polymarket, testnet and broadcast. I did no web searches, so API facts marked **check** are unverified.

#### 2. Five ideas, best first

##### 1. Earshot: you hear the news and see the market it moves
- **Track and core apps:** Track 02, Polymarket (paper bets). Second track: Track 01, Telegram news channels as a second input in the same flow.
- **Who and when:** A prediction-market trader during a live event they are listening to, such as a Fed press conference, a debate or a match. Or a crypto news channel posts a headline.
- **On the lens:** `"…we're not considering hikes" → FED CUT DEC? YES 62% ▲5 (1m)`, then `[Paper YES $10] [Skip]`.
- **Read and write:** Speech-to-text from the microphone (or the channel post) goes to Claude, which picks out the claim and matches it to an active Polymarket market. Tap places a preset paper bet. Swipe skips. Long press pins the market.
- **Why it could win:** It is proactive, not a ticker: the glasses hear the world and link it to a price. At Demo Day you play a Powell clip and the card appears. TVM is a crypto fund, so the judges are the audience.
- **Existing-app check:**
  - Hackathon builds PolyGlance, PaperPoly, GlanceMarkets, HeadsUp Pulse and GlanceFi G2 show odds or take paper or voice bets. None listens to audio, and none matches a news item to a market.
  - G2 Fact Check checks spoken claims against the web, not against markets.
  - Market News shows headlines only.
- **Smallest demo:** A recorded 90-second press-conference clip goes to the backend for speech-to-text. Claude matches it against about 200 active markets pulled from Polymarket's public market API (**check**). The card shows a live price, and a paper ledger records bets. A Telegram channel post triggers the same card.
- **Hardest risk:** Matching precision and latency, ideally under about 5 s from speech to card.
- **Rule or safety risk:** The app must never recommend a side. It shows the match and the odds only, and all bets are paper. Polymarket is geo-restricted, which is a business risk.

##### 2. Slot: "free for a call?" in Telegram becomes a booked meeting in one tap
- **Track and core apps:** Track 04, Google Calendar (free/busy, create event with a Meet link). Second track: Track 01, Telegram.
- **Who and when:** A founder or BD person when someone in a chosen Telegram chat asks to meet.
- **On the lens:** `Dmitri: call this week?` then `Thu 14:00 · Fri 10:00 · Fri 16:30`.
- **Read and write:** Scroll the ring to a slot and tap. That one tap creates the Calendar event and sends the Telegram reply with the invite. Speaking "next week" shows new slots.
- **Why it could win:** One tap does two writes in two apps. "Move a meeting by voice" is an organizer example that nobody has covered, and the idea is eligible for Best Telegram.
- **Existing-app check:**
  - Agenda G2 and Calendar G2 are read-only.
  - EyeCues creates invites when the wearer dictates them. It does not detect a request in chat or offer free slots.
  - GlanceReply, Glance Desk and TG Glance draft text replies with no calendar.
- **Smallest demo:** A Telegram bot or user client, Google OAuth through a pairing page, freebusy plus events.insert, and Claude to detect scheduling intent.
- **Hardest risk:** The Google OAuth pairing flow outside the WebView.
- **Rule or safety risk:** Privacy of messages from chosen chats. Only scheduling intent should be sent to the LLM.

##### 3. Mod Ring: stop scams in your Discord and Telegram community from your glasses
- **Track and core apps:** Track 01, Discord and Telegram, through bot and admin APIs.
- **Who and when:** A web3 community manager during an AMA, a launch or a raid, who is away from the desk.
- **On the lens:** `#general @x0r: wallet-drainer link · 3 reports` or `RAID: 41 joins/30s`.
- **Read and write:** Tap deletes the message and times the user out for 1 hour. Long press bans. On a raid alert, tap enables slow mode or locks the channel.
- **Why it could win:** Scams hurt communities within minutes, and the judges at Daos Hub run such communities. It uses the builder's Discord bot experience.
- **Existing-app check:**
  - Discord Lens is read-only.
  - Chesly: All Messages is an inbox with replies.
  - Twitch Chat (by jaku) moderates Twitch only.
  - OpticSentry OS is described as a "Telegram channel sentinel", and its actions are unknown (**check**).
  - No hackathon build uses Discord.
- **Smallest demo:** A test server and a test group, scripted scam posts and a scripted raid, an LLM or rule classifier, and the action calls.
- **Hardest risk:** False positives, so one tap must be reversible. Moderation event support needs a **check** (Discord AutoMod gateway events).
- **Rule or safety risk:** Bot permissions, and the privacy of members' messages.

##### 4. Late Reflex: the glasses notice you will be late before you do
- **Track and core apps:** Track 04, Google Calendar plus Gmail. Optional: Telegram for the "running late" message.
- **Who and when:** Anyone walking or riding to their next meeting while the app is open.
- **On the lens:** `Anna 15:00 · ETA 15:11` then `[Tell her +10] [Push 15m]`.
- **Read and write:** Tap sends a note to the attendees. A second option moves the event. Optionally, a nod confirms, using the IMU.
- **Why it could win:** A proactive, everyday moment that ends in a calendar write, which no published app does.
- **Existing-app check:**
  - EyeCues navigates to "my 3 o'clock" with an ETA. It does not notify attendees or move the event.
  - InFocusGlance shows a countdown only.
- **Smallest demo:** A simulated location track, a routing API (**check** which one), a Calendar patch, and a Gmail send.
- **Hardest risk:** The app shows nothing while it is not open. Location in the simulator needs a **check**.

##### 5. Call Desk: an earnings call heard against your Interactive Brokers paper positions
- **Track and core apps:** Track 03, Interactive Brokers paper account.
- **Who and when:** A retail investor listening to an earnings call for a stock they hold.
- **On the lens:** `AAPL guides rev $94B vs est $96B · you: 50 sh`.
- **Read and write:** Tap places a preset paper protective stop. Swipe skips.
- **Why it could win:** Interactive Brokers is untouched in both the catalogue and the builds, and Track 03 has only 2 builds. It reuses the Earshot engine, so it could be the team's allowed second submission.
- **Existing-app check:**
  - Robinhood Trading prepares orders, but it is not a listed app and does not listen.
  - Binance Session and TickGlance are read-only Binance.
- **Smallest demo:** A recorded call clip, IBKR paper positions, and one paper order.
- **Hardest risk:** IBKR's API needs a gateway or TWS login (**check**). Consensus figures need a data source (**check**).
- **Rule or safety risk:** Use paper trading only and give no advice.

#### 3. Single pick: Earshot
Earshot is the most "never seen that" idea, it fits the judges, and it is live-demoable at Demo Day.

Two facts that would kill it if false:
1. Polymarket's public APIs let a backend list and search active markets and get prices in close to real time, with no account (**check**).
2. Speech-to-text plus Claude maps real spoken sentences to the correct market in about 5 s with high enough precision on real clips. A pre-recorded clip is acceptable in the simulator.

#### 4. Considered and dropped
- **Telegram AMA question queue for speakers:** Audience QA Cue ("Live audience questions on your G2") and Chat (by Sufi), where "questions rise", already do this.
- **Turning spoken meeting commitments into actions:** EyeCues (invites, follow-up drafts), Sensemaker (Actions) and Prospirio Hub (follow-ups).
- **Nod-to-confirm as the headline idea:** Fluent already rates flashcards with a nod, and Nod Runner uses nods in a game. I kept it only as an optional extra in idea 4.
- **Live fact-check of claims:** G2 Fact Check.
- **Bill split at dinner:** Tip & Split. A TON testnet version would be close to the Glass Wallet build.
- **Twitch moderation:** Twitch Chat (by jaku).

---

