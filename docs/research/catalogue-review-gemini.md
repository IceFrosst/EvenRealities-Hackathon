# Catalogue review by Gemini 4 Neon (verbatim reports)

Date: 2026-11-24. Four independent, read-only reviewers, each `antigravity-acp/gemini-4-neon` at high thinking. Model check after the runs: the Antigravity proxy log showed 23 requests, all `gemini-4-neon-high`.

Each reviewer received one file of app records (name, author, tagline, tags, description cut to 700 characters) produced by `node tools/catalogue-scan/report.mjs --packs <dir>`, and, for the three track reviews, a copy of `docs/FIELD_WATCH.md`. Each confirmed it read every record: 84, 16 + 23, 248 and 193.

**Read these with the corrections in [../EVEN_HUB_CATALOGUE.md](../EVEN_HUB_CATALOGUE.md#findings).** The 700-character cut hid some features, and a full-text check afterwards contradicted the reviewers in these places:

- Track 04, gap 2 ("30-second Gmail card triage ... not found"): wrong. Soveli Mail describes one-at-a-time triage (keep, archive, trash, mark unread) later in its description.
- Track 04, use case 2 ("clear your inbox in 30 seconds: PARTLY"): should be covered, for the same reason.
- Track 04, use case 6 and gap 1: accept, decline and reschedule are indeed not found, but creating calendar invites by voice exists (EyeCues).
- Track 04, use case 1: EyeCues ("Get a brief before meetings") and IRIS were missed as apps that brief before a meeting.
- Track 01, use case 4 ("approve a reply drafted by an AI agent: NOT FOUND"): SlyOS drafts replies across "email, chat and messages" and waits for approval. It does not name Telegram, Discord or Slack.
- Other glasses, area 12 (personal safety): Mission HUD has an emergency SOS with GPS for field teams, which the reviewer did not list. Area 9 (speaking coach): EyeCues has a talk-time nudge.

---

## Track 01, Messaging & News (run `daa2030f-2fa3-4e8b-b801-ffd112aa0d41`)

## A. Lines read
84 app records read from `messaging-news.jsonl` (all 84 JSON lines; line 85 is empty).

## B. Listed apps

**Telegram**
- `Messages` — **READ+WRITE**: `"read messages, and send quick replies using preset responses"` (via Beeper)
- `G2 Telegram Viewer` — **READ+WRITE**: `"Read messages and reply by voice"`
- `G2Telegram` — **READ+WRITE** (read not stated): `"send messages in seconds"`, `"send it to Telegram with one tap"`
- `Talks - Telegram` — **not stated**: `"Self-contained messanger functionality"`
- `Elegram` — **READ+WRITE**: `"read Telegram chats... and reply by voice"`
- `G2gram` (by CoderRed) — **READ+WRITE**: `"read messages, mark them as read"`, `"Voice replies"`
- `Relay Sight` — **READ+WRITE**: `"speak naturally, and read the response"` (Telegram bot agents)
- `TeleGlance` — **READ+WRITE**: `"Read message history"`, `"Send voice-transcribed replies"`
- `G2gram` (by toyo) — **READ+WRITE**: `"read full conversations... and reply by voice"`
- `Chesly: All Messages` — **READ+WRITE**: `"Reading is free"`, `"speak to any chat... or type chat replies"` (Plus)
- `GazeChat` — **READ+WRITE**: `"Unified inbox"`, `"sending voice messages or dictating voice notes - Reactions"` (via Beeper)
- `G2Secure Radio` — **READ+WRITE**: `"record a short voice message... send it"`, `"Incoming and outgoing messages"` (tagged `telegram`, bridge transport)
- `Mission HUD` — **READ-ONLY** (write not stated): `"latest team messages"`, `"Telegram communication"`
- `VozGram` — **READ+WRITE**: `"Read what arrived and answer with your voice"`
- `Note by R1 ring` — **READ+WRITE**: `"Telegram send/receive via Bot"`

**Discord**
- `Discord Lens` — **READ-ONLY**: `"check recent messages"`, `"read-only message awareness"`
- `イーブン` — **READ+WRITE** (Discord read not stated): `"音声入力でチャットをすることが可能です"` (voice chat to official Japanese Discord server)
- `Chesly: All Messages` — **READ+WRITE**: `"Reading is free"`, `"speak to any chat... or type chat replies"` (Plus)
- `GazeChat` — **READ+WRITE**: `"Unified inbox"`, `"sending voice messages or dictating voice notes - Reactions"` (via Beeper)

**Slack**
- `dot Talk` — **READ+WRITE**: `"sends your recording to your chosen Slack chat"`, `"read the reply"` (ChatGPT dot)
- `Chesly: All Messages` — **READ+WRITE**: `"Reading is free"`, `"speak to any chat... or type chat replies"` (Plus)
- `Slack Lens` — **READ+WRITE**: `"mark the channel as read"`, `"Bookmark"`, `"react with three emoji"` (text/voice reply not stated)
- `G2 Slack Viewer` — **READ-ONLY**: `"Star the channels you want... then read them"`
- `Dot Remote` — **READ+WRITE**: `"Slack Dot에 요청하고 답변을 읽는"` (voice/meeting requests to Slack Dot DMs)
- `GazeChat` — **READ+WRITE**: `"Unified inbox"`, `"sending voice messages or dictating voice notes - Reactions"` (via Beeper)

## C. Organizer use cases
1. **See new messages only from the chats you pick — PARTLY**: `G2 Slack Viewer` (starred Slack channels) and `Discord Lens` (one chosen Discord channel) are read-only; no Telegram or multi-platform messenger states an incoming-chat allowlist (`dot Talk` and `Dot Remote` only target Slack Dot chats).
2. **A short digest of the Telegram channels and communities you follow — NOT FOUND**: No Telegram app summarizes channels/communities; digest apps (`G2 Digest`, `Live News`, `SmartFeed`, `My News Hub`) cover news/RSS, not Telegram.
3. **Reply by voice — COVERED WELL**: Supported across `VozGram`, `G2gram` (by CoderRed), `G2gram` (by toyo), `G2 Telegram Viewer`, `Elegram`, `TeleGlance`, `G2Telegram`, `Relay Sight`, `Chesly: All Messages`, `GazeChat`, `dot Talk`, `Dot Remote`, and `イーブン`.
4. **Approve a reply drafted by an AI agent — NOT FOUND**: Absent across all Telegram, Discord, and Slack apps (`VOX Asssitant` only offers approval on AI rewrites of dictated SMS/email).

## D. Incumbents
- `Chesly: All Messages`: Zero-server hosted inbox spanning Telegram, Discord, Slack, and email with free reading/search and paid 60-language voice or typed replies.
- `GazeChat`: Most feature-complete self-hosted Beeper client (Telegram, Discord, Slack) with dictation/voice notes, long-press reactions, media previews, and draft sync.
- `Messages`: Trending #8 Beeper client (including Telegram) focused on unread badges and one-tap preset quick replies.
- `VozGram`: Strongest dedicated Telegram voice UX—unread-first inbox, voice search, voice-note/dictation toggle, and on-lens transcription of incoming voice notes.
- `Slack Lens`: Benchmark glasses triage UX for Slack—mention-prioritized unread cards with single-gesture mark-read, keep-unread, bookmark, emoji react, and undo.

## E. Gaps
1. **Approve AI-drafted replies on Telegram/Discord/Slack**: Tap to send, revise by voice, or dismiss an AI-drafted reply. *Not found*: AI reply drafts with approval in any Track 01 app (`VOX Asssitant` is SMS/email only). *Hackathon builds*: `GlanceReply`, `Glance Desk`, `Heads Up`, `TG Glance — Telegram on Even Realities G2` (all Telegram; none on Discord/Slack).
2. **Actionable Telegram channel/community digest**: Read a condensed digest and tap to mark read, bookmark, react, or reply. *Not found*: Telegram channel summarization paired with actions. *Hackathon builds*: `Heads Up`, `HeadsUp Pulse` (`Heads-Up Digest` is read-only).
3. **VIP-only Telegram triage with reply or defer ("park")**: Filter incoming chats to user-picked contacts/groups, then act in 1–2 taps to reply or snooze/park. *Not found*: Incoming chat allowlisting plus reply/defer actions on Telegram (`Slack Lens` shows all unreads without reply or snooze). *Hackathon builds*: `TapBack`, `Glance`.
4. **One-tap interactive bot/workflow actions**: Tap Telegram inline buttons/polls, Slack interactive approvals, or Discord buttons directly on the lens. *Not found*: Interactive chat button/poll handling (`t3code` is T3 Code only; `APITrigger` only fires blind REST webhooks). *Hackathon builds*: `Kerbcue` (Telegram); none on Discord/Slack.
5. **Discord mention-priority unread triage & moderation**: Cycle @mentions/DMs/watched channels to mark read, react, quick-reply, or moderate (flag/delete/timeout). *Not found*: Discord triage or moderation (`Discord Lens` is read-only; `Chesly: All Messages` and `GazeChat` are general inboxes; moderation appears only in `Twitch Chat` by jaku). *Hackathon builds*: none.

## F. Limits
- **700-character cutoffs**: Omitted features beyond 700 chars could exist in `messaging-news.jsonl`.
- **Partial catalogue**: Only 84 of ~1,000 published apps are included.
- **Unverified third-party claims**: No installs, ratings, latency, reliability, or live G2 testing (only two trending ranks: `Live News` #6, `Messages` #8).
- **Incomplete hackathon snapshot**: 26 builds out of 442 registered hackers as of 2026-11-24 00:01 (Vilnius); keyword detection from short snippets undercounts overlaps, and full build pages were not included.

---

## Tracks 02 and 03, Crypto, exchanges and stocks (run `fa6265be-9b5d-47e6-8a21-23178e7b3a2a`)

### A. Lines read
- `crypto-defi.jsonl`: 16 records read. False matches: `HUDex` (Pokédex), `G2 Pokédex` (Pokédex), `Poker Odds` (Texas Hold'em odds), `Blackjack Coach` (blackjack strategy chart). (`BTC Market Simulator` is a fictional, no-monetary-value Bitcoin game.)
- `exchanges-stocks.jsonl`: 23 records read. False matches: `Taipan Game` (1800s trade game), `RSS Ticker` (RSS/weather reader), `Pokemon InfoMarket` (Pokémon TCG prices), `Energy Prices` (German household electricity prices).

### B. Listed apps
- **Gram Wallet**: none in files.
- **Polymarket**: none in files.
- **Hyperliquid**: none in files.
- **Trust Wallet**: none in files.
- **Binance**:
  - `Baykaldi Trading App` — public price feed (account connection not stated before 700-char cutoff); **READ-ONLY**: "Live watchlist with price, 24h change and direction", "Search and add symbols from Binance spot, Binance futures".
  - `Crypto Ticker` — public price feed only; **READ-ONLY**: "Live Binance WebSocket prices — sub-second updates, no API key required".
  - `Nexcore Markets` — public price feed only; **READ-ONLY**: "Prices and charts use public Binance, Yahoo and Fintable/IEX data... No portfolio, brokerage connection, trading or API key is required."
  - `BTC Maxi` — public price feed only; **READ-ONLY**: "Data comes directly from each exchange’s public API... No account, API key... BTC Maxi is for market monitoring only—not trading."
- **OKX**: none in files.
- **Bybit**: none in files.
- **Coinbase**: none in files.
- **Interactive Brokers**: none in files.

### C. Organizer use cases
1. **Check a wallet balance** — **PARTLY**: `Fone Protocol` shows watch-only Fone wallet balances (`G2 Up Bank (AU)`, `Firefly III`, and `Robinhood Trading` show bank/brokerage balances), but no listed crypto wallet is covered.
2. **Live prediction-market odds** — **NOT FOUND**: no published app in the files shows live prediction-market odds.
3. **See an open position** — **PARTLY**: `Robinhood Trading`, `Stock Tracker Pro`, `Morning G2`, and `Gazua!! (한국주식)` (manual) show equity/portfolio positions (`BTC Market Simulator` is fictional); none covers the nine listed apps or live crypto perpetuals.
4. **Place a testnet bet or order by voice and confirm with one tap** — **PARTLY**: `Robinhood Trading` prepares buy/sell orders by voice with explicit confirmation (real Robinhood Agentic account; testnet and one-tap confirmation not stated); none exists for prediction bets or any listed app.
5. **Follow PnL, positions and price alerts during a trading session** — **PARTLY**: split across apps—`Stock Tracker Pro`, `Robinhood Trading`, and `Gazua!! (한국주식)` show positions/PnL, `Baykaldi Trading App` and `My Markets` fire price alerts, and `Morning G2` pairs positions with Agent Guard alerts; none combines all three.
6. **Confirm a quick account action (e.g., `Move $500 from spot to margin? Yes / No`)** — **NOT FOUND**: no published app confirms quick transfers or account actions (`Robinhood Trading` confirms buy/sell orders only; `Morning G2`, `G2 Up Bank (AU)`, and `Fone Protocol` are read/watch-only).

### D. Incumbents
1. `Robinhood Trading` — only published read+write trading app; connects to an account for balances, buying power, positions, and voice-prepared orders with explicit confirmation.
2. `Baykaldi Trading App` — strongest active-trader HUD; combines Binance spot/futures watchlists, candlestick charts (RSI, volume, moving averages), flashing price alerts, and temple/R1-ring voice AI Q&A.
3. `Stock Tracker Pro` — best live portfolio overlay; displays per-position day P&L and total gain/loss via broker link or manual entry, full-screen or corner-tucked.
4. `Crypto Ticker` — benchmark Binance feed; streams sub-second WebSocket prices for up to 9 coins with tap-in line charts and no API key.
5. `Edgeflare.app` — strongest signal HUD; pairs live crypto prices with 0–100 Market Power scores, FRESH/TESTED entry zones, and dismissible news alerts.

### E. Gaps
1. **Voice + one-tap Polymarket paper betting (Track 02)** — looked for live Polymarket odds with voice/tap bet confirmation; not found in jsonl. Hackathon builds: `PaperPoly — Polymarket Paper Trading on Even Realities G2 Glasses`, `PolyGlance`, `HeadsUp Pulse`, `GlanceFi G2 — Heads-Up Hyperliquid, Polymarket & Multi-Chain USDT HUD`.
2. **One-tap Hyperliquid perp orders & position controls (Track 02)** — looked for Hyperliquid positions/PnL plus tap actions to open, set SL/TP, move to breakeven, or close; not found in jsonl. Hackathon builds: `GlanceDesk`, `GlanceFi`, `GlanceFi G2 — Heads-Up Hyperliquid, Polymarket & Multi-Chain USDT HUD`, `HeadsUp Pulse` (read-only: `PerpWatch`).
3. **Tap-to-confirm sends/approvals on Gram Wallet or Trust Wallet (Track 02)** — looked for Gram Wallet or Trust Wallet balances plus on-glasses send/approval confirmation; not found in jsonl. Hackathon builds: none for Gram Wallet or Trust Wallet (`Glass Wallet` does tap-to-confirm sends; wallet app not stated).
4. **Testnet orders & quick Yes/No account actions on Binance, OKX, Bybit, or Coinbase (Track 03)** — looked for voice/tap testnet orders, cancels, or spot-to-margin transfers; not found in jsonl. Hackathon builds: none (`TickGlance` and `Binance Session` are read-only public-API Binance builds; `CryptoGlance` names no exchange).
5. **Voice/one-tap paper orders & position flattening on Interactive Brokers (Track 03)** — looked for IBKR positions/alerts plus rapid paper order or close confirmation; not found in jsonl. Hackathon builds: none.

**Still open**: Gaps 3 (Gram Wallet / Trust Wallet), 4, and 5; Gaps 1 and 2 are already crowded.

### F. Limits
- **700-char cutoff**: features beyond 700 characters are truncated and unseen.
- **Keyword-filtered sample**: only 30 unique apps out of ~1,000; non-matching apps are omitted.
- **No quality/usage metrics**: trending rank is absent from the jsonl records; installs, ratings, and real G2 reliability are unknown.
- **Shallow hackathon scrape**: `hackathon-builds.md` detects apps/themes only from titles, truncated summaries, and tags, undercounting overlap and missing unsubmitted teams among 442 registered hackers.
- **Unverified claims**: all text is third-party copy; API/testnet feasibility on G2 is not stated.

---

## Track 04, AI Assistants & Work (run `500cdbe4-dd0c-4f5b-86e5-68db5f95fe66`)

## A. Lines read
Read all 248 app records from `ai-assistants-work.jsonl` and all 26 builds in `hackathon-builds.md`.

## B. Listed apps
- **Claude — coding-agent remote controls**: 19 remote controls (8 Claude-Code-only, 11 multi-agent including Claude Code) plus 2 read-only monitors (`QuotaLens`, `Terminal+`).
  - `GlanceCode` — READ+WRITE ("Approve or deny a tool call", "Hold to talk... a tap sends them").
  - `Claude Code HUD` — READ+WRITE ("Approve or deny permission requests and answer Claude's questions with a tap").
  - `BetterCC` — READ+WRITE ("tap to choose, and it's sent straight back to Claude", "speak a new prompt").
- **Claude — assistant model**: 4 core apps (excluding optional multi-model pickers).
  - `Simple Notes` — READ+WRITE ("Write and manage Markdown notes", "AI editing — improve, summarize, shorten, expand, or fix grammar via Claude").
  - `GlassCards` — READ+WRITE ("say a topic... uses Claude to generate 12 cards", "browse everything you've saved").
  - `DocCam` — READ-ONLY ("photograph a page with your phone, and Claude's answer appears"). *(4th: `Translate Assist`, READ-ONLY.)*
- **ChatGPT**: 4 core apps (all connect to ChatGPT Dot; excludes optional OpenAI API/STT apps).
  - `Dots Shortcuts` — READ+WRITE ("use the glasses to send one", "review the transcript before sending").
  - `dot Talk` — READ+WRITE ("Record a voice message", "sends your recording to your chosen Slack chat with your dot").
  - `Dot Link` — READ+WRITE ("Share your location", "Ask about a destination", "Delete by source"). *(4th: `Dots Lens for G2`, READ+WRITE.)*
- **OpenRouter**: 1 core app (excluding optional providers in `Ultra DashBoard`, `Obsidian Brain`).
  - `G2 Mentor` — READ-ONLY ("Press and hold to ask; swipe through answer cards").
- **Notion**: 4 core apps (excluding `ConDash`'s optional module and `AI Assistant`'s MCP mention).
  - `Ultimate Brain (GTD)` — READ+WRITE ("mark tasks done, reschedule, reassign to a project, or delete").
  - `Notion Talk` — READ+WRITE ("search, understand, and update your notes simply by speaking").
  - `Notion` — READ-ONLY ("Browse multiple Notion databases", "Open pages to read the full text"). *(4th: `Notion Vision`, READ-ONLY.)*
- **Gmail**: 2 core Gmail apps (plus `Chesly: All Messages` multi-app inbox tagging Gmail, READ+WRITE; `Clippings` newsletter clipper, READ-ONLY).
  - `Soveli Mail` — READ+WRITE ("Reply by voice", "Compose new mail").
  - `Gmail Inbox` — READ-ONLY ("allows you to read emails").
- **Google Calendar**: 3 apps (2 direct, 1 ICS viewer). All read-only.
  - `Agenda G2` — READ-ONLY ("View your Google Calendar in read-only mode").
  - `Calendar G2` — READ-ONLY ("monthly view"; write actions not stated).
  - `Calendar for G2` — READ-ONLY ("read-only iCal/ICS subscription links").
- **Google Drive/Docs**: 1 general app plus 1 personal-archive assistant.
  - `Docs Reader` — READ-ONLY ("Read Google Docs", "instant access on your Glass").
  - `Ezra Chat` — READ+WRITE ("save ordinary notes... by voice", "open the private Google Drive archive"; note: description cites "Bob's private Googl...").

## C. Organizer use cases
1. **Short pre-meeting brief from calendar, mail or notes**: **PARTLY** — `Prospirio Hub` gives a 5-line pre-meeting prep card (within its own hub), `AI Second Brain` cites `"Every morning, prep me for my meetings"`, and `Conversate ++` uses manually uploaded prep; none pulls from Google Calendar + Gmail + Notion/Drive.
2. **Clear your inbox in 30 seconds**: **PARTLY** — `Slack Lens` does 1-card-at-a-time triage (Slack only) and `SlyOS` lets you send/rewrite/dismiss waiting replies, but no Gmail app offers rapid card-by-card archive/delete/snooze triage.
3. **Answers from your own notes**: **COVERED WELL** — `Notion Talk`, `Obsidian Brain`, `Timeln`, `COS Glasses`, `EyeCues`, `AI Second Brain`, and `AI Assistant` all answer voice/live queries from user notes or documents.
4. **Reply to an email by voice**: **COVERED WELL** — `Soveli Mail` (Gmail verbatim or AI-expanded reply with readback), `VOX Asssitant` (tap reply, speak, pick tone), `Chesly: All Messages`, and `AI Second Brain`.
5. **Add a task by voice**: **COVERED WELL** — `TodoLens` (Todoist), `RTM Connect` (Remember The Milk), `Jotodo` (local/Gist), and `Memovista` (offline reminders); however, Google Tasks (`Focus Companion`) adds only on phone, and generic Notion voice task capture is not found.
6. **Move, accept or decline a meeting by voice or tap**: **NOT FOUND** — Every calendar app (`Agenda G2`, `Calendar G2`, `Calendar for G2`, `InFocusGlance`) is read-only.

## D. Incumbents
1. `OcuClaw` (Trending #2) — Multi-model personal agent with LiveUI tap interactions, prompt-built mini-apps, and scheduled briefings.
2. `IRIS` (Trending #10) — Ambient mid-conversation assistant with live captions, web-verified answers, and persistent memory.
3. `Soveli Mail` — End-to-end Gmail read+write: voice dictation or AI gist-to-reply with readback, plus voice compose.
4. `SlyOS` — Fast ring-driven reply queue for pending email/chat drafts (send, rewrite, or dismiss in seconds).
5. `Ultimate Brain (GTD)` — Deepest Notion read+write client (complete, reschedule, reassign, delete tasks; browse projects/notes).
6. `GlanceCode` — Benchmark coding-agent remote across Claude Code/Codex/Gemini CLI with tap approvals, voice steering, and session control.

## E. Gaps
1. **Google Calendar RSVP, reschedule & quick-book**: Tap to accept/decline/push by 15 min or speak a new event. *Searched & not found*: write actions in any calendar app (`Agenda G2`, `Calendar G2`, `Calendar for G2`, `InFocusGlance`, `EyeCues`). *Hackathon builds*: none.
2. **30-second Gmail card triage**: Swipe/tap unread Gmail to archive, snooze, delete, label, or fire a 1-tap AI reply. *Searched & not found*: triage gestures in `Soveli Mail`, `Gmail Inbox`, `SlyOS`, `Chesly: All Messages` (`Slack Lens` is Slack-only). *Hackathon builds*: none for Gmail (`GlanceReply`, `Glance Desk`, `Heads Up` target Telegram only).
3. **Cross-Workspace pre-meeting brief + 1-tap action**: Pull next Google Calendar invite + attendee Gmail/Notion context into a 4-line card, with 1-tap "running late" reply or agenda note. *Searched & not found*: Google Workspace/Notion brief builders (`Prospirio Hub`, `AI Second Brain` use proprietary stores). *Hackathon builds*: none.
4. **Google Docs/Drive comments & voice append**: Read open Doc comments on G2, tap to resolve/approve, or dictate a comment/paragraph. *Searched & not found*: write/comment actions in `Docs Reader` or any Docs app. *Hackathon builds*: none.
5. **Template-agnostic Notion database quick-capture & status toggles**: Speak a new row into any Notion database and tap to update status/properties. *Searched & not found*: generic Notion write apps (`Notion` and `Notion Vision` are read-only; `Ultimate Brain (GTD)` requires one template; `Notion Talk` focuses on notes). *Hackathon builds*: none.
6. **Post-meeting voice action dispatcher to Workspace/Notion**: Summarize a short spoken debrief via Claude/ChatGPT/OpenRouter into 1–3 proposed writes (Gmail draft, Calendar follow-up, Notion item) confirmed per tap. *Searched & not found*: meeting apps (`Sensemaker`, `Meeting Notes`, `Prospirio Hub`, `COS Glasses`) only write to their own silos. *Hackathon builds*: none.

## F. Crowded areas
1. **Coding-agent / terminal remotes & monitors**: 24 apps (19 integrating Claude Code).
2. **Generic LLM, ChatGPT Dot & self-hosted agent chat front-ends**: 24 apps.
3. **Ambient mid-conversation AI cues & meeting transcribers**: 21 apps.

## G. Limits
- Descriptions are truncated at 700 characters; omitted features or write actions cannot be verified.
- Only 248 keyword-filtered records of ~1,000 published apps are included (false matches exist; untagged apps may be missed).
- No install counts, retention, ratings, reliability, latency, or pricing data (only 3 apps carry a `trending` rank).
- `hackathon-builds.md` covers 26 submitted builds of 442 registered hackers (checked 2026-11-24 00:01 Vilnius) using keyword detection on short blurbs only.
- Neither file verifies G2 SDK limits, OAuth verification hurdles, or API feasibility.

---

## Ideas proven on other glasses (run `ac3dc7cc-81eb-4bf7-82d3-cca7a1ce3668`)

## A. Lines read
193 app records read (all 193 JSON lines in `proven-on-other-glasses-no-camera-needed.jsonl`; line 194 is blank).

## B. Coverage by idea area

| # | Idea area | Apps | Status | Strongest app(s) | Act or display-only |
|---|---|---|---|---|---|
| 1 | Live captions & subtitles | 10 | SATURATED | `Vocalens`, `Glass Caption` | Act (start/pause, language, size, sync) |
| 2 | Live translation | 23 | SATURATED | `Two-Way Translate`, `Prism JA-EN Offline` | Act (pause, scroll, pick/dictate replies) |
| 3 | Teleprompter & speaker notes | 10 | SATURATED | `Cue Prompter`, `Presentation Notes` | Act (turn pages/slides, pause, pick script) |
| 4 | Navigation & directions | 18 | SATURATED | `Navigaze`, `Pocket Nav` | Act (switch views/zoom, pick nearby) |
| 5 | Public transport departures | 38 | SATURATED | `BusRadar`, `TransitReality` | Act (pick stops, filter direction, refresh) |
| 6 | Flash cards & language learning | 20 | SATURATED | `Fluent`, `Flashcards` (by Alfred Aigner) | Act (flip/rate cards, speak topics, quiz) |
| 7 | Music (lyrics, chords, sheet music) | 24 | SATURATED | `DisplayPlus Music`, `QMe Teleprompter` | Act (scroll/advance, sync, playback) |
| 8 | Fitness, running, cycling | 16 | SATURATED | `Luvolt Move`, `G2 Garmin HUD` | Act (start/lap/pause, log sets, timers) |
| 9 | Speaking coach (pace, fillers, talk time) | 0 | NOT FOUND | None | Not applicable |
| 10 | Interview or sales conversation coaching | 4 | SERVED | `saleseye-universal`, `AutoCue` | Mixed (`PitchLens`/`Interview Trainer` act; live-cue controls not stated) |
| 11 | Live fact check or debate counterpoints | 3 | SERVED | `VeritasLens`, `G2 Fact Check` | Act (tap/double-tap check, switch lenses) |
| 12 | Personal safety & emergency | 0 | NOT FOUND | None | Not applicable |
| 13 | Health & care work | 1 | THIN | `PillsG2` | Not stated |
| 14 | Hospitality & service staff | 1 | THIN | `ER Copilot` | Act (advance client status, check notes) |
| 15 | Dance or choreography cues | 0 | NOT FOUND | None | Not applicable |
| 16 | Shopping lists | 6 | SATURATED | `PasteList`, `Shopping List` (by Piotr Słaboń) | Act (scroll items/sections, check off) |
| 17 | Price comparison & product research | 0 | NOT FOUND | None | Not applicable |
| 18 | Accessibility beyond captions | 4 | SERVED | `AAC - Text to Speech`, `Glass Caption` | Act (compose TTS, presets, tasks/timers) |

*Dropped false/camera-only matches include `DocCam`, `Agent Vision`, `G2-Lumen Translate`, `MedSpeak G2` (language-learning-only disclaimer), `Tip & Split`, `Window Runner`, `RUZ++`, `ER Browser`, `Flight Tracker`, `Border Patrol`, `AR Weather Bearing`, and `One Line`.*

## C. THIN and NOT FOUND gaps
- **9. Speaking coach (NOT FOUND):** Nearest apps are `Cue Prompter` ("Auto-scroll at 60 to 300 words per minute" with a target-duration timer) and `Echo` ("immediate feedback on pronunciation and phrasing" in language drills). Missing: measuring the wearer's own speech for live pace (WPM), filler words, and talk time.
- **12. Personal safety & emergency (NOT FOUND):** Nearest app is `G2Secure Radio` (tagged `sos`), a "hands-free visual radio for field teams, security operators and mobile workgroups" using Voice PTT. Missing: fall detection, timed safety check-ins, and personal SOS contact alerting.
- **13. Health & care work (THIN — 1):** `PillsG2` only does personal reminders ("Track your medications and never miss a dose — reminders on your phone and glasses"; glasses controls not stated). `ER Copilot` has a generic clinic queue; `MedSpeak G2` is explicitly non-clinical flashcards. Missing: multi-patient care workflows, clinical tasks/checklists, medication administration, and patient handoffs.
- **14. Hospitality & service staff (THIN — 1):** `ER Copilot` runs a generic service queue ("see the next client, advance their status, check their notes") including restaurants. Missing: table maps/status, order taking, POS/kitchen ticket queues, and allergen/VIP cues.
- **15. Dance or choreography cues (NOT FOUND):** Nearest apps are `FretCue` (guitar "fretboard cue, beat, and next step") and `ER Workout` ("current exercise, set count, and an automatic rest timer"). Missing: beat-synced dance/choreography cues (counts, next move, formation).
- **17. Price comparison & product research (NOT FOUND):** Nearest apps are `EyeCues` ("live web search for news, scores, prices and store hours") and `Aurora Glimpse` ("petrol prices" with weather/messages). Missing: dedicated multi-retailer price comparison, unit pricing, specs, and review summaries.

## D. Hardware feasibility (text display, microphone, taps only)
- **Buildable:** **9. Speaking coach** (mic captures speech for phone/cloud WPM, filler, and talk-time analysis; taps control sessions; text display shows metrics) and **14. Hospitality & service staff** (table/order/ticket text queues with tap-to-advance; noisy floors may limit mic input).
- **Partially buildable:**
  - **13. Health & care work:** Text checklists, handoffs, and voice notes work, but no camera prevents patient/medication barcode scanning and no speaker prevents on-glasses alarms.
  - **12. Personal safety & emergency:** Tap check-ins and tap/voice SOS via paired phone are buildable, but **fall detection** cannot be built from text display, mic, and taps alone (lacks dedicated fall/motion sensing and on-glasses siren).
  - **15. Dance or choreography cues:** Timed or mic-beat-synced text callouts work, but no speaker or video/rich graphics precludes audio rhythm cues and visual move demos.
  - **17. Price comparison & product research:** Spoken product lookup into text tables works, but no camera blocks barcode/shelf-tag scanning, making in-store use slow and awkward.

## E. Limits of this file
- **Filtered sample:** Only 193 of ~1,000 apps matched the keyword filter; "NOT FOUND" means absent here, not necessarily absent from the full catalogue.
- **700-character truncation:** Features, controls, or pricing after 700 characters are unseen (recorded as "not stated").
- **No adoption or quality metrics:** Only `Navigaze` (#3) and `DisplayPlus Music` (#4) show `trending` ranks; installs, ratings, active usage, and maintenance status are missing.
- **Unverified third-party copy:** Self-reported descriptions cannot prove reliability, latency, battery impact, or real user demand.
