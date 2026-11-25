# PocketCap

## What it is

PocketCap is a prototype for Even G2 smart glasses. Type a purchase, such as "headphones for 150 euros", to check it against your own rules. The browser's lens preview shows YES, NO, CLARIFY or REFRESH_REQUIRED. A phone page lets you review the month and set budgets and bills. This is not financial advice. No money is held or moved. All data is synthetic. "PocketCap" is the working name.

## Status at a glance

Every provider route and the speech route are mocks. Full official simulator coverage is not verified. G2 hardware has not been tested. The lists below come from `claims.json`, which links tested statements to their evidence.

<!-- status:begin (generated from claims.json; run `npm --prefix pocketcap run audit:submission -- --write-readme`) -->
### Works and is tested

- `verdict-deterministic-eur-cents`: Each verdict is computed by fixed integer-cent EUR rules, and the same inputs always give the same answer.
- `goal-protection`: A purchase that would push a savings goal below its protected amount gets a NO.
- `read-only-checkout`: A purchase check never changes balances, spending or saved items.
- `save-for-later-and-recheck`: A NO can be saved for later and rechecked without changing any balance, and a repeated tap saves only once.
- `cash-preview-confirm-undo`: Cash spending is typed in. A preview changes no balance. Tests cover repeated confirm and undo without counting either twice.
- `phone-setup-review-ui`: The phone page logic covers the monthly summary, category limits, bills, profile edits and typed cash logging on synthetic data.
- `shared-session-glasses-phone`: The glasses checkout preview and phone page share one in-memory session. An item saved from checkout appears on the phone, phone rechecks update that session, and cash logged on the phone updates the balance used by checkout.
- `seven-locale-parsing-clarify`: Tests cover parsing EUR amounts and categories in seven languages (en, zh, hi, es, ar, fr, bn). The tested missing or ambiguous inputs ask for clarification instead of guessing.
- `lens-limits-and-bidi`: Layout tests check lens container coordinates within 576×288, a 999 UTF-8 byte limit per text container, and a 36 display-unit line heuristic across seven scripts. Arabic amounts are wrapped in Unicode bidi isolates. These tests do not check pixel fit or glyph shaping.
- `keyless-default-no-bff-call`: The default build is keyless: tests find no BFF or provider calls, and the built files contain no /v1 routes, provider hostnames or matched secret patterns.
- `dev-proxy-guarded`: The optional Vite dev proxy requires a loopback target. It forwards only POST /v1/explain and POST /v1/stt from a loopback Host, and refuses foreign origins, non-loopback hosts, and other routes or methods.
- `synthetic-session-data`: Budget snapshots are synthetic, with no real-data mode in the schema. Static tests check that the phone module does not reference localStorage, sessionStorage or indexedDB.

### Works only against mocks or in the harness

- `explain-via-local-bff-mock`: The local mock server can return English explanations from scripted stand-ins for Claude, ChatGPT or OpenRouter. These appear only in the panel, never on the lens.
- `explain-allowlisted-facts`: Mock-route tests check that only allowlisted verdict facts, including reason, category, locale, data mode and EUR figures, are sent to the local explanation route. The server rejects extra or personal fields.
- `explain-single-provider-no-switching`: For an English panel explanation, only the selected mock provider is called. On failure the panel shows its own template instead of switching providers.
- `explain-guard-checked`: In mock tests, contradictory or invented figures in an English panel explanation trigger a fallback to the verified-facts template. The verdict and amount stay unchanged.
- `speech-opt-in-mock`: In mock mode, speech is opt-in and clips go only to a local mock route that returns scripted text. It does not recognise the audio.
- `latency-harness`: A latency harness times the app in a desktop browser against mocks, and its numbers are not device, simulator, provider or speech latency.

### Not verified / not in this build

- `official-simulator`: Full official simulator coverage is not verified: some lens scripts did not render, and a microphone capture and touchpad Save did not pass.
- `g2-hardware`: Nothing has been run on Even G2 glasses.
- `live-providers`: No real Claude, ChatGPT or OpenRouter call has been made, and no real key was used.
- `real-speech-recognition`: No real audio has been recognised.
- `native-speaker-review`: The translations were drafted by an AI agent and no native speaker has checked them.
- `phone-vs-glasses-trial`: No paired trial of phone against glasses has been run, so there is no timing comparison.
- `full-translation-of-reason-lines`: On non-English YES and NO cards, the lens reason line repeats the verdict word. Action hints, notices, speech cards and explanations remain in English.
- `live-revolut`: Live Revolut and real bank data are not in this build.

<!-- status:end -->

## Requirements

- Node.js and npm. The code was developed with Node.js 22 and npm 10. Other versions are untested.
- A desktop browser to open the app.
- Git, to clone the repository.
- Playwright, only for the browser scripts. It is not a dependency of this project.
- Internet access only for `npm ci`, which uses the public npm registry.
- No API keys. The app needs none.

## Setup and run in keyless mode

