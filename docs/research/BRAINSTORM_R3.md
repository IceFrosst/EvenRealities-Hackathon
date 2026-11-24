# Brainstorm, round 3: habit, gaps and people outside the bubble

Date: 2026-11-25 (early hours). Three independent Gemini 4 Neon generators at high thinking. Each returned four final ideas and five or six strong ideas it was reluctant to cut.

- Task: [brainstorm-r3-task.md](brainstorm-r3-task.md). Both earlier rounds were banned ([BRAINSTORM.md](BRAINSTORM.md), [BRAINSTORM_WILD.md](BRAINSTORM_WILD.md)). Ideas had to be showable in the simulator (microphone yes, head motion no) and could not depend on secretly recording anyone.
- Model check: the Antigravity proxy log shows 212 requests today, all `gemini-4-neon-high`.
- The second generator reported using web search for three facts (Trust Wallet and WalletConnect on Sepolia, Discord Stage bot permissions, Interactive Brokers paper-account prerequisites). The other two had none. No API claim has been tested by the orchestrator.
- Afterwards every final idea was searched for in the full descriptions of all 980 published apps.

## The twelve final ideas

Scores are the generators' own: real value / novelty / feasibility in five days.

| Angle | Idea | What it does | Track and core apps | Found in 980 apps? | Self-score |
|---|---|---|---|---|---|
| Reason to buy | **Knock** (pick) | You put the phone away and set a mode. People who message you on Telegram or Slack are told you are heads-up and choose "leave it for later" or "urgent: knock". Only knocks reach the lens, where you answer by voice or offer a callback slot | 01 Telegram, Slack; optional 04 Calendar, Claude | No. No app has a do-not-disturb, urgent-only or sender-side gate | 10 / 9 / 8 |
| Reason to buy | PassIt | Say "send Maya the Kyoto list and the door code": it finds the real items in your Drive, Gmail or Notion, shows what it found and to whom, and sends them on Telegram or Slack with a tap | 04 Drive, Gmail, Notion, Claude + 01 Telegram, Slack | No. Apps retrieve from your documents or send dictated text; none finds an item and hands it to a person | 9 / 9 / 9 |
| Reason to buy | Detour | When you are interrupted, one tap saves a spoken note of where you were and sets your Slack status. During the detour you can park the new request in Notion or slide your own calendar blocks. Another tap brings your note back | 04 Calendar, Notion, Claude + 01 Slack | No | 9 / 8 / 9 |
| Reason to buy | PocketCap | Shows what is safe to spend today before you pay. Whisper what you bought; it logs to Google Sheets and, if you are over, offers where to take the difference from | 04 Google Sheets, Gmail, Claude | No. Firefly III and G2 Up Bank show balances; nothing logs spending or sets a daily amount | 8 / 8 / 9 |
| What was missed | **SignSight** (pick) | Before you confirm a transaction in Trust Wallet, the lens shows what it will really do (which tokens leave, to whom, whether the address is a lookalike of one you know) and lets you block it | 02 Trust Wallet; optional 01 Telegram | No. No app mentions WalletConnect, signing requests or transaction previews | 9 / 9 / 8 |
| What was missed | Unanchor | In a meeting, one tap opens a 15-second blind vote in Slack. The lens privately shows the spread and who disagrees most, so you can ask them first. Every forecast is stored in Notion and scored months later | 04 Notion, Claude + 01 Slack | No | 9 / 9 / 9 |
| What was missed | StageMaster | Host a live Discord Stage hands-free: the lens shows the current speaker's time and the top audience question; a tap brings the next speaker up, moves the last one down, or posts a poll | 01 Discord; optional 04 Notion, Claude | No. Audience QA Cue shows questions from its own web page; nothing controls a Discord Stage | 8 / 8 / 9 |
| What was missed | ShockHedge | When a Polymarket market jumps, shows the estimated effect on your Interactive Brokers paper portfolio and places a pre-sized paper hedge with a tap | 03 Interactive Brokers + 02 Polymarket | No | 8 / 9 / 6 |
| Outside the bubble | **DoseGuard** (pick) | For families and carers sharing care of one person: say what you are giving as you give it. If someone already logged that medicine, the lens warns you. Otherwise a tap records it in a shared Google Sheet and tells the family Telegram group | 04 Google Sheets, Claude + 01 Telegram | No. PillsG2 is a personal medication reminder; nothing shares a care log between people | 10 / 9 / 9 |
| Outside the bubble | StallSync | For a baker or market-stall owner with messy hands: it hears a walk-up order, a tap records the sale in Google Sheets and updates the stock post in the shop's Telegram channel, and pickup requests from Telegram arrive on the lens to accept | 01 Telegram + 04 Google Sheets, Claude | No. Tap Tally is an offline counter; CSV Voice Search only reads | 9 / 9 / 9 |
| Outside the bubble | WrenchSign | A plumber or mechanic finds extra work mid-job and says the price aloud. The lens shows the items from their price list; a tap sends the customer a Telegram message with an Approve button and adds the line to the invoice | 04 Google Sheets, Claude + 01 Telegram | No. Tap Tally counts items for a quote; nothing gets a customer's approval | 9 / 9 / 9 |
| Outside the bubble | PauseLine | An older person taps when a call or doorstep visit feels wrong. The lens names the pressure tactic, shows one sentence to say to end it, and a tap alerts a family member on Telegram | 04 Claude, Google Sheets + 01 Telegram | No. VérifVoix checks whether a caller is a cloned voice of a relative | 9 / 9 / 8 |

## Orchestrator's notes on the finals

- **Knock** is the only idea in three rounds that is about using the glasses all day instead of at one moment. It also turns the "one app in the foreground" limit into the point: Knock is the app you leave open. Its real problem is technical: a bot cannot sit in front of your personal Telegram chats. That needs Telegram's business-bot connection (a paid Telegram feature, per the generator; not checked) or signing in as the user, which has terms-of-service risk. Slack direct messages are easier.
- **DoseGuard** has the highest stakes and fits the builder's clinic voice work. It relies on the carer saying the medicine aloud, and a misheard drug name is a safety problem, so it would have to match only against that person's own medicine list and always show who logged the last dose. It must not present itself as a medical device.
- **SignSight** is the first idea built on Trust Wallet, which no app, build or earlier idea touches. It depends on a relay that sits between a website and the wallet, which is untested here, and a judge will ask why the wallet's own warning is not enough.
- **PauseLine** has a gap its generator did not address: the glasses cannot hear a phone call. They hear the room, so it works for a doorstep visit or a call on speaker, not a normal call held to the ear.
- **PassIt, Unanchor, StallSync and WrenchSign** are the most straightforward to build: each is speech in, one confirmation, one or two writes to apps with ordinary APIs.
- **ShockHedge** needs an Interactive Brokers paper account, which per the generator's web check requires an existing funded live account.
- **Unanchor** asks participants to vote openly through Slack buttons, so it avoids the hidden-vote problem that SilentPanel had in round 2.

## Strong contenders the generators dropped

