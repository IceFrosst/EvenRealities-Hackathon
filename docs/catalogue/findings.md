Reviewed 2026-11-24. Method: four Gemini 4 Neon reviewers (high thinking; model confirmed in the proxy log as `gemini-4-neon-high`) each read every app record for one area and reported what exists, what acts and what is missing. Their reports are in [research/catalogue-review-gemini.md](research/catalogue-review-gemini.md). They saw descriptions cut to 700 characters, so every "not found" below was then re-checked by text search over the full descriptions of all 980 apps. Where that check contradicted a reviewer, the correction is stated. Hackathon numbers are from [FIELD_WATCH.md](FIELD_WATCH.md) (26 builds, unchanged between the checks at 00:01 and 07:56 on Nov 24).

"Not found" means no published description says it. Descriptions are the authors' own marketing text; no app was installed or tested.

### Track 01, Messaging & News: saturated for Telegram, in the catalogue and in the hackathon

- 15 published apps genuinely integrate Telegram and 13 of them let the wearer reply or send. Reply by voice is offered by 13 messaging apps. A plain Telegram client is not new.
- Three things are not described by any published Telegram app: a digest or summary of channels (no Telegram app mentions summary, digest or recap anywhere), showing only the chats the wearer picked, and approving an AI-drafted reply.
- Those same three are what hackathon teams are already building: AI-drafted reply approval (GlanceReply, Glance Desk, Heads Up, TG Glance), channel digest (Heads Up, HeadsUp Pulse, Heads-Up Digest) and picked-chat triage (TapBack, Glance). 14 of 26 builds are Telegram.
- Correction to the reviewer: approving AI-drafted replies is not absent from the catalogue. SlyOS "reads your email, chat and messages, drafts a reply in your own voice, and waits for you to approve it", with send, rewrite or dismiss from the ring. It does not name Telegram.
- Still open on both sides: Discord. One read-only channel viewer (Discord Lens) plus general inboxes are published, nothing triages mentions or moderates, and no hackathon build uses Discord. Slack has a triage app without replies (Slack Lens) and no hackathon build.

### Tracks 02 and 03, Crypto, exchanges and stocks: empty in the catalogue, filling unevenly in the hackathon

- No published app is built on any of the nine listed apps. Polymarket, Hyperliquid, Gram Wallet, Trust Wallet, OKX, Bybit and Interactive Brokers are not mentioned in any of the 980 descriptions. Binance appears in 4 and Coinbase in 1 (Candles, which offers Coinbase trading pairs to chart), in each case as a source of public prices with no account connection described.
- What is published is read-only price display: by keyword, 11 apps about crypto prices and 18 about stocks or market tickers, with overlap between the two. Of the 30 distinct apps the keyword filter put in these tracks, 8 were false matches (card games, Pokédex apps, electricity prices).
- The only published app that places orders is Robinhood Trading (voice-prepared orders with a confirmation step), which is not a listed app.
- None of the six organizer examples is covered well. Live prediction-market odds and confirming an account action ("Move $500 from spot to margin?") are not found at all.
- Hackathon teams are closing the Polymarket gap (4 builds) and the Hyperliquid gap (5 builds).
- Still open on both sides:
  - Account actions on an exchange: testnet or paper orders, cancels, transfers with a Yes / No confirmation on Binance, OKX, Bybit or Coinbase. Only 2 builds are in Exchanges & Stocks and both show public Binance prices without an account.
  - Interactive Brokers: no published app and no build.
  - Gram Wallet and Trust Wallet: no published app and no build names them.
- Not checked: whether each exchange offers a testnet or paper API that a six-day build can use.

### Track 04, AI Assistants & Work: crowded in three places, open in a few specific ones

- Crowded (reviewer counts): 24 remote controls or monitors for coding agents (19 work with Claude Code), 24 general chat front-ends for an LLM or agent, 21 conversation-cue or meeting-transcription apps.
- The organizer examples, against the catalogue:

