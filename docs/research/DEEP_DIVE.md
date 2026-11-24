# Deep dive: PocketCap, Knock, Dead Man's Ring

Date: 2026-11-24 (evening). Written by the orchestrator after the owner picked these three from round 3 ([BRAINSTORM_R3.md](BRAINSTORM_R3.md)) and round 2 ([BRAINSTORM_WILD.md](BRAINSTORM_WILD.md)). No code exists for any of them and no API has been called.

How facts are marked:
- **[docs]** read on the Even Hub developer site today (Device APIs, Simulator, FAQ, Background & Lifecycle).
- **[search]** from a web search summary of the named vendor's own page; the page itself was not opened.
- **[catalogue]** full-text search of the 980 published G2 app descriptions.
- Anything unmarked is the orchestrator's reasoning.

## Platform facts that shape all three

- A G2 app only works while it is the open app. The FAQ says: "Can I receive push notifications? No. Plugins are foreground-only on the glasses" and "Can I make network calls while backgrounded? No. WebView is suspended on background." **[docs]**
- If the phone locks while the app is still open, iOS keeps it running; Android may suspend it under memory pressure. **[docs]**
- The R1 ring gives an app its touchpad only: press, double press, swipe up, swipe down, long press and release. Nothing in the SDK reports the ring's or the hand's movement. **[docs]**
- The glasses have a motion sensor an app can read (three numbers per sample), and the app can read whether the glasses are being worn. **[docs]**
- The simulator supports the microphone and a long press with release. It has no motion sensor, and it does not emit device-status events such as "worn / not worn". **[docs]**

---

## 1. PocketCap

### The idea in one line

Before you pay, the lens shows the one number that matters: what you can spend today. After you pay, you whisper what it was and it is recorded.

### Why this is a real problem

- The arithmetic is not new. Phone apps already compute a daily amount: Daily Budget Original uses (income − fixed costs − savings) ÷ days in the month, and PocketGuard calls its version "Leftover". **[search]**
- What fails on a phone is timing and effort. The number is not in front of you at the counter, and recording each purchase means unlocking a phone, opening an app and typing while holding a bag or a coffee.
- Glasses fix exactly those two things: the number is visible in the two seconds before you pay, privately, and recording is a whisper and a tap.

### What already exists on G2

- Firefly III and G2 Up Bank (AU) show balances and past transactions from one self-hosted tool and one Australian bank. Both are read-only. **[catalogue]**
- Calorie Tracker proves the pattern in another field: speak what you ate, see today's total against a goal. Nothing does this for money. **[catalogue]**
- No app mentions a budget you can change, logging a purchase, or a daily amount. No hackathon build is about personal money that is not crypto.

### A stronger version: three moments, not one

The round 3 pitch had the number and the logging. The part that would make a judge remember it is the decision in between.

1. **Glance (before paying).** One large number: `€24 left today`. One small line: `6 days to payday`.
2. **"Can I afford it?" (the decision).** Say the price of something you are tempted by: "shoes, eighty". The lens answers with the consequence, not advice:
   `€80 = 3 days of budget` / `Buy: €11 a day until Friday` / `Skip: +€80 to Lisbon (62%)`.
   Tap for **Buy and log** or **Skip and save**. Skipping is recorded too, so the app can show "you walked away from €240 this month".
3. **Log (after paying).** Whisper "coffee 4.50". It is written to the sheet. If that puts you over, the ring chooses where the difference comes from: tomorrow, Friday, or the "fun" pot.

Additions that raise the value, in order of how much they add:

- **Shared budget for a couple or flatmates, through Telegram.** The partner without glasses logs by sending "groceries 48" to a Telegram bot. Both see the same number. "Split with Maya" posts the request in the chat. This makes the app useful to a household instead of one person, and makes it eligible for the Best Telegram prize.
- **Automatic capture of online spending from Gmail receipts** (food delivery, ride hailing, online shops), so only in-person purchases need a whisper. Optional: voice logging must work without it.
- **A ring dial as a fallback for the amount**, for places where speaking a number aloud is awkward or too noisy.

