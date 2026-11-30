# DoraHacks submission text (updated 2026-11-30)

Copy for the DoraHacks project page. Replace the video link once v4 is uploaded.

## Tagline

Ask your glasses "Can I afford this?" and get YES or NO from your own budget, in one look.

## Description

**Track 04: AI Assistants & Work** (OpenRouter, ChatGPT, Claude)

**The problem.** 81% of consumers made an impulse purchase in 2026, and 62% regret some of them (PartnerCentric survey, 1,007 US consumers, March 2026). The decision takes seconds, at the till, with your hands full. Nobody opens a budgeting app in that moment.

**Who it is for.** Anyone who is paid monthly, has bills and a savings goal, and wants a straight answer before they pay.

**How it works on G2.**

1. **Ask.** Hold the temple or ring and say "headphones for 150 euros".
2. **Read.** The lens shows three short lines: `NO · €150`, the reason ("only €50 is safe to spend after bills and goals") and the next step.
3. **Act.** One tap saves a NO for later. After payday, ask again and it can turn into a YES.

Also on the lens: foreign prices converted at live rates (`NO · $150 ≈ €137.69`), a spending budget for tonight ("tonight, fifty euros", then "drinks, twelve"), and setup changes by voice ("dining limit 200 euros", tap to apply, 5 seconds to undo).

**Under the hood.**

- One AI call decides the answer (GPT-6.1 Terra through OpenRouter, about 2 seconds). It sees a bounded budget summary: money safe to spend, bills, goals and your own limits.
- If the AI is unavailable, an engine on the phone answers instead, so there is always an answer.
- Or bring your own key: ChatGPT (OpenAI), Claude (Anthropic) or OpenRouter.
- Tested on 210 frozen cases. On the 49 hardest, the shipped model got 44 right with zero wrong YES answers. The method and every result are in the repo.
- Read-only by design: wallets on seven networks including TON, plus ether.fi, Bitpanda, Coinbase and Bybit. It never holds funds, never pays and never trades.
- Private: data is encrypted on the phone, AI chat and voice ask for consent, and account keys never reach an AI.
- 4,400+ automated tests across the app and the Worker.

**Try it now (no account).** Live G2 lens simulator next to the phone app: https://two-cents-backend.two-cents-backend.workers.dev/#/demo

**Status.** The beta is live. The app is submitted to Even Hub (in review). Next: read-only connections to everyday banks such as Revolut and Swedbank through open banking.

**Honest limits.** Built and tested in the simulator; not yet tested on physical G2 glasses. Billing runs in Stripe test mode. The AI can be wrong; the README lists every limit.

**Deadline note.** The code at the deadline is the git tag `submission-2026-11-29`. Work after the deadline (the AI-first answer, voice flows, currency conversion, the model test) is listed at the top of the README, so you can score either version.

## Links

- Repo: https://github.com/IceFrosst/EvenRealities-Hackathon
- Code at the deadline: https://github.com/IceFrosst/EvenRealities-Hackathon/tree/submission-2026-11-29
- Live demo: https://two-cents-backend.two-cents-backend.workers.dev/#/demo
- Demo video: https://www.youtube.com/watch?v=t4N-QNBCcrQ (replace with the v4 link after upload)

## Feature requests for Even Hub (optional field, up to 5)

1. Simulator touchpad click: in our flow a click reached the bridge but did not trigger the tap action.
2. Simulator microphone on Linux and WSL: no audio arrived, so voice could not be tested end to end. A documented setup would help.
3. Simulator fonts: Hindi, Arabic and Bengali glyphs did not render at 576 x 288.
4. Simulator ring and temple input: there is no way to simulate the R1 ring or a temple press.
5. Wake word to open an app: apps are foreground-only, so you must open the app before asking. A spoken trigger would make the checkout moment fully hands-free.
