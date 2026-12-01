# Two Cents privacy policy

Last updated: 2026-12-01. Applies to the Two Cents app for Even Realities G2 (Even Hub package `com.twocents.g2`) and its phone companion.

Two Cents answers "can I afford this?" with an AI model when you have set one up (the demo page, the Two Cents plan, or your own key) and otherwise with a verdict computed on your phone. The AI can be wrong. It is read-only: it holds no funds, starts no payments or trades, and does not connect to a bank. It is not financial advice.

## What is stored on your device

- Your setup (income, bills, savings goals, categories), cash entries, saved-for-later items and settings, your own AI key if you add one, your plan's subscription ID, and any read-only connector credentials you add.
- **In the Even Realities app** (the Even Hub package): these are kept in the storage the Even Realities app gives each plugin, as plain data. They are not encrypted by Two Cents, because that storage cannot hold a protected key and a key stored beside the data would not protect it. They stay on your phone inside the Even Realities app and are not sent to the Two Cents server.
- **In a browser** (the website): these are encrypted on the device (AES-GCM; see `pocketcap/src/app/secureStore.ts`). The decryption key is kept separately from the stored data.
- While you are signing in to ether.fi or starting a plan from the Even Realities app, a short note about that unfinished step (the link, and one-time values that are useless without the server) is kept on the phone until it finishes, expires or you cancel.
- Delete the data with Reset app data in Settings, or by clearing the app's data in the Even Realities app or your browser.

## What is sent, and when

Every request the app makes goes to the Two Cents server, a Cloudflare Worker at `two-cents-backend.two-cents-backend.workers.dev`. The app also shows you two kinds of links that open outside it, only when you choose them: the ether.fi sign-in page (`mcp.ether.fi`) and Stripe's checkout and plan pages (`checkout.stripe.com`, `billing.stripe.com`).

The server keeps no user data, with one short-lived exception described below: responses are `no-store`, and it does not log prompts, transcripts, keys or balances. It applies short-lived rate counters per IP address and per day to prevent abuse. It answers requests from any web origin and never accepts cookies; what you can do depends only on the key, subscription ID or token your own app sends.

**The 10-minute sign-in record.** When you sign in to ether.fi from the Even Realities app, the sign-in page opens outside the app, so the server holds a small record until your app collects the result: random identifiers, a check code shown to you on both screens, and, after you press Connect, ether.fi's one-time authorization code. The code is useless without a secret that never leaves your phone. The record is deleted when your app collects it, when you cancel, or after 10 minutes. Access and refresh tokens are never stored on the server.

| When | What is sent | Where it goes |
|---|---|---|
| You hold to talk (voice) | One short audio clip from the G2 microphone, only while you hold. Never stored. | Speech-to-text: OpenRouter on the Two Cents plan, or OpenAI or OpenRouter with your own key and your per-session consent. |
| A purchase is parsed (AI mode) | The words you said or typed, locale, currency and the list of category names. Never balances. | The selected AI provider (below). If AI is unavailable, an on-device parser is used and nothing is sent. |
| A purchase is checked (AI mode) | The question, plus a bounded summary of your budget: safe to spend, daily allowance, days to payday and payday date, bill names, dates and amounts, goal names, targets and saved amounts, category limits, and your optional spending note. With the purchase consent off, only the words are sent (the parse row above) and the phone decides. No raw transactions, merchants, account identifiers or balances per account. Credential, IBAN and card-number patterns are rejected. If the AI is unavailable, your phone answers and nothing more is sent. | The selected AI provider (OpenRouter `openai/gpt-6.1-terra` on the plan and the demo page), through the server. |
| A verdict is explained (AI mode) | Allowlisted facts only: amount, category, verdict and derived numbers (safe to spend, shortfall, goal impact). No raw transactions, merchants or account identifiers. | The selected AI provider. |
| You use AI chat | The context you allowed for that session (balances, recent spending, goals, bills, limits, an optional note). Credential, IBAN and card-number patterns are rejected. You are asked every session. | The selected AI provider. |
| You say a setup change (personalise by voice, English) | The sentence you said (at most 300 characters), locale, the fixed list of known category names and your home currency. Never balances, goals, bills or limits. Sent only when the on-device reader finds no change and you have the Two Cents plan or your own AI key. Otherwise nothing is sent. | The selected AI provider, through the server. |
| Currency conversion | Currency codes only. When your question names another currency (for example "$150" with a euro budget), the server also reads the cached daily rates and gives them to the AI so it can convert. | European Central Bank reference rates (keyless public data), via the server. |
| You connect a read-only source | Read-only credentials, sent only to that provider to read balances. Never stored or logged by the server and never sent to an AI. For ether.fi from the Even Realities app, see the 10-minute sign-in record above. | ether.fi (through a relay we run that only forwards to ether.fi), Bitpanda, Coinbase or Bybit. |
| You check a public wallet | The public address you enter. | The server, which queries public blockchain RPC nodes and a public price feed. A public address is visible on-chain. |
| You start or manage the Two Cents plan | Plan status requests with your subscription ID or, while a checkout is unfinished, its session ID. | Stripe. Payment details are typed on Stripe's own pages and never reach Two Cents. |

