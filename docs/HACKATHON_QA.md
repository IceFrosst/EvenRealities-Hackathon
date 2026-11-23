# Organizer clarifications (DoraHacks Q&A)

**Source:** <https://dorahacks.io/hackathon/even-realities/qa>, all 17 threads, retrieved 2026-11-23 23:40 EET.
Answers are from the organizer account (`danel`). Questions are summarized; answers are kept close to the original wording. Each row links to its thread. The main brief is [HACKATHON_BRIEF.md](HACKATHON_BRIEF.md).

Several questions quote an earlier rule wording, "use only the apps listed in your track". The page now says "build your core integration on the apps listed in your track", and the answers below confirm the looser reading.

## Scope and tracks

| Question | Organizer answer | Thread |
|---|---|---|
| Track 1 lists no LLM apps. Can I use an AI agent for drafts? | Build the core on Telegram, Discord or Slack. Any LLM (Claude, ChatGPT) may be used on top for drafting replies. Entering Track 4 as well is optional. | [1562296](https://dorahacks.io/discussion/1562296) |
| Track 1 app also reads local state from a desktop app (a DAW) and uses Claude for drafts? | Both fine. With the core on Telegram, Slack and Discord, you can add anything on top. | [1562271](https://dorahacks.io/discussion/1562271) |
| Track 4 project (Google Workspace + Claude) adds Telegram. Still Track 4, and eligible for Best Telegram? | Yes. Keep Google Workspace and Claude at the core and add Telegram on top. Best Telegram integration is open to every track. Track 1 as a second track is optional. | [1562270](https://dorahacks.io/discussion/1562270) |
| Beeper as a bridge to Telegram: does it count as a Telegram integration? | Yes, for Track 1 and for Best Telegram. The Telegram part must work end to end with real chats; describe the setup in the README. | [1562274](https://dorahacks.io/discussion/1562274) |
| Official Bot API (Business-connected bot, forwarded messages) instead of a user-account client: eligible for Best Telegram? | Yes. Bots are explicitly in scope. | [1562302](https://dorahacks.io/discussion/1562302) |
| Is the Grand Prize judged across tracks or given to a track winner? | Judged across all tracks. | [1562274](https://dorahacks.io/discussion/1562274) |
| Which "Gram Wallet"? Is a TON testnet demo via TON Connect OK? Can a Track 2 payment app use a Telegram bot or Mini App? | Demos must use testnet, so TON testnet through TON Connect is the right way. Build the core on Gram Wallet; a Telegram bot or Mini App on top is fine in Track 2 and eligible for Best Telegram. (The organizer did not say which Gram Wallet product is meant.) | [1562281](https://dorahacks.io/discussion/1562281) |
| Does building on Hyperliquid testnet count as using Hyperliquid for Track 2? | Yes. | [1562302](https://dorahacks.io/discussion/1562302) |

## Money safety

| Question | Organizer answer | Thread |
|---|---|---|
| Non-custodial flow: tap on G2, then sign in the phone wallet. Does that count as "confirm with one tap"? | Yes. Fewer steps score better under Read and write, so keep the wallet step short and show it in the demo. | [1562305](https://dorahacks.io/discussion/1562305) |
| Does a non-custodial escrow contract on testnet break "do not hold user funds"? | No. The rule is about real user funds. | [1562305](https://dorahacks.io/discussion/1562305) |
| Hyperliquid's testnet faucet needs a prior mainnet deposit. Is a small personal deposit allowed? | Yes, as long as the app and demo only talk to the testnet API and never hold user funds. Keep it small; it is your own call. There is no shared funded testnet address. | [1562302](https://dorahacks.io/discussion/1562302) |

## Submissions, demo and judging

| Question | Organizer answer | Thread |
|---|---|---|
| Can I submit more than one project? | A team can submit up to 2. One polished build usually beats two rough ones. Builds beyond 2 are held for review until the team picks which 2 to keep. | [1562287](https://dorahacks.io/discussion/1562287), [1562307](https://dorahacks.io/discussion/1562307), [1562274](https://dorahacks.io/discussion/1562274) |
| Prototype built before Nov 23, disclosed in the README? | It can be submitted, but only work done Nov 23–29 counts in judging. Mark clearly in the README what existed before and what was built this week. Open-source libraries and existing APIs are always fine. | [1562269](https://dorahacks.io/discussion/1562269) |
| Demo video recorded entirely in the simulator, no physical G2? | Accepted. | [1562276](https://dorahacks.io/discussion/1562276) |
| Captions-only demo video, no voice-over? | Fine, as long as it is clear what is happening. | [1562275](https://dorahacks.io/discussion/1562275) |
| Is AI-assisted coding allowed? | Yes. Mention it in the README. | [1562275](https://dorahacks.io/discussion/1562275) |
| Are rule-based "smart default" replies judged the same as AI-drafted ones under Read and write? | Yes. The criteria name "smart defaults or AI drafts" side by side. | [1562275](https://dorahacks.io/discussion/1562275) |
| Finalist cannot present live on Dec 3. Is a pre-recorded presentation OK? | Yes, and the team stays eligible for track prizes. Presenting live, on site or remotely, counts more for the Grand Prize. | [1562289](https://dorahacks.io/discussion/1562289), [1562275](https://dorahacks.io/discussion/1562275) |

## Payout

| Question | Organizer answer | Thread |
|---|---|---|
| Which chain, and is there KYC? Can winners in India be paid? | USDT on the TON network, no KYC step. Yes for India. | [1562275](https://dorahacks.io/discussion/1562275), [1562276](https://dorahacks.io/discussion/1562276) |

## Unanswered at retrieval

These had no organizer reply yet. Do not assume an answer; re-check the Q&A tab.

- Where is the kickoff recording or slides, and what is the community channel link? ([1562303](https://dorahacks.io/discussion/1562303))
- Does the Even Hub simulator support microphone input, or can a pre-recorded file or typed transcript stand in for audio? Is capturing other people's speech acceptable with consent? ([1562298](https://dorahacks.io/discussion/1562298))
- Does using an AI model only as infrastructure (e.g. Whisper for speech-to-text) count as a Track 4 app toward the 2-track limit? Does G2 notification mirroring show Telegram bot messages while the app is closed? Do Hyperliquid testnet orders through an API/agent wallet count as "real accounts, not mocks"? ([1562304](https://dorahacks.io/discussion/1562304))
- May the demo use a pre-existing private component if judges get a public stand-in? ([1562308](https://dorahacks.io/discussion/1562308))