| Organizer example | Status | Evidence |
|---|---|---|
| Answers from your own notes | Covered | Notion Talk, Obsidian Brain, COS Glasses, EyeCues, AI Second Brain and others |
| Reply to an email by voice | Covered | Soveli Mail, VOX Asssitant, Chesly: All Messages, AI Second Brain |
| Add a task by voice | Covered | TodoLens, RTM Connect, Jotodo, Memovista |
| Clear your inbox in 30 seconds | Covered | Soveli Mail: "triage moves through mail one at a time — keep, archive, trash, or mark unread". LensMail lets you "mark, flag, archive, move or delete mail" on Microsoft 365 |
| A short brief before your next meeting | Partly | EyeCues ("Get a brief before meetings"), IRIS, Prospirio Hub, AI Second Brain and VeritasLens brief from their own memory or uploaded prep. None describes building it from Google Calendar, Gmail and Notion |
| Move a meeting by voice (accept, decline, reschedule) | Not found | Agenda G2 and Calendar G2 are read-only Google Calendar viewers. EyeCues creates calendar invites by voice. No description mentions accepting, declining or rescheduling an event from the glasses |

- Correction to the reviewer: it listed "30-second Gmail triage" as a gap. The sentence that describes it in Soveli Mail sits after the 700-character cut. That gap is closed.
- Still open on both sides (no published app describes it, no hackathon build attempts it):
  - Calendar actions on Google Calendar: accept, decline, push back or move a meeting with a tap or a phrase. This is an organizer example, and Meta ships it as a first-party feature on its display glasses.
  - Google Docs and Drive: the one published app (Docs Reader) is read-only. Reading or resolving comments, or dictating into a document, is not found.
  - Notion: capture into any database and status changes. Published write access is limited to one template (Ultimate Brain) and to notes (Notion Talk).
  - A meeting brief assembled from Google Workspace itself, ending in an action.
  - OpenRouter: one published app has it at the core (G2 Mentor).
- The hackathon has 4 builds in this track. None mentions Claude, ChatGPT, OpenRouter, Notion, Gmail, Calendar or Drive in its summary.
- Two broad incumbents overlap with almost any new assistant idea and should be read before choosing one: EyeCues (answers from documents and calendar, creates invites, meeting briefs, follow-up email drafts, talk-time nudge) and AI Second Brain (quiet lens, mail and agent results, voice replies).

### Ideas proven on other glasses

- Saturated on G2 (reviewer counts of genuine apps): public transport departures 38, music 24, translation 23, flash cards and language learning 20, navigation 18, fitness 16, captions 10, teleprompter 10, shopping lists 6.
- Not found as a dedicated app: a speaking coach that measures the wearer's own pace, filler words and talk time (EyeCues has a talk-time nudge as one feature); personal safety with check-ins and alerts to contacts (Mission HUD and G2Secure Radio have an SOS for field teams); dance or choreography cues (Ride Coach does this for horse riding); price comparison and product research.
- Thin: care work (PillsG2 is personal medication reminders) and hospitality (ER Copilot is a generic service queue).
- None of these sits naturally on an app the hackathon lists, so they suit the catalogue more than this hackathon.

### Where the ground is open

Ranked by how firm the evidence is that nobody has done it, counting both the catalogue and the hackathon. Each fits a track and includes an action by the wearer.

1. **Calendar actions on Google Calendar** (Track 04). No description in 980 apps, no build, and it is an organizer example.
2. **Exchange account actions on testnet or paper** (Track 03, the least crowded track with 2 builds). Nothing published, and both builds are read-only. Feasibility of the exchange APIs not checked.
3. **Interactive Brokers, Gram Wallet, Trust Wallet** (Tracks 03 and 02). Untouched by name on both sides. Track 02 as a whole has 12 builds.
4. **Discord triage** (Track 01). Thin in the catalogue, no build, but Track 01 has 14 builds and a judge may see it as one more messenger.
5. **Google Docs comments, Notion capture** (Track 04). Open, smaller moments.

Limits that apply to all of this: the hackathon list shows 26 builds from 442 registered people and most teams submit late; builds awaiting organizer review are not visible; apps shown only inside the Even Realities phone app are not covered; a gap in descriptions is not proof that a feature does not exist.