**Demo page AI.** On the browser demo (`#/demo`) the questions you type or tap are answered by the Two Cents AI on **sample data** without a plan, key or consent step. What is sent is the question, the invented sample budget summary and the home currency you picked (EUR, USD or GBP; picking a currency only relabels the sample numbers and does not count as a change below), to OpenRouter through the server, which counts requests per IP address and per day (`DEMO_AI_DAILY_CAP`) to prevent abuse. The app uses this no-consent route only while the built-in sample profile is untouched: once you change anything (setup, cash entries, spending-session holds, by phone or voice), restore saved data or connect a source, the purchase consent step applies as for the plan. The server cannot verify that: `source: "sample"` is what the client claims and this branch is unauthenticated, so the server also requires an empty note and only the sample profile's own bill, goal and limit names, and sends anything else down the plan route. Anything you type into the question is sent, so do not type personal data.

**Demo page voice.** On the browser demo (`#/demo`) the Speak button uses your browser's own speech recognition. Depending on the browser, it may send the audio to its vendor's speech service (for example Google for Chrome). Two Cents does not receive that audio, and the recognised text is handled like typed text. It is not available in Firefox. This applies to the demo page only; the glasses use the microphone route in the table above.

When an AI route is on, the AI decides the answer and the app shows it as received; the AI can be wrong, and it never moves money. If the AI call fails, the answer comes from the on-device engine, labelled as such. With the purchase consent off, the verdict is computed on your phone.

## Third parties

- **Cloudflare**: hosts the server and relay (receives requests as any host does, including your IP address).
- **AI providers**: the Two Cents plan sends AI requests through OpenRouter. With your own key, requests go to the provider you picked (OpenAI, Anthropic or OpenRouter) under your account and their terms.
- **Your browser's speech vendor**: only if you press Speak on the demo page.
- **Stripe**: billing for the Two Cents plan. In this release Stripe runs in test mode, so no real charge is made, and the checkout uses a fixed demo email.
- **ether.fi, Bitpanda, Coinbase, Bybit**: only if you connect them, read-only.
- **Public RPC nodes and price feeds**: only for public wallet balances.

## Permissions (Even Hub)

- **G2 microphone**: used only while you press and hold to speak. The audio is turned into text and discarded.
- **Network**: requests go only to the Two Cents server above (`https://two-cents-backend.two-cents-backend.workers.dev`). The permission also lists `https://mcp.ether.fi`, `https://checkout.stripe.com` and `https://billing.stripe.com`, because the app can show you a link to ether.fi's sign-in page and to Stripe's checkout and plan pages. Nothing is sent to them by the app itself.

## What we do not do

We do not sell or share your data, show ads, build profiles, or keep your prompts, transcripts, keys, balances or transactions. The only thing the server holds about a user is the 10-minute sign-in record described above. There are no user accounts. Two Cents does not knowingly collect data from children.

## Contact

Questions or requests: open an issue at <https://github.com/IceFrosst/EvenRealities-Hackathon/issues>. Changes to this policy are published in this file.
