# Brainstorm, round 2: wild ideas

Date: 2026-11-24 (late evening). Seven independent Gemini 4 Neon generators at high thinking, each with a different provocation. Six were asked for wild ideas; the seventh was asked for useful things to do in the unskippable waiting windows of a day (queues, the bus, a commute) and is reported in its own section below.

- Task given to all: [brainstorm-wild-task.md](brainstorm-wild-task.md). The first round's ideas ([BRAINSTORM.md](BRAINSTORM.md)) and generic patterns (viewers, tickers, digests, triage, dashboards, remotes) were banned.
- Model check: the Antigravity proxy log shows every Gemini request today served by `gemini-4-neon-high` (checked after the first six; the seventh run was requested with the same model and settings).
- None of the six had web search, so API claims in their answers are from model knowledge.
- Afterwards the orchestrator checked the ideas against the full descriptions of all 980 published apps and read two Even Hub documentation pages (Device APIs and Simulator) to see which ideas can be shown in the simulator.

## Two platform facts that change which ideas are buildable this week

Both from the Even Hub developer docs, read 2026-11-24.

1. **The simulator takes microphone input.** It has `--list-audio-input-devices` and `--aid <device>` options, and the docs say its audio events "match what the device emits" (16 kHz, 16-bit PCM, 100 ms per event). The organizers have not answered this question in the Q&A, but the docs do. Ideas that listen can be demoed live in the simulator.
2. **The simulator has no head-motion input.** The glasses have an IMU that apps can read (`imuControl`, three float values per sample), and published apps use nods and tilts. The simulator page lists its inputs as up, down, click, double click and long press, with nothing for the IMU and nothing that separates the ring from the temple touchpad. Without glasses, an idea whose core is a nod, a head turn, a head-down detector, a gait count or a ring-versus-temple split can only be shown with faked sensor data.

## The 30 ideas

Self-scores are the generators' own (wildness / real value, out of 10). "Sim" says whether the core interaction can be shown in the simulator given the two facts above.

| Provocation | Idea | One line | Track and core apps | Sim | Self-score |
|---|---|---|---|---|---|
| Secret | DecoyGlass | Under coercion, the phone shows a fake "sent" receipt while the lens shows the vault locked and guardians alerted | 02 TON + 01 Telegram | No (ring vs temple) | 10 / 8 |
| Secret | SlipWord | Conversational "assassin": get your target to say a secret word, claim it with a hidden ring press | 01 Telegram + 02 TON | Yes (mic) | 9 / 7 |
| Secret | **BlindSplit** (pick) | Two people each seal a private number; the system says only whether a deal zone exists and where | 04 Claude, Notion or Docs + 01 Telegram | Yes | 8 / 9 |
| Secret | SilentPanel | Investment or hiring panel: partners whisper prompts to the lens and cast sealed votes by ring | 01 Slack or Telegram + 04 Notion | Yes | 8 / 9 |
| Secret | SilentBid | Bid in a live auction with a hidden ring press so nobody knows who is bidding | 01 Telegram + 02 TON | Yes | 8 / 8 |
| Money | **RoomBook** (pick) | Prediction markets that exist for one room and one evening; the wearer's microphone settles them | 02 TON + 01 Telegram, Claude | Yes (mic) | 10 / 8 |
| Money | HeadsUp Bond | Stake testnet TON in a group; looking down at your phone or saying a banned word slashes it | 02 TON + 01 Telegram | No (head pitch) | 9 / 9 |
| Money | TiltBrake | Locks your demo trading account when your voice and posture show tilt; calm unlocks it | 03 Bybit or OKX, Claude | Partly (voice yes, posture no) | 9 / 9 |
| Money | PitchToll | A cold pitcher stakes TON for 30 seconds of your attention; a ring tap refunds a good pitch | 02 TON + 01 Telegram | Yes | 8 / 8 |
| Money | WalkAway Buy | Whisper the price of an impulse buy, walk away, and the saved amount is invested | 03 Binance or Bybit | No (gait) | 8 / 8 |
| Agents | **Backchannel** (pick) | While you negotiate face to face, an agent haggles with other sellers on Telegram and shows you the best live counter-quote | 01 Telegram + 04 Claude | Yes (mic) | 10 / 9 |
| Agents | FleshOracle | A trading agent pings the wearer for a fact only a person in the room can see; a nod answers | 02 Polymarket, TON + 04 Claude | No (nod) | 10 / 8 |
| Agents | Honeyglass | An agent stalls a suspicious "we met at the conference" DM while you confirm from memory, then baits the scammer | 01 Telegram, Discord + 04 Claude, Notion | Yes if ring replaces the nod | 9 / 9 |
| Agents | Devil's Desk | Your trading agent refuses an impulsive override until you defend it out loud | 03 Bybit or OKX + 04 Claude, Notion | Yes (mic) | 9 / 9 |
| Agents | MoralShadow | A second model watches your public community agent and flags drift; you correct it by voice and the rule is saved | 04 OpenRouter, Notion + 01 Discord or Slack | Yes (mic) | 8 / 9 |
| Play | Wirecut | Bomb-defusal party game: the wearer sees the bomb, the room holds the manual on Telegram | 01 Telegram + 04 Claude | Yes without the head-steady rule | 9 / 8 |
| Play | **PIT** (pick) | "Make me a market": the wearer quotes two-sided prices against a Telegram room and settles on real Polymarket prices | 02 Polymarket, TON + 01 Telegram | Yes | 9 / 9 |
| Play | Hotseat | The crowd sends taboo words and phrases to land; the microphone scores the speaker live | 01 Telegram + 04 Claude | Yes (mic) | 8 / 8 |
| Play | Grimoire | A game master runs a tabletop or social-deduction game from the lens and fires secret Discord DMs by ring | 01 Discord + 04 Claude | Yes (mic) | 8 / 8 |
| Play | BlinkBid | Same idea as SilentBid, proposed independently | 02 TON + 01 Telegram | Yes with ring | 7 / 8 |
| Judges | Bailout | A hidden ring press summons a colleague over Telegram to rescue you from a conversation | 01 Telegram + 04 Calendar, Claude | Yes (mic) | 9 / 8 |
| Judges | Carry Call | Hears a discounted locked-token offer, compares it with live funding costs, and shows the fair counter | 03 Bybit + 01 Telegram | Yes (mic) | 9 / 9 |
| Judges | **Table Veto** (pick) | Hears the terms of a deal and polls your partners on Telegram; their verdict reaches the lens before you answer | 01 Telegram + 04 Claude, Sheets | Yes (mic) | 9 / 9 |
| Judges | Crowd Cannon | On stage, turn a panelist's claim into a live Telegram poll and pay a testnet bounty for the best reply | 01 Telegram + 02 TON, Claude | Yes (mic) | 8 / 8 |
| Judges | Embargo | Flashes a warning when you drift toward a confidential name on a podcast or stage | 04 Notion, Claude + 01 Slack | Yes (mic) | 8 / 9 |
| Hardware | **Phantom Floor** (pick) | Turn your head to look at different order books; aim at a price with head pitch and release the ring to place the order | 03 Bybit or Binance testnet | No (head yaw) | 9 / 8 |
| Hardware | Dead Air | Times your silence after you name a price, then captures the other side's concession and files it | 04 Claude, Notion, Gmail | Yes (mic) | 9 / 9 |
| Hardware | Walk It Off | After two losing trades the account locks until you walk fifteen steps and state a rule | 03 Bybit, Claude, Notion | No (gait) | 8 / 8 |
| Hardware | Dead Man's Ring | Hold the ring as a safety switch; letting go sends location and room audio to a Telegram group | 01 Telegram | No (ring hold, nod) | 8 / 9 |
| Hardware | Stage Pulse | Shows a speaker which side of the room they are neglecting and when the room reacts | 04 Google Slides + Telegram | No (head yaw) | 7 / 8 |

## Where six unrelated provocations landed on the same ground

1. **A hidden second channel in a face-to-face money conversation** (four of six generators): BlindSplit, Backchannel, Table Veto, Carry Call, Dead Air, SilentPanel, SilentBid. The private lens and the silent ring give the wearer something the other person cannot see: a partner's vote, a competing quote, a sealed number, a fair price.
2. **The room plays against the wearer through Telegram** (three of six): RoomBook, PIT, Crowd Cannon, Hotseat, Wirecut. The audience takes part from their own phones while the wearer's lens holds the hidden state.
3. **An app that says no to its owner's trades** (three of six): TiltBrake, Devil's Desk, Walk It Off. The opposite of "one tap to trade", in the least crowded track.
4. **Duress and personal safety** (two of six): DecoyGlass, Dead Man's Ring.

## Checked against all 980 published apps

Full-text search of every description:

- Auctions or bidding: none (the two matches are a card game and a baseball term).
- Negotiation: one, PitchLens, which shows prepared sales lines. Nothing with sealed numbers, live counter-quotes, partner votes or silence timing.
- Market-making or forecasting games: none.
- Multiplayer or party play: one, Correspondence Chess. No social-deduction, co-op or crowd game. Audience QA Cue lets an audience submit and vote on questions, which overlaps part of Crowd Cannon.
- Trading discipline (tilt, lockouts, cool-downs): none.
- Money staked on behaviour: none.
- Duress, decoy or dead-man switches: none. G2Secure Radio and Mission HUD have an SOS for field teams.
- Confidentiality tripwires: none.
- Tabletop game-master tools: none. ArcanEye is a player's character sheet, Delve is a solo AI-run game, Arcane Dice rolls dice.
- Hackathon builds: none of the 26 summaries describes any of these.

## Orchestrator's read

Strongest candidates, taking wildness, real value, whether it can be shown in the simulator, and the builder's experience together:

1. **PIT, with RoomBook's room-only markets as the stretch.** The judges trade against the presenter from their own phones while the lens shows the presenter's hidden book, and it settles on real Polymarket prices. It needs neither microphone nor head motion, the builder has written a Polymarket market-making bot, and it is eligible for the Telegram prize. Risks: Track 02 already has 12 builds, so the first ten seconds must show it is a live game and not a ticker; anything that looks like real-money gambling must be avoided (play chips or testnet only); TON settlement adds an unverified dependency and could be left out.
2. **The negotiation channel: Table Veto or BlindSplit.** Table Veto has judges pressing buttons on their own phones to steer a live negotiation. BlindSplit needs no microphone at all and has the cleanest value: neither side reveals its number unless a deal exists. Risks: Table Veto and Backchannel send the other person's speech to a model, which runs into the hackathon's privacy rule unless the other party has agreed; BlindSplit needs the other party to trust and join a bot.
3. **Devil's Desk or TiltBrake in voice-only form.** An exchange app that refuses an impulsive order until the wearer states a reason and a stop. Track 03 has two builds. Risks: Bybit's demo API was confirmed (from a search summary) for adding margin and setting stops; order placement on demo was not checked. The posture and walking parts cannot be shown in the simulator.

Ideas that are striking but carry a problem worth naming:
- **Embargo** must warn before the word is spoken. Speech recognition reports a word after it is said, so in practice it would flag a slip, not prevent it.
- **Backchannel** depends on other sellers answering on Telegram within seconds.
- **DecoyGlass and Dead Man's Ring** are safety features. A false sense of protection is a real harm, and neither can be shown without glasses.
- **SilentPanel, Bailout and SlipWord** work by hiding something from the person in front of you. That is the point of them, and also why a judge may dislike them.
- **Phantom Floor**, the hardware generator's pick, cannot be demonstrated without glasses.

## Seventh generator: the unskippable waiting windows

Brief: windows of 20 seconds to 20 minutes with hands busy and eyes free. Each idea had to be useful after 20 seconds, leave something finished if the window ends early, and resume later. "Learn or read while you wait" was banned as saturated. Usefulness was ranked above wildness.

| Idea | One line | Track and core apps | Sim | Self-score (value / wildness) |
|---|---|---|---|---|
| **BleedStop** (pick) | One forgotten subscription per card, found from your receipts: tap to send the cancellation or refund email | 04 Gmail, Calendar, Claude + Telegram | Yes | 9 / 7 |
| Owed | The reverse of an inbox: threads where you are the one waiting. Dial the tone and send a follow-up on an unpaid invoice or an unanswered message | 04 Gmail, Claude + 01 Telegram | Yes | 9 / 7 |
| StrideShip | Finish a dreaded document on a walk: the lens asks one sharp question at a time, you answer aloud, and each answer becomes a section in Google Docs | 04 Claude, Google Docs, Gmail, Notion | Yes (mic; walking speed would be simulated) | 9 / 8 |
| BlindBook | A live Polymarket question with the odds hidden: dial your own estimate first, then see the market and place a paper order only if you have an edge | 02 Polymarket, Claude | Yes | 8 / 9 |
| QueueEarn | Paid 12-second verification tasks from a Telegram group, settled on TON testnet | 02 TON + 01 Telegram | Yes | 8 / 9 |

Checked against all 980 full descriptions:
- Subscriptions, cancellations, refunds, renewals: no app mentions any of them.
- Chasing unanswered or unpaid threads: none. Every mail and messaging app handles incoming messages. SlyOS shows "the few people waiting on you", which is the opposite direction.
- Drafting a document through questions: none. Sensemaker mentions drafting docs in its web portal.
- Paid micro-tasks or bounties: none.
- Apps that describe themselves as being for spare moments are language lessons, exam drills, small games and a news feed. Nothing uses a waiting window to get an errand done.