| From | Idea | What it does | Track and core apps | Why it was dropped | What would rescue it |
|---|---|---|---|---|---|
| Reason to buy | WordKept | Tap right after you promise something aloud; a rolling 15-second buffer turns it into a ready-to-send message or calendar entry | 04 Calendar, Gmail, Notion + 01 Telegram | The buffer records other people, and it can look like a note-taker. Also found in the full-text check: EyeCues already "catches promises you make in passing and asks before saving them" | Only on calls where everyone has agreed, with the action executed, not stored |
| Reason to buy | HomePulse | A shared household board (chores, pickups, "out of milk") on the lens, mirrored as one pinned card in the family Telegram chat | 01 Telegram + 04 Notion or Sheets | Easy to mistake for one of the seven shopping-list apps | Demo live two-way handoffs, not lists |
| Reason to buy | TabRing | Whisper a shared purchase, dial the split, log it, and post a TON testnet settle button in the group | 02 TON + 01 Telegram + 04 Sheets | Happens a few times a day at most, not a habit | A running tab for flatmates that settles at a threshold |
| Reason to buy | Warmth | Whisper one personal detail after a conversation; it sets a check-in for the right morning with a message ready to send | 04 Notion, Calendar, Claude + 01 Telegram | A few uses a day, and can feel like keeping a file on friends | Limit it to care check-ins, no profiles |
| Reason to buy | PickThree | End "where shall we eat" threads: say the constraints, fire a three-option Telegram poll, watch the votes, lock the winner into the calendar | 01 Telegram + 04 Calendar, Claude | A few times a week | Daily team lunch or family dinner polls |
| Reason to buy | GearShift | One tap logs a task switch as a time block in Calendar and Sheets, adjustable backwards, with Slack status | 04 Calendar, Sheets + 01 Slack | Narrower than Detour, and close to the published ShiftClock | Draft the weekly client invoice from the log |
| What was missed | FaultLine | Runs three models through OpenRouter on a claim and stays blank unless they disagree | 04 OpenRouter, Notion + 01 Slack | Could be read as another fact checker | Restrict it to writing an investment memo |
| What was missed | Precedent | Notices when a meeting contradicts a decision recorded in Notion months ago; a tap replaces the old record and posts the change | 04 Notion, Claude + 01 Slack | Needs to listen to meetings and a year of history to be convincing | A push-to-check mode over a prepared decision log |
| What was missed | FloorDirector | An event producer shifts every later item in a live Google Sheets schedule by five minutes and messages the crew on Slack | 04 Google Sheets + 01 Slack | Few buyers, hard to make exciting alone on a simulator | Run it on the real Demo Day schedule |
| What was missed | DayGuard | A whole-day risk limit on an Interactive Brokers paper account, with an end-of-day options check | 03 Interactive Brokers + 04 Claude | Narrow audience and the same account requirement as ShockHedge | Limit it to the last hour before weekly expiry |
| What was missed | LeakLock | Shows Google Drive files shared with "anyone with the link" one at a time; a tap revokes | 04 Google Drive, Claude + 01 Slack | Like BleedStop from round 2, and no better on glasses than a laptop | Trigger it the moment someone shares an exposed link in Slack |
| What was missed | DayCommit | Prices each incoming Slack request against the focus hours you have left today: commit, swap or defer | 01 Slack + 04 Calendar, Claude | Looks like round 1's calendar idea and like triage | Make the swap the only screen |
| Outside the bubble | WingCall | Silent cue calling for backstage crews: dim lens in the dark, ready and go by ring, over Discord or Slack | 01 Discord or Slack + 04 Sheets | Small audience, hard to convey in a daytime video | A live two-person skit at Demo Day |
| Outside the bubble | GloveBench | Runs a lab protocol from Notion with gloved hands, logs spoken deviations, books shared equipment on Slack | 04 Notion, Claude + 01 Slack | The published LabPal already runs lab protocols | Centre it on reagent safety warnings |
| Outside the bubble | FairSub | A volunteer coach tracks equal playing time and sends score or pickup notices to the parents' Telegram group | 04 Google Sheets + 01 Telegram | Used two hours a week; near Match Timer | Add an injury checklist that notifies parents |
| Outside the bubble | ChalkCue | Shows a teacher private reminders about each pupil's needs and records oral marks by ring | 04 Google Sheets, Gmail | Microphones around children are a problem | Ring only, no microphone, or switch to driving instructors |
| Outside the bubble | AnchorRoom | For people who work alongside others in Discord to stay on task: one small step on the lens, progress shared with the group | 01 Discord + 04 Notion, Claude | The demo is reading a line and tapping done | A spoken "I'm stuck" that brings back a two-minute first step |
| Outside the bubble | PitchPot | A sports club or savings circle ticks off dues and sends TON testnet payment links in Telegram | 02 TON + 01 Telegram + 04 Sheets | A phone does this just as well | Tie it to hands-full bulk-buy sorting |

## Strong ideas from rounds 1 and 2 that the earlier chat summaries did not describe

They are all in the two earlier files. This lists them in one place with the reason each was left out of the summaries.

**Left out because the core cannot be shown without glasses** (head motion or ring-versus-temple input):
- **Phantom Floor** (round 2): turn your head to look at different order books, aim at a price with head pitch, release the ring to place a testnet order.
- **HeadsUp Bond** (round 2): stake testnet TON in a group; looking down at your phone or saying a banned word costs you.
- **FleshOracle** (round 2): a trading agent asks the wearer for a fact only someone in the room can see; a nod answers.
- **DecoyGlass** (round 2): under coercion the phone shows a fake "sent" screen while the lens shows the funds locked and helpers alerted.
- **Dead Man's Ring** (round 2): hold the ring as a safety switch; letting go sends location and room audio to a Telegram group.
- **Walk It Off and WalkAway Buy** (round 2): a trading account that unlocks after you walk away, and an impulse purchase turned into an investment when you leave the shop.
- **Stage Pulse** (round 2): shows a speaker which side of the room they are ignoring.

**Left out because they work by hiding something from, or recording, the person in front of you:**
- **Backchannel** (round 2): while you negotiate face to face, an agent bargains with other sellers on Telegram and shows you the best live counter-offer. It was its generator's top pick and scored 10 for wildness. It also depends on other sellers replying within seconds.
- **SilentPanel** (round 2): partners on an investment or hiring panel whisper prompts to the lens and vote in secret during the meeting.
- **Bailout** (round 2): a hidden ring press asks a colleague on Telegram to come and rescue you from a conversation.
- **SlipWord** (round 2): a party game in which you get your target to say a secret word.
- **Carry Call** (round 2): hears a discounted token offer at dinner, compares it with live funding costs, and shows the fair counter.
- **QuietCommit** (round 1): listens to live conversation for commitments and reschedules silently.

**Left out as a weaker or riskier variant of an idea that was described:**
- **TiltBrake** (round 2): the voice-and-posture version of Devil's Desk.
- **SilentBid and BlinkBid** (round 2): bid in a live auction with a hidden ring press. Proposed twice independently. No auction app exists in the catalogue.
- **PitchToll** (round 2): a cold pitcher stakes testnet TON for thirty seconds of your attention; a tap refunds a good pitch.
- **Crowd Cannon** (round 2): turn a panelist's claim into a live Telegram poll and pay a bounty for the best reply. Audience QA Cue covers part of it.
- **Hotseat** (round 2): the crowd sends taboo words and phrases the speaker must land; the microphone scores them.
- **Grimoire** (round 2): a game master runs a tabletop game from the lens and sends secret Discord messages by ring.
- **MoralShadow** (round 2): a second model watches your public community agent and flags when it oversteps; you correct it by voice.
- **Slot Reply** (round 1): a scheduling email becomes three real free slots to pick from.
- **Walk-out Verdict** (round 1): say your verdict after a meeting; it updates the deal in Notion and drafts the email.
- **Walkthrough** (round 1): step through inspection rows in a Notion database with gloved hands, speaking defects. This is the nearest idea to the builder's earlier FieldSight project. Workflow and FieldLog already do hands-free inspections without Notion.
- **RedlineRing** (round 1): in a contract call, jumps to the clause being discussed and flags when what was said differs from the document.

**Left out because of an unverified dependency:**
- **CoSign TON, Handshake TON, Settle Up** (round 1): co-sign a multisig payout, escrow a spoken deal, or settle a request made in a Telegram chat. The organizers have not said which product "Gram Wallet" is, and each needs a contract on TON testnet.
- **PagerBridge and First Five** (round 1): the first minutes of a production incident in Slack. The app cannot alert while closed, so it depends on a phone notification to start.
- **Call Desk** (round 1): an earnings call heard against Interactive Brokers paper positions. Same account requirement as ShockHedge.

---

# Appendix R3-1 The reason to buy the glasses (Gemini 4 Neon; as returned, only heading levels and file links adjusted; run `abc900f5-415e-4c8f-a913-3c56446a3324`)

##### 1. Files read
Read `/tmp/er/r3/0_TASK.md`, `/tmp/er/r3/1_HACKATHON_BRIEF.md`, `/tmp/er/r3/2_ORGANIZER_QA.md`, `/tmp/er/r3/3_G2_PLATFORM_LIMITS.md`, `/tmp/er/r3/4_CATALOGUE_REPORT_AND_FINDINGS.md`, `/tmp/er/r3/5_HACKATHON_BUILDS_SO_FAR.md`, `/tmp/er/r3/6_ALL_980_PUBLISHED_APPS.tsv`, `/tmp/er/r3/7_OTHER_GLASSES_SUMMARY.md`, `/tmp/er/r3/8_ALL_EARLIER_IDEAS.md`, and `/tmp/er/r3/packs/{ai-assistants-work,messaging-news,crypto-defi,exchanges-stocks,proven-on-other-glasses-no-camera-needed,all-apps-short}.jsonl`.

---

##### 2. Four final ideas

