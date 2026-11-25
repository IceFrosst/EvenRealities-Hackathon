# PocketCap M5 mock-route integration acceptance — 2026-11-25

- **Scope, by owner decision:** MOCK provider routes only. No real API key was used and no real provider was contacted. This is **not** an M5 pass: the M5 gate requires live verification of the Claude, OpenAI and OpenRouter routes.
- **What was accepted:**
  - The reviewed provider lane (`src/bff/`, from `pocketcap/provider` `6b03c9f`, unchanged).
  - `src/bff/mockUpstream.ts`: a deterministic stand-in for the three provider APIs with scripted failures and placeholder keys.
  - The checkout session asks the local BFF for one explanation sentence after the verdict is already shown. The explanation can never change the verdict, amounts, lens card or wishlist; a late answer for a superseded result is dropped.
  - Panel: route selector, `MOCK ROUTES` / `KEYLESS ONLY` badge, disclosure line, explanation with its source.
  - `scripts/mock-bff.ts` (`npm --prefix pocketcap run bff:mock`) and a guarded dev proxy (`scripts/explainProxy.ts`, enabled only by `POCKETCAP_BFF_PROXY_TARGET`).
- **Build modes:** provider routes exist only when the client is built or served with `VITE_POCKETCAP_BFF=mock`. With the flag unset (the default and the production build) the app is keyless and contains no BFF call. The value `live` does nothing.
- **Run the mock mode locally (two terminals, repo root):**
  1. `POCKETCAP_BFF_PORT=8787 npm --prefix pocketcap run bff:mock`
  2. `(cd pocketcap && POCKETCAP_BFF_PROXY_TARGET=http://127.0.0.1:8787 VITE_POCKETCAP_BFF=mock ./node_modules/.bin/vite --host 127.0.0.1 --port 5173 --strictPort)`
- **Gates (main PC):** typecheck and build pass; `test:privacy` 37/37 (`m5.explain` 6, `m5.stt` 6, `m5.integration` 12, `m5.proxy` 13); `test:checkout` 148/148; `test:cash` 113/113; `test:i18n` 341/341; `test:m1` 18/18.
- **Live browser, desktop and mobile:** `m5-explain.mjs` keyless mode against the production build 60/60; mock mode against the mock dev server and mock BFF with a scripted ChatGPT error and OpenRouter contradiction 116/116; `m6-locales.mjs` 336/336; `m4-app.mjs` 136/136; `m3-checkout.mjs` 70/70. Screenshots of the Claude answer, the ChatGPT fallback and the keyless build were inspected on both viewports.
- **Review:** Neon High run `2d364c95` returned PASS with no blockers within the mock-route scope, including an audit of the proxy against cross-site and DNS-rebinding requests; 14 ACP proxy log entries verified `gemini-4-neon-high`.

## Open before M5 can be accepted

1. Live verification of all three provider routes with real keys, including real response formats and outbound payload inspection.
2. Speech-to-text is not wired. The adapter exists with mocked tests only; every transcript is typed or a fixture.
3. The route selector is in the checkout panel, not in the phone settings section where `SPEC.md` places provider settings. The explanation is shown on the phone-side panel only, never on the lens.
4. Per-locale provider grounding (M6): non-English locales make zero provider calls.

## Follow-up hardening, non-blocking

- `scripts/explainProxy.ts`: guard `res.headersSent` in the upstream `end` handler and cap the request body before piping (the BFF already answers 413).
- `src/bff/server.ts` passes no `timeoutMs`, so the upstream timeout is fixed at 2.5 s and the BFF's own 504 path has no integration test.
- Tests to add: zero BFF calls for `REFRESH_REQUIRED` and for rechecks on a provider route; proxy cases for `evil.localhost`, `OPTIONS`, `//v1/explain` and an oversized body. Proxy tests leave temp folders behind.
- `bff:mock` relies on `vite-node` as a transitive dependency of `vitest`. The keyless-bundle test needs `dist/` built with the flag unset.
- `setExplainRoute` affects the next checkout only.