Orchestrator's read:
- **Owed** is the simplest to build well and the difference from existing apps is easy to state: everyone has built the inbox, nobody has built the outbox that is waiting on other people. It needs Gmail read and send, which is the same Google sign-in work as the calendar idea from round 1.
- **BleedStop** has the clearest value statement ("saved $360 a year while waiting for coffee"). Its generator named the main weakness itself: many large consumer subscriptions do not accept cancellation by email, so for those it can only set a reminder and hand over a link.
- **BlindBook** is small, needs no microphone, and pairs naturally with PIT above: the same Polymarket feed, played alone in a queue instead of against a room.
- **StrideShip** is the most ambitious. It depends on speech recognition quality and on the Google Docs write permission.
- **QueueEarn** needs somebody supplying paid tasks, which a hackathon demo would have to stage.
- The window rule itself (useful in 20 seconds, something finished if interrupted, resumes where it stopped) is a good design test for whichever idea is chosen.

---

# Appendix W1 The private display as a secret (Gemini 4 Neon; as returned, only heading levels and file links adjusted; run `5cd75f2d-bd0c-4cd5-89f6-9f14dde62922`)

##### 1. Files read

Read: `0_TASK.md`, `1_HACKATHON_BRIEF.md`, `2_ORGANIZER_QA.md`, `3_G2_PLATFORM_LIMITS.md`, `4_CATALOGUE_REPORT_AND_FINDINGS.md`, `5_HACKATHON_BUILDS_SO_FAR.md`, `6_ALL_980_PUBLISHED_APPS.tsv`, `7_OTHER_GLASSES_SUMMARY.md`, `8_IDEAS_ALREADY_PROPOSED.md`, `packs/all-apps-short.jsonl`, `packs/messaging-news.jsonl`, `packs/crypto-defi.jsonl`, `packs/exchanges-stocks.jsonl`, `packs/ai-assistants-work.jsonl`, `packs/proven-on-other-glasses-no-camera-needed.jsonl`.

---

##### 2. Five ideas (wildest-that-still-works first)

###### 1. **DecoyGlass** — Dual-screen anti-coercion wallet and silent guardian trap
- **The "wait, what?" moment:** On stage, a co-presenter "coerces" the wearer into sending testnet USDT while staring at the wearer's phone. The wearer taps their temple instead of the R1 ring. The phone WebView shows a convincing `SENT: 10,000 USDT ✓` decoy receipt—while the projected lens shows `DURESS ACTIVE | VAULT TIME-LOCKED | GPS + AUDIO SENT` and a live guardian Telegram reply (`SECURITY EN ROUTE`) visible only to the wearer.
- **Track & core app(s):** Track 02 (**Gram Wallet / TON testnet** via TON Connect) + Track 01 (**Telegram**, eligible for Best Telegram). TON testnet smart-contract vault locks funds on duress; Telegram alerts trusted guardians with live GPS/transcripts and lets them veto.
- **Who wants this & real value:** Crypto holders, OTC traders, and travelers facing physical coercion ("$5 wrench attacks") or shoulder-surfing. Prevents catastrophic theft and buys extraction time.
- **On the lens & in the hand:** Lens shows real 2FA code, true address, and guardian replies (`LOCKED | VETO 1/2`). G2 SDK distinguishes input source: **R1 ring press** = genuine confirm; **temple tap** (on subpage) = silent duress trigger.
- **Why it needs glasses:** Exploits two-screen asymmetry—the phone lies to an observer while the private lens shows the truth, with an invisible hardware-source split.
- **Existing-app check:** Closest are `G2Secure Radio` and `Mission HUD` (overt voice-PTT security radios), `Authenticator` (TOTP viewer), and `Glass Wallet` (BNB Chain send). None does dual-screen deception or temple-vs-ring duress locking; unlike File 8 #6 (convenient payout signing), this is a physical security trap.
- **Smallest 5-day slice & biggest failure risk:** Testnet TON time-lock vault + dual-view WebView/G2 app + Telegram guardian veto bot using SDK GPS. Most likely to break: simulator distinguishing ring vs temple source (`needs check`) and TON Connect wallet popups exposing the decoy on-phone (`needs check`).
- **Rule/safety/ethics risk:** High real-world safety liability if mis-triggered or trusted with real funds; must be strictly testnet/prototype with clear non-emergency disclaimers.
- **Scores:** Wildness **10/10** | Real value **8/10**

###### 2. **SlipWord** — Real-world conversational "Assassin" with live mic detection
- **The "wait, what?" moment:** Presenter chats casually with a judge on stage while the projected lens behind the judge reads `TARGET: JUDGE | TRIGGER: "DUBAI" | 5 TON`. Presenter steers them to say "Dubai". Lens flashes `WORD HEARD — HOLD RING`. Presenter keeps smiling, hands down, holds ring—judge's phone buzzes mid-sentence from the Telegram group: `ELIMINATED IN PLAIN SIGHT. +5 TON TESTNET CLAIMED`, and the presenter's lens secretly loads the next target.
- **Track & core app(s):** Track 01 (**Telegram**) + Track 02 (**Gram Wallet / TON testnet**). Telegram bot assigns secret targets/words, announces eliminations, and runs leaderboards; TON testnet escrow releases bounties.
- **Who wants this & real value:** Conferences (Daos Hub, Token2049), corporate offsites, and party-game buyers. Paid IRL icebreaker that forces natural networking without phones out.
- **On the lens & in the hand:** Lens shows `TARGET | TRIGGER | COUNTER-GUESS`. Glasses mic streams to backend STT; **ring long-press** claims an overheard trigger; **ring swipe + tap** logs a counter-guess against a suspected hunter.
- **Why it needs glasses:** Looking at a phone reveals you are hunting or triggering a claim; private lens + mic + pocket ring keeps the game invisible inside normal speech.
- **Existing-app check:** Closest are `Ghost Protocol` (solo spy fiction), `Panspermia` (GPS RPG), and `Sound Spotter` (non-speech noises). Zero hackathon builds do social games.
- **Smallest 5-day slice & biggest failure risk:** Telegram game bot + Whisper/Deepgram keyword detector + TON testnet bounty release + G2 HUD. Most likely to break: simulator mic passthrough (`needs check`—use browser mic/audio clip fallback) and false-positive STT matches in loud rooms.
- **Rule/safety/ethics risk:** Capturing bystanders' speech requires explicit player opt-in and room consent (and zero stored audio).
- **Scores:** Wildness **9/10** | Real value **7/10**

###### 3. **BlindSplit** — Double-blind face-to-face negotiation mediator
- **The "wait, what?" moment:** Presenter and a judge negotiate a mock buyout face-to-face. Judge secretly enters their max price in Telegram. Presenter maintains eye contact, secretly swipes the R1 ring to dial their walk-away minimum on the lens (`MIN: $900 [SEALED]`), and presses to commit. Neither sees the other's number. Both screens flash `DEAL ZONE FOUND — MIDPOINT $1,150 — PRESS TO LOCK`. Both confirm; the agreed term summary writes into Notion/Google Docs.
- **Track & core app(s):** Track 04 (**Claude** + **Notion** or **Google Docs**) + Track 01 (**Telegram**). Telegram links both parties; backend computes overlap blindly; when no overlap exists, Claude privately suggests non-price trade-offs (vesting, scope) to each side; Notion/Google Docs records locked terms.
- **Who wants this & real value:** Founders, recruiters, freelancers, real-estate and OTC buyers. Prevents deals collapsing from anchoring and bluffing—direct money and time saved.
- **On the lens & in the hand:** Lens displays a minimal numeric dial (`SEALED MIN: $135K`) and status (`NO OVERLAP — TRY +0.5% EQ`). **Ring swipe** adjusts number; **ring press** commits/locks.
- **Why it needs glasses:** Dialing a secret price on a phone breaks eye contact and invites shoulder-surfing; lens + ring lets you negotiate face-to-face with zero tells.
- **Existing-app check:** Closest are `PitchLens` (offline sales cue cards) and `Tip & Split` (bill calculator). No published app or build does blind mediation.
- **Smallest 5-day slice & biggest failure risk:** Telegram bot + sealed-number matcher + Claude trade-off prompt + Notion term-sheet write + G2 dial. Most likely to break: ring swipe granularity on large numbers (solve with step-size toggles).
- **Rule/safety/ethics risk:** Backend momentarily sees both numbers unless cryptographically shielded; must delete numbers immediately and disclose server trust model honestly.
- **Scores:** Wildness **8/10** | Real value **9/10**

###### 4. **SilentPanel** — Covert VC/hiring panel backchannel and blind quorum
- **The "wait, what?" moment:** Presenter interviews a volunteer "founder" on stage. A judge in the audience types `PRESS ON CHURN` into Slack. It flashes only on the presenter's lens; presenter smoothly asks the question without breaking eye contact, then silently clicks their ring under the table to cast a sealed `2/5` score and `WRAP UP` vote—updating the live Notion deal scorecard while the founder stays oblivious.
- **Track & core app(s):** Track 01 (**Slack** or **Telegram**) + Track 04 (**Notion**). Slack/Telegram delivers ultra-short partner whispers and aggregates hidden votes; Notion stores timestamped blind scores (revealed only after all panelists vote to prevent anchoring).
- **Who wants this & real value:** VC investment committees (TVM Ventures), hiring panels, and M&A teams. Eliminates rude laptop-glancing, stops senior-partner anchoring bias, and cuts dead meetings short via secret quorum (`2/3 VOTED WRAP`).
- **On the lens & in the hand:** Top line: 6-word partner whisper; bottom line: `SCORE: [3] | WRAP 1/2`. **Ring swipe** picks signal (`FLAG / PROBE / 1-5`); **ring press** logs sealed vote; **long press** votes silent wrap-up.
- **Why it needs glasses:** Glancing at Slack or tapping a phone across from a candidate/founder destroys rapport and telegraphs skepticism.
- **Existing-app check:** Closest are `Slack Lens` (unread inbox triage), `Conversate ++` / `Prospirio Hub` (solo AI cues), `Interview Trainer` (solo practice), and `Notion` (read-only viewer). Distinct from File 8 #8 (post-meeting spoken verdict) because coordination is silent, multi-human, and mid-meeting. Zero hackathon builds use Slack or Notion.
- **Smallest 5-day slice & biggest failure risk:** Slack bot + Notion database writer + blind-reveal logic + G2 whisper/vote HUD. Most likely to break: Slack workspace OAuth friction during judging (mitigate with a pre-configured demo workspace + Telegram mirror).
- **Rule/safety/ethics risk:** Panelists could misuse covert backchannels unfairly; restrict to structured rubric tags and disclose recording/scoring policies per HR norms.
- **Scores:** Wildness **8/10** | Real value **9/10**

###### 5. **SilentBid** — Poker-face in-room sealed-bid auction floor
- **The "wait, what?" moment:** Presenter holds up a mock rare watch. Two judges join a Telegram auction bot; presenter stands deadpan with hands behind their back. For 25 seconds, judges bid on Telegram while the presenter's projected lens flashes `OUTBID — MIN +$100`, and silent ring swipes jump them back to `#1 HIGHEST`—judges have zero clue whether the presenter is bidding or bluffing until the gavel drops.
- **Track & core app(s):** Track 01 (**Telegram** or **Discord**) + Track 02 (**Gram Wallet / TON testnet**). Telegram/Discord runs the live room and sealed commitments; TON testnet escrow handles winner settlement (Vickrey second-price).
- **Who wants this & real value:** Art/watch/car dealers, charity galas, OTC secondary desks, and Discord collector guilds. Hiding bidder identity stops shill-bidding and ego wars, saving real money.
- **On the lens & in the hand:** Lens shows `LOT #4 | YOUR BID $4,500 | STATUS: OUTBID (12s)`. **Ring swipe** increments bid; **ring press** commits sealed bid.
- **Why it needs glasses:** Tapping a phone whenever the high bid ticks up immediately exposes who is bidding in a physical room; private lens + pocket ring gives total poker face.
- **Existing-app check:** Zero auction or bidding apps in all 980 published apps or 26 builds. Closest are `Pokemon InfoMarket` (price lookup) and `Glass Wallet` (BNB send).
- **Smallest 5-day slice & biggest failure risk:** Telegram auction room + sealed-bid Vickrey engine + TON testnet settlement + G2 bid HUD. Most likely to break: WebSocket latency during last-second sniping (solve with 5-second soft-close extension).
- **Rule/safety/ethics risk:** Real auctions face licensing and escrow compliance; keep strictly testnet/paper and position G2 as the input layer only.
- **Scores:** Wildness **8/10** | Real value **8/10**

---

##### 3. Single pick

**Pick: `BlindSplit`** (with `DecoyGlass` as the wildcard spectacle). `BlindSplit` nails the Grand Prize formula: unmistakable "wait, what?!" game-theory magic, immediate everyday financial value (salary, freelance, VC, OTC), a 30-second live demo starring a judge, zero life-safety liability, and untouched ground across Track 04 (Claude + Notion/Google Docs) and Best Telegram.

**Strongest objection:** Getting a real counterparty to trust and join a third-party Telegram bot mid-negotiation introduces social friction and privacy skepticism—people may suspect the server leaks their floor.

---

##### 4. Three ideas killed