###### 1. **Knock** — Put your phone in your bag without fear: senders on Telegram or Slack see you are heads-up and choose either "Wait until later" (lens stays dark) or "Urgent: Knock," which reaches your lens for a one-gesture reply or callback slot.
- **The moment on stage:** Wearer enters `Dinner · until 20:00`; the simulator lens goes peacefully dark except a dim corner dot. Live from a phone, a coworker pings Slack ("Thoughts on Q4 deck?"). Knock's bot replies with two buttons: `[Leave for 20:00]` or `[Urgent: Knock]`. Coworker taps `[Leave for 20:00]`—the lens never flashes. Next, a partner texts Telegram ("Locked out—spare key?") and taps `[Urgent: Knock]`. One bright card appears on the lens. Wearer whispers "Under the blue pot," scrolls the ring to `Send & stay in mode`, taps, and the reply lands in Telegram live.
- **Track and core app(s):** Track 01 (**Telegram, Slack**) + optional Track 04 (**Google Calendar, Claude**); eligible for Best Telegram. Telegram (Business Bot or bot-relay/MTProto) and Slack handle the sender-side gate, live status, and replies; Google Calendar books callback holds; Claude cleans short whispered replies.
- **Who wants this and the real value:** Any ordinary person who checks their phone 50 times a day out of anxiety and gets pulled into doomscrolling. Used 15–25 times a day across meals, walks, commutes, family time, and deep work.
- **On the lens and in the hand:** Idle lens stays dark (dim mode + end time in one corner) so nothing blocks your eyes. Turn ring to switch mode (`Focus`, `Dinner`, `Walk`, `Open`). On a Knock: sender + 1-line reason; scroll ring between `Voice reply`, `Hold 15m`, `Book 10m tomorrow` (writes Calendar + posts invite), or `Dismiss`, then tap.
- **Why glasses:** Turns G2's private display and single-foreground-app model into a real-world presence shield: zero phone unlock, zero temptation, dark lens by default, and only human-verified urgencies break through.
- **Existing-app check:** Closest published apps: `SlyOS` (drafts replies for people waiting on you), `Slack Lens` (triages Slack unreads), `G2Telegram` / `G2gram` / `Chesly: All Messages` (full chat inboxes). Closest builds: `TapBack`, `GlanceReply`, `Glance`. Difference: none puts a two-sided sender-consent "Knock" gate in front of your attention so your lens stays blank by default. Closest in file 8: `PitchToll` (cold pitchers stake TON for 30s of attention) and `HeadsUp Bond` (slashed TON if you look down). Changed fundamentally from crypto spam-bidding / posture punishment to a free, everyday human protocol for family and coworkers.
- **Smallest slice in five days:** Mode switcher + Slack DM/status gate + Telegram Business Bot (or Telegram Bot relay/MTProto bridge—`needs check` on Business Bot inline-button limits for personal DMs) + Whisper STT + Claude cleanup + Google Calendar 1-tap callback hold. Most likely to break: Telegram personal-DM interception without Premium Business Bot (fallback: VIP group / dedicated Knock bot or MTProto user client, plus Android WebView WebSocket reconnect per platform docs).
- **Risk:** Social friction if senders dislike auto-replies—mitigated by warm customizable copy and a VIP bypass list. No third-party room recording; mic opens only on wearer press-to-reply.
- **Scores:** Real value 10/10 | Novelty 9/10 | Feasibility (5 days) 8/10.

###### 2. **PassIt** — Whenever you say "I'll send you that" in real life, whisper what and who—the glasses pull the real file, booking code, link, or note from Google Workspace or Notion and hand it straight to their Telegram or Slack with one tap.
- **The moment on stage:** A colleague asks, "Can you send me the Kyoto ramen list and the Airbnb door code?" Eyes up, hands empty, the wearer holds to speak: "Send Maya the Kyoto list and Airbnb code." Two seconds later the lens lists two resolved previews from real Notion and Gmail: `1. Menya Inoichi + 2 spots (Notion) → Maya [TG]` and `2. Airbnb PIN 4829 (Gmail) → Maya [TG]`. Wearer scrolls to inspect, taps twice, and both structured cards land on Maya's live Telegram screen while conversation never stops.
- **Track and core app(s):** Track 04 (**Google Workspace [Drive, Gmail], Notion, Claude**) + Track 01 (**Telegram, Slack**); eligible for Best Telegram. Drive/Gmail/Notion supply real personal records; Claude resolves the intent and formats a clean shareable card; Telegram/Slack/Gmail dispatch it.
- **Who wants this and the real value:** Anyone who says "I'll send you that" 8–15 times a day—friends sharing spots, partners sharing door codes or flight confirmations, coworkers sharing decks—and either kills the moment pulling out a phone or forgets later.
- **On the lens and in the hand:** Hold to whisper (`"Send Alex the Q3 deck"`). Lens displays top 3 matching artifacts with recipient and channel (`To: Alex [Slack] · Q3_Deck.pdf · view link`). Scroll ring to switch match, recipient, or share scope (`snippet` vs `Drive link`), tap to send, double-tap to cancel.
- **Why glasses:** Keeps unbroken eye contact while turning a spoken social reflex into an instant digital transfer—and creates a viral "how did you just send me that without touching your phone?" moment for the recipient.
- **Existing-app check:** Closest published apps: `VOX Asssitant` (dictates new SMS/email prose), `Soveli Mail` (Gmail inbox/reply), `VozGram` (voice Telegram messages), `Notion Talk` / `EyeCues` / `AI Second Brain` (read-only retrieval from notes/docs). Closest builds: `GlanceReply`, `TG Glance — Telegram on Even Realities G2`. Difference: none bridges *searching your own Drive/Gmail/Notion* directly into *sending the resolved artifact to another person*. Closest in file 8: Round 1 #4 (`Google Docs comment sign-off`). Changed completely from document review to cross-app live handoff.
- **Smallest slice in five days:** External pairing page for Google OAuth (Drive + Gmail read-only), Notion API, Telegram Bot/MTProto or Slack DM send, Whisper + Claude resolver, 3-item preview card on G2. Most likely to break: ambiguous file/contact matching ("which Alex / which deck?") and Google Drive permission-toggle scopes (`needs check` on Drive sharing API vs sending existing link/excerpt).
- **Risk:** Sending a private email or wrong Drive file to the wrong person—mitigated by mandatory on-lens preview showing exact recipient, channel, and text/filename before tap-to-send. Wearer-triggered mic only; zero ambient recording.
- **Scores:** Real value 9/10 | Novelty 9/10 | Feasibility (5 days) 9/10.

###### 3. **Detour** — Every time you are interrupted mid-task, tap the ring to freeze your exact mental breadcrumb, set your Slack status, park the new request to Notion or slide your solo Google Calendar blocks, then tap again to snap straight back to where you left off.
- **The moment on stage:** Simulator shows a calm workday corner anchor: `Q3 Pricing · 34m`. Someone interrupts: "Quick bug on staging—can you check?" Wearer taps once, mutters "finish row 4 formula," and Slack status flips live to `In detour · back soon` while the lens counts `Detour 01:15`. Halfway through, wearer scrolls ring to `Park to Notion`, whispers "Check staging logs — Sam" (row appears in Notion), then scrolls to `Slide day +15m` (solo afternoon Google Calendar block shifts live). Tap `Snap Back`—Slack restores and the lens flashes `BACK TO: finish row 4 formula`.
- **Track and core app(s):** Track 04 (**Google Calendar, Notion, Claude**) + Track 01 (**Slack**). Google Calendar supplies the active block and accepts safe solo-block reflows; Slack updates live presence; Notion captures parked interruptions; Claude structures whispered breadcrumbs and tasks.
- **Who wants this and the real value:** Knowledge workers, remote employees, freelancers, and students interrupted 10–20 times a day who lose 15–20 minutes rebuilding context each time.
- **On the lens and in the hand:** Dim single-line anchor during work (`Task · 34m`). Tap starts a detour + optional 3-second breadcrumb whisper. During detour, scroll ring between `Snap Back`, `Park to Notion`, `Slide solo blocks +15m`, or `Convert detour to active task`; tap executes immediately.
- **Why glasses:** Reaching for a phone during a desk interruption breaks focus further and looks rude; a 1-tap ring freeze preserves working memory silently and keeps your return cue floating in peripheral sight until you are back in flow.
- **Existing-app check:** Closest published apps: `InFocusGlance` (read-only iCal countdown), `One Line` (static prompts + offline timer), `NEXCORE Focus` / `Sapling` (Pomodoro timers), `Tasks for Sunsama` (task checklist), `ShiftClock` (offline shift timer). Closest builds: none touch Calendar, Notion, or Slack. Closest in file 8: Round 1 #1 (`Running late / SlotShift`). Changed fundamentally from rescheduling external meetings when late to an all-day 10–20x solo interruption-recovery and working-memory loop (multi-attendee meetings are never auto-moved).
- **Smallest slice in five days:** Google Calendar OAuth (external login page) to read today's blocks and shift single-attendee blocks, Slack `users.profile.set` status sync, Notion Inbox row writer, Whisper + Claude task formatter. Most likely to break: Calendar reflow edge cases around overlapping/all-day events—constrain v1 to moving only tagged/solo blocks into open gaps.
- **Risk:** Accidentally moving a shared meeting—hard-blocked by refusing to move any event with other attendees. Wearer-only push-to-speak; no room recording.
- **Scores:** Real value 9/10 | Novelty 8/10 | Feasibility (5 days) 9/10.

