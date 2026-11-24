# Review: "attention desk" idea (proactive queue for agents and mail on G2)

Date: 2026-11-24. Evidence given to both reviewers: [attention-desk-evidence.md](attention-desk-evidence.md).
Two reviewers worked independently, read-only, without seeing each other's answer:

- Claude Fable 5.2, high thinking (run `264141d4-c20f-4f89-8fc2-00df93705d03`)
- Gemini 4 Neon, high thinking (run `8b1f7784-67e1-4958-b383-f853484838bb`)

Note added 2026-11-24: the second run requested `antigravity-acp/gemini-4-neon` at high thinking, and its run record says so, but the proxy log that shows which model actually served it was lost when the PC restarted. Treat "Gemini 4 Neon" for that run as requested, not confirmed. The later catalogue review runs were confirmed as `gemini-4-neon-high`.

## Outcome

| | Fable 5.2 | Gemini 4 Neon |
|---|---|---|
| Verdict | GO WITH CHANGES | GO WITH CHANGES |
| Score as pitched (weighted, out of 10) | 6.55 | 6.7 |
| Usefulness on G2 (30%) | 6 | 6.5 |
| Read and write (25%) | 8 | 8 |
| Technical execution (20%) | 6 | 6 |
| UX for display and voice (15%) | 7 | 6.5 |
| Business potential and safety (10%) | 5 | 5.5 |

Both agree on:
- The user is narrow: someone running several coding agents who steps away from the desk.
- As pitched (a desk or dashboard with all notifications) it is largely already published. Closest apps: COS Glasses, Agent Home, AI Second Brain.
- The version worth building is a one-card decision queue across agents and Gmail, with one-press defaults. Not a dashboard: the organizers warn against dashboards by name.
- It qualifies for Track 04 only if the core is Claude plus Gmail. A bridge to the pi harness alone is arguably off-list.
- "Other apps' notifications" must be dropped; G2 apps cannot read them.
- Feasible solo in the simulator in six days only with hard cuts.

Where they differ:
- Input scheme. Fable: press takes the default, double press rejects, hold to speak. Gemini: swipe to choose among three actions, tap to preview, tap to execute.
- Fable adds two safety rules: never offer destructive commands for one-press approval, and re-check state before applying a tap so a stale card cannot approve the wrong thing.
- Gemini adds a watch item: five or more Gmail/Claude or agent-triage entries filmed on hardware before Nov 29 would tip a simulator-only build toward no-go. It also suggests an optional Telegram hook for the Best Telegram prize.

## Check made after the reviews (orchestrator)

Both reviewers saw catalogue descriptions cut to 520 characters, and Fable named this as its first kill condition: "If AI Second Brain or COS Glasses already ships a mixed agent-plus-mail queue with one-tap defaults, it is NO-GO."

The full published descriptions (fetched 2026-11-24) say:
- **AI Second Brain**: the lens stays empty; "a key email, a reminder, a finished task" raises a small logo; tap to read, talk to reply. It also runs agents, including "bring your own Claude Code, Codex, Hermes", "in the background, even with your phone locked, and reports back on your lens". So the mixed agent-plus-mail, quiet-until-needed product is already published. It describes voice replies, not one-press approvals with defaults.
- **COS Glasses**: "When Claude Code asks a question or needs approval, the card appears on your lens. Tap to answer." Agents only; no mail.
- **GlanceCode**: shows which sessions are "working, idle or waiting for you" and lets you "approve or deny a tool call, or pick an answer to a question". Agents only.
- **BetterCC**: after each turn, a card with "a few context-aware next steps. Swipe to browse, tap to choose". Agents only.
- **Agent Home**: supports Pi and oh-my-pi by name. Agents only.

Conclusion: the kill condition is close to met. The proactive mixed product exists (AI Second Brain), and one-tap agent approvals exist (COS Glasses, GlanceCode, BetterCC). What no description claims is the combination: one ranked queue across agents and mail where every card is a single decision with a default. That gap is real but thin, and descriptions are marketing text, not verified behaviour.

One more constraint neither reviewer had: the Even Hub submission guidelines require a double press on the root page to open the system exit dialog, so "double press = reject" would fail store review. This is a store rule, not a hackathon rule.

---

## Reviewer 1: Claude Fable 5.2 (verbatim)

**GO WITH CHANGES**: build a one-card sign-off queue, not a desk. As pitched it scores about 6.5/10 and is largely already published. No web search used.

## 1. Usefulness
Useful for a narrow person: someone running several long agent sessions who leaves the desk (coffee, a meeting) while agents sit blocked. My assumption, not evidence: 10–30 agent interrupts and 5–15 decision-worthy emails a day. For an ordinary G2 owner only the mail half matters, and that half is the organizers' own "clear your inbox in 30 seconds" example.

