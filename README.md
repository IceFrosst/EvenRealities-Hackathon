# Two Cents

App source lives in `pocketcap/` (original working codename).

![Two Cents](docs/brand/two-cents-lockup-dark-2000.png)

**Instant, deterministic "Can I afford this?" answers on Even G2 smart glasses — backed by a private phone companion.**

Built for **Heads Up: Even Realities Hackathon** (Track 04 — AI Assistants & Work).

- **Live Side-by-Side Demo (G2 lens simulator + phone):** <https://two-cents-backend.two-cents-backend.workers.dev/#/demo>
- **Live Phone Companion App:** <https://two-cents-backend.two-cents-backend.workers.dev/#/app>
- **Demo Video (<= 3 min):** _[Add final video link before submission]_
- **Architecture Deep Dive:** [ARCHITECTURE.md](ARCHITECTURE.md)

> **Not financial advice.** Two Cents is read-only — it never holds funds, initiates payments, or executes trades.

---

## Why the Architecture Is Trustworthy

Most AI finance prototypes ask an LLM to read your bank statement and do math. Two Cents separates **math** from **language**:

1. **100% deterministic local engine:** Safe-to-spend, event-time solvency (checking bills in chronological order before payday), protected savings goals, category caps, and bounded reconciliation (`safeMin`/`safeMax`) all run locally on-device in integer minor units (`EUR`, `USD`, `GBP`). No floating-point money math, and an LLM can never flip a verdict or alter an amount.
2. **Two AI modes, both optional, and a fail-closed privacy boundary:**
   - **Two Cents Plan** ($2/month after a 14-day free trial; Stripe **test mode** in this build): the Worker's AI reads what you say, words the explanation, answers read-only chat questions, and transcribes voice, on real connected accounts as well as on sample data.
   - **Your own API key (BYOK):** OpenAI, Anthropic or OpenRouter, no subscription, same features.
   - Neither is required: the deterministic engine still answers every purchase, with an on-device parser and templates as the automatic offline fallback.
   - **What leaves the device:** only what a feature needs, only with a mode chosen. Purchase parsing sends the words (never balances); a checked purchase's explanation sends the allowlisted verdict facts (amount, category, verdict, and the safe-to-spend numbers derived from your balance, never raw transactions or account identifiers); AI chat and voice ask for your permission each session. Read-only bank/exchange credentials never go to an AI.
   - **Encrypted and stateless:** setup, bills, cash entries, the spending note and any own key are encrypted on-device; Worker responses use `Cache-Control: no-store` and never log prompts, transcripts, keys or balances.
3. **Zero-framework, high-test footprint:** `pocketcap/` has 2 runtime dependencies (`@evenrealities/even_hub_sdk`, `jose`); `backend/` and `relay/` have 0 runtime dependencies. Covered by **82 Vitest test files** (68 frontend + 14 backend) plus Playwright desktop/mobile walkthroughs.

---

## Architecture at a Glance

```text
[ Even G2 576×288 Lens (Even Hub SDK) ] <---> [ Phone Companion Web App (pocketcap/) ]
                    \                                         /
                     v                                       v
    +---------------------------------------------------------------------+
    |  Deterministic On-Device Core (Integer Minor Units, Zero Network)   |
    |  - Event-time solvency, protected goals, category caps, cash ledger |
    |  - Local 7-language parser + verified-facts templates + bidi/RTL    |
    |  - Read-only Checkout & Wishlist | Idempotent Cash Confirm / Undo   |
    +----------------------------------+----------------------------------+
                                       | (optional, explicit consent)
                  +--------------------+--------------------+
                  v                                         v
  [ Cloudflare Worker (backend/) ]              [ Vercel Relay (relay/) ]
  - Serves static SPA + /v1/* API               - Zero-dep egress proxy for
  - /v1/interpret & /v1/explain (strict schema)   ether.fi MCP (403 on CF)
  - /v1/chat (plan or BYOK; live and sample data)
  - /v1/stt (BYOK opt-in PCM -> WAV)
  - /v1/fx/rates, /v1/billing/*, /v1/connect/*
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the complete module map, egress matrix, and security invariants.

---

## Quickstart (30 Seconds)

**Requirements:** Node.js 22+ and npm.

```bash
# 1. Install dependencies for both app and backend
npm run install:all