### Track and rules

- Track 04. The core is Google Sheets (the budget and the ledger) with Claude turning speech into amount, category and split. Telegram and Gmail sit on top.
- One point to be aware of: the hackathon lists "Google Workspace (Gmail, Calendar, Drive)". Sheets is part of Google Workspace and its files live in Drive, so this should be fine, but the list does not name Sheets. A question in the Q&A tab would settle it.
- Money safety: nothing moves money, nothing is held, and the app states consequences ("3 days of budget"), never recommendations. This suits the 10% "business potential and safety" criterion.

### Against the judging criteria

| Criterion | Weight | Assessment |
|---|---|---|
| Usefulness on G2 | 30% | Strong. Several times a day, one glance, hands full at a counter |
| Read and write | 25% | Strong. See the number, then whisper or tap, and a real spreadsheet changes |
| Technical execution | 20% | Good. Few moving parts, each with an ordinary API |
| UX for display and voice | 15% | Strong. One big number is what a 576 × 288 text display does best |
| Business potential and safety | 10% | Good. Budgeting is an established paid category; no custody, no advice |

### Weak points

- **It is not spectacular.** It is the most everyday of the 95 ideas. The judges are mostly crypto investors and community builders; a personal budget may not excite them the way a live market or a scam takedown would. The "Can I afford it?" moment and the partner's Telegram message changing the number live are what give the demo an edge.
- **Card payments are not seen automatically.** The glasses cannot read bank notifications, so in-person spending depends on the wearer logging it. Voice lowers that effort; it does not remove it. A bank data feed would, but it is another dependency and was not investigated.
- **The app has to be open at the counter.** It only shows the number while it is the foreground app, so the habit includes opening it.
- **Speech in a noisy shop is untested.**

### Feasibility

- Google Sheets can be reached without any Google sign-in screen: the owner shares the sheet with a service account's email address and the backend writes with that account. **[search]** This removes the riskiest part of every other Google idea. Gmail receipts would need the normal sign-in, which works for listed test users. **[search]**
- The microphone works in the simulator, so the whisper can be demonstrated live. **[docs]**
- Smallest convincing version, in build order:
  1. A sheet with income, fixed costs, a savings goal and a ledger; the lens shows today's number.
  2. Whisper a purchase: speech to text, Claude extracts amount and category, a confirmation line, a tap writes the row and the number updates.
  3. "Can I afford it?" with Buy and Skip.
  4. Over-budget choice by ring.
  5. Telegram bot for the partner and for splits.
  6. Gmail receipts, only if time remains.

### Open decisions for the owner

- One person or a household? The household version needs the Telegram bot but is the stronger story.
- Is it worth asking the organizers whether Sheets counts as Google Workspace for Track 04?

---

## 2. Knock

### The round 3 idea

Set a mode and put the phone away. People who message you are told you are heads-up and choose "leave it for later" or "urgent: knock". Only knocks reach the lens.

### What the checks found

- **The concept already exists outside Telegram.** Slack lets someone sending a direct message override your paused notifications for an urgent message, once per day. **[search]** Apple's Focus tells people messaging you that notifications are silenced and lets them notify you anyway. **[search]** Telegram has automatic away messages for Business accounts, which are part of Telegram Premium **[search]**, but no way for the sender to break through.
- **So the new part is narrower than the pitch:** bringing "notify anyway" to Telegram, sending the knock to the glasses instead of a phone, and what happens after the knock.
- **It can be done properly on Telegram.** A bot connected to your account as a "business bot" receives your private messages and can answer on your behalf, and Telegram's documentation says connecting such a bot does not require Premium. **[search]** That contradicts the round 3 generator, which thought Premium was needed. Whether such a bot can attach buttons to its reply was not checked; asking the sender to answer with the word "knock" works either way.
- **The platform works against "all day".** The app must stay the open app, gets no push notifications, and may be suspended on Android when the phone locks. **[docs]** A messaging gate that silently stops gating is worse than none. This is the idea's biggest weakness and it comes from the platform, not the design.
- Nothing like it is among the 980 published apps. **[catalogue]**