- **Anti-deepfake voice-call code on the lens** — Already published as `VérifVoix` ("Le code anti deepfake, dans vos verres").
- **Stealth exchange hedge triggered silently during an executive meeting** — Insider-trading ethics trap and too close to File 8 #2 (margin rescue) and #9 (earnings call vs IBKR).
- **Silent location-locked secret dead-drops** — Already covered by `EchoDrop`, `WalkLore`, and `Geocaching`, with weak listed-app integration.

---

# Appendix W2 Money with a body (Gemini 4 Neon; as returned, only heading levels and file links adjusted; run `55435578-9cb0-4725-8636-e221f7568c6b`)

##### 1. Files read
Read `/tmp/er/wild/0_TASK.md`, `1_HACKATHON_BRIEF.md`, `2_ORGANIZER_QA.md`, `3_G2_PLATFORM_LIMITS.md`, `4_CATALOGUE_REPORT_AND_FINDINGS.md`, `5_HACKATHON_BUILDS_SO_FAR.md`, `6_ALL_980_PUBLISHED_APPS.tsv`, `7_OTHER_GLASSES_SUMMARY.md`, `8_IDEAS_ALREADY_PROPOSED.md`, `packs/crypto-defi.jsonl`, and `packs/exchanges-stocks.jsonl` (web search unavailable).

---

##### 2. Five ideas (wildest-that-still-works first)