# 2. Run the app locally (side-by-side G2 simulator + phone at http://localhost:5173/#/demo)
npm run dev

# 3. Typecheck and run all 82 test files (68 app + 14 backend)
npm run typecheck
npm test
```

> **Known failing test:** `pocketcap/tests/m8.submission.test.ts` ("full submission audit passes on this repository") is expected to fail. It audits the whole repository for owner-supplied submission inputs (demo video URL, licence choice, disclosure sign-off) and for internal invariant evidence that is not part of the public tree. All other test files pass.

### Other Useful Commands

```bash
npm run build                  # Build pocketcap/dist (served by Cloudflare Worker static assets)
npm run test:app               # Run all 68 frontend Vitest test files in pocketcap/
npm run test:backend           # Run all 14 backend Vitest test files in backend/
npm --prefix backend run dev   # Run the Cloudflare Worker locally via Wrangler
```

---

## Repository Structure

| Path | Role | Docs |
|---|---|---|
| `pocketcap/` | Even G2 lens shell + Phone companion SPA, deterministic engine, 7-locale i18n, 68 test files | [pocketcap/README.md](pocketcap/README.md) |
| `backend/` | Cloudflare Worker API (`/v1/*`, `/health`) + static asset host, 14 test files | [backend/README.md](backend/README.md) |
| `relay/` | Zero-dependency Vercel serverless relay for ether.fi OAuth/MCP egress | [relay/README.md](relay/README.md) |
| `docs/brand/` | Two Cents brand lockup SVG and PNG assets | [docs/brand/README.md](docs/brand/README.md) |
| `ARCHITECTURE.md` | Full system topology, privacy/egress matrix, and module map | [ARCHITECTURE.md](ARCHITECTURE.md) |
| `SPEC.md` | Original M1–M8 baseline design specification (historical codename PocketCap) | [SPEC.md](SPEC.md) |

---

## Disclosures & Known Limits

### Prior Work
No project work on Two Cents existed before **November 23, 2026**. All code, tests, and design assets were created during the hackathon window.

### AI-Assisted Coding
Code in this repository was authored with AI coding agents under the owner's direction, with independent second-model reviews across milestones and automated test/security gates.

### Honest Limits (Not Claimed as Verified)
- **Physical G2 hardware:** Not yet tested on physical Even G2 glasses.
- **EvenHub Simulator (0.9.5 on WSL):** English, Chinese, Spanish, and French lens cards rendered on 576×288; Hindi, Arabic, and Bengali glyphs were missing in sampled simulator screenshots, WSL PulseAudio returned zero PCM bytes, and touchpad Save did not fire in the tested simulator flow.
- **Paired timing trial:** Latency harness numbers come from desktop browser runs, not a human phone-vs-glasses study.
- **i18n review:** Non-English copy was drafted with AI assistance and has not been checked by native speakers; some non-English lens reason lines fall back to the verdict word while action hints and explanations remain English.
- **Billing mode:** The optional $2/month managed plan (14-day trial) runs in Stripe **test mode** only (`STRIPE_MODE=test`) — no real charges.
- **Exchange connectors:** Live read-only wire formats for Coinbase, Bitpanda, and Bybit include unit tests against documented specs and remain flagged for live-account verification (`backend/CONNECTORS.md`).

---

## License

**GNU Affero General Public License v3.0 only** ([LICENSE](LICENSE), SPDX `AGPL-3.0-only`).

You may use, study, modify and share this code. If you run a modified version as a network service, the AGPL requires you to offer your users the corresponding source code of that version. Third-party dependencies keep their own licences (the two runtime dependencies, `@evenrealities/even_hub_sdk` and `jose`, are MIT and compatible). The AGPL does not grant any trademark rights in the "Two Cents" name or logo.
