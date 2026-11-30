# DoraHacks submission text (plain text, updated 2026-11-30)

Paste the block below into the DoraHacks project page. Replace the video link once v4 is uploaded.

```
Two Cents — "Can I afford this?" on Even G2
Track 04 — AI Assistants & Work (Claude, ChatGPT, OpenRouter)

Even AI can answer a question. It cannot tell you whether you can afford something, because it does not know your balance, bills, payday and goals. Two Cents does.

Live demo (G2 lens simulator + phone): https://two-cents-backend.two-cents-backend.workers.dev/#/demo
Phone companion: https://two-cents-backend.two-cents-backend.workers.dev/#/app
Repo: https://github.com/IceFrosst/EvenRealities-Hackathon
Code at the deadline (tag): https://github.com/IceFrosst/EvenRealities-Hackathon/tree/submission-2026-11-29
.ehpk package on GitHub. The app is submitted to Even Hub (in review).

The problem
81% of consumers made an impulse purchase in 2026, and 62% regret some of them (PartnerCentric survey, 1,007 US consumers, March 2026). The decision happens in the seconds before you pay. Budget apps can answer "can I afford this?", but only after you pull out a phone, find the right screen and do the maths against your bills and goals yourself. Nobody does that at the till.

How it works
Hold the temple or ring and say the purchase: "headphones, 150 euros". The lens answers in three short lines:

NO · €150
The headphones exceed your €50 safe-to-spend balance.
Tap: Save for later

One tap saves the item for later. After payday the same question becomes a YES:

YES · €150
It fits your safe-to-spend balance and electronics limit, leaving €100 until payday.

The AI decides, and the phone is the safety net:
One AI call decides the answer (GPT-6.1 Terra through OpenRouter). It sees a short budget summary: money safe to spend until payday, bills, savings goals and your own limits. It never sees raw transactions or account details.
Speed: typically 1.8 seconds, 2.6 seconds at the slow end.
If the AI is offline or slow, an engine on the phone answers instead, so you always get an answer.

Tested, not assumed
We wrote 210 fixed purchase questions with known correct answers and ran them against the live model.
The first model we shipped (GPT-6 Luna) got 81% right and said YES to 18 purchases that should have been NO.
We then compared 6 other models and settings on the 49 hardest questions and switched to GPT-6.1 Terra: 44 of 49 right (90%), zero wrong YES, zero wrong NO.
Foreign prices: 10 of 10 converted to the exact amount.
Code: 4,433 automated tests across the app and the backend; 4,432 pass. The one failing test is a submission checklist that needs the owner's sign-off.
The questions, the results for every model and the commands to rerun them are in the repo (tools/afford-eval).

Key features
Voice or typed purchase check: YES / NO / CLARIFY with the reason, on a 576×288 lens card
Foreign prices converted at live rates: "headphones for $150" shows NO · $150 ≈ €137.69
Read and write: one tap to Save for later, recheck after payday, cash logging with confirm and undo
A budget for tonight: say "tonight, fifty euros", then "drinks, twelve", and the lens tracks what is left
Change your setup by voice: "dining limit 200 euros", tap to apply, 5 seconds to undo
Voice works in the browser demo: press Speak and say the purchase
Phone companion: safe-to-spend, payday, bills, goals, category limits, 7-day spending
Read-only AI chat about your own budget, with per-session consent
Two AI modes: Two Cents Plan (Stripe test mode, 14-day trial) or your own OpenAI / Anthropic / OpenRouter key
Read-only money sources: wallets on seven networks including TON, ether.fi, plus Coinbase, Bitpanda and Bybit connectors
Seven languages for the purchase check: English, Chinese, Hindi, Spanish, Arabic, French, Bengali
Privacy: data encrypted on the device, raw transactions and account credentials never sent to an AI, backend stateless with no prompt logging

Tech stack
Even Hub SDK (@evenrealities/even_hub_sdk), TypeScript, Vite
Cloudflare Worker backend (/v1/afford, /v1/personalise, /v1/chat, /v1/stt, /v1/fx/rates), Vercel relay for ether.fi
OpenRouter, OpenAI and Anthropic APIs; Stripe (test mode)
2 runtime dependencies in the app, 0 in the backend; 102 Vitest test files with 4,433 tests, plus Playwright desktop/mobile walkthroughs

Hackathon requirements
Prior work: none. Everything was built after Nov 23, 2026.
Deadline: the code at the deadline is the git tag submission-2026-11-29. Work added after it (the AI-first answer, currency conversion, the budget for tonight, voice setup changes and the model test) is listed at the top of the README, so either version can be scored.
AI-assisted coding: code was written with multi-framework AI coding agents under my direction, with second-model reviews and automated test gates.
Money safety: read-only. Two Cents never holds funds, moves money or trades. Billing is Stripe test mode only.
Not financial advice.
Honest limits: tested in the Even Hub simulator and browser, not yet on physical G2 hardware. The AI can be wrong. Coinbase, Bitpanda and Bybit connectors are unit-tested against the documented formats, not yet against live accounts.
Licence: AGPL-3.0-only.

Roadmap
Where we are: the beta is live, and the app is submitted to Even Hub (in review).
What is next: everyday bank accounts. Read-only connection to the banks people already use (for example Revolut, Swedbank, SEB, Luminor and Paysera) through a licensed open-banking provider, so the answer runs on your real current account. Production access to bank data needs provider review, business verification and a contract, which did not fit in the hackathon week.

Feature request
A wake word: let an app launch when it hears a trigger word said by the owner of the glasses, so the checkout moment is fully hands-free.
```