## 2. Platform fit
- **Possible:** a live queue from your own backend while the app is open; press, double press and long press to approve, reject and speak; Gmail and Claude through your backend; a pairing code instead of Google sign-in.
- **Impossible:** alerts after the wearer switches apps; reading other apps' notifications (drop "other notifications"); extending the OS dashboard.
- **Unverified:** background notices. The two statements cover different cases. The lifecycle doc is about the phone locking while your app is still open (iOS keeps running, Android may suspend); the hackathon page is about switching away. Agent Home's "while your screen is off" fits the first; Hrdle's notice may be a mirrored phone notification.

"Proactive" therefore means a quiet lens while the app stays open.

## 3. Differentiation
Each half is done; about a dozen published apps monitor or steer coding agents. Closest three:
- **COS Glasses**: an "AI chief of staff"; "the card appears on your lens. Tap to answer."
- **AI Second Brain**: the lens "stays empty", then flags "a key email, a reminder, a finished task"; talk to reply.
- **Agent Home**: covers Pi and oh-my-pi, the owner's harness, with finish notifications.

GlanceCode and Orca Glass also handle approvals; Soveli Mail does Gmail with AI drafts. The gap is thin and unverified (descriptions are cut at 520 characters): none describes one ranked queue across agents and mail where each card is a single decision with a default.

## 4. Track and rules
It qualifies only if the core is Claude (ranking, summarising, drafting) plus Gmail; a pi-session monitor alone is arguably off-list. Track 04 is thin: 4 builds, none naming Claude or Gmail. Rule risks:
- Declare the existing pi orchestrator as pre-Nov 23 work.
- Use a seeded test inbox (rule 5).
- Keep keys out of the repo.

"Not dashboards" is a real problem for the word "desk" and for any multi-row status screen.

## 5. Score (as pitched)
| Criterion | Score | Reason |
|---|---|---|
| Usefulness (30%) | 6 | Real pain, niche user, proactivity capped by the foreground rule |
| Read and write (25%) | 8 | Approve/reject with defaults is what they judge first |
| Technical (20%) | 6 | Solo, three integrations plus speech-to-text, simulator only |
| UX (15%) | 7 | Works as one card; fails as a desk |
| Business and safety (10%) | 5 | Crowded niche; remote approval of agent actions is risky |

Weighted total: **6.55**. The section 7 version could reach roughly 7.4 (my estimate).

## 6. Feasibility
Yes, if cut hard. The smallest slice is:
- one backend queue;
- one pi approval hook that blocks until answered;
- one seeded Gmail inbox where Claude picks what needs a reply and drafts it;
- one card screen.

The video must show both writes landing: the agent resuming in a terminal and the email in Sent. Cut other notifications, transcripts, starting sessions, extra harnesses, calendar, Notion, Telegram, the morning brief and background notices. Cut voice first if time runs short; rule-based defaults score the same. Check state before applying a tap, so a stale card cannot approve the wrong thing.

