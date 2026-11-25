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
2. Speech-to-text is wired with a MOCK route only (see below). No audio has been recognised by anything; real speech output per locale is unverified.
3. The route selector is in the checkout panel, not in the phone settings section where `SPEC.md` places provider settings. The explanation is shown on the phone-side panel only, never on the lens.
4. Per-locale provider grounding (M6): non-English locales make zero provider calls.

## Follow-up hardening, non-blocking

- `scripts/explainProxy.ts`: guard `res.headersSent` in the upstream `end` handler and cap the request body before piping (the BFF already answers 413).
- `src/bff/server.ts` passes no `timeoutMs`, so the upstream timeout is fixed at 2.5 s and the BFF's own 504 path has no integration test.
- Tests to add: zero BFF calls for `REFRESH_REQUIRED` and for rechecks on a provider route; proxy cases for `evil.localhost`, `OPTIONS`, `//v1/explain` and an oversized body. Proxy tests leave temp folders behind.
- `bff:mock` relies on `vite-node` as a transitive dependency of `vitest`. The keyless-bundle test needs `dist/` built with the flag unset.
- `setExplainRoute` affects the next checkout only.

## Speech path with a mock route — added 2026-11-25

- **Scope, by owner decision:** MOCK speech route only. It returns scripted text and does not recognise audio. No key, no real provider.
- **What was accepted:** `src/shell/speechCheckout.ts` sends a completed press-to-talk clip to `POST /v1/stt` only while a session-only opt-in is on (default off, not persisted), once, with no retry, then runs the returned transcript through the normal deterministic checkout. Any newer action (typed or fixture checkout, recheck on the glasses or the phone, language switch, synthetic change, new capture, consent off) supersedes a clip in flight; the controller never presents its own card over a newer one. Audio bytes never reach a view, a log or an error message. The panel has the opt-in box, a disclosure, a status line and a label on spoken results; the lens cards and hints say mock speech.
- **Proxy:** `scripts/explainProxy.ts` also forwards `POST /v1/stt` (octet-stream only, consent header only) under the same Host/Origin rules, with body caps, read and upstream timeouts.
- **Run it:** start the mock BFF with `POCKETCAP_MOCK_STT=1` (optional `POCKETCAP_MOCK_STT_SCRIPT="phrase|phrase|!http_error"`), then the mock-mode dev server as above.
- **Gates:** typecheck and build pass; `test:privacy` 106/106 (`m5.explain` 6, `m5.stt` 6, `m5.proxy` 29, `m5.integration` 14, `m5.speech` 51); `test:checkout` 148/148; `test:cash` 113/113; `test:i18n` 341/341; `test:m1` 18/18.
- **Live browser, desktop and mobile:** `m5-speech.mjs` mock mode 62/62 per profile (opt-in off: zero requests; on: one request per clip; spoken NO, YES, a scripted failing clip, CLARIFY) and keyless mode 46/46; `m5-explain.mjs` mock 116/116 and keyless 60/60; `m6-locales.mjs` 336/336; `m4-app.mjs` 136/136; `m3-checkout.mjs` 70/70.
- **Review:** three Neon High runs, each proxy-verified `gemini-4-neon-high`. `77e1df92` NEEDS WORK (a late transcript overwrote newer results; consent off mid-send left the lens on "Sending clip"). `59772bb7` NEEDS WORK (the same races while a newer card render was pending; staleness and identical repeats not detected). `911983cc` PASS.

### Open, non-blocking

- The test harness sends a 0.1 s synthetic clip. Nothing here proves real audio capture quality or real transcription.
- After a failed clip the panel keeps the previous result (Save disabled) while the lens and status line say nothing was checked.
- The opt-in is one switch per session, not a prompt per clip. Speech cards and hints are English in every locale.
- The controller duplicates the BFF's minimum clip length; `server.ts` has a fixed 8 s speech timeout.
- A subscriber that synchronously changes consent or submits inside the `SENDING` notification could still trigger a send (not reachable from the app page). If `submitTranscript` ever threw after a transcript arrived, the lens would stay on "Sending clip". `presentCard` calls have no `.catch` for a bridge adapter that throws.
- Pre-existing shell timing: a very fast second press-and-release while a newer render is pending can still start a capture.