###### 4. **PocketCap** — Before you tap your card anywhere, glance privately at what is safe to spend *today*—then whisper what you bought and dial the ring to log it to Google Sheets or rebalance the overage from another day.
- **The moment on stage:** Wearer walks up to a café counter; lens privately shows `$24 left today`. Wearer whispers "ramen 29," and the lens updates: `Over $5 today · Rebalance?`. Wearer scrolls the ring across three real options (`Trim Fri $35→$30`, `Move from Fun`, `Split w/ Maya on TG`), taps `Trim Fri`, and the live Google Sheet updates both the expense row and Friday's cap while the lens resets cleanly to `$0 left today`.
- **Track and core app(s):** Track 04 (**Google Workspace [Sheets, Gmail], Claude**) + optional Track 01 (**Telegram**). Google Sheets holds the live budget and expense ledger; Gmail reads recent order/card receipt alerts to auto-deduct online spend; Claude parses spoken items/amounts; Telegram optionally posts a shared split.
- **Who wants this and the real value:** Ordinary people trying to stop overspending on coffees, lunches, deliveries, and errands 6–12 times a day—who abandon phone budgeting apps within a week because logging at checkout is tedious.
- **On the lens and in the hand:** Home screen shows one big number (`$24 left today`) plus a thin daily bar. Hold to speak `"coffee 5.50"` or `"groceries 48 house"`; scroll ring to pick category or overage rebalance (`Borrow from Fri` / `Fun bucket` / `Split TG`); tap commits to Google Sheets.
- **Why glasses:** Checking your real daily limit right before tapping your card requires a private display (nobody wants their budget visible on a phone screen in line), and logging `$5.50` while holding a coffee cup only becomes a daily habit when it takes a 2-second whisper and a ring tap.
- **Existing-app check:** Closest published apps: `Firefly III` and `G2 Up Bank (AU)` (read-only balance viewers), `Tip & Split` (offline restaurant tip calculator), `Calorie Tracker` (voice meal logging). Closest builds: none touch personal budgets or Sheets. Closest in file 8: Round 2 `WalkAway Buy` (gait-triggered crypto buy when skipping an impulse purchase) and `BleedStop` (canceling forgotten subscriptions). Changed completely from investment gimmicks or one-off subscription cleanup to a daily safe-to-spend steering and rebalancing habit.
- **Smallest slice in five days:** Google Sheets API ledger + daily-cap formula, Gmail query for 2–3 real receipt formats (e.g. Uber/Amazon/card alert—`needs check` on personal bank alert availability), Whisper + Claude expense parser, ring rebalance dial + optional Telegram split message. Most likely to break: messy merchant email parsing; keep Gmail sync optional/additive so voice logging works 100% standalone.
- **Risk:** Financial safety—purely personal budgeting/tracking with no money movement, no custody, and no financial advice. Wearer-only voice capture.
- **Scores:** Real value 8/10 | Novelty 8/10 | Feasibility (5 days) 9/10.

---

##### 3. Strong contenders I dropped

1. **WordKept** — Tap the ring right after making a spoken promise in conversation ("I'll send the plumber's number tonight"); a rolling 15-second buffer extracts your commitment and queues a 1-tap Gmail/Telegram/Calendar action.
   - **Track and core app(s):** Track 04 (Google Calendar, Gmail, Notion, Claude) + Track 01 (Telegram).
   - **Why it was strong:** Captures 10–15 broken daily micro-promises without awkward phone-pulling or speaking a wake word in front of friends.
   - **Why I dropped it / rescue:** A rolling mic buffer inevitably captures other speakers, raising consent friction, and risks being dismissed as a smart note-taker (`Sensemaker`, `Recall`). Rescued by limiting rolling capture to consented calls with visible disclosure and proving immediate auto-execution rather than note storage.

2. **HomePulse** — Shared live household state board (chores, pickups, "out of milk," partner ETAs) on your lens, synced to a single pinned interactive card in your family's Telegram chat so a non-G2 partner participates normally.
   - **Track and core app(s):** Track 01 (Telegram) + Track 04 (Notion or Google Sheets).
   - **Why it was strong:** Couples, parents, and roommates coordinate 10–20 tiny logistics daily while hands are full, without scrolling noisy chat threads.
   - **Why I dropped it / rescue:** Too easy for judges to lump with the 7 published shopping/checklist apps (`ShoppingTick`, `Fushopping List`, `PasteList`). Rescued by anchoring the demo on real-time two-way handoffs (pickup claims, live "leaving store in 5m" check) instead of lists.

3. **TabRing** — Whisper a shared buy at the counter ("38 tacos with Alex and Sam"), dial the split on the ring, log to a shared Google Sheet, and post a 1-tap Gram Wallet / TON testnet settle button in your Telegram group.
   - **Track and core app(s):** Track 02 (Gram Wallet / TON testnet) + Track 01 (Telegram) + Track 04 (Google Sheets).
   - **Why it was strong:** Touches the empty Gram Wallet/TON lane plus Telegram, delights TVM Ventures judges, and beats offline `Tip & Split` with real settlement.
   - **Why I dropped it / rescue:** Solo daily wearers only split bills 1–3 times a day, making it a group-trip/weekend habit rather than a 10–20x daily anchor. Rescued if scoped as an automatic roommate/couple running tab with threshold TON settlement.

4. **Warmth** — Whisper one personal detail after a chat ("Sam's mom has surgery Tuesday"); it updates Notion, sets a Google Calendar nudge, and queues a 1-tap Telegram check-in on the right morning.
   - **Track and core app(s):** Track 04 (Notion, Google Calendar, Claude) + Track 01 (Telegram).
   - **Why it was strong:** Deeply human everyday value—turns offline `Perfect Partner` into an active follow-through loop across all friends and family.
   - **Why I dropped it / rescue:** Used 2–5 times a day rather than 10–20x, and risks feeling slightly cold ("personal CRM") in a 30-second pitch. Rescued by framing it strictly around 24-hour/7-day care check-ins with zero profiles or scoring.

5. **PickThree** — End 40-message "where to eat / when to meet" loops: whisper constraints, fire a 3-option Telegram poll from your lens, watch live vote bars privately, and lock the winner into a Google Calendar invite.
   - **Track and core app(s):** Track 01 (Telegram) + Track 04 (Google Calendar, Claude).
   - **Why it was strong:** Electric multiplayer demo with real Telegram voting and Calendar write-back; everyone immediately recognizes the pain.
   - **Why I dropped it / rescue:** Happens a few times a week, not 10–20 times a day—great feature, not a reason to buy the hardware. Rescued if paired with recurring daily office lunch / family dinner / team unblock micro-polls.

6. **GearShift** — One-tap context-switch logger that writes retroactive-adjustable time blocks (`-5m/-10m` ring dial) straight into Google Calendar and Sheets while updating Slack status.
   - **Track and core app(s):** Track 04 (Google Calendar, Google Sheets) + Track 01 (Slack).
   - **Why it was strong:** Freelancers, lawyers, and agencies switch tasks 10–15 times a day and hate reconstructing Friday timesheets.
   - **Why I dropped it / rescue:** Narrower than ordinary consumers, close to `ShiftClock`, and **Detour** owns the same context-switch moment with broader emotional appeal. Rescued by auto-drafting weekly client invoice emails in Gmail from the logged sheet.

---

##### 4. Your single pick and the strongest objection

**Single pick: Knock.** It is the only idea that directly sells the *hardware itself*: putting your phone away all day without the nagging anxiety that you missed something urgent. It turns G2's "one foreground app" constraint into a virtue (open Knock, keep the lens dark, live heads-up), plays cleanly for both the Grand Prize and the $1,000 Best Telegram prize, and creates organic viral exposure every time a friend sees *"Alex is heads-up—tap to knock."*

**Strongest objection:** Two-sided friction—close contacts may find an auto-responder annoying if it triggers too often, and intercepting *personal* Telegram DMs (as opposed to a Slack DM or a dedicated Telegram bot/group) requires either Telegram Premium's Business Bot (`needs check` on inline callback limits) or an MTProto user client, which adds setup and ToS risk. If that Telegram DM bridge proves fragile in day 1 testing, **PassIt** is the clean zero-friction fallback.

---

# Appendix R3-2 What 65 ideas missed (Gemini 4 Neon; as returned, only heading levels and file links adjusted; run `036e7b56-d496-4f2a-93ad-62349f393145`)

#### 1. Files read

Read in full: `0_TASK.md`, `1_HACKATHON_BRIEF.md`, `2_ORGANIZER_QA.md`, `3_G2_PLATFORM_LIMITS.md`, `4_CATALOGUE_REPORT_AND_FINDINGS.md`, `5_HACKATHON_BUILDS_SO_FAR.md`, `7_OTHER_GLASSES_SUMMARY.md`, `8_ALL_EARLIER_IDEAS.md`, `crypto-defi.jsonl`, `exchanges-stocks.jsonl`, `ai-assistants-work.jsonl`; checked via search/slices: `6_ALL_980_PUBLISHED_APPS.tsv`, `all-apps-short.jsonl`, `messaging-news.jsonl`, `proven-on-other-glasses-no-camera-needed.jsonl`. *(Web search was used to verify three API facts: Trust Wallet WalletConnect v2 Sepolia support, Discord Stage `voice-states` bot permissions, and Interactive Brokers paper API account prerequisites.)*

**What 65 earlier ideas missed:** Nearly all earlier ideas were adversarial or reactive in 1-to-30-minute bursts, leaving **Trust Wallet (0/65)**, **Interactive Brokers (1/65)**, **OpenRouter (1/65)**, **Discord/Slack/Notion/Drive** underused, and ignoring **sub-10-second execution firewalls**, **whole-day budgets**, **whole-year compounding calibration**, **non-adversarial live production**, and **cross-venue fusions**.

---

#### 2. Four final ideas