### How to give it more value

The original stops at "the message got through". These are ways to make it worth more than a filter.

1. **The wearer's verdict.** Every knock ends with one tap: "worth it" or "could have waited", and the sender sees the answer. Over a few weeks the people around you learn what you count as urgent. For a team, that becomes a weekly figure: how many interruptions, from whom, and what share were worth it. No messaging tool measures that.
2. **Modes that set themselves.** Read Google Calendar so the gate says "in a meeting until 15:00" without the wearer touching anything, and tell the sender exactly when their message will be seen.
3. **A knock ends in an action, not a chat.** Three one-tap outcomes: answer by voice, "I'll call at 15:05" (creates the calendar slot and tells the sender), or "ask Tom" (passes the knock to a named backup).
4. **Escalation for teams.** If a knock is not answered in two minutes it rolls to the backup. This turns it into an on-call tool for small teams that do not have one.
5. **People who always get through.** A short list (a child's school, a partner) that skips the question.

With 1 and 3 it becomes "the tool that makes interruptions cost something and teaches people when to interrupt you", which is a clearer product than a quiet mode.

### Track and assessment

- Track 01 (Telegram, Slack), optionally Track 04 through Calendar. Eligible for Best Telegram.
- Strength: the only idea about wearing the glasses all day; clear demo with two people messaging live.
- Weakness: foreground-only on a product whose promise is "always on"; two established products already do the core for their own messengers; value depends on other people accepting an automatic reply.

---

## 3. Dead Man's Ring

### The round 2 idea

Hold the ring while you feel unsafe. Letting go without cancelling starts a countdown, then sends your location and what the microphone hears to a Telegram group of people you trust.

### Can a hand movement trigger it?

No. The ring gives an app its touchpad and nothing else: there is no way to read a hand gesture, a shake or a clenched fist. **[docs]** These are the triggers that are actually available:

| Trigger | How it works | Works when | In the simulator |
|---|---|---|---|
| **Hold and release** | Holding the ring means "I am fine". Letting go starts a short countdown | Your hand is grabbed, you drop the ring, you fall | Yes **[docs]** |
| **Silent press pattern** | For example swipe up, swipe down, press, done in a pocket | You can move a finger but cannot speak or be seen acting | Yes |
| **Innocent code phrase** | You say an ordinary sentence you chose in advance ("I left my umbrella at the office") | You can speak but must not appear to call for help | Yes, the microphone works **[docs]** |
| **Missed check-in** | You set "home in 15 minutes". No tap by then raises the alarm | You are unable to do anything at all | Yes |
| **Glasses knocked off** | The app sees the glasses are no longer being worn | A struggle | No: the simulator sends no status events **[docs]** |
| **Hard jolt or fall** | From the glasses' motion sensor | A fall or a blow | No **[docs]** |

A design that takes this seriously uses several at once, because emergencies differ: hold and release for the walk, the code phrase for a situation that is turning bad, the missed check-in as the backstop.

Two details from existing safety products are worth copying. Noonlight uses exactly the hold-and-release pattern on a phone, and asks for a PIN after release so an accidental release can be cancelled. **[search]** Apple's Check In alerts a chosen contact if you do not arrive or do not answer a timer prompt. **[search]**

### What happens when it triggers

- A Telegram bot posts to your chosen group: a live location that keeps updating, what was heard in the last half minute as text, and a running transcript. Telegram bots can send a live location and keep editing it. **[search]**
- The people in the group get buttons: "calling her", "calling the police". Their answers appear on the lens at the lowest brightness: `Anna is calling you. Tom called the police.` The wearer knows help is coming without touching anything, and nobody nearby can see it.
- Cancelling needs a pattern only the wearer knows. A second, different pattern looks like cancelling but sends the alarm silently, for when someone forces you to cancel.
- The glasses have no speaker, which here is an advantage: nothing makes a sound.

### What it cannot do, stated plainly

- **It only works while it is the open app, on a connected phone with signal.** It is something you switch on for a walk home or a meeting with a stranger, not a permanent guard. On Android it may stop if the locked phone suspends it. **[docs]**
- **It cannot call emergency services.** It can only tell people you chose.
- **A false alarm frightens the people who care about you; a missed alarm is worse.** Anything presented as protecting someone's life has to say clearly that it is not a replacement for calling for help.
- Location is not confirmed to be available in the simulator, so the demo may need a fixed position.

### What already exists on G2

- G2Secure Radio lists "Emergency SOS: trigger an urgent alert through the active transport" and can use Telegram. Mission HUD, by the same author, shows live coordinates for field teams. **[catalogue]** Both are tools for security teams with a manual alert button and a companion bridge to set up.
- What would be different: a personal tool, triggers that work when you cannot press a button or speak freely, the transcript, and the reply from your contacts arriving on the lens.

### Track and assessment

- Track 01 with Telegram at the core. Eligible for Best Telegram.
- Strength: the strongest emotional case of the three, and a demo people remember: let go of the ring, and a real phone in the audience lights up with a location and a transcript.
- Weakness: the foreground limit matters most here, because the cost of it failing silently is highest. Judges score "careful with data and money"; a safety claim that overreaches would count against it.

---

## Side by side

| | PocketCap | Knock | Dead Man's Ring |
|---|---|---|---|
| Track | 04 (Sheets, Claude), Telegram on top | 01 (Telegram, Slack) | 01 (Telegram) |
| How often used | Several times a day | All day, if it can stay open | Occasionally, when feeling unsafe |
| Hurt by "foreground only" | Slightly | Badly | Badly |
| Already exists elsewhere | Daily-budget phone apps | Slack and Apple have the core | Noonlight and Apple Check In on phones; team SOS on G2 |
| Riskiest technical part | Speech in a noisy shop | Staying alive all day; Telegram business-bot details | Staying alive; location; false alarms |
| Demo strength | Clear, modest | Clear, two people | Strongest |
| Can be shown fully in the simulator | Yes | Yes | Mostly (not the knocked-off or fall triggers) |
| Safety or liability exposure | Low | Low | High |

A team may submit two projects, though the organizers advise focusing on one.

---

## Follow-up questions (2026-11-24, later the same evening)

### Can PocketCap read the bank balance automatically?

Yes, through the backend, not through the glasses. The glasses app cannot see bank notifications, but European banks must offer account access to licensed providers, and a provider's API returns balances and transactions.

- **Enable Banking** says you can register an app, link your own accounts and get free access to those linked accounts "for evaluation or private personal use". It returns balances and transactions, documents Revolut's flow for Lithuania, and consent usually lasts up to 180 days. **[search]**
- **GoCardless Bank Account Data** (formerly Nordigen), the usual free choice, stopped accepting new accounts in July 2025. **[search]** Its coverage lists did include Swedbank and SEB in Lithuania.
- What this changes: purchases made by card fill the ledger on their own, so the whisper is only needed for cash and for adding a note or a split. That removes the main weakness listed above.
- Limits:
  - A balance is not a budget. "Safe to spend today" still needs the fixed costs and the savings goal from the sheet; the bank feed supplies the spending.
  - Free access covers only the owner's own linked accounts. Offering it to other users would need a commercial agreement with a provider.
  - Card payments can take time to appear, so the number may lag a purchase by minutes or longer. Not measured.
  - A demo would show real account data. A secondary account with small amounts avoids exposing the main one.
  - The bank is not an app the hackathon lists. That is allowed on top of a listed core, so Google Sheets and Claude must remain the centre of the app.
- An alternative closer to the judges' world: read a TON wallet balance instead of, or as well as, a bank. Read-only wallet data is allowed by the rules, the prize itself is paid in USDT on TON, and it would connect the idea to Track 02. Not investigated.
- Not tested: no account has been linked and no API called.

### Who are the judges?

No judge has been named anywhere. Checked today: the DoraHacks page, the organizer's DoraHacks profile, the Luma page for Demo Day, the Eventbrite page, the TVM Ventures and Daos Hub websites, and a web search.

What is published:
- The hackathon page: "Judges come from Even Realities, TVM Ventures, partner venture funds, sponsors and Daos Hub."
- **TVM Ventures** runs the hackathon on DoraHacks. Its profile there says it is "led by Steve Yun, former President of the TON Foundation". Its website describes a $100 million fund for the TON ecosystem launched in 2025, investments in Telegram mini apps and in Blackrock Neurotech (brain-computer interfaces), and names one advisor, Anatoly Makosov, lead developer of TON Core. Its stated principles are "Empower over Control", "Privacy over Extraction" and "Freedom over Limit". The Luma page describes it as "investing in the Telegram ecosystem".
- **Daos Hub** is a co-working and events space for Web3 builders in Dubai and hosts Demo Day. The Luma page lists the hosts as Daos hub and Danel Guz. An organizer account named "danel" answers the Q&A on DoraHacks.
- **Even Realities** makes the glasses. No person from Even Realities is named.
- Demo Day agenda (Dubai time, Dec 3): 15:00 finalists present on site and online, 16:00 awards.

What follows from that, as inference: the people scoring are most likely investors and operators from the Telegram and TON world plus the glasses maker. TVM's own principles favour products that are private by default and put the user in control, which suits a private money display and a personal safety tool, and argues for mentioning Telegram and TON where they are genuinely used.

### Dead Man's Ring: how long can the hold be, and can it work in the background?

**The hold.** The app receives one event when a press starts and one when the finger lifts, and measures the time between them itself. **[docs]** So every duration is ours to choose: how long counts as "armed", how long after release before the alarm, how long a cancel pattern is accepted. Two unknowns: the docs give no maximum press length, so whether the glasses end a very long press by themselves needs a test on real hardware; and the system keeps "tap, then long press" for its own menu, so the hold must start as a plain long press. **[docs]** The simulator can hold and release a press. **[docs]** A practical point: holding a ring pad for a fifteen-minute walk is tiring, so a squeeze every 30 seconds as a heartbeat is the realistic alternative.

**The background.** The app itself cannot run there. The FAQ is explicit: foreground-only, no push notifications, no network calls while backgrounded. **[docs]** Nothing in the public SDK starts an app automatically, listens while it is closed, or delivers ring presses to a closed app. These workarounds move the background part off the app:

1. **Put the timer on the server, so silence is the alarm.** While open, the app sends "I am fine" every few seconds. The server, not the app, decides. If the heartbeats stop for any reason (the app is suspended, the phone is taken or broken, the battery dies, the signal drops) and no check-in arrives, the server raises the alarm. The platform's weakness becomes the mechanism: the app going dark is treated as a trigger instead of going unnoticed. It needs a short grace period and a way to say "false alarm" from Telegram on the phone.
2. **Let Telegram carry the location.** Telegram's own live location works "including when the app is closed" and has an "until I turn it off" option, and a bot receives the updates. **[search]** The wearer shares live location with the guardian bot once when arming; from then on the location reaches the server whether or not the glasses app is alive.
3. **Use the glasses' built-in notifications for messages back.** G2 shows phone notifications from apps the owner selects in the Even Realities app. **[search]** A message from the Telegram bot ("Anna is calling you", or "Are you home? Reply OK") can therefore appear on the lens with our app closed. Whether a notification can be answered from the glasses was not checked; assume it can only be read.
4. **Arm and check in from Telegram.** A session can be started by a bot command or on a schedule ("weekdays at 23:00"), with the missed check-in handled entirely by the server and the bot. That part needs no glasses app at all.
5. **iPhone behaves better than Android.** With the app left open and the phone locked in a pocket, iOS keeps it running; Android may suspend it under memory pressure. **[docs]**

Put together, the honest shape of the product is two layers:
- **A Telegram guardian that always works**: arming, live location, missed check-in, alerting the group, false-alarm cancel. It runs on the server and in Telegram and does not depend on the glasses app.
- **The glasses as the covert layer while the app is open**: hold and release, the silent press pattern, the innocent code phrase, the running transcript, and replies from your contacts on a dim lens.

What no workaround fixes: an emergency that begins when nothing was armed. Nothing on the glasses can notice it. For that case the phone's own emergency feature is the right tool, and the app should say so.

Looking ahead: the Even Hub docs say three more surfaces are coming (dashboard widgets, dashboard layouts, AI skills) and invite enterprise partners to ask for deeper hardware access. **[docs]** Either could change this later; neither is available now.

---

## Decisions and direction (2026-11-24, end of day)

**Dead Man's Ring is dropped for this hackathon.** The owner's view: a good idea, better suited to a setting where an app can run in the background. The analysis above stays here for reuse. The two-layer design (a Telegram guardian that always works, plus the glasses as the covert layer) is the part worth keeping.

**Knock** is not being pursued now. It stays as written above.

**PocketCap is the working direction, widened by the owner:**

- Money sources: the Google Sheet (budget and ledger), a bank feed, and crypto wallets. The demo should show TON.
- A second kind of question next to "can I afford it?": **"can I take this trade?"**, answered against rules the person set for themselves.

### How the two halves become one product

They share one mechanic: say what you are about to do, and see it checked against rules you set when you were calm.

- "Shoes, eighty" → `€80 = 3 days of budget` → Buy and log, or Skip and save.
- "Buy two hundred TON of X" → `8% of wallet, your limit is 5%` or `uses €120 of rent money` → Stop, or log it anyway as an override.

The link that makes it more than two features side by side: **money already spoken for**. The sheet knows what this month still has to cover (rent, bills, the savings goal). A purchase is checked against what is left for the day; a trade is checked against what is left after those obligations. "This trade would dip into rent money" is a statement only an app that sees both the budget and the wallet can make.

Rules a person might set: no more than 5% of the wallet in one trade; at most two trades a day; stop for the day after a 3% loss; nothing after 23:00; never go below the amount needed for this month's fixed costs.

This is the same ground as Devil's Desk and TiltBrake from round 2 (an app that says no to its owner's trades), reached from the budget side.