## 7. Sharpest version
- **Who:** a solo builder away from the desk for two minutes.
- **Moment:** "3 things are waiting on you."
- **Screen:** one card. Line 1 is source, name and age ("AGENT · api-refactor · 6m"). Lines 2–4 are the ask and its consequence in under 200 characters, written by Claude. The last line is "Press: approve · 2x: reject · Hold: say otherwise · 1/3".
- **Actions:** press takes the default (approve, or send Claude's draft); hold speaks a short change.
- **End:** "All clear", then an empty lens.
- **Safety:** destructive commands are never offered for one-press approval.
- **Name:** call it a queue, never a desk.

## 8. Verdict
**GO WITH CHANGES.** Two facts would change this:
1. If AI Second Brain or COS Glasses already ships a mixed agent-plus-mail queue with one-tap defaults, it is NO-GO; build Gmail sign-off only.
2. If an open app cannot hold an idle lens and draw a new card on arrival, drop "proactive" and pitch it as open, clear, close.

---

## Reviewer 2: Gemini 4 Neon (verbatim)

## 1. Usefulness
Useful for a narrow persona: developers running parallel coding agents (`pi`, Claude Code, Codex) who step away from their desk and hit permission prompts plus urgent emails (*assumption:* 10–25 moments/day). Bundling agents with email shrinks the audience, and G2's single-foreground-app limit breaks the "silent all-day chief of staff" pitch. It works as a 30-second away-from-desk sweep, not a persistent overlay.

## 2. Platform Fit
- **Possible:** While foregrounded, one 576×288 monochrome card (400–500 chars, 20×64-char lists), temple/R1 ring input, 16 kHz PCM capture for backend STT, Gmail/Claude/agent APIs via a whitelisted CORS backend, external OAuth/pairing, and `localStorage` across Android Chromium suspension.
- **Impossible:** Reading other apps' notifications; drawing alerts after switching away; OS dashboard widgets/AI skills (not live); audio output; WebView Google sign-in; direct Claude Duet integration (US waitlist-only, no API).
- **Unverified contradiction:** Hackathon docs ban background alerts, yet **Agent Home** and **Hrdle** claim completion notices and **AI Second Brain** claims a quiet corner-logo lens. Unverified in the evidence file: likely an empty foreground screen (fragile on Android suspend) or G2-mirrored OS phone notifications.

## 3. Differentiation
Both halves are crowded (~1,000 catalogue apps, 53 overlapping):
1. **COS Glasses**: Pairs an "AI chief of staff" (notes/tasks/meetings) with Claude Code/Codex/Cursor approvals. *Gap:* Mac-only; no cloud Gmail queue.
2. **Agent Home**: Already unifies `Claude, Codex, OpenCode, oh-my-pi, Pi, Antigravity, Hermes, OpenClaw` with voice and finish notices. *Gap:* Agent chat tool, not unified email+agent approvals.
3. **AI Second Brain** (plus **Soveli Mail**, **BetterCC**): Quiet lens for emails/tasks with voice replies. *Gap:* Closed Constella stack vs open Claude + Gmail + **BetterCC**-style tap choices.

As pitched, it is done. Only a strict, risk-gated **decision queue** across Gmail + agents is clearly sharper.

## 4. Track and Rules
Qualifies for **Track 04 (AI Assistants & Work)** *only if* the core uses listed apps—**Claude API + Gmail**—with agent webhooks on top; a standalone `pi` bridge risks Rule 3 failure. Disclose pre-Nov-23 code in README (Rule 2), use synthetic mail in demos (Rule 5), and keep keys off-client (Rule 4). The "not dashboards" warning threatens multi-pane status screens; show one card at a time. Track 04 currently has 4 of 26 Day-1 submissions, though late entries will arrive.

## 5. Score (Unedited Idea)
- **Usefulness on G2 (30%):** 6.5/10 — Real dev pain, hurt by foreground-only limits and niche bundling.
- **Read and write (25%):** 8.0/10 — One-tap approvals and AI drafts match judges' #1 criterion.
- **Technical execution (20%):** 6.0/10 — Tight 6-day solo scope (external OAuth, STT, bridge, Android lifecycle; simulator skips real audio).
- **UX for display and voice (15%):** 6.5/10 — 400–500 chars cramps mixed context unless strictly one-card.
- **Business potential and safety (10%):** 5.5/10 — Crowded store; high error cost (Duet's stated flaw).
- **Weighted total:** **6.7/10** (`1.95+2.00+1.20+0.975+0.55`).

## 6. Feasibility
Doable solo in ~6 days in the simulator **only with hard cuts**.
- **Smallest slice:** Backend with external Gmail OAuth + one `POST /decision` agent webhook; Claude distills items (≤350 chars) into 2–3 one-tap actions/drafts; backend STT handles short 16 kHz PCM tweaks; G2 renders a 1-card queue with draft preview and `localStorage` state.
- **Cut:** Other notifications, live transcript streaming, Calendar/Notion, and unverified background glass alerts.

## 7. Sharpest Version
- **What:** **30-Second Approval Queue** (Claude + Gmail + agent webhook)—no dashboard.
- **Who:** Developers running coding agents who also get decision-heavy emails.
- **Moment:** Coffee break or walk; open G2 once to unblock queued items.
- **576×288 screen:** One card: `[1/4 · AGENT · MED RISK]` or `[2/4 · GMAIL]`, a 2–3 line Claude ask, and 3 actions (`Approve`, `Send: "Yes, ship it"`, `Voice tweak / Skip`).
- **Actions:** Swipe/ring to select, tap to preview, tap to execute—or hold to speak a 5-second voice edit.
- **Rule:** Non-urgent items stay hidden.

## 8. Verdict
**GO WITH CHANGES** — drop "always-on dashboard + all notifications," anchor Track 04 on **Claude + Gmail** plus an agent webhook, and win on 1-card read-and-write speed (optional Telegram hook for the 1,000 USDT bonus).

Two facts that would most change my mind:
1. **Verified G2 background alerts:** Hardware proof that OS-mirrored notices work reliably (boosts Usefulness) or that real mic/WebView breaks vs simulator (hurts Feasibility).
2. **Late Track 04 crowding:** 5+ hardware-filmed Gmail/Claude or agent-triage entries before Nov 29 would flip this simulator-only build toward NO-GO.