##### 1. SignSight — An out-of-band signing X-ray and firewall for Trust Wallet
- **Pitch:** Before your thumb confirms a dApp signature on your phone, your glasses simulate the real asset diff and block blind-signing drainers or poisoned addresses in one tap.
- **The moment on stage:** On a laptop, the presenter clicks "Claim Airdrop" on a lookalike Sepolia dApp. Before Trust Wallet even prompts, the G2 lens flashes: `DANGER: PERMIT2 DRAIN | -10,000 tUSDC -> 0x9e..a1 (NEW, 0 prior tx)`. One temple tap sends `BLOCK` — killing the WalletConnect session on the dApp and firing a decoded scam alert to a Telegram security channel. Next, a clean swap triggers `SAFE: -100 tUSDC -> +0.04 tETH`; one tap forwards it straight to Trust Wallet to sign.
- **Track and core app(s):** Track 02 (**Trust Wallet**) + optional Track 01 (**Telegram**, Best Telegram eligible). A WalletConnect v2 firewall proxy sits between dApps and Trust Wallet (Sepolia testnet), forwarding approved requests to Trust Wallet and dropping blocked ones; Telegram broadcasts confirmed drainer signatures to a user's team/group.
- **Who wants this and the real value:** Active crypto users, founders, and treasury signers who sign mobile transactions at conferences or on the move — preventing catastrophic blind-signing and address-poisoning losses in the 8 seconds before confirmation.
- **On the lens and in the hand:** 4-line card: Verdict (`SAFE / WARN / DANGER`), net token delta (`-10,000 tUSDC`), recipient trust check against your past 12 months of history (`POISON LOOKALIKE` / `NEW` / `KNOWN`), and two actions. Swipe switches `BLOCK` / `PASS TO WALLET` / `BLOCK + ALERT TG`; single tap executes.
- **Why glasses:** A compromised browser or spoofed UI shares your phone screen. G2 acts as a **physically separate, private hardware-wallet screen on your face** — eyes stay on the phone while the true decoded diff floats privately out of shoulder-surfers' view.
- **Existing-app check:** Closest published app: `Fone Protocol` (watch-only Fone balances). Closest builds: `Glass Wallet` (BNB balance/send), `OpticSentry OS` (flags phishing links in Telegram channels, no wallet/signing). Closest in file 8: `DecoyGlass` (coercion fake receipt) and `TON flows` (multisig co-sign). **Change:** Replaces duress theater with a real-time WalletConnect transaction simulator and address-poisoning firewall for Trust Wallet.
- **Smallest slice in five days:** Node/TS WalletConnect v2 proxy (`@walletconnect/web3wallet` + `sign-client`) paired to Trust Wallet on Sepolia (`eip155:11155111`), decoding `approve`/`permit`/`transfer` + running RPC `eth_call` simulation and 12-month history lookalike check, wired to G2 simulator + Telegram Bot alert. **Most likely to break:** WalletConnect relay drops when Trust Wallet backgrounds on mobile, or flaky public Sepolia RPCs (use Alchemy/Infura).
- **Risk:** Testnet only (Sepolia); zero private keys or custody (Trust Wallet always signs). No recording of others. Never claim 100% scam detection — label verdicts as risk signals.
- **Scores:** Real value 9/10 | Novelty 9/10 | Feasibility in 5 days 8/10.

---

##### 2. Unanchor — Anti-groupthink blind-vote facilitator with a year-long calibration ledger
- **Pitch:** Stop the loudest voice from anchoring live meetings: trigger a 15-second blind Slack vote, dial your own estimate silently on the ring, see the quietest dissenter privately on your lens, and track who calls shots accurately over a year in Notion.
- **The moment on stage:** Presenter asks the room/judges: *"Will this app hit 1,000 users in 6 months?"* One ring tap fires an interactive blind poll into a live Slack channel; presenter silently dials `65%` on the ring while eyes stay on the room. Votes lock; only the G2 lens shows `MEAN 58% | OUTLIERS: Judge B 15%, Judge A 90%`. Presenter turns straight to Judge B — *"What risk are you seeing?"* — before anyone sees the tally, then taps once to reveal results in Slack and append every dated forecast to a Notion Calibration Ledger.
- **Track and core app(s):** Track 04 (**Notion**, **Claude**) + Track 01 (**Slack**). Slack runs the 15-second blind interactive poll and receives the reveal summary; Notion stores every forecast, final decision, and 12-month Brier/accuracy score per participant; Claude structures spoken decision framing and resolves wording.
- **Who wants this and the real value:** Investment committees (VCs!), hiring panels, and product/engineering leads who lose millions to HIPPO anchoring and never measure whose judgment actually holds up 6–12 months later.
- **On the lens and in the hand:** Idle shows current decision prompt. Voting phase: swipe ring to dial `0–100%` (or `Strong No`–`Strong Yes`), tap to lock. Reveal phase: private 3-line card (`AVG`, `SPREAD`, `ASK FIRST: [Name + Score]`). Single tap publishes to Slack + writes the Notion row; long-press mic dictates the next question.
- **Why glasses:** Putting the spread on a shared screen ruins the psychology; checking a phone breaks eye contact. Private lens + silent ring lets the facilitator lock an unanchored view and draw out the lone dissenter naturally mid-conversation.
- **Existing-app check:** Closest published apps: `Slack Lens` (unread sorting), `Notion` / `Notion Talk` / `Ultimate Brain (GTD)` (browse/GTD notes), `Thought Partner` (solo coaching prompts). Closest builds: none use Slack or Notion. Closest in file 8: `BlindBook` (solo Polymarket blind estimate) + `SilentPanel` (whispered prompts & secret votes on an interviewee). **Change:** Fuses both into a transparent, collaborative meeting-facilitation loop + **whole-year Notion calibration tracking** across real teams.
- **Smallest slice in five days:** Slack Bolt app (Socket Mode interactive buttons), Notion API database writer + historical accuracy rollup, G2 simulator ring dialer, optional mic-to-question via Whisper/Claude. **Most likely to break:** Slack OAuth/Socket Mode latency during live reveal or Notion database property-schema mismatches.
- **Risk:** 100% opt-in and transparent — participants voluntarily click Slack buttons; no covert audio capture. Score teams constructively (calibration accuracy, not punitive HR ranking).
- **Scores:** Real value 9/10 | Novelty 9/10 | Feasibility in 5 days 9/10.

---

##### 3. StageMaster — Hands-free showrunner console for live Discord Stage rooms
- **Pitch:** Host a live Discord Stage AMA or DAO town hall eyes-up: see one curated audience question and speaker timer on your lens, and invite the next speaker on stage, move finished speakers off, or drop a live Discord poll with one ring tap.
- **The moment on stage:** A live Discord Stage room runs on a side screen with queued listeners and chat scrolling fast. Presenter speaks freely without touching the laptop; the G2 lens shows `SPEAKING: @alex 01:42 | NEXT Q (14↑): "How do fees split?"`. One ring tap moves `@alex` back to audience (`suppress: true`), sends the next speaker an official Stage invite (`suppress: false`), updates the Stage topic, and posts a 2-option live Discord Poll — visible instantly inside Discord.
- **Track and core app(s):** Track 01 (**Discord**) + optional Track 04 (**Notion**, **Claude**). Discord Bot API manages live Stage speaker states (`PATCH /guilds/{id}/voice-states/{user}`), Stage topic updates, native Discord Polls, and Stage text-channel curation; Claude clusters duplicate audience questions; one tap clips a highlight Q&A straight into a Notion recap.
- **Who wants this and the real value:** Community leads, DAO operators, podcasters, and developer advocates running live Discord Stages/AMAs who currently fumble between speaking, reading scrolling chat, and clicking moderation controls.
- **On the lens and in the hand:** Top line: active speaker + live timer (`@alex 01:42 | Q:4`). Body: top upvoted/clustered audience question (2 lines). Footer action bar via swipe: `INVITE NEXT` / `TO AUDIENCE` / `DROP POLL` / `CLIP TO NOTION`. Single tap fires immediately.
- **Why glasses:** A live host must stay present, speak fluently, and keep eyes up (especially in hybrid physical + Discord rooms). Reading 100 scrolling messages on a phone or alt-tabbing breaks delivery; one curated cue + silent ring keeps the room flowing.
- **Existing-app check:** Closest published apps: `Discord Lens` (read-only channel viewer), `Audience QA Cue` (standalone QR web Q&A viewer — not Discord, no speaker/poll control), `Twitch Chat` / `Chat` (stream chat viewers). Closest builds: zero Discord builds. Closest in file 8: `Crowd Cannon` (Telegram poll + TON bounty on a panelist claim) and `Grimoire` (Discord DM tabletop GM). **Change:** Non-adversarial **live audio-room showrunner** that directly controls real Discord Stage speaker states, topics, and native polls.
- **Smallest slice in five days:** Discord.js bot with `MUTE_MEMBERS` + Stage channel listeners, question deduplicator/ranker, G2 simulator HUD + ring controls, and one-tap Stage invite/suppress + native Poll creation + Notion clip append. **Most likely to break:** Discord permission misconfiguration on Stage channels (bot needs Stage Moderator / `MUTE_MEMBERS`) or rate limits if spamming topic edits.
- **Risk:** Transparent community host tool; inviting a human speaker (`suppress: false`) sends Discord's native consent prompt (it never force-unmutes a human). Audio clipping to Notion should only run when announced to the Stage.
- **Scores:** Real value 8/10 | Novelty 8/10 | Feasibility in 5 days 9/10.

---