Keyless mode is the default. The app does not contact the local backend or model providers and uses built-in synthetic data.

```bash
git clone <this repository>
cd <the cloned folder>/pocketcap
npm ci
npm run dev
```

Open the address that Vite prints (normally http://localhost:5173). To build and preview with `VITE_POCKETCAP_BFF` unset:

```bash
npm run build
npm run preview
```

In this mode the explanation route is "keyless": the app shows its own verified-facts text. The speech consent box stays disabled.

## Optional mock mode

Mock mode lets you try the explanation route and the speech route without any key. These are mock routes. A mock server on your machine answers with fixed text. No real provider is contacted. The speech route returns scripted text and does not recognise audio.

Terminal 1, from the `pocketcap` folder. This starts the mock server on port 8787:

```bash
POCKETCAP_BFF_PORT=8787 POCKETCAP_MOCK_STT=1 npm run bff:mock
```

Terminal 2, from the `pocketcap` folder. This starts the dev server with the guarded dev proxy:

```bash
POCKETCAP_BFF_PROXY_TARGET=http://127.0.0.1:8787 VITE_POCKETCAP_BFF=mock ./node_modules/.bin/vite --host 127.0.0.1 --port 5173 --strictPort
```

Open http://127.0.0.1:5173. The commands above use POSIX shell syntax. The header of `scripts/mock-bff.ts` lists variables that script a failure, such as `POCKETCAP_MOCK_FAIL`.

## Tests and browser scripts

Run these from the `pocketcap` folder. Build first with `VITE_POCKETCAP_BFF` unset (`npm run build`), because some tests read the built `dist` folder.

```bash
npm run typecheck
npm run test:m1        # contracts, seven-script layout, cold start, bundle scan
npm run test:engine    # money rules
npm run test:checkout  # checkout loop, save for later, recheck
npm run test:cash      # cash preview, confirm, undo, phone page
npm run test:privacy   # explanation routes (mock), dev proxy, speech (mock)
npm run test:i18n      # seven-locale parsing and rendering
npm run test:bench     # latency harness
npm run test:submission  # submission audit
```

`npm run test:submission` is expected to fail until the owner fills in `submission.json` and the remaining milestone checks pass. Run `npm run audit:submission` to see the list of what is missing.

The browser scripts are in `tests/browser/`. They are not part of the vitest runs. Each file starts with commands to run from the repository root. They need Playwright: set `PLAYWRIGHT_MODULE` to the path of an installed `playwright` package.

## Privacy and data

- All data is synthetic. There is no real-data mode.
- The phone module does not reference localStorage, sessionStorage or IndexedDB.
- In keyless mode no audio or decision data is sent to the backend or providers.
- Optional mock explanation route: the app sends only allowlisted verdict facts to the local mock server. It sends no transcript or names. The server refuses extra fields. Explanations are English-only and appear in the panel, not on the lens.
- Opt-in speech route: with the consent box on, the app sends the audio clip to the local mock server. The mock returns scripted text. It does not recognise the audio.
- The server code contains real provider addresses. They have never been called, and no key was ever used.
- Live Revolut and real bank data are not in this build.

## Disclosures

<!-- disclosures:begin (rendered from submission.json; run `npm --prefix pocketcap run audit:submission -- --write-readme`) -->
### Prior work

OWNER INPUT REQUIRED: priorWorkDisclosure

### AI-assisted coding

The code in this repository was written with AI coding agents under the owner's direction. The milestone changes were reviewed by a second AI model before they were merged.

OWNER INPUT REQUIRED: aiAssistedCodingDisclosure.confirmedByOwner

### Submission details

- Product name: OWNER INPUT REQUIRED: productName
- Demo video: OWNER INPUT REQUIRED: demoVideoUrl
- Licence: OWNER INPUT REQUIRED: licence
- Public repository: OWNER INPUT REQUIRED: publicRepoUrl
- Submission scope: OWNER INPUT REQUIRED: submissionScope
- Owner confirmed at: OWNER INPUT REQUIRED: ownerConfirmedAtIso
- Invariant waivers: none
<!-- disclosures:end -->

## Known limits

- EvenHub Simulator 0.9.5 on WSL opened the app and rendered sampled English, Chinese, Spanish and French cards on its 576×288 lens. Hindi, Arabic and Bengali glyphs were missing from the sampled lens screenshots. The browser panel and the simulator lens use different renderers; host fonts may help browser text, but are not a verified fix for the lens.
- Simulator press and release reached the app, but the WSL audio backend returned zero bytes. The simulator touchpad click reached the bridge but did not save the item in the tested flow. Neither is a hardware result.
- Every provider route and the speech route are mocks. No real audio has been recognised.
- No paired trial of phone against glasses has been run. The latency numbers come from a desktop browser harness and say nothing about glasses.
- On non-English YES and NO cards, the lens reason line repeats the verdict word. Action hints, notices, speech cards and explanations remain in English.
- The translations were drafted by an AI agent. No native speaker has checked them.
- Cash spending is entered by typing.