### What was checked today

- A TON wallet balance can be read with no key and no account. A call to `toncenter.com/api/v2/getAddressBalance` for a public address returned a balance on mainnet and on testnet, and `tonapi.io/v2/accounts/<address>/jettons?currencies=usd` returned token balances with dollar prices. These were single read-only requests made from this machine. Rate limits were not tested.
- The hackathon's money rule allows "testnet, paper trading or read-only data", so showing a real wallet balance read-only is inside the rule, and any signing would be shown on testnet.

### Risks of the wider version

- **Scope.** Sheets, voice logging, a bank feed, a wallet, a trade check and a Telegram household is too much for one person in five days. A slice that still tells the whole story: the sheet with today's number, voice logging, a TON balance, and one spoken check each for a purchase and a trade. The bank feed and the Telegram household are the first things to cut.
- **One thing on screen.** The organizers ask for one thing and a few words. The app must stay one question and one verdict, not a money dashboard.
- **Where a trade happens.** The simplest honest version checks and logs the trade without placing it. Placing it would need a TON exchange integration on testnet, which was not investigated.
- **"No financial advice."** A check against the person's own limits is not a recommendation, but the wording on the lens has to state facts ("8% of wallet, your limit is 5%"), never "don't buy". A question to the organizers is drafted in [ORGANIZER_QUESTION_DRAFT.md](ORGANIZER_QUESTION_DRAFT.md).
- **Track.** Core in Track 04 (Sheets and Claude). A second track (02, through the TON wallet) is allowed only if the app "genuinely connects" both; the rent-money check is the argument that it does.