##### 4. ShockHedge — Polymarket catalyst shocks translated into one-tap Interactive Brokers paper hedges
- **Pitch:** When a Polymarket macro or policy market spikes — or you speak a breaking catalyst you just heard — your glasses show its dollar impact on your Interactive Brokers paper portfolio and submit your pre-sized hedge order in one tap.
- **The moment on stage:** Presenter walks away from the desk listening to a simulated macro headline ("new semiconductor tariff draft"). Lens flashes: `PM: Chip Tariff 38%->61% (+23) | IBKR Book NVDA/SMH: -$4,800 est | HEDGE: Buy 20 SH (100%)`. Swipe scales `50% / 100% / 150%`; single tap submits the live paper order directly into Interactive Brokers Paper Trading and confirms `FILLED: 20 SH @ $11.42`.
- **Track and core app(s):** Track 03 (**Interactive Brokers**) + Track 02 (**Polymarket**). Polymarket Gamma/CLOB API streams real-time event probabilities; Interactive Brokers Client Portal Web API / IB Gateway reads real paper equity/ETF/options positions and executes paper hedge orders; optional Telegram confirms the fill.
- **Who wants this and the real value:** Active equity/macro traders and founders holding concentrated stock exposure who follow prediction markets away from their desks and need a 3-second way to hedge catalyst risk without juggling two apps and mental math.
- **On the lens and in the hand:** 4-line card: Polymarket contract + probability delta, user-defined portfolio sensitivity impact, pre-computed hedge ticker + qty (`Buy 20 SH`), and confirmation bar (`50% / 100% / SKIP`). Swipe selects size; tap stages; second tap confirms order.
- **Why glasses:** Macro shocks happen during conferences, dinners, commutes, and live press conferences. Eyes-up glanceability + spoken catalyst lookup ("check tariffs") turns a two-venue calculation into a 3-second hands-free reflex.
- **Existing-app check:** Closest published apps: `Robinhood Trading` (single-stock voice order prep), `Stock Tracker Pro` / `Morning G2` / `Baykaldi Trading App` (read-only watchlists/briefs). Closest builds: `Binance Session` & `TickGlance` (read-only Binance tickers — only 2 builds in Track 03!), `PolyGlance` / `PaperPoly` / `GlanceFi G2` (crypto/Polymarket only). Closest in file 8: `OddsEar` (speech -> Polymarket bet) + `Earnings call heard against IBKR` (R1 #9). **Change:** Combines both into **cross-venue portfolio hedging** — translating prediction-market odds into real equity/ETF hedge orders in Interactive Brokers.
- **Smallest slice in five days:** Polymarket WebSocket/REST watcher + user-configured catalyst-to-ticker sensitivity table + IBKR Paper Gateway bridge reading open positions and placing market/limit paper orders + G2 simulator HUD. **Most likely to break:** **IBKR paper API prerequisite** — IBKR requires an *already opened and funded IBKR Pro live account* plus a running local Client Portal Gateway / IB Gateway (`needs check` whether builder already has one; if not, swap Track 03 venue to Bybit/OKX demo).
- **Risk:** Strictly paper trading; zero custody; **no financial advice** — all catalyst-to-hedge ratios are user-configured mechanical rules, never AI buy/sell advice.
- **Scores:** Real value 8/10 | Novelty 9/10 | Feasibility in 5 days 6/10 *(8/10 if builder already holds an IBKR Pro account)*.

---

#### 3. Strong contenders I dropped

1. **FaultLine — Parallel 3-model disagreement filter (OpenRouter)**
   - *Track and core app(s):* Track 04 (**OpenRouter**, **Notion**) + Track 01 (**Slack**).
   - *Why it was strong:* Finally uses OpenRouter's multi-model superpower: runs Claude, GPT, and DeepSeek in parallel on a pitch/claim, stays completely blank when models agree, flashes only when they fracture (`C:✓ G:✗ D:✗`), and logs the 3-model dispute card to Notion/Slack in one tap.
   - *Why I dropped it / what would rescue it:* Risk of judges skimming it as another `VeritasLens` / `G2 Fact Check` mid-conversation checker; rescued by restricting strictly to push-to-paraphrase VC diligence writing directly into a Notion investment memo.

2. **Precedent — Whole-year Notion decision memory & live ADR superseder**
   - *Track and core app(s):* Track 04 (**Notion**, **Claude**) + Track 01 (**Slack**).
   - *Why it was strong:* Attacks the 12-month organizational drift gap — catches when a live meeting contradicts a 6-month-old Notion ADR and lets one tap supersede the old page, create the linked replacement, and post the diff to Slack.
   - *Why I dropped it / what would rescue it:* Overlapped on Slack + Notion with `Unanchor` and required ambient meeting listening + a curated 12-month Notion history to feel convincing; rescued by a wearer push-to-check mode over an imported open-source ADR set.

3. **FloorDirector — Live editable Google Sheets run-of-show + Slack crew dispatch**
   - *Track and core app(s):* Track 04 (**Google Drive / Sheets**) + Track 01 (**Slack**).
   - *Why it was strong:* Fixes the static read-only limit of `Boxman Event Vision`: a walking event producer taps once to slip every downstream speaker time in a live Google Sheet by +5 min and blast crew cues to Slack.
   - *Why I dropped it / what would rescue it:* Narrower buyer pool than Discord communities (`StageMaster`) and harder to feel electric in a solo simulator video; rescued by running it live during Daos Hub Demo Day on the real event schedule.

4. **DayGuard — Whole-day Interactive Brokers risk envelope & options pin-risk guard**
   - *Track and core app(s):* Track 03 (**Interactive Brokers**) + Track 04 (**Claude**).
   - *Why it was strong:* Replaces reactive crypto tilt-locks (`TiltBrake`) with a whole-day (9:30–16:00) proactive delta/drawdown envelope and a 3:45 PM expiry/assignment roll check on IBKR paper options.
   - *Why I dropped it / what would rescue it:* Narrower options-trader audience than `ShockHedge` plus the same IBKR Pro account gate; rescued by scoping strictly to the final-hour weekly options pin-risk window.

5. **LeakLock — Whole-year Google Drive external-sharing revoker**
   - *Track and core app(s):* Track 04 (**Google Drive**, **Claude**) + Track 01 (**Slack**).
   - *Why it was strong:* Zero competition on Google Drive write actions (`permissions.delete`), surfacing forgotten `"Anyone with the link"` sensitive files one card at a time for one-tap revocation.
   - *Why I dropped it / what would rescue it:* Structurally close to `BleedStop`'s waiting-window cleanup loop and weakly "better on glasses than laptop"; rescued by triggering live the instant a teammate shares an over-exposed Drive link in Slack.

6. **DayCommit — Whole-day zero-sum Slack & Google Calendar commitment budget**
   - *Track and core app(s):* Track 01 (**Slack**) + Track 04 (**Google Calendar**, **Claude**).
   - *Why it was strong:* Prices every incoming Slack favor against remaining focus hours today and forces one-tap `Commit / Swap existing block / Defer to real slot` trade-offs.
   - *Why I dropped it / what would rescue it:* Too close visually to Round 1's calendar-rescheduling cluster (`SlotShift`) and risks looking like inbox triage in a 3-minute video; rescued by making the explicit calendar-block "Swap" negotiation the sole screen.

---

#### 4. Single pick and strongest objection

**Single pick: `SignSight` (Trust Wallet + Telegram).**
It hits the single cleanest gap across the entire hackathon (0/980 published apps, 0/26 builds, 0/65 earlier ideas on Trust Wallet), plays directly to the builder's on-chain scanner and Telegram bot strengths, qualifies for Grand Prize + Track 02 + Best Telegram, requires zero slow brokerage onboarding, and has the sharpest physical "why glasses" story on stage — an air-gapped signing verification screen right on your face for Dubai Web3 judges who know blind-signing losses firsthand.

**Strongest objection:** Routing dApps through a WalletConnect proxy adds user-setup friction compared to built-in wallet simulators (like Blockaid/Blowfish already inside mobile wallets), so a sharp judge will ask: *"Why won't users just read Trust Wallet's own phone warning instead of pairing a proxy?"* The demo must prove the answer concretely — showing a spoofed phone UI / poisoned lookalike address where the out-of-band glasses display catches what the user's thumb is about to miss.

---

# Appendix R3-3 People outside the bubble (Gemini 4 Neon; as returned, only heading levels and file links adjusted; run `d43cbc91-89f9-4a2d-8085-b6b3b68053c5`)

##### 1. Files read
Read in full: `0_TASK.md`, `1_HACKATHON_BRIEF.md`, `2_ORGANIZER_QA.md`, `3_G2_PLATFORM_LIMITS.md`, `4_CATALOGUE_REPORT_AND_FINDINGS.md`, `5_HACKATHON_BUILDS_SO_FAR.md`, `6_ALL_980_PUBLISHED_APPS.tsv`, `7_OTHER_GLASSES_SUMMARY.md`, `8_ALL_EARLIER_IDEAS.md`, and checked descriptions in `all-apps-short.jsonl`, `proven-on-other-glasses-no-camera-needed.jsonl`, `messaging-news.jsonl`, and `ai-assistants-work.jsonl`.

---

##### 2. Four final ideas, best first

###### 1. DoseGuard
- **One-sentence pitch:** Prevents accidental medication double-doses and logs bedside care across rotating family carers and nurses by listening as you administer a dose, flashing a warning if someone already gave it, and updating Google Sheets and the family Telegram group in one tap.
- **The moment on stage (30s):** On the simulator lens sits Mum's calm live care status (`18:30 · Dinner pending · BP due`). Off-screen, sister Ana already logged `Metformin 500mg` in the family Telegram group 40 minutes ago. The presenter speaks into the live mic while mimicking holding a pill cup: *"Here's your evening metformin, Mum."* Within two seconds the lens flashes full-screen: `!! STOP: METFORMIN 500 GIVEN 40m AGO BY ANA (17:50)`. Disaster avoided. Presenter then says, *"Skipping that—BP is 132 over 80, drank full glass of water."* Lens shows `LOG: BP 132/80 + Water -> Sheet + Family TG?`. One click appends a doctor-ready row to Google Sheets and posts a clean handoff message in Telegram.
- **Track and core app(s):** Track 04 (AI Assistants & Work: Google Sheets, Claude) + optional Track 01 (Messaging & News: Telegram) + **Best Telegram integration**. Google Sheets is the chronological clinical-handoff log; Telegram syncs multi-carer updates both ways; Claude extracts drug/dose/vitals from natural bedside speech and checks safe dosing intervals against recent rows.
- **Who wants this and the real value:** Adult children sharing eldercare, home-care nurses, and exhausted parents of sick infants at 3 AM—stopping dangerous double-dosing and eliminating messy shift handoffs while hands stay on the patient.
- **On the lens and in the hand:** Dim monochrome green status card (night-safe, 3 lines); full-screen high-brightness `STOP` banner on conflict; 2-line confirmation card for logging. Long-press (or active bedside session) listens; tap confirms write; swipe scrolls last 5 care events.
- **Why glasses:** Both hands are steadying a frail person, holding a baby, or pouring medication; eyes stay on the person; a dim green lens will not wake a sleeping patient at 3 AM; the mic catches a double-dose *before* the pill is swallowed.
- **Existing-app check:** Closest published apps: `PillsG2` (personal solo medication reminder, no shared multi-carer state or voice guard), `Habit Trainer` (solo checkbox), `Matrix Checker` (anonymous grid), `MedSpeak G2` (clinical English flashcards). Closest build: none. Closest file 8 idea: Round 1 #8 (Notion gloved-hands inspection rows)—fundamentally changed from a passive checklist into a real-time safety interlock across a shared human care circle.
- **Smallest slice in five days:** One Google Sheet (med schedule + log tabs), one Telegram group bot that both parses incoming text logs from family (`"gave metformin"`) and posts updates, Whisper/Deepgram STT + Claude interval checker, and 3 G2 screens (status, conflict alert, confirm log). **Most likely to break:** Mishearing drug names or dosages in STT (mitigate with a strict per-patient medication allowlist from the Sheet fed into STT/Claude prompting).
- **Risk:** Medical liability if treated as a clinical device—must carry a clear coordination-aid disclaimer, never prescribe or override a doctor, and always display last-logged time/giver for human verification. Consent: family/care circle opts in; audio is streamed ephemerally and never stored.
- **Scores:** Real value 10 | Novelty 9 | Feasibility 9

###### 2. StallSync
- **One-sentence pitch:** Keeps a baker's, florist's, or market-stall owner's physical counter and neighborhood Telegram channel in live sync—hearing walk-up orders while hands are in dough or soil, logging sales to Google Sheets in one tap, and accepting Telegram pickup holds before the last item sells out.
- **The moment on stage (30s):** The simulator shows today's live batch (`SOURDOUGH: 3 | RYE: 1 | BUNS: 6`), mirrored to a pinned live board in a real Telegram channel. A "customer" speaks into the mic: *"Two sourdoughs and a cardamom bun, please."* The lens renders `2x Sourdough + 1x Bun = €13.50 (1 left) · [TAP] Ring up`. One click logs the sale in Google Sheets and live-edits the Telegram channel post (`Sourdough: 1 left`). Immediately a neighbor messages the Telegram bot (*"Save the last sourdough for Maya!"*); the lens pops `HOLD LAST SOURDOUGH — Maya?`. One click reserves it, replies to Maya (`"Saved until 18:00"`), and flips the Telegram channel board to `SOURDOUGH: SOLD OUT`.
- **Track and core app(s):** Track 01 (Messaging & News: Telegram Bot + Channel) + optional Track 04 (Google Sheets, Claude) + **Best Telegram integration**. Telegram runs the live customer stockboard (`editMessageText`) and pickup reservation bot; Google Sheets holds inventory, prices, and daily till totals; Claude parses messy spoken counter orders against the Sheet catalog.
- **Who wants this and the real value:** Neighborhood bakers, florists, butchers, fishmongers, coffee-cart and farmers'-market vendors—eliminating phone-tapping with dirty hands, stopping wasted trips when items sell out, and capturing Telegram pre-orders without a second staff member.
- **On the lens and in the hand:** Top bar shows 3–4 key stock counts; bottom card shows either the heard walk-up order or an incoming Telegram hold request. Tap confirms sale/hold; swipe down declines/skips; long-press toggles counter-listen mode.
- **Why glasses:** Flour, soil, water, or grease keeps hands off phones and tablets; eyes stay on the customer; the mic hears live counter speech; a single tap bridges physical stock and the neighborhood Telegram group.
- **Existing-app check:** Closest published apps: `CSV Voice Search` (read-only local CSV lookup), `Tap Tally` (offline manual tally/quote counter), `ER Copilot` (generic appointment queue), `ECommerce Dashboard` and `G2Commerce Monitor` (read-only Shopify/WooCommerce viewers). Closest build: `Kerbcue` (1-tap claiming of Telegram delivery jobs—courier dispatch, not counter POS + live public stockboard). Closest file 8 idea: none (weakly adjacent to Round 1 #8 Notion work rows—changed into a two-way retail counter & customer channel sync).
- **Smallest slice in five days:** Google Sheet with 6 products + sales log, Telegram Bot managing one channel's pinned stock message and DM pickup requests, push-to-listen or active-counter STT + Claude item matcher, 2-pane G2 UI. **Most likely to break:** Background chatter triggering false counter orders (mitigate with long-press-to-listen or a crisp confirmation step before any write).
- **Risk:** Low. Customer speech is transient (never saved) and only triggers a local confirmation card on the vendor's lens; vendor visibly runs a counter register. Google OAuth needs external login page/service account per G2 WebView limits (needs check for easiest demo setup—service account on backend is cleanest).
- **Scores:** Real value 9 | Novelty 9 | Feasibility 9

###### 3. WrenchSign
- **One-sentence pitch:** When a plumber, electrician, or mechanic with greasy hands discovers extra work mid-job, the glasses hear the verbal agreement, pull parts and labor from Google Sheets, and send an itemized Telegram change-order the homeowner approves in one tap—ending billing disputes and midnight invoicing.
- **The moment on stage (30s):** Presenter plays a plumber under a sink, speaking aloud to the homeowner: *"This shutoff valve is corroded too—swapping it adds a brass valve and 20 minutes, $95 total. Okay to go ahead?"* Second voice (or presenter) says: *"Yeah, go ahead."* The simulator mic hears it, matches `Brass shutoff valve ($35) + 20m labor ($60)` from Google Sheets, and shows `CHANGE ORDER +$95 · Valve + 20m · Client: YES · [TAP] Send TG`. One click sends an itemized Telegram card with an `[Approve +$95]` inline button and appends the invoice row in Sheets. Homeowner taps Approve on a phone; the lens flashes `✓ SIGNED +$95 · JOB TOTAL $315`.
- **Track and core app(s):** Track 04 (AI Assistants & Work: Google Sheets, Claude) + Track 01 (Messaging & News: Telegram) + **Best Telegram integration**. Google Sheets stores the tradesperson's pricebook and active job invoice; Telegram delivers the timestamped written change-order and captures the client's 1-tap approval; Claude extracts parts, time, and verbal consent.
- **Who wants this and the real value:** Independent plumbers, electricians, HVAC techs, bike/auto mechanics, and tailors—preventing "you never told me it cost extra" payment fights and killing an hour of evening quote/invoice admin.
- **On the lens and in the hand:** Active job header (`Job #14 · Running $220`); when a scope change is heard, a 3-line itemized card shows part, labor, and total. Tap sends approval card; swipe adjusts labor +/- 15 min before sending.
- **Why glasses:** Hands are wet, greasy, or on a ladder; eyes stay on the repair and customer; the private lens shows your pricebook rate/margin without flashing your cost sheet to the client; mic captures exact agreed terms on the spot.
- **Existing-app check:** Closest published apps: `Tap Tally` (offline manual calculator, no voice/Sheets/client sign-off), `FieldLog` and `Workflow` (internal checklists/reports), `Vigil` (work-order viewer). Closest build: `FixGuide AI` (hands-free phone-repair troubleshooting guide, not quoting/invoicing). Closest file 8 idea: Round 2 `Dead Air` (times negotiation silence and logs concession for founders)—fundamentally changed from an adversarial sales tactic into a mutual, client-approved trade change-order flow.
- **Smallest slice in five days:** Google Sheet with 20-item parts/labor pricebook + job invoice tab, STT + Claude scope extractor, Telegram Bot sending inline `[Approve]` / `[Decline]` buttons, webhook updating Sheet + G2 lens. **Most likely to break:** Ambiguous spoken part names not matching pricebook SKUs (mitigate with fuzzy Claude matching against the small pricebook list + quick swipe-to-tweak amount).
- **Risk:** Consent is built into the flow: the tradesperson activates job-quote capture openly, no audio is stored, and nothing is billed until the customer actively taps `[Approve]` on Telegram. Must clarify it is a written confirmation log, not formal legal e-signature compliance (needs check by jurisdiction).
- **Scores:** Real value 9 | Novelty 9 | Feasibility 9

###### 4. PauseLine
- **One-sentence pitch:** Protects older adults during a suspicious phone call or doorstep visit by spotting live social-engineering tactics on a private lens, showing a calm word-for-word exit script, and alerting a trusted family member on Telegram in one tap.
- **The moment on stage (30s):** Presenter taps `CHECK CALL` in the simulator; the lens first shows a 1-line consent notice (`SAY: "My family's safety check is listening"`). Presenter plays a 12-second bank-impersonation script into the mic: *"Your account is being drained—do not hang up or tell anyone, read me the 6-digit code we just texted you."* Immediately the lens flashes `!! SCAM: OTP + SECRECY` / `SAY: "My daughter handles my bank. Bye."` / `[TAP] Alert Elena`. One click sends a structured Telegram alert to daughter Elena; she taps `[Calling Mum now]` in Telegram, and the lens flips to `✓ ELENA IS CALLING YOU — HANG UP` while logging the incident to Google Sheets.
- **Track and core app(s):** Track 04 (AI Assistants & Work: Claude, Google Sheets) + Track 01 (Messaging & News: Telegram) + **Best Telegram integration**. Claude detects live social-engineering patterns (urgency, secrecy, OTP/gift-card/crypto pressure) and picks a calm exit line; Telegram runs the two-way family lifeline; Google Sheets keeps a timestamped incident log for family or police reporting.
- **Who wants this and the real value:** Older adults living independently and the adult children who fear a single panicked phone call wiping out life savings—breaking cognitive freeze at the exact moment of pressure.
- **On the lens and in the hand:** Idle screen (`1 tap to screen a call`); active mode shows green `CLEAR` or stark high-brightness `!! SCAM` + 1-line exit script + `[TAP] Alert family`; updates live when a family member claims the rescue.
- **Why glasses:** Hands hold the phone or steady a walker at the door; the display is invisible to a doorstep scammer and silent to a phone scammer (no speaker); reading a calm exit line at eye level works during panic when navigating a phone fails.
- **Existing-app check:** Closest published apps: `VérifVoix` (anti-deepfake verification code using a relative's phone—does not analyze stranger/fake-bank social engineering, give exit scripts, or alert family on Telegram), `G2 Fact Check` and `VeritasLens` (general meeting fact-checkers). Closest build: `OpticSentry OS` (Telegram channel phishing-link monitor). Closest file 8 ideas: Round 2 `Honeyglass` (baits conference Telegram DMs), `Bailout` (colleague rescue from awkward networking), `DecoyGlass` (coerced crypto transfer decoy)—changed completely into an elder-protection social-engineering shield with explicit disclosure.
- **Smallest slice in five days:** Tap-to-screen streaming STT, Claude scam-tactic classifier returning risk level + 1-line exit script, Telegram family-circle alert bot with `[Calling now]` / `[False alarm]` callbacks, Google Sheets incident logger. **Most likely to break:** False positives on legitimate bank verification calls (mitigate by framing cues as concrete facts—*"Real banks never ask for 6-digit codes or secrecy"*—rather than accusing every caller).
- **Risk:** Two-party call-recording laws if used covertly. Handled honestly: zero audio stored (ephemeral transcript only), wearer manually triggers screening, and the lens opens with a spoken disclosure prompt (*"My family's safety check is on this call"*), which satisfies consent and causes real scammers to hang up immediately. Clearly not a guarantee against all scams.
- **Scores:** Real value 9 | Novelty 9 | Feasibility 8

---

##### 3. Strong contenders I dropped

1. **WingCall — Silent backstage cue-loop for community theater, school plays, and church AV**
   - **Track and core app(s):** Track 01 (Discord or Slack) + Track 04 (Google Sheets).
   - **Why it was strong:** Brilliant hardware fit—dim monochrome green in a pitch-black wing, silent ring `READY`/`GO` taps, zero glowing phones or headset chatter; goes beyond read-only `Boxman Event Vision` and `Stage Lyrics` by making cues interactive over Discord/Slack (0 hackathon builds).
   - **Why I dropped it / what would rescue it:** Narrower audience and harder to feel the "pitch-black backstage wing" magic in a daytime single-simulator video; rescued by a two-screen live Demo Day skit where a judge plays a backstage crew member on Discord.

2. **GloveBench — Wet-lab protocol runner, deviation logger, and lab-gear coordinator**
   - **Track and core app(s):** Track 04 (Notion, Claude) + Track 01 (Slack).
   - **Why it was strong:** Genuine biohazard/nitrile-glove constraint where touching a phone contaminates it; auto-spawns parallel timers from a Notion protocol, logs spoken deviations into the Notion lab notebook, and coordinates shared centrifuges/reagents on Slack.
   - **Why I dropped it / what would rescue it:** Published app `LabPal` already runs step-by-step lab protocols with timers, and Round 1 #8 already pitched gloved-hands Notion logging; rescued by centering on live reagent-safety incompatibility warnings + lab-wide Slack gear booking.

3. **FairSub — Youth sports coach equal-playing-time tracker and parent Telegram dispatch**
   - **Track and core app(s):** Track 04 (Google Sheets) + Track 01 (Telegram).
   - **Why it was strong:** Solves a real touchline headache for volunteer coaches in the rain—tracking fair minutes per kid from Sheets without a clipboard, prompting overdue subs, and firing 1-tap score/rain/pickup alerts to the parents' Telegram group.
   - **Why I dropped it / what would rescue it:** Weekend-only cadence (2 hours/week) and superficial proximity to `Match Timer` and `MatchTag`; rescued by adding hands-free concussion/injury protocol checklists that file directly to club Google Forms and alert parents.

4. **ChalkCue — Private classroom IEP/accommodation cues and silent oral gradebook**
   - **Track and core app(s):** Track 04 (Google Sheets, Gmail).
   - **Why it was strong:** Uses G2's private display for something morally meaningful—surfacing private student accommodations (`IEP: wait 5s`, `don't cold-call`) and fair-turn tracking while maintaining 100% eye contact, with 1-swipe formative scoring into Sheets.
   - **Why I dropped it / what would rescue it:** Classroom mic privacy around minors is sensitive, and without voice it risks looking like "tap a grade into a spreadsheet"; rescued by making it strictly zero-mic (ring-only) or pivoting to driving instructors with adult learners who legally cannot touch a phone.

5. **AnchorRoom — ADHD Discord body-doubling and anti-doomscroll micro-step runner**
   - **Track and core app(s):** Track 01 (Discord) + Track 04 (Notion, Claude).
   - **Why it was strong:** Serves a huge real neurodivergent habit (ADHD Discord body-doubling servers) where leaving the phone in another room prevents doomscrolling while glasses show one Notion micro-step and sync completion cheers with Discord buddies.
   - **Why I dropped it / what would rescue it:** A 30-second demo of "see task -> tap done -> post to Discord" feels close to the banned "read text and tap OK" pattern, and `NEXCORE Focus` / `Sapling` crowd the ADHD-focus label; rescued by a spoken *"I'm stuck"* lifeline where a Discord buddy or Claude pushes a 2-minute physical starter action to the lens.

6. **PitchPot — Neighborhood sports-club and community-pool dues collector**
   - **Track and core app(s):** Track 02 (Gram Wallet / TON testnet) + Track 01 (Telegram) + Track 04 (Google Sheets).
   - **Why it was strong:** Brings untouched TON/Gram Wallet to everyday non-trader life—amateur football teams, neighborhood co-ops, and rotating savings circles checking off spoken payments in Sheets and firing TON testnet settlement links in Telegram.
   - **Why I dropped it / what would rescue it:** Weakest "hands-busy" necessity of the group—collecting dues usually happens in a pause where a phone works fine; rescued by tying it to live hands-full community bulk-buy sorting where crates are claimed and split-settled on the fly.

---

##### 4. Your single pick
**Pick: DoseGuard.** It hits the highest emotional and practical stakes of any idea on the list, uses every real G2 strength at once (busy hands, eyes on the person, dim 3 AM monochrome lens, room mic preventing an error *before* it happens, 1-tap write to Google Sheets and Telegram), directly plays to the builder's clinic voice-assistant and Telegram-bot experience, enters under-crowded Track 04 while staying eligible for the \$1,000 Best Telegram prize, and delivers a 30-second simulator demo no judge will forget after 140 trading HUDs.

**Strongest objection:** Judges may worry about **medical liability and speech-recognition errors**—what if Whisper mishears a drug name, or a carer trusts a silent screen when someone forgot to log a dose? The demo must confront this head-on: position DoseGuard strictly as a *family/carer coordination guard* (never a medical device), scope STT/Claude to the patient's explicit Sheet medication list, and always display the last logged dose and giver so the human confirms every action.

---

