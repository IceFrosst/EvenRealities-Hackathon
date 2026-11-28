# Two Cents AI chat — design preflight

Status: **pending; no real-data chat implementation or release accepted**. Owner chose explicit consent for full financial context. Existing local notes, deterministic answers, original provider explanation and interpretation policies remain unchanged.

## Proposed first release

Ship phone-only **read-only BYOK chat** first. The user selects a saved OpenAI, Claude, or OpenRouter route; consent is off by default and tied to that provider and disclosure version. Explain Worker transit, provider retention, history handling, and exactly what will be sent. Revoking stops future requests, invalidates local in-flight results, and does not promise to retract data previously sent. No provider or fund actions. Do not enable shared demo-key chat until a separate synthetic-only interface is designed; no production exposure by default.

Build a strict local projection from available consented financial data: balance and cash, dated spending visible to Two Cents, goals and allocations, bills, payday, category limits, and remembered note. State time, currency, freshness and what is missing or truncated. Do not mix sample and live context silently. No account/card identifiers, credentials, raw provider payloads or OAuth/session tokens in prompts; filter accidental sensitive strings, never report raw validation failures. Existing transport authentication remains separate from the prompt. Use a new explicitly gated route with strict schemas and a fixed provider/model policy. Neither relay nor analytics should log prompts, replies or financial payloads. Keep history local and encrypted, no silent plaintext persistence. Provide clear history and disable controls.

The deterministic engine remains the only source of affordability verdicts and local arithmetic. Treat every model response, merchant name and note as untrusted data, render as text, and never execute tool calls or HTML. Phase two can add allowlisted action proposals for goals, payday, recurring bills, limits, and notes, with an exact human-reviewed before/after, explicit confirmation, local validation, atomic writes and rejection on stale/replayed proposals. No transfer or bank write. If one provider lacks a validated contract, leave it unavailable for chat rather than weakening checks.

## Council evidence (2026-11-29, Vilnius)

Workflow `c68cfc30-ffde-46cc-b9cb-3a68417be78a`, blind requirements only. OpenAI `openai-codex/gpt-6.1-sol` (`cf36bda4-2474-4c2a-9214-56ae41e2a834`) and Gemini `antigravity-acp/gemini-4-neon:high` (`11d01ecc-6001-4d41-ab28-d9920e659df7`) completed. Actual Neon verified in ACP proxy log for the run (`20261128-235835`, `gemini-4-neon-high`). Their outputs are preserved in the workflow artifacts `.pi/council/chat-openai.md` and `.pi/council/chat-gemini.md`. Claude `anthropic/claude-fable-5-2` (`cfd9bb25-b889-4f06-a6a9-61b6136f8f8a`) was blocked by weekly quota. Keep that seat pending; no owner waiver yet. The reviews support a read-only first release and separate validated proposal rollout; this document is a draft, not design acceptance.

## Implementation gates (pending)

- Backend: `cd backend && npm run typecheck && npm test -- test/chat.test.ts` — reject missing BYOK and schema extras before upstream; assert prompt excludes credentials and identifier fields; no shared-key route for personal content, no raw error/log output.
- App: `cd pocketcap && npm run typecheck && npm run build && ./node_modules/.bin/vitest run tests/aiChat.test.ts tests/spendingNote.test.ts` — no consent means zero egress; provider switch/revoke rejects stale responses; payload uses only consented current data; missing sources remain missing; no changes to old request shapes; encrypted storage only.
- Browser: exercise deny/revoke, provider change, history clear, missing data, plain-text rendering and untouched budget state on desktop/mobile. For proposals, prove no write before confirmation, exact atomic mutation after confirmation, and all stale, duplicate, invalid and cross-source cases leave the budget untouched.
