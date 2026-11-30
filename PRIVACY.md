# Two Cents privacy policy

Last updated: 2026-11-29. Applies to the Two Cents app for Even Realities G2 (Even Hub package `com.twocents.g2`) and its phone companion.

Two Cents answers "can I afford this?" with a verdict computed on your phone. It is read-only: it holds no funds, starts no payments or trades, and does not connect to a bank. It is not financial advice.

## What is stored on your device

- Your setup (income, bills, savings goals, categories), cash entries, saved-for-later items and settings, your own AI key if you add one, your plan's subscription ID, and any read-only connector credentials you add.
- These are encrypted on the phone (AES-GCM; see `pocketcap/src/app/secureStore.ts`). The decryption key is kept separately from the stored data.
- Delete the data by clearing the app's data in the Even Realities app or your browser.

## What is sent, and when

Everything goes to the Two Cents server, a Cloudflare Worker at `two-cents-backend.two-cents-backend.workers.dev`, which is the only address the app is allowed to contact. The server keeps nothing: responses are `no-store`, and it does not log prompts, transcripts, keys or balances. It applies short-lived rate counters per IP address and per day to prevent abuse.

| When | What is sent | Where it goes |
|---|---|---|
| You hold to talk (voice) | One short audio clip from the G2 microphone, only while you hold. Never stored. | Speech-to-text: OpenRouter on the Two Cents plan, or OpenAI or OpenRouter with your own key and your per-session consent. |
| A purchase is parsed (AI mode) | The words you said or typed, locale, currency and the list of category names. Never balances. | The selected AI provider (below). If AI is unavailable, an on-device parser is used and nothing is sent. |
| A verdict is explained (AI mode) | Allowlisted facts only: amount, category, verdict and derived numbers (safe to spend, shortfall, goal impact). No raw transactions, merchants or account identifiers. | The selected AI provider. |
| You use AI chat | The context you allowed for that session (balances, recent spending, goals, bills, limits, an optional note). Credential, IBAN and card-number patterns are rejected. You are asked every session. | The selected AI provider. |
| You say a setup change (personalise by voice, English) | The sentence you said (at most 300 characters), locale, the fixed list of known category names and your home currency. Never balances, goals, bills or limits. Sent only when the on-device reader finds no change and you have the Two Cents plan or your own AI key. Otherwise nothing is sent. | The selected AI provider, through the server. |
| Currency conversion | Currency codes only. | European Central Bank reference rates, via the server. |
| You connect a read-only source | Read-only credentials, sent only to that provider to read balances. Never stored or logged by the server and never sent to an AI. | ether.fi (through a relay we run that only forwards to ether.fi), Bitpanda, Coinbase or Bybit. |
| You check a public wallet | The public address you enter. | The server, which queries public blockchain RPC nodes and a public price feed. A public address is visible on-chain. |
| You start or manage the Two Cents plan | Plan status requests with your subscription ID. | Stripe. Payment details are typed on Stripe's own pages and never reach Two Cents. |

**Demo page voice.** On the browser demo (`#/demo`) the Speak button uses your browser's own speech recognition. Depending on the browser, it may send the audio to its vendor's speech service (for example Google for Chrome). Two Cents does not receive that audio, and the recognised text is handled like typed text. It is not available in Firefox. This applies to the demo page only; the glasses use the microphone route in the table above.

The verdict itself is never sent anywhere to be decided, and an AI cannot change it.

## Third parties

- **Cloudflare**: hosts the server and relay (receives requests as any host does, including your IP address).
- **AI providers**: the Two Cents plan sends AI requests through OpenRouter. With your own key, requests go to the provider you picked (OpenAI, Anthropic or OpenRouter) under your account and their terms.
- **Your browser's speech vendor**: only if you press Speak on the demo page.
- **Stripe**: billing for the Two Cents plan. In this release Stripe runs in test mode, so no real charge is made, and the checkout uses a fixed demo email.
- **ether.fi, Bitpanda, Coinbase, Bybit**: only if you connect them, read-only.
- **Public RPC nodes and price feeds**: only for public wallet balances.

## Permissions (Even Hub)

- **G2 microphone**: used only while you press and hold to speak. The audio is turned into text and discarded.
- **Network**: limited to the Two Cents server above.

## What we do not do

We do not sell or share your data, show ads, build profiles, or keep your prompts, transcripts, keys, balances or transactions. There are no user accounts. Two Cents does not knowingly collect data from children.

## Contact

Questions or requests: open an issue at <https://github.com/IceFrosst/EvenRealities-Hackathon/issues>. Changes to this policy are published in this file.