###### 1. **RoomBook** — Ephemeral TON prediction markets for one physical room and one evening, where the wearer's mic is the oracle and the speaker's lens shows live room odds on themselves.
- **The "wait, what?" moment:** On Demo Day, judges scan a Telegram bot link preloaded with testnet TON. Market #1 opens for 30 seconds: *"Will this live demo settle on TON before the timer hits zero?"* As judges trade YES/NO on their phones, the mirrored G2 lens shifts live (`YES 42% -> 71% | 65 TON`). The presenter flicks the R1 ring to back YES, speaks the trigger cue, and the mic settles the testnet payout straight to winning judges' Telegram balances.
- **Track & core app(s):** Track 02 (**Gram Wallet / TON testnet** via TON Connect) + Track 01 / Best Telegram (**Telegram** bot & Mini App for room wallets/AMM trades), plus **Claude** for market creation/transcript settlement.
- **Who wants this & real value:** Conference organizers, pitch nights, watch-parties, poker/esports/comedy venues—turns passive rooms into participatory prediction games people pay for via event SaaS or sponsor prize pools.
- **On the lens & in the hand:** 3-line HUD: market title, live YES/NO odds + volume, position/countdown. Swipe R1 ring to pick side, tap to buy 1 TON, long-press to resolve/dispute; Performer Mode dims everything except live crowd confidence in you.
- **Why it needs glasses:** Traders bet eyes-up without staring at phones or tipping off the table; the performer gets a private real-time financial feedback loop invisible to the audience; the glasses' mic hears the room continuously.
- **Existing-app check:** Closest published: `Poker Odds` (local Hold'em math), `BTC Market Simulator` (fake BTC game), `Audience QA Cue`, `Trivia Host G2`. Closest builds: `PaperPoly`, `PolyGlance`, `GlanceFi G2`, `HeadsUp Pulse` (all global Polymarket viewers/paper bettors). Differs from banned File 8 #5 (`OddsEar`): creates/settles one-room markets on TON rather than matching speech to global Polymarket.
- **Smallest 5-day slice & biggest break risk:** Single Telegram group + LMSR AMM backend + TON testnet escrow payout + G2 trade/performer HUD with one spoken-phrase oracle. Most likely to break: noisy-room STT mis-hearing triggers or simulator lacking live mic (`needs check`).
- **Rule/safety/ethics risk:** Real-money version hits gambling/wagering laws; ambient room audio requires explicit opt-in consent (unanswered by organizers, `needs check`); easy to game if someone shouts the trigger word.
- **Scores:** Wildness 10/10 | Real value 8/10.

###### 2. **HeadsUp Bond** — Stake testnet TON in a Telegram group where looking down at your phone or breaking a spoken rule visibly slashes your wallet to the table pot.
- **The "wait, what?" moment:** Presenter says, *"This hackathon is called Heads Up—so looking down costs money."* Stakes 5 testnet TON in a live Telegram group, then deliberately glances down at their phone for 4 seconds. The lens flares to max brightness: `CHIN UP! -1 TON IN 3..2..1 -> SLASHED`. Instantly the Telegram bot posts the deduction to the room pot; saying a banned word (`"portfolio"`) slashes another TON; staying eyes-up lets them reclaim the bond with one ring tap.
- **Track & core app(s):** Track 02 (**Gram Wallet / TON testnet** escrow via TON Connect) + Track 01 / Best Telegram (**Telegram** group pot, violation ledger, survivor payout).
- **Who wants this & real value:** Diners, couples, deep-work sprinters, and public-speaking trainees—monetizes proven commitment-contract demand (like StickK/Beeminder) for phone addiction, table presence, and verbal-crutch elimination.
- **On the lens & in the hand:** Remaining bond, active rules (`NO PHONE | NO "UM"`), and bright countdown warning on IMU downward head-pitch or mic keyword hit. Tap temple/ring to pause or settle session; nod/lift chin cancels countdown.
- **Why it needs glasses:** A phone alerting you not to look at your phone is a paradox; only glasses have head-pitch IMU in your line of sight to warn you *before* the slash and a 4-mic array catching your own speech.
- **Existing-app check:** Closest published: `Neck Lift` (posture reminder), `HeadPosture`, `Posture Cat`, `Sapling`, `Smokeless`. Closest build: `Glass Wallet` (BNB Chain send). None couples IMU/mic discipline to TON slashing or Telegram pots.
- **Smallest 5-day slice & biggest break risk:** G2 IMU pitch detector + keyword STT + Telegram group pot bot + TON testnet deposit/payout contract (`needs check` on simulator IMU/mic mocking and exact Gram Wallet client). Most likely to break: false head-down triggers when looking down to eat/read paper.
- **Rule/safety/ethics risk:** False slashes frustrate users (needs 3s visual warning + dispute/refund vote in Telegram); keep strictly testnet/opt-in.
- **Scores:** Wildness 9/10 | Real value 9/10.

###### 3. **TiltBrake** — A somatic circuit breaker for leveraged exchange trading that locks your Bybit/OKX demo account when your voice, posture, or location shows tilt—and forces your body to prove calm to unlock.
- **The "wait, what?" moment:** Presenter opens a Bybit demo position, takes a simulated loss, hunches forward, paces, and mutters fast (`"double down 10x!"`). The lens slams shut: `TILT LOCK | 190 WPM + HUNCHED | ORDER BLOCKED`. Ring taps are rejected. Presenter stands tall, walks 10 steady paces, holds eyes-up stillness, and speaks calmly (`"Long BTC 1x, stop 92k"`). Lens turns `COMPOSED — UNLOCKED`; one ring tap sends the real demo order.
- **Track & core app(s):** Track 03 (**Bybit** or **OKX** demo trading API to enforce max-size/leverage blocks and place/modify demo orders; `needs check` on exact demo order endpoints beyond Bybit's Add/Reduce Margin and Set Trading Stop) + **Claude** (checks calm spoken thesis + stop-loss).
- **Who wants this & real value:** Retail crypto/day traders—revenge trading and late-night/drunk trading are their biggest real P&L killers; traders already pay for broker lockouts.
- **On the lens & in the hand:** Calm-score bar, position PnL, and lock reason (`BAR GEOFENCE` / `VOICE SPIKE`). Ring tap submits order only when unlocked; physical walking (IMU gait) or 10s head stillness unlocks.
- **Why it needs glasses:** Traders easily bypass phone lockouts; glasses passively read vocal agitation, chart-hunching IMU, and bar/night GPS in real time and require eyes-up bodily composure to trade.
- **Existing-app check:** Closest published: `Robinhood Trading` (voice order review), `Anger Management`, `Volume Meter`. Closest builds: `PerpWatch`, `GlanceDesk` (Hyperliquid), `Binance Session`, `TickGlance` (read-only). Unlike banned File 8 #2 (margin rescue), this blocks *self-inflicted* tilt orders before entry.
- **Smallest 5-day slice & biggest break risk:** Bybit demo order proxy + WPM/profanity STT + IMU stillness/step unlock + GPS danger-zone flag. Most likely to break: calibrating vocal/IMU tilt thresholds without annoying calm traders.
- **Rule/safety/ethics risk:** Never block *closing* or reducing a losing position (lock only opens/size-ups); must never give trading advice.
- **Scores:** Wildness 9/10 | Real value 9/10.

###### 4. **PitchToll** — Anti-spam TON attention escrow for conferences and meetings where a silent R1 ring tap refunds great pitches and drops your Telegram contact.
- **The "wait, what?" moment:** A "cold pitcher" on stage joins the presenter's Telegram bot, staking 5 testnet TON for 30 seconds of face-to-face time. While they pitch, the lens counts down and verifies the presenter's eyes are up (IMU). First pitcher rambles overtime—lens ticks `-1 TON/10s` to the event charity. Second pitcher nails a 15s hook—presenter makes an invisible R1 ring tap without breaking eye contact: `REFUNDED + TG INTRO SENT`.
- **Track & core app(s):** Track 02 (**Gram Wallet / TON testnet** escrow) + Track 01 / Best Telegram (**Telegram** bot for staking, refunds, and automatic contact/deck exchange).
- **Who wants this & real value:** VCs, founders, angels, and senior engineers at events like Daos Hub/Token2049—eliminates awkward cold-pitch ambushes while making great pitches completely free.
- **On the lens & in the hand:** Pitcher name, remaining clock, staked TON, live overtime burn. Silent R1 tap = refund & share Telegram; long-press = polite wrap-up DM; walking away (IMU/GPS) ends meter.
- **Why it needs glasses:** Checking a phone timer mid-pitch is visibly rude; only a private lens + hidden R1 ring lets you run an economic spam filter while keeping full eye contact.
- **Existing-app check:** Closest published: `Pay Meter` (local salary clock), `ER Copilot`, `One Line`, `EyeCues`. Closest builds: `Glass Wallet`, `Kerbcue`. Unlike banned File 8 #6 (escrowing a spoken deal), this is an asymmetric IRL attention filter verified by eyes-up IMU.
- **Smallest 5-day slice & biggest break risk:** QR/Telegram bot stake flow + G2 countdown/eyes-up HUD + R1 tap refund/intro webhook on TON testnet. Most likely to break: two-step phone signing friction slowing down the pitcher at a noisy booth (`needs check` on TON Connect speed).
- **Rule/safety/ethics risk:** Can feel dystopian if pitched as "charging humans to speak"—frame strictly as *100% refunded on good pitches, forfeited stakes go to charity*.
- **Scores:** Wildness 8/10 | Real value 8/10.

###### 5. **WalkAway Buy** — Whisper an impulse purchase price in a shop, then physically walk 20 steps away to auto-invest that exact saved amount on an exchange.
- **The "wait, what?" moment:** Presenter holds up a "luxury watch" prop, whispers `"450 dollars"`. Lens flashes: `$450 = 0.0049 BTC | 10YR: $970 | WALK 15 STEPS AWAY TO BUY INSTEAD`. Presenter taps the R1 ring, turns their back, and briskly walks across the stage. IMU footsteps count `5..10..15/15 — ESCAPED!` and automatically execute a $450 testnet BTC buy on Binance/Bybit.
- **Track & core app(s):** Track 03 (**Binance** Spot Testnet or **Bybit** Demo API for live paper/testnet buy execution; `needs check` on exact testnet spot order endpoint).
- **Who wants this & real value:** Impulse spenders and young retail investors—turns resisting a purchase into an instant dopamine reward and automated micro-investing (Acorns meets physical willpower).
- **On the lens & in the hand:** Impulse cost in BTC/ETF shares + work hours + live step-escape progress bar. Speak price, tap R1 ring to arm, physically walk away (IMU cadence + GPS exit) to trigger order; swipe to cancel.
- **Why it needs glasses:** You don't pull out a brokerage app in a boutique checkout line; glasses convert the spoken price privately in view and use head-motion gait to verify you physically left temptation.
- **Existing-app check:** Closest published: `Currency Converter`, `Currency HUD`, `Firefly III`, `G2 Up Bank (AU)`, `Walk Garden`. Closest builds: `Binance Session`, `TickGlance` (read-only). Zero apps convert physical walk-aways into exchange buys.
- **Smallest 5-day slice & biggest break risk:** Voice price parser + IMU step-escape counter + single Binance/Bybit testnet market-buy endpoint + GPS retail-zone mock. Most likely to break: indoor GPS drift (solve by making IMU step count primary and GPS optional).
- **Rule/safety/ethics risk:** Auto-executing real buys from accidental speech would be dangerous—requires explicit ring-arm confirmation and strict testnet/paper mode; no financial advice.
- **Scores:** Wildness 8/10 | Real value 8/10.

---

##### 3. Single pick & strongest objection
**Pick: RoomBook.** It is the most unforgettable 30-second live Demo Day moment (judges literally trade testnet TON on the presenter's live demo while watching their own odds move the presenter's lens), targets empty TON/Gram Wallet ground plus Best Telegram ($1,000), and plays directly to the builder's exact stack (Polymarket AMM + STT/Claude + Telegram bots).

**Strongest objection:** Real-money room betting triggers gambling regulations immediately (so commercialization must pivot to play-money/sponsor-prize event SaaS), and an automated mic oracle in a noisy venue can mis-fire or be socially gamed—while simulator mic input still `needs check`.

---

##### 4. Three ideas killed
- **BondMouth (escrow a spoken deal on TON):** Killed—explicitly banned by File 8 #6 ("escrow a spoken deal").
- **RingSide (courtside live-stadium Polymarket blind ring trading):** Killed—high venue/ethics risk (courtsiding ejection) and its clip-to-bet stage demo overlaps too closely with banned File 8 #5 (`OddsEar`) and existing `PaperPoly`.
- **DeadDrop (GPS-locked TON treasure bounties):** Killed—indoor GPS fails on a Demo Day stage, and the mechanic is too close to published `Geocaching` + `EchoDrop` + `Snow Forts` with a wallet bolted on.

---

# Appendix W3 Agents with a human conscience (Gemini 4 Neon; as returned, only heading levels and file links adjusted; run `7a709cae-c76c-482d-8f31-2dcf610b1732`)

#### 1. Files read

`0_TASK.md`, `1_HACKATHON_BRIEF.md`, `2_ORGANIZER_QA.md`, `3_G2_PLATFORM_LIMITS.md`, `4_CATALOGUE_REPORT_AND_FINDINGS.md`, `5_HACKATHON_BUILDS_SO_FAR.md`, `6_ALL_980_PUBLISHED_APPS.tsv`, `7_OTHER_GLASSES_SUMMARY.md`, `8_IDEAS_ALREADY_PROPOSED.md`, `packs/ai-assistants-work.jsonl`, `packs/crypto-defi.jsonl`, `packs/exchanges-stocks.jsonl`, `packs/messaging-news.jsonl`, `packs/all-apps-short.jsonl` (selected entries).

---

#### 2. Five ideas (wildest-that-still-works first)

##### 1. **Backchannel** — Autonomous Telegram deal-war running behind your face-to-face poker face
- **The "wait, what?" moment:** On stage, a confederate plays an OTC seller: *"Best I can do for this lot is $4,800."* Presenter keeps deadpan eye contact, hands empty. Behind them, the glasses mic feeds "$4,800" to an autonomous Claude agent, which instantly pings two live Telegram desks, bargains one down to $4,250 in 12 seconds, and flashes `TG LIVE: @DeskB $4,250` on the lens. Presenter silently rolls the R1 ring under the table (`HOLD & PUSH $4,100`) and says: *"I have $4,250 live right now—beat it."*
- **Track & core app(s):** Track 01 (**Telegram**; eligible for Best Telegram) + Track 04 (**Claude** / **OpenRouter**). Telegram executes live multi-party haggling; Claude drives negotiation tactics and quote extraction.
- **Who wants this & real value:** OTC traders, startup founders negotiating vendors/sponsors, brokers, and procurement leads—manufactures verified walk-away leverage in real time, saving thousands per deal.
- **On the lens & in the hand:** 2 lines (`ROOM: $4,800 | TG @DeskB: $4,250` / `STANCE: PRESS -> $4,100`). Silent R1 swipe dials agent aggression (`HOLD / PRESS / LOCK`); subtle nod locks the backup offer.
- **Why it needs glasses:** Requires unbroken eye contact, private display, room mic, and an invisible under-table ring; pulling out a phone destroys negotiation leverage.
- **Existing-app check:** Published `AutoCue`, `saleseye-universal`, `PitchLens`, `Conversate ++`, and `Sayvi` show passive talking-point cues; `Relay Sight` and `G2gram` are plain Telegram clients; builds `GlanceReply` and `Glance Desk` triage incoming replies. None dispatches an autonomous negotiating agent into Telegram from live speech.
- **5-day slice & what breaks:** G2 mic (or recorded clip if simulator lacks mic—needs check) + STT + Claude + Telegram Bot API talking to two pre-joined test desks. Most likely to break: real-world counterparty reply latency and noisy-room number transcription; Telegram bots cannot cold-DM unstarted users (needs check on Business-connected bot vs. group rooms).
- **Rule, safety or ethics risk:** Recording a counterparty requires consent (Rule 5); autonomous haggling must stay non-binding until explicit human close.
- **Scores:** Wildness **10/10** | Real value **9/10**

##### 2. **FleshOracle** — Autonomous agents hire your eyes and head-nods as their missing biological sense
- **The "wait, what?" moment:** On stage, an autonomous Claude Polymarket paper market-maker quotes a live Demo Day market (*">50% of judges raise hands?"*) at 48¢/52¢, then logs `BLINDSPOT: NO ROOM DATA -> PINGING HUMAN`. Presenter's lens flashes `ORACLE: >50% HANDS UP? [NOD/SHAKE]`. Presenter looks straight at the judges and nods once. Instantly on screen: paper quotes snap to 82¢/86¢ and a TON testnet micro-bounty settles.
- **Track & core app(s):** Track 02 (**Polymarket** paper, **Gram Wallet / TON** testnet via TON Connect) + Track 04 (**Claude**). Polymarket runs live paper quoting; Claude detects physical blind spots; TON testnet settles oracle rewards.
- **Who wants this & real value:** Prediction market-makers and research DAOs avoid adverse selection during live IRL events; wearers earn micro-rewards hands-free for supplying real-world ground truth.
- **On the lens & in the hand:** 2 lines (`BLINDSPOT: KEYNOTE >50% FULL?` / `NOD=YES  SHAKE=NO  HOLD=WHISPER`). Head nod/shake (G2 IMU) or 2-word whisper answers the agent's API call.
- **Why it needs glasses:** Wearer is physically observing crowds or venues—eyes up, hands free, private IMU reply without pulling a phone.
- **Existing-app check:** Published `Nod Runner` and `Fluent` use nods for games/flashcards; `G2 Agent Cam` streams phone/PC video. Builds `PaperPoly` and `PolyGlance` take manual bets; `Glass Wallet` sends on BNB Chain. Banned round-1 `OddsEar` listens to speech for manual bets. None makes the human an agent-called biological oracle.
- **5-day slice & what breaks:** Polymarket live odds + paper MM engine + Claude blind-spot trigger + G2 IMU nod/shake + TON testnet payout (`Gram Wallet` exact SDK and simulator IMU support—needs check). Most likely to break: false-positive nod detection while walking.
- **Rule, safety or ethics risk:** Paper/testnet only; real-money IRL oracle markets carry manipulation/insider risks and require reputation staking.
- **Scores:** Wildness **10/10** | Real value **8/10**

##### 3. **Honeyglass** — Autonomous Telegram scam counter-agent powered by your human episodic memory
- **The "wait, what?" moment:** A judge sends a spoofed Telegram DM: *"Great meeting at Daos Hub—try our TON build [evil.xyz]."* An autonomous Claude bot stalls in Telegram (*"Which panel were we chatting after?"*) while flashing `MEM CHECK: @sender @ Daos Hub | REAL?` on the lens. Presenter shakes head once. On screen, the bot flips into polite decoy mode, baits the attacker into dropping their wallet, logs IOCs to Notion, and alerts the team Discord.
- **Track & core app(s):** Track 01 (**Telegram**, **Discord**; eligible for Best Telegram) + Track 04 (**Claude**, **Notion**). Telegram runs the live decoy; Discord broadcasts community scam alerts; Notion stores IOC logs.
- **Who wants this & real value:** Crypto founders, VCs, and community leads hit daily by Telegram impersonators—protects funds and exposes phishing rings automatically.
- **On the lens & in the hand:** 2 lines (`TG DM @alex: "MET AT DAOS HUB"` / `NOD=HANDOFF  SHAKE=HONEYPOT`). Nod returns real VIPs cleanly; shake deploys decoy; ring dials decoy boldness.
- **Why it needs glasses:** "We just met" attacks strike at conferences and dinners; only a private lens + subtle head-shake checks human memory mid-crowd.
- **Existing-app check:** Published `VérifVoix` shows anti-deepfake call codes; `Discord Lens` is read-only. Build `OpticSentry OS` passively flags phishing links in channels. Banned round-1 `ModGlass` deletes group spam. None runs an autonomous DM counter-agent triggered by human memory.
- **5-day slice & what breaks:** Telegram Business/Bot webhook (inbound DM scope—needs check) + Claude decoy state machine + G2 IMU/ring signal + Discord webhook + Notion IOC row. Most likely to break: false-positive honeypotting a real contact you forgot.
- **Rule, safety or ethics risk:** Mistaking a VIP for a scammer harms relationships (default to neutral verification questions); baiting must stay non-harassing and respect Telegram ToS.
- **Scores:** Wildness **9/10** | Real value **9/10**

##### 4. **Devil's Desk** — An autonomous trading agent that argues back and blocks your tilt
- **The "wait, what?" moment:** An autonomous bot trades ETH on Bybit/OKX demo. Presenter speaks an impulsive override: *"Go 5x long now, it's bouncing!"* Instead of obeying, the lens flashes `BLOCKED: LAST 3 CHASE LONGS -4.8%. DEFEND IN 15s.` Presenter gives a weak FOMO excuse; Claude flags tilt and starts a 15-second IMU stillness lock. Presenter then voices concrete new info; the agent concedes and executes on demo.
- **Track & core app(s):** Track 03 (**Bybit** or **OKX** demo—only 2 read-only builds) + Track 04 (**Claude** / **OpenRouter**, **Notion**). Exchange demo executes live paper orders; Notion stores past mistake history; OpenRouter runs Prosecutor vs. Trader checks.
- **Who wants this & real value:** Active crypto/futures traders who blow accounts overriding their bots emotionally—turns an agent into capital-preserving discipline.
- **On the lens & in the hand:** 2 lines (`OVERRIDE BLOCKED: FOMO 84%` / `DEFEND THESIS (15s) | STILLNESS LOCK`). Voice defense via G2 mic; IMU enforces physical calm; ring scrolls past mistakes.
- **Why it needs glasses:** Tilt hits while pacing away from desks; arguing aloud to an eyes-up prosecutor plus IMU-verified stillness creates friction a phone "Confirm" button cannot.
- **Existing-app check:** Published `Robinhood Trading` prepares obedient voice orders; `Morning G2` is read-only; `Thought Partner` gives generic prompts. Builds `Binance Session` and `TickGlance` are read-only; `PerpWatch` and `GlanceDesk` are Track 02 SL/TP tools. Banned round-1 Margin Rescue adds margin. None refuses emotional overrides and cross-examines spoken theses.
- **5-day slice & what breaks:** Bybit/OKX demo REST orders (exact demo endpoints—needs check) + Notion mistake DB + Claude tilt grader + G2 mic/IMU lock. Most likely to break: LLM grading rejecting a legitimate urgent risk cut.
- **Rule, safety or ethics risk:** Demo/testnet only; never gives financial advice (Rule 4)—enforces only the user's own pre-set rules; always keep a hard "flatten to zero" escape hatch.
- **Scores:** Wildness **9/10** | Real value **9/10**

##### 5. **MoralShadow** — Live dual-model ethical auditor that hot-patches your autonomous agents' Notion constitution
- **The "wait, what?" moment:** An autonomous GPT community agent chats live in Discord and slips: *"Guaranteed Q2 mainnet launch!"* Presenter's dark lens flashes `DRIFT (CLAUDE): PROMISED UNVERIFIED Q2 DATE IN #general`. Presenter shakes head and whispers *"Never promise dates."* Within 3 seconds on screen, the agent posts a graceful correction in Discord and appends Rule #14 to its live Notion Constitution.
- **Track & core app(s):** Track 04 (**OpenRouter** [Claude auditing ChatGPT], **Notion**) + Track 01 (**Discord** or **Slack**—0 builds each). OpenRouter separates worker and conscience models; Discord/Slack runs live agent speech; Notion persists hot-reloaded guardrails.
- **Who wants this & real value:** Founders and teams running autonomous community or sales bots who want brand safety without an approval queue.
- **On the lens & in the hand:** Stays blank until drift; flashes `DRIFT: PROMISED Q2 TO @VIP` / `SHAKE+RULE: WALK BACK & PATCH`. Head-shake + 3-word principle triggers correction + Notion update.
- **Why it needs glasses:** Agents drift while you live your day; silent peripheral alarms let you catch public brand damage in seconds hands-free.
- **Existing-app check:** Published `OcuClaw`, `GlanceCode`, `Claude Remote`, and `Agent Home` are coding-agent remotes/approval queues; `SlyOS` approves individual drafts; `Notion Talk` edits notes. Zero hackathon builds use OpenRouter, Notion, Discord, or Slack. None pairs cross-model ethical drift auditing with live constitutional hot-patching.
- **5-day slice & what breaks:** GPT Discord worker bot + Claude OpenRouter shadow auditor + G2 drift alert + mic rule capture + Notion API append hot-reloading the system prompt. Most likely to break: auditor false alarms making the lens noisy.
- **Rule, safety or ethics risk:** Post-hoc walk-backs cannot undo irreversible actions; money/legal actions must remain hard-coded off-limits.
- **Scores:** Wildness **8/10** | Real value **9/10**

---

#### 3. Single pick & strongest objection

**Pick: Backchannel.** It delivers the most visceral, jaw-dropping 30-second live Demo Day theater, is genuinely impossible on a phone, saves undeniable real money, fits the builder's exact STT + Claude + Telegram stack, and targets both **Grand Prize** and **Best Telegram ($1,000)**.

**Strongest objection:** Real-world Telegram counterparties often reply in minutes, not 12 seconds—so outside fast OTC/broker rooms, the agent's competing quote may arrive after the face-to-face moment passes—and capturing live room audio requires careful counterparty consent handling.

---

#### 4. Three ideas killed

- **Room-Whisper Polymarket Sniper** — killed: collides with banned round-1 `OddsEar` / `Earshot` and published `G2 Fact Check` / `VeritasLens`.
- **Trading-Bot Tamagotchi** — killed: virtual pets (`Perch`, `PixelPet`, `A Cat's Day`) already exist, and skinning a demo bot as a creature is gimmick without distinct value.
- **Dead-Man's Meeting Rescue** — killed: triggering fake Calendar conflicts via ring is ethically murky, narrow, and adjacent to `G2Secure Radio` / `Mission HUD` SOS triggers.

---

# Appendix W4 Play (Gemini 4 Neon; as returned, only heading levels and file links adjusted; run `1e3efcce-1d74-4367-b13b-a91995d2e0b8`)

**Files read:** `0_TASK.md`, `1_HACKATHON_BRIEF.md`, `2_ORGANIZER_QA.md`, `3_G2_PLATFORM_LIMITS.md`, `4_CATALOGUE_REPORT_AND_FINDINGS.md`, `5_HACKATHON_BUILDS_SO_FAR.md`, `6_ALL_980_PUBLISHED_APPS.tsv`, `7_OTHER_GLASSES_SUMMARY.md`, `8_IDEAS_ALREADY_PROPOSED.md`, `packs/all-apps-short.jsonl`, `packs/crypto-defi.jsonl`, `packs/messaging-news.jsonl`.

---

##### 1. WIRECUT — Cooperative IRL Bomb-Defusal Party Game
One wearer sees a ticking bomb on their private lens while everyone else in the room holds split defusal manuals on Telegram.

- **"Wait, what?" moment:** Presenter opens a 45-second bomb on G2; judges scan a QR code into a Telegram bot that deals each judge half the manual. An ASCII tilt-bar tracks the presenter's head—flinching trips the fuse. Presenter describes cryptic glyphs out loud while judges shout conflicting rules, swipes the R1 ring to pick wire B, and long-presses to cut with 3 seconds left; Telegram posts `DEFUSED 41.6s`.
- **Track & core apps:** Track 01 (Telegram) + Track 04 (Claude); eligible for Best Telegram. Telegram bot splits manuals across players, optionally slips one player a secret Saboteur card, and posts community speedrun leaderboards. Claude generates procedural modules and enforces spoken taboos via the G2 mic.
- **Value:** Team-building and party-game format (like *Keep Talking and Nobody Explodes* or Jackbox) that trains crisp communication under pressure and needs only one pair of glasses per room.
- **Lens & hand:** Text grid showing timer, 3–4 glyph wires, spoken rule (`NO COLOR WORDS`), and head-level gauge (`[===|===]`). Swipe ring to select wire, long-press to cut, hold head steady (IMU).
- **Why glasses:** Nobody nearby can peek at the bomb even while staring at the wearer, and head-motion turns posture into a physical tripwire.
- **Existing-app check:** Closest are `Equilibrium` (solo IMU balance), `Ghost Protocol` (solo spy puzzle), `Trivia Host G2` (static trivia host). None does multiplayer Telegram co-op, live mic rules, or IMU bomb defusal. No overlapping hackathon builds.
- **5-day slice & break risk:** 3 procedural text modules + Telegram manual-splitter bot + ring wire-cut + Claude taboo check. Most likely to break: simulator mic and IMU mocking (both *needs check*; fallback to keyboard tilt and phone/browser audio).
- **Risk:** Mild stress/motion discomfort; clear opt-in before enabling mic capture.
- **Scores:** Wildness 9/10 | Real value 8/10

---

##### 2. PIT — Live "Make Me a Market" Floor Game
Turn any Friday night or conference after-party into an eyes-up trading pit where the wearer makes two-sided markets against a Telegram room and settles against real Polymarket prices.

- **"Wait, what?" moment:** Presenter faces the judges and launches a 40-second hidden-price Polymarket round in Telegram (`"I'm 38 bid, 46 ask!"`). Judges smash BUY/SELL on Telegram with TON testnet chips. Presenter watches net exposure swing privately on the lens (`SHORT -35 @ 46`), reads a judge's smirk, swipes the ring twice (`50 / 56`) hands-free, closes the book, and Telegram reveals the real Polymarket midpoint and settles P&L on TON testnet.
- **Track & core apps:** Track 02 (Polymarket, Gram Wallet / TON testnet) + Track 01 (Telegram); eligible for Best Telegram. Polymarket public prices provide live ground-truth settlement; Telegram runs the order-entry room; TON Connect / testnet contract settles the table pot.
- **Value:** Teaches market-making, adverse selection, and probabilistic calibration (popular in quant/founder circles) while acting as a viral Telegram community game.
- **Lens & hand:** One text screen: question, your `BID / ASK`, live `NET INV`, break-even, last fill. Swipe ring up/down to skew quote, tap to widen/lock, double-tap to settle.
- **Why glasses:** Showing your inventory on a phone or TV lets opponents squeeze you; looking down kills poker-face tells.
- **Existing-app check:** `PaperPoly — Polymarket Paper Trading on Even Realities G2 Glasses`, `PolyGlance`, `HeadsUp Pulse`, `GlanceFi G2 — Heads-Up Hyperliquid, Polymarket & Multi-Chain USDT HUD`, `BTC Market Simulator`, and `Poker Odds` are all solo odds/trading tools. Zero multiplayer market-making games exist.
- **5-day slice & break risk:** Polymarket public feed + Telegram bot order book + G2 quote-skew UI + TON testnet payout (`Gram Wallet` product mapping *needs check*). Most likely to break: latency sync between Telegram bursts and G2 text refreshes.
- **Risk:** Must use testnet/play chips only (Rule 4); frame strictly as calibration play, never financial advice or real-money gambling.
- **Scores:** Wildness 9/10 | Real value 9/10

---

##### 3. HOTSEAT — Crowd-Directed Improv & Pitch Gauntlet
A performer or founder talks live on stage while a Telegram audience injects taboo words, secret phrases, and curveballs scored automatically by the glasses' mic.

- **"Wait, what?" moment:** Presenter pitches *Hotseat itself* live while judges send cues from Telegram (`TABOO: "GLASSES" | LAND: "PINEAPPLE"`). Without looking down, presenter weaves "pineapple" into the pitch; Claude hears it via the G2 mic, flashes `LANDED +10`, presenter taps the ring for `2X STAKES`, and Telegram settles audience TON testnet conviction bets.
- **Track & core apps:** Track 01 (Telegram) + Track 04 (Claude); optional TON testnet tips. Telegram collects/votes crowd curveballs and posts highlights; Claude filters spam/abuse and scores live mic speech against active constraints.
- **Value:** Pressure-tests founder pitches, sales objection handling, and comedy improv; immediately monetizable for accelerators, conferences, and party nights.
- **Lens & hand:** Three text lines: countdown, `AVOID: [word]`, `LAND: [phrase]` + live score. Tap ring to lock a 2× risk cue; long-press to veto an unfit prompt.
- **Why glasses:** A phone or teleprompter breaks eye contact with the audience and spoils the illusion that the performer is improvising effortlessly.
- **Existing-app check:** Closest are `Audience QA Cue` (web QR Q&A queue), `Song Request Queue` (DJ requests), `Chat` (stream chat viewer). None runs live mic constraint-scoring, Claude curation, or Telegram crowd games. No overlapping builds.
- **5-day slice & break risk:** Telegram submission/vote bot + Claude safety filter + streaming STT constraint detector + G2 cue HUD. Most likely to break: STT latency and simulator mic passthrough (*needs check*).
- **Risk:** Crowd trolling (mitigated by Claude filter + ring veto); only the consenting performer is mic-scored.
- **Scores:** Wildness 8/10 | Real value 8/10

---

##### 4. GRIMOIRE — Screenless Tabletop RPG & Social-Deduction Storyteller
Replaces the DM screen and *Blood on the Clocktower* binder so a game master runs live tabletop RPGs or Mafia while looking players in the eye and triggering secret Discord DMs from the ring.

- **"Wait, what?" moment:** Three judges sit across from the presenter with zero laptops. Judge 1 makes an alibi claim; Claude hears a contradiction and flashes it privately on the presenter's lens. Staring straight at Judge 1, the presenter silently taps the R1 ring to fire a secret Discord DM to Judge 2 (`"YOU ARE THE MOLE — ACCUSE JUDGE 1"`). Judge 2's phone buzzes mid-sentence.
- **Track & core apps:** Track 01 (Discord — zero hackathon builds so far) + Track 04 (Claude). Discord bot delivers private role cards, secret whispers, and public scene votes; Claude listens to table speech to log claims, contradictions, and HP/state.
- **Value:** Tabletop RPG and social-deduction players spend heavily on game kits and professional DMs; removing screens makes live hosting dramatically more theatrical.
- **Lens & hand:** Compact player list + latest Claude contradiction or secret prompt. Swipe ring to pick player, tap to send pre-staged Discord DM, long-press for hidden d20 roll.
- **Why glasses:** Secret GM notes and covert player targeting without looking at a screen or tipping off the table.
- **Existing-app check:** `ArcanEye` (solo 5e player sheet), `Arcane Dice` (dice roller), `Delve` (solo voice roguelike), `Discord Lens` (read-only channel viewer). None is a live multiplayer GM/Discord puppeteering engine. No Discord builds exist.
- **5-day slice & break risk:** Discord bot with 6 preset secret-DM macros + G2 player picker + Claude alibi tracker for a 5-player social-deduction round. Most likely to break: multi-speaker diarization in a noisy room (*needs check*).
- **Risk:** Room audio goes to STT/Claude; require explicit table opt-in at game start.
- **Scores:** Wildness 8/10 | Real value 8/10

---

##### 5. BLINKBID — Poker-Face Invisible Auction & Draft Ring
Bid in a live charity auction, art drop, or fantasy-sports draft via a subtle head nod or hidden ring press so nobody in the room knows who just outbid them.

- **"Wait, what?" moment:** Presenter auctions a real item to the Demo Day Telegram room with both hands clasped and a deadpan stare. A judge bids 10 TON testnet; two seconds later Telegram announces `ANON BID: 12 TON`—triggered by an imperceptible ring press behind the presenter's back—and settles via TON testnet escrow.
- **Track & core apps:** Track 02 (Gram Wallet / TON testnet) + Track 01 (Telegram); eligible for Best Telegram. Telegram runs the live auction ticker and room bidding; TON Connect / testnet escrow locks and settles winning bids.
- **Value:** Eliminates paddle-shyness and social anchoring in charity galas, art drops, and fantasy auction drafts, lifting engagement and proceeds.
- **Lens & hand:** `ITEM | HIGH BID | TIMER | STATUS (LEADING/OUTBID)`. Subtle R1 press or calibrated IMU nod raises +1 increment; long-press sets auto-ceiling.
- **Why glasses:** Phones betray every bid immediately; private status plus invisible hand/head input preserves a true poker face.
- **Existing-app check:** `Glass Wallet` (BNB Chain wallet send), `Nod Runner` (solo endless runner), `Nightz` (club drink ordering). No auction or anonymous-bidding app exists.
- **5-day slice & break risk:** Telegram auction bot + G2 bid HUD + R1/IMU trigger + TON testnet escrow confirm. Most likely to break: accidental false nods (mitigate via ring-only default + confirmation threshold) and TON wallet phone-signing friction.
- **Risk:** Testnet only; transparent disclosure that anonymous bids are enabled so auctions stay fair.
- **Scores:** Wildness 7/10 | Real value 8/10

---

##### Single Pick
**PIT** is the Grand Prize pick. It fits this exact builder (Polymarket MM + Telegram bots), hits the exact judging panel (TVM Ventures, Daos Hub, partner funds), qualifies for Track 02, Track 01, and Best Telegram, and needs **neither simulator mic nor IMU** to run reliably live on stage.

**Strongest objection:** Track 02 already has four Polymarket builds (`PaperPoly`, `PolyGlance`, `HeadsUp Pulse`, `GlanceFi G2`), so a skimming judge could lump it with paper-trading tickers unless the opening 10 seconds prove it is a live multiplayer floor game—and its appeal narrows outside finance/crypto circles.

---

##### Three Ideas Killed
- **Trojan (Secret-Word Party Assassin on Telegram + Claude):** Recording unsuspecting partygoers' voices to score secret conversational traps breaches privacy norms (Rule 5 / Q&A #1562298) and feels creepy.
- **Dead Drop (GPS Urban Spy Tag on Telegram + TON):** Overlaps with `Panspermia` and `Snow Forts`, and outdoor GPS movement cannot be performed live in a 30-second indoor stage demo.
- **Cyrano (Discord Crowd-Whispered Comebacks):** Too close to banned/existing conversation reply prompters (`Sayvi`, `VelvetSpeak`, `Conversate ++`) and socially deceptive.

---

# Appendix W5 The judges' own week (Gemini 4 Neon; as returned, only heading levels and file links adjusted; run `347c0c59-2a7a-4e90-b733-178ea393ac45`)

##### 1. Files read
`0_TASK.md`, `1_HACKATHON_BRIEF.md`, `2_ORGANIZER_QA.md`, `3_G2_PLATFORM_LIMITS.md`, `4_CATALOGUE_REPORT_AND_FINDINGS.md`, `5_HACKATHON_BUILDS_SO_FAR.md`, `6_ALL_980_PUBLISHED_APPS.tsv`, `7_OTHER_GLASSES_SUMMARY.md`, `8_IDEAS_ALREADY_PROPOSED.md`, and packs `crypto-defi.jsonl`, `exchanges-stocks.jsonl`, `messaging-news.jsonl`, `ai-assistants-work.jsonl`, `proven-on-other-glasses-no-camera-needed.jsonl`.

---

##### 2. Five ideas (wildest-that-still-works first)

###### 1. **Bailout** — Covert side-event escape hatch that dispatches a wingman or polite exit without breaking eye contact.
- **The "wait, what?" moment:** On stage, a co-presenter corners the wearer with a chaotic non-stop pitch. Smile unbroken, wearer long-presses the R1 ring behind their back. A real judge's phone pings on Telegram (`SOS: Trapped by DogeAI — tap [RESCUE]`); judge taps it; `RESCUE IN 0:15` glows on the lens while a polite deck-intake Telegram message lands on the pitcher's phone.
- **Track and core app(s):** Track 01 (Telegram Bot API) + Track 04 (Google Calendar, Claude). Telegram dispatches the wingman SOS and polite founder handoff; Claude summarizes the trap; Calendar creates an urgent solo-exit block.
- **Who wants this and why it has real value:** Dubai VCs and Daos Hub hosts ambushed at mixers. Reclaims hours of conference floor time without burning social capital or losing legit decks.
- **On the lens and in the hand:** Lens shows `WINGMAN: ALEX | SOLO: CAL` -> `ALEX INBOUND 0:42 — LP CALL`. Long-press R1 triggers SOS; swipe picks wingman vs. solo Calendar decoy; tap sends founder the deck-drop link.
- **Why it needs glasses:** Pulling out a phone mid-conversation to beg for rescue is socially toxic; hands hold a drink, ring stays hidden.
- **Existing-app check:** Closest published: `G2Secure Radio`, `Mission HUD` (tactical security SOS, no AI pitch capture, Calendar decoy, or founder handoff). Closest builds: `Glance`, `TapBack` (inbox triage).
- **Smallest slice in 5 days & top risk:** Pre-recorded trap audio -> STT -> Claude 8-word context -> real Telegram wingman inline button + Google Calendar decoy event. Most likely to break: simulator mic support (needs check; feed recorded clip) and phone ringer silenced in solo mode.
- **Rule, safety or ethics risk:** Recording an ambusher's audio without consent (disclose/opt-in in demo; process ephemerally, store no raw audio).
- **Scores:** Wildness 9/10 | Real value 8/10.

###### 2. **Carry Call** — Dinner-table OTC token-discount trap detector and instant shadow hedge.
- **The "wait, what?" moment:** A "broker" pitches a "generous 10% off 6-month locked ETH block" live on stage. Wearer nods calmly; lens flashes `TRAP: 6M CARRY 14.2% -> COUNTER 18%`. One R1 tap stages the delta-neutral paper short on Bybit Demo Trading and posts the counter-offer card into Telegram.
- **Track and core app(s):** Track 03 (Bybit Demo Trading) + Track 01 (Telegram). Bybit supplies live spot/perp funding and executes the demo hedge; Telegram routes the counter-offer card to the OTC desk/partner chat.
- **Who wants this and why it has real value:** Crypto VCs and family offices pitched discounted locked SAFT/OTC blocks at Dubai dinners. Prevents overpaying tens of thousands when perp carry exceeds the offered discount.
- **On the lens and in the hand:** Lens shows `ETH OTC -10% / 6M | CARRY -14.2% | COUNTER -18%`. Swipe R1 to adjust counter-discount; tap to stage Bybit paper hedge + send Telegram counter card.
- **Why it needs glasses:** Checking funding calculators on a phone across a dinner table kills negotiation leverage and poker face.
- **Existing-app check:** Closest published: `Baykaldi Trading App`, `Candles`, `Robinhood Trading` (watchlists/orders, no OTC carry math). Closest builds: `Binance Session`, `TickGlance` (read-only), `GlanceDesk` (Hyperliquid SL/TP).
- **Smallest slice in 5 days & top risk:** Spoken OTC quote -> Claude parameter parse -> live Bybit public spot/perp/funding API -> carry math -> Bybit Demo REST order (needs check; fallback: paper ledger) + Telegram post. Most likely to break: Bybit Demo REST perp endpoint limits (needs check) or noisy room STT on numbers.
- **Rule, safety or ethics risk:** Must stay strictly demo/paper, never give financial advice, and label numbers as live funding/basis math only.
- **Scores:** Wildness 9/10 | Real value 9/10.

###### 3. **Table Veto** — Live deal-room term-sheet math plus a silent 60-second partner Telegram veto before you answer.
- **The "wait, what?" moment:** A "founder" quotes `$3M at $30M FDV, 10% TGE` on stage. Without touching a phone, wearer taps the R1 ring. Two real judges in the front row receive a Telegram bot card (`COUNTER $18M? [APPROVE] [VETO] [PUSH $15M]`). A judge taps `PUSH $15M`; 3 seconds later `IC 2/2: PUSH $15M` glows on the lens, and wearer delivers the counter calmly.
- **Track and core app(s):** Track 01 (Telegram Bot inline buttons) + Track 04 (Claude, Google Sheets). Claude parses spoken terms and runs dilution/comp math; Telegram runs the live partner vote; Sheets logs the agreed counter-terms.
- **Who wants this and why it has real value:** VC partners negotiating SAFTs and seed rounds solo in Dubai hotel lobbies. Stops bad valuation concessions and aligns the partnership before a verbal yes.
- **On the lens and in the hand:** Lens shows `$30M FDV (1.9x COMP) | COUNTER $18M?` -> `IC VOTE: PUSH $15M (2/2)`. Swipe R1 to pick counter; tap to ping IC; tap again to write final terms to Sheets.
- **Why it needs glasses:** Texting partners or opening spreadsheets mid-negotiation is an obvious tell; private lens preserves eye contact.
- **Existing-app check:** Closest published: `PitchLens` (static offline lines), `Conversate ++` (AI cues, no human partner loop or Sheets write), `SlyOS` (message drafts). Closest builds: `GlanceReply`, `Glance Desk` (inbox reply approval).
- **Smallest slice in 5 days & top risk:** Spoken terms -> Claude valuation check -> live Telegram bot inline-button poll to 2+ partners -> verdict back to lens -> append row to Google Sheets (Sheets OAuth Testing scope needs check). Most likely to break: partner latency >60s or misheard valuation units (`M` vs `B`).
- **Rule, safety or ethics risk:** Covertly streaming a founder's live negotiation speech to a model and remote partners raises consent and confidentiality duties; demo must use consenting participants and disclose recording.
- **Scores:** Wildness 9/10 | Real value 9/10.

###### 4. **Crowd Cannon** — On-stage AMA puppeteer that turns panelist claims into live Telegram polls and fires TON testnet bounties.
- **The "wait, what?" moment:** Mid-AMA on stage, a panelist makes a bold claim. Wearer taps the R1 ring -> a live Telegram poll drops into the room's phones. Ten seconds later, `ROOM: 78% COPING | TOP ROAST: @ali` flashes on the lens. Wearer reads the roast aloud, swipes, and taps to fire a real TON testnet micro-bounty to `@ali` in Telegram.
- **Track and core app(s):** Track 01 (Telegram Bot API polls & chat) + Track 02 (Gram Wallet / TON testnet via TON Connect) + Track 04 (Claude). Claude frames the poll and surfaces top replies; Telegram runs the crowd loop; TON Connect settles the testnet bounty.
- **Who wants this and why it has real value:** Daos Hub moderators, TVM Ventures hosts, and token founders running live panels with huge Telegram communities. Turns passive rooms into interactive theater without an intern.
- **On the lens and in the hand:** Lens shows `POLL: TON > ETH L2? | YES 22% / COPING 78% | BEST: @ali`. Tap R1 to fire poll; swipe to pick winning reply; long-press to trigger TON Connect testnet payout.
- **Why it needs glasses:** Stage hosts hold a mic under spotlights and cannot stare at a phone running Telegram polls and wallet sends.
- **Existing-app check:** Closest published: `Audience QA Cue` (read-only Q&A queue), `Trivia Host G2` (static trivia), `Chat` (stream chat viewer). Closest builds: `Glass Wallet` (BNB Chain send, no TON/polls), `Heads Up`.
- **Smallest slice in 5 days & top risk:** Captured stage claim -> Claude poll draft -> `sendPoll` in real Telegram group -> live poll/reply tally on lens -> TON Connect testnet bounty link/sign. Most likely to break: phone-side TON Connect signing friction under "Read and write" (allowed per Q&A, keep to one tap) and Telegram poll update latency (needs check).
- **Rule, safety or ethics risk:** Testnet TON only; prevent bounty spam by capping per-session payouts and moderating displayed crowd roasts via Claude.
- **Scores:** Wildness 8/10 | Real value 8/10.

###### 5. **Embargo** — Live NDA and stealth-deal tripwire on podcasts/AMAs with a one-tap PR/Legal Slack cut-order.
- **The "wait, what?" moment:** Presenter displays a 3-row Notion NDA vault (`Project Nova`, `OKX listing`, `$40M cap`) and invites a judge to bait them on stage. As presenter starts saying *"once OK—"* the lens flashes max-brightness `!! EMBARGO: OKX !! PIVOT: "NO COMMENT"`. Presenter pivots, deliberately slips once, taps R1 -> PR/Legal Slack instantly receives `CUT 00:24 — OKX MENTIONED`.
- **Track and core app(s):** Track 04 (Notion API, Claude) + Track 01 (Slack API, optional Telegram). Notion stores the live NDA/stealth entity list and redline log; Claude detects semantic drift toward embargoed deals; Slack fires the legal cut-order or moderator skip signal.
- **Who wants this and why it has real value:** Web3 VCs and token founders on podcasts, Twitter Spaces, and press dinners holding unannounced listings and stealth rounds. One slip can kill a listing or breach an NDA.
- **On the lens and in the hand:** Normally blank; flashes level-5 `!! STEALTH: PROJECT NOVA !! PIVOT: "INFRA SPACE"`. Tap R1 = send timestamped Slack cut-order + Notion redline; swipe = ping moderator `CHANGE TOPIC`.
- **Why it needs glasses:** Nobody can check an NDA sheet mid-sentence on a podcast or stage; peripheral private flash stops the word before it leaves your mouth.
- **Existing-app check:** Closest published: `G2 Fact Check`, `VeritasLens` (public fact-checks, read-only), `AutoCue` (sales cues), `Slack Lens` (unread triage). Closest builds: none use Notion or Slack.
- **Smallest slice in 5 days & top risk:** Cache Notion NDA table on session start -> streaming STT + fast keyword/Claude drift check -> bright lens alert -> real Slack webhook cut-order + Notion redline append. Most likely to break: STT-to-Claude latency (1–2s lag means fast local keyword match must fire first, Claude second).
- **Rule, safety or ethics risk:** Sending confidential NDA tables to external LLM/STT APIs risks leaking the very secrets protected; mitigate with local keyword matching for exact names and scrubbed demo data.
- **Scores:** Wildness 8/10 | Real value 9/10.

---

##### 3. Single pick
**Table Veto.** It hits both **Grand Prize** and **Best Telegram ($1,000)** with an unforgettable live stage moment where real judges tap inline buttons on their own phones to steer a negotiation in real time, solving a high-value weekly VC moment that is genuinely impossible on a phone.

**Strongest objection:** Streaming a live founder negotiation to an AI and remote partners raises serious confidentiality and consent concerns, and real co-partners often miss a 60-second Telegram ping.

---

##### 4. Three ideas killed
- **Put Your TON On It** (dinner-table speech -> Polymarket odds or 1v1 TON escrow wager): killed for overlapping banned Round 1 ideas #5 and #6.
- **Whisper Dossier** (spoken founder name -> Notion/Gmail/Telegram bio on lens): killed as a read-only pre-meeting brief already covered by `EyeCues` and `AI Second Brain`.
- **Smile & Short** (founder shills a token -> nod to paper-short on Hyperliquid): killed as too close to banned Round 1 #5 and weaker than **Carry Call**'s concrete OTC basis math.

---

# Appendix W6 Hardware nobody uses (Gemini 4 Neon; as returned, only heading levels and file links adjusted; run `fadc1076-4915-4fec-a2dc-0b32cd9c7885`)

**Files read:** `0_TASK.md`, `1_HACKATHON_BRIEF.md`, `2_ORGANIZER_QA.md`, `3_G2_PLATFORM_LIMITS.md`, `4_CATALOGUE_REPORT_AND_FINDINGS.md`, `5_HACKATHON_BUILDS_SO_FAR.md`, `6_ALL_980_PUBLISHED_APPS.tsv`, `7_OTHER_GLASSES_SUMMARY.md`, `8_IDEAS_ALREADY_PROPOSED.md`, `all-apps-short.jsonl`, `crypto-defi.jsonl`, `exchanges-stocks.jsonl`.

---

#### Five Ideas (Wildest-That-Still-Works First)

##### 1. Phantom Floor — 360° Head-Yaw Trading Desk & Ring-Clutch Pitch Order Gun
- **The "wait, what?" moment:** Presenter faces the judges—lenses blank. A simulated BTC spike flashes `<<<` at brightness 5 on the left edge. Presenter turns their head 30° left to reveal a live BTC book glowing by liquidity depth, holds the R1 ring behind their back, dips their chin 4° onto a bright bid wall, releases the ring—and a real limit order hits the projected exchange book in 1.5 seconds. A second order is aborted mid-hold with a crisp head shake.
- **Track & core app(s):** Track 03 (Exchanges & Stocks) — **Bybit Demo** or **Binance Spot Testnet** streams live L2 orderbooks and executes real testnet limit orders and cancels via backend REST/WebSocket (exact demo rate limits and endpoints: needs check).
- **Who wants this & real value:** Active crypto/equity traders away from their monitors who need spatial awareness across assets and fast, silent limit execution without speaking prices aloud or fumbling a phone.
- **On the lens & in the hand:** Center yaw = clear real world + dim PnL dot; 30° left/right = live 5-level books where each container's brightness (1–5) encodes resting liquidity depth; 20° up = open orders. Hold R1 ring (clutch) + slight head-pitch aims cursor onto a price tier; release fires limit order; head-shake while holding aborts.
- **Why it needs glasses:** Relies on head-tracked spatial memory, eyes-free peripheral threat chevrons, and invisible ring-clutch aiming impossible on a touchscreen.
- **Existing-app check:** Closest published: `G2 Planetarium`, `G2 Peak View`, `G2 Sky View` (yaw for sky/peaks), `Tilt Racer`/`Equilibrium` (head-tilt games). Closest builds: `GlanceDesk` (2D numpad on Hyperliquid), `Binance Session`/`TickGlance` (read-only). None uses head-yaw virtual monitors, brightness-encoded liquidity depth, or ring-clutch head-pitch order entry.
- **5-day slice & biggest risk:** 3 yaw zones (BTC, empty center, ETH) + 5-tier brightness book + ring-hold pitch order on Binance/Bybit testnet. Most likely to break: IMU yaw drift/calibration and simulator IMU injection (needs check).
- **Rule, safety or ethics risk:** Testnet/paper only; accidental fills require a clear hold-duration floor and abort shake. No financial advice.
- **Scores:** Wildness 9/10 | Real value 8/10

---

##### 2. Dead Air — Acoustic Silence Weapon & Covert Deal Locker
- **The "wait, what?" moment:** Two people negotiate salary live on stage. Presenter names "$140k" and stays dead silent, holding eye contact. The projected HUD counts `SILENCE 04.8s — HOLD` while dimming smoothly from brightness 5 to 1 like an exhale so the wearer doesn't cave. The counterpart cracks ("Fine, $135k and remote"). Lens snaps to brightness 5: `CONCESSION +$15K | HOLD RING TO LOCK`. Presenter holds the R1 ring under the table for 1 second—never touching face or phone—writing the agreed term into **Notion** and queuing a **Gmail**/**Telegram** confirmation recap.
- **Track & core app(s):** Track 04 (AI Assistants & Work) — **Claude** extracts concessions/terms from the post-silence utterance, **Notion** writes the structured deal row, and **Gmail** (plus optional **Telegram** for Best Telegram) drafts/sends the written recap.
- **Who wants this & real value:** Founders, sales reps, freelancers, and job seekers. Holding 5 seconds of tactical silence reliably wins 10–25% better terms; silently locking spoken concessions prevents post-meeting walk-backs.
- **On the lens & in the hand:** Silence stopwatch + breathing brightness bar (5→1 calm, snapping to 5 on counterparty vocal break) + 1-line extracted concession. Ring under the table (temple untouched to preserve poker face): tap marks anchor, swipe adjusts target offset, long-press-release locks term and writes to Notion/Gmail.
- **Why it needs glasses:** Looking at a phone destroys negotiation posture and eye contact; only a private lens with brightness-paced restraint and an invisible ring works face-to-face.
- **Existing-app check:** Closest published: `PitchLens`, `AutoCue`, `Sayvi`, `Conversate ++`, `VelvetSpeak`, `EyeCues` (suggest lines to say via transcription); `QuietScope`/`Volume Meter` (raw dB). Closest builds: none. None uses acoustic silence timing, brightness-decay restraint, or under-table ring deal locking.
- **5-day slice & biggest risk:** Live silence detector (VAD) + brightness exhale ramp + Claude concession extractor + Notion row + Gmail/Telegram draft. Most likely to break: room noise false-triggering VAD, and whether simulator supports live mic input (unanswered in Q&A; needs check).
- **Rule, safety or ethics risk:** Recording another person without consent violates laws and hackathon privacy rules—must require explicit verbal consent or restrict to disclosed/training mode; raw audio never persisted.
- **Scores:** Wildness 9/10 | Real value 9/10

---

##### 3. Walk It Off — Gait-and-GPS Biometric Anti-Tilt Trading Lock
- **The "wait, what?" moment:** Presenter takes two rapid simulated losing trades on **Bybit Demo**. Lens flashes brightness 5: `TILT LOCK — STAND UP & WALK 15 STEPS`. Presenter taps the ring to re-enter—blocked (`AT DESK`). Presenter physically walks 15 paces across the stage; IMU head-bob cadence and GPS motion count `01..15` while lens brightness eases 5→2. At step 15, presenter speaks one invalidation rule, which logs to **Notion** and pings their **Telegram** accountability buddy, unlocking the Bybit order button.
- **Track & core app(s):** Track 03 (Exchanges & Stocks) + optional Track 01/04 — **Bybit Demo** (or **Binance Testnet**) monitors realized PnL streaks and locks/cancels resting demo orders via API; **Claude** validates the spoken post-mortem; **Notion**/**Telegram** logs the discipline check.
- **Who wants this & real value:** Crypto perps and day traders whose #1 loss source is revenge trading ("tilt") right after a stop-out. Phone lockouts fail in 2 seconds; forcing physical departure verified by body motion actually breaks tilt.
- **On the lens & in the hand:** Brightness-5 lock banner transitions into a brightness-2 stride/breath pacer (`STEPS 9/15 | 40m`), then 1-line spoken debrief prompt; temple tap records voice, ring tap confirms unlock.
- **Why it needs glasses:** Your head IMU verifies true walking gait (harder to fake than shaking a phone) and keeps the calming visual pacer in view while walking away from your screens.
- **Existing-app check:** Closest published: `G2 System Health` (Apple Health quests), `WalkingBible` (step-paced reading), `Walk Garden` (step game). Closest builds: `PerpWatch` (read-only Hyperliquid monitor). None fuses head-IMU gait + GPS displacement as a behavioral trading circuit-breaker.
- **5-day slice & biggest risk:** Realized-loss trigger on Bybit Demo + IMU head-bob step counter + GPS distance check (with short indoor stage threshold) + spoken Claude check + Telegram alert. Most likely to break: indoor GPS drift (fall back to IMU stride count for indoor demo; needs check).
- **Rule, safety or ethics risk:** Demo/testnet only; never block closing/reducing an open risk position—lock applies strictly to opening *new* risk.
- **Scores:** Wildness 8/10 | Real value 8/10

---

##### 4. Dead Man's Ring — Covert Ring-Hold Safety Switch & Room-Audio Escalation
- **The "wait, what?" moment:** Presenter arms the switch by holding the R1 ring behind their back—lens drops to near-invisible brightness 1. Presenter "drops" the ring ("someone grabs my bag"). Lens ramps brightness 1→5 over 8 seconds (`DISARM: NOD x2 + TEMPLE TAP`). Presenter freezes; at zero, the projected **Telegram** safety group instantly receives live GPS coordinates, speed, compass heading, and a rolling **Claude**-summarized 4-mic room-audio transcript. Presenter re-arms, releases, and silently disarms with a subtle double-nod + temple tap.
- **Track & core app(s):** Track 01 (Messaging & News, Best Telegram eligible) — **Telegram** (or **Slack** for field ops) receives real-time location pins, heading/speed telemetry, audio clips, and live **Claude** room-status updates in a dedicated emergency thread.
- **Who wants this & real value:** Solo night commuters, real-estate agents showing vacant homes, delivery riders, and in-person OTC/marketplace traders who cannot safely pull out a phone once threatened.
- **On the lens & in the hand:** Armed = single brightness-1 dot + heading; triggered = escalating brightness 1→5 countdown. Exploit **temple-vs-ring source split**: R1 ring holds the dead-man's grip; disarming requires IMU double-nod + temple tap so an attacker grabbing your hand cannot disarm it.
- **Why it needs glasses:** Invisible covert grip, hands-free head-nod disarm, eye-level 4-mic room capture, and zero glowing phone screen to escalate danger.
- **Existing-app check:** Closest published: `G2Secure Radio` and `Mission HUD` (manual SOS/visual radio for security teams), `Hardware Check` (sensor tester). Other glasses: `Safy` (fall detection). Closest builds: none. None uses R1 ring long-press-release as a dead-man's switch with IMU+temple disarm and Telegram room-audio streaming.
- **5-day slice & biggest risk:** Ring hold-release trigger + IMU jolt spike + double-nod-plus-temple disarm + Telegram Bot location/audio/Claude-transcript escalation. Most likely to break: R1 firmware max long-press duration before auto-release (needs check; fallback: silent 5-second tap heartbeat).
- **Rule, safety or ethics risk:** False alarms erode trust (require clear 8s countdown + explicit test mode); never market as a replacement for emergency services; only stream room audio after trigger.
- **Scores:** Wildness 8/10 | Real value 9/10

---

##### 5. Stage Pulse — Acoustic Crowd-Physics & Head-Sweep Live Talk Conductor
- **The "wait, what?" moment:** Presenter pitches on stage while deliberately rushing and staring only left. Judges see the projected HUD: top bar flares brightness 5 (`195 WPM`) and right edge ramps brightness 1→5 (`LOOK RIGHT 20s`). Presenter turns right—edge vanishes. Presenter cracks a joke; judges clap; the 4-mic energy spike flashes `APPLAUSE — HOLD 2s`. One R1 ring swipe jumps **Google Slides** ahead to the demo and drops a live poll into the judges' **Telegram** group.
- **Track & core app(s):** Track 04 (AI Assistants & Work) + Best Telegram — **Google Workspace** (live **Google Slides** pivot via lightweight browser companion bridge—needs check—and post-talk **Google Docs** reaction heatmap), **Claude** (suggests skip-to slide when murmur rises), and **Telegram**/**Discord** (1-swipe live audience poll).
- **Who wants this & real value:** Founders pitching VCs, keynote speakers, and teachers who lose rooms by rushing, neglecting half the audience, or talking over laughter—without being able to read a teleprompter mid-delivery.
- **On the lens & in the hand:** Zero sentences during speech—pure peripheral brightness edges for left/right IMU gaze neglect, top bar for mic WPM, center flash for applause/murmur spikes. Ring swipe triggers slide jump or Telegram poll.
- **Why it needs glasses:** Only glasses track head-yaw room coverage while keeping peripheral brightness cues floating directly over the live audience.
- **Existing-app check:** Closest published: `Powerslides`, `PitchBoost`, `SlideCue`, `Presentation Notes`, `Audience QA Cue`, `One Line`, `EyeCues` (talk-time nudge). Closest builds: none. None combines head-yaw audience balance + non-speech applause/murmur physics + live slide/poll pivots.
- **5-day slice & biggest risk:** IMU yaw-zone balance + mic WPM/applause detector + 5-level brightness edges + Google Slides companion bridge + Telegram poll + Google Docs summary. Most likely to break: distinguishing laughter/applause from speaker's own voice on a single mono PCM stream.
- **Rule, safety or ethics risk:** Low risk—measures acoustic energy/cadence rather than recording identifiable audience speech; disclose if transcribing Q&A.
- **Scores:** Wildness 7/10 | Real value 8/10

---

#### Single Pick
**Phantom Floor.** It is the purest showcase of unused G2 hardware (360° head-yaw monitors + 5-level brightness liquidity heat + ring-clutch head-pitch aiming + head-shake abort), lands in the emptiest track (Track 03: only 2 read-only builds), carries zero microphone-consent risk, directly leverages the builder's market-making background, and creates an electric 30-second live Demo Day moment.

**Strongest objection:** Head-pitch aiming could feel jittery or drift on real IMU hardware (or fail to impress if simulator IMU testing is clunky), and serious traders may prefer a phone or laptop over head-aimed limit orders.

---

#### Three Ideas Killed
1. **Roar-Triggered Polymarket Ring-Crank** (mic stadium roar + ring velocity bet sizing) — too crowded (4 Polymarket builds) and too close to banned file-8 #5 (`OddsEar`/`Earshot`).
2. **Spatial Room-Pin Inspections in Notion** (head-yaw + GPS defect anchors) — overlaps banned file-8 #8 (Notion field inspections) and published `EchoDrop`/`FieldLog`.
3. **Duress-Gesture TON Signer** (temple-vs-ring decoy transfer + SOS) — overlaps banned file-8 #6 (TON flows) and `Glass Wallet`, with dangerous UX risk around fake transfer screens.

---

# Appendix W7 The unskippable waiting windows (Gemini 4 Neon; as returned, only heading levels and file links adjusted; run `da54b116-d83c-4fd8-a5f7-607c5f8da5b8`)

##### 1. Files read

Read in full: `0_TASK.md`, `1_HACKATHON_BRIEF.md`, `2_ORGANIZER_QA.md`, `3_G2_PLATFORM_LIMITS.md`, `4_CATALOGUE_REPORT_AND_FINDINGS.md`, `5_HACKATHON_BUILDS_SO_FAR.md`, `6_ALL_980_PUBLISHED_APPS.tsv`, `7_OTHER_GLASSES_SUMMARY.md`, `8_IDEAS_ALREADY_PROPOSED.md`; checked `all-apps-short.jsonl`, `messaging-news.jsonl`, `crypto-defi.jsonl`, `exchanges-stocks.jsonl`, and `ai-assistants-work.jsonl`.

---

##### 2. Five ideas (highest Real value first, then wildest-that-still-works)

###### 1. BleedStop — Kill forgotten subscriptions and file refund emails while waiting for coffee
- **Window:** Launches straight onto your largest active money leak (auto-filtering to 1-tap items when GPS speed is 0); one cancellation/refund email or calendar renewal trap completes in 15s; `localStorage` and Gmail labels resume at the next leak.
- **The "wait, what?" moment:** Holding a coffee cup on stage, the lens shows `CloudStock $29.99/mo ($360/yr) · 4 renewals, 0 login mails in 90d`. One ring swipe selects `Cancel/Refund`, one tap sends a real Gmail cancellation email with the extracted invoice ID into a live billing inbox, and the header ticks up to `SAVED: $360/yr`.
- **Track & core apps:** Track 04 (`Gmail`, `Google Calendar`, `Claude`) + Best Telegram (`Telegram`). Gmail mines recurring receipts, price-hike notices, and expiring trials and sends real cancellation/dispute emails; Claude extracts invoice IDs and terms; Calendar sets 48h pre-renewal traps and Telegram Saved Messages receives deep cancel links for portal-only vendors.
- **Who wants this / real value:** Anyone hemorrhaging \$50–\$300/month on forgotten SaaS, trials, and silent price hikes who never sits down to audit receipts.
- **On the lens / in the hand:** 4-line card (vendor, annual cost, inactivity proof, `$ Saved/yr`); ring swipes `Keep 6m | Cancel/Refund Mail | Portal Trap`; tap commits, long-press speaks a custom reason.
- **Why glasses:** Hands hold a bag or coffee in line; pulling out a phone turns a queue into scrolling instead of tedious billing admin; private lens hides personal finances.
- **Existing-app check:** Closest published: `Credit Card Benefits` (manual card-perk tracker), `Firefly III` and `G2 Up Bank (AU)` (read-only finance), `Soveli Mail` and `LensMail` (general incoming mail), `Calendar G2` and `Agenda G2` (read-only Calendar). Hackathon builds: zero Gmail/Calendar builds. Difference: audits receipts for leaks and executes cancellations, disputes, and renewal traps.
- **Smallest 5-day slice / likely break:** Pre-seeded Gmail test inbox + Claude receipt/leak extractor + live `gmail.send`, Calendar event, and Telegram Saved Messages bot. Most likely break: noisy receipt heuristics flagging active tools (show inactivity proof + require confirm tap).
- **Risk:** Accidentally cancelling a shared/needed service; billing emails sent to Claude (mitigate with explicit confirm and PII redaction).
- **Scores:** Real value 9/10, Wildness 7/10.

###### 2. Owed — Collect unpaid invoices and chase ghosted threads in 20-second queues
- **Window:** Opens immediately onto the highest-value silent outbound thread (optional Calendar-gap sizing); one follow-up lands in-thread in 15s; `localStorage` persists cursor and 72h snoozes across Android suspend.
- **The "wait, what?" moment:** Lens displays `Invoice #1042 ($1,800) · Acme silent 9d`. Rolling the R1 ring dials pressure from `1: Warm bump` to `3: Closing file Friday`, visibly sharpening the 2-line draft across brightness levels; one tap drops the live follow-up directly into the original Gmail or Telegram thread on screen.
- **Track & core apps:** Track 04 (`Gmail`, `Claude`) + Track 01 / Best Telegram (`Telegram`). Scans *Sent* Gmail and outbound Telegram threads (via Bot/Business-connected chat or Beeper bridge; user-account MTProto scope needs check) for zero-reply loops, then posts real in-thread follow-ups drafted by Claude.
- **Who wants this / real value:** Freelancers, founders, sales reps, and anyone losing money or momentum because hunting through Sent folders to nudge ghosters feels miserable.
- **On the lens / in the hand:** Recipient, owed item/amount, days silent, 2-line draft; ring twists escalation `1–3`, hold temple to speak a custom deadline, tap sends, swipe snoozes.
- **Why glasses:** Opening phone mail/chat drags you into *incoming* noise; private lens keeps unpaid invoices hidden on a crowded train while holding a handrail.
- **Existing-app check:** Published: `Soveli Mail`, `LensMail`, `SlyOS`, `G2 Telegram Viewer`, `G2Telegram`, `Elegram`, `G2gram`, `VozGram`, `TeleGlance`, `Chesly: All Messages`. Hackathon builds: `Glance`, `TapBack`, `GlanceReply`, `Glance Desk`, `Heads Up`, `TG Glance`. Difference: all handle *incoming* messages waiting on you; none detects *outbound* debts/ghosting with a ring-dialed escalation slider.
- **Smallest 5-day slice / likely break:** Gmail Sent-thread detector + Telegram bridge/bot thread + 3-level Claude pressure dial + live in-thread send. Likely break: false positives when someone replied via another channel (require confirm tap).
- **Risk:** Sending an overly sharp level-3 note to a VIP (always default to level 1; require deliberate ring twist).
- **Scores:** Real value 9/10, Wildness 7/10.

###### 3. StrideShip — Walk-to-finish Google Docs and Gmail drafts via speed-aware Socratic slots
- **Window:** Starts on your top queued dreaded draft in 10s (GPS `3–6 km/h` prompts spoken answers; stopping to `0 km/h` at a red light flashes paragraph approval); each 20s slot writes one formatted section; `localStorage` + Drive/Notion revision resume at the next slot.
- **The "wait, what?" moment:** Walking on stage hands-free, presenter answers two 1-line lens prompts (`2/4: Hard boundary on Q3 scope?`), stops walking so the synthesized paragraph flashes (`Tap=Write to Doc`), taps—and a formatted client proposal section materializes live in Google Docs.
- **Track & core apps:** Track 04 (`Claude`, `Google Drive/Docs`, `Gmail`, `Notion`). Notion/Gmail Drafts queue unfinished writing; Claude runs a stateful slot-filling interview; Google Docs API (`batchUpdate`, Testing-mode scope needs check) and Gmail Drafts API write finished sections live.
- **Who wants this / real value:** Anyone procrastinating on thorny proposals, reviews, specs, or hard emails who walks 10–20 minutes daily with a pram, dog, or bag.
- **On the lens / in the hand:** Header `2/4 · WALK`, 1-line sharp question; hold temple/ring to answer aloud; at pause, tap commits paragraph, swipe re-asks.
- **Why glasses:** Hands are occupied walking; eyes stay up for traffic; GPS speed drop at crosswalks turns dead pauses into instant 1-tap edits.
- **Existing-app check:** Published: `Notes`, `Jot`, `Recall`, `Sensemaker`, `Memo Wall`, `Why Did You Look` (passive voice notes/reflections), `Docs Reader` (read-only Docs), `Notion Talk` and `Ultimate Brain (GTD)` (Q&A/GTD tasks), `Article Publisher` (WordPress posts), `WalkingBible` (pace-synced reading). Hackathon builds: 0 Docs/Notion builds. Difference: structured slot-filling interview writing finished deliverables directly into Docs/Drafts, gated by walking speed.
- **Smallest 5-day slice / likely break:** 4-slot state machine + STT/Claude writer + live Google Docs/Gmail Draft write + simulated GPS speed toggle. Likely break: simulator mic support (unanswered in Q&A; include recorded-clip fallback).
- **Risk:** Reading while walking near traffic (cap moving display to ≤1 short question; show prose only when stopped).
- **Scores:** Real value 9/10, Wildness 8/10.

###### 4. BlindBook — Unanchored Polymarket pricing and edge-gated paper limit orders in queues
- **Window:** Loads one wide-spread live market in 5s; 1 blind estimate + paper limit bid completes in 20s; `localStorage` keeps skipped markets, paper book, and Brier calibration log across interruptions.
- **The "wait, what?" moment:** A live Polymarket market appears with odds hidden; presenter (or a judge) spins the R1 ring to `68%` and clicks—the live order book snaps onto the lens (`MKT 51¢ · EDGE +17¢`), and one tap places a paper limit bid at `56¢`.
- **Track & core apps:** Track 02 (`Polymarket`) + optional Track 04 (`Claude`). Polymarket Gamma/CLOB APIs pull live spreads, books, and rules (paper limit engine runs on backend); Claude condenses resolution criteria plus one fresh fact.
- **Who wants this / real value:** Prediction-market traders and analysts fighting anchoring bias, building a calibrated Brier track record, and spotting mispriced spreads instead of scrolling.
- **On the lens / in the hand:** Question, cutoff date, 1-line fact, large `EST: 50%`; ring dials `1%` steps, click reveals book & edge, tap places edge-gated paper bid, swipe skips.
- **Why glasses:** Phone apps expose odds on every card, poisoning independent pricing; silent ring spinning works one-handed in any queue.
- **Existing-app check:** Published: `Poker Odds`, `Blackjack Coach`, `BTC Market Simulator`, `Flashcards`, `GlanceCards`, `Enigma`, `Word Swoop`. Hackathon builds: `PaperPoly`, `PolyGlance`, `GlanceFi G2`, `HeadsUp Pulse`, `GlanceMarkets`. Difference: every build displays odds first; none enforces blind fair-value pricing, edge-gated limit orders, and Brier scoring.
- **Smallest 5-day slice / likely break:** Live Polymarket CLOB pull + Claude rule condenser + blind ring dial + paper limit ledger + Brier tracker. Likely break: ambiguous market resolution rules (always show cutoff/key clause).
- **Risk:** Paper-only per rules; never recommend a side or give financial advice.
- **Scores:** Real value 8/10, Wildness 9/10.

###### 5. QueueEarn — Paid Telegram micro-verification bounties settled on TON in 20-second waits
- **Window:** Opens onto the next live micro-bounty in 5s; one 12s verification credits testnet TON immediately; `localStorage` and bot session resume cleanly when the lift or train arrives.
- **The "wait, what?" moment:** A judge posts a verification task into the live Telegram bounty group; holding a coffee cup, presenter completes two checks in 18s with only the R1 ring and claims a live TON testnet payout via TON Connect.
- **Track & core apps:** Track 02 (`Gram Wallet / TON` testnet) + Track 01 / Best Telegram (`Telegram`). Telegram bot/channel dispatches micro-bounties (Mini App localization QA, DAO milestone checks, phish labels) and tallies consensus; TON testnet via TON Connect / Gram Wallet settles payouts (exact Gram Wallet TON Connect deep-link needs check).
- **Who wants this / real value:** TON/Web3 community members earning micro-payouts in dead time, and DAO/Mini App teams needing fast human QA nobody opens a laptop for.
- **On the lens / in the hand:** 4-line task + reward (`+0.15 TON`); ring swipes `Pass | Flag | Fix`, tap submits, long-press speaks a 3-word fix; menu claims batched testnet payout.
- **Why glasses:** Hands hold a bag or handrail; private display hides paid moderation/QA; ring speed beats unlocking a phone for \$0.30 tasks.
- **Existing-app check:** Published: `Pay Meter` (passive salary timer), `Fone Protocol` (watch-only wallet), `G2Telegram`, `Elegram`, `G2gram`. Hackathon builds: `Kerbcue` (claims physical Telegram delivery jobs), `Glass Wallet` (BNB send/balance). Difference: `Kerbcue` dispatches couriers; QueueEarn finishes digital verification *inside* the wait and pays on TON.
- **Smallest 5-day slice / likely break:** Telegram bounty bot + 2-of-3 consensus queue + G2 ring deck + TON testnet faucet/TON Connect claim. Likely break: phone wallet-signing friction per payout (batch rewards to one end-of-session claim).
- **Risk:** Testnet only, non-custodial; real-money deployment would require anti-spam consensus staking.
- **Scores:** Real value 8/10, Wildness 9/10.

---

##### 3. Single pick and strongest objection

**Pick: BleedStop.** It wins on immediate, universal "I want that" value (saving real money in a 20-second coffee line), enters empty ground in Track 04 (0 Gmail/Calendar builds) while qualifying for Best Telegram, cannot be confused with inbox triage, and runs 100% silently via ring controls in the simulator.

**Strongest objection:** Major consumer subscriptions (streaming, Adobe, gyms) often reject email cancellation and force dark-pattern web portals, reducing one-tap execution to a Telegram portal link plus Calendar trap for those vendors.

---

##### 4. Three ideas killed

1. **CommuteDrill (queue-time Notion micro-lessons)** — Killed under Adjustment 2: `EigoStride`, `MetroMind`, `Micro Learning`, `Learnifications`, `NotePal`, and 19 flashcard apps saturate wait-time learning without changing the core mechanic.
2. **RevokeWalk (stale token-approval revoker on Trust Wallet/TON)** — Killed because wallet hygiene is a quarterly chore rather than a daily cutscene habit, and per-tx phone signing breaks hands-free flow.
3. **Unblock (Slack blocking-decision cards logged to Notion)** — Killed because it sits too close to banned message triage/summaries and overlaps `Slack Lens` and `SlyOS`.
