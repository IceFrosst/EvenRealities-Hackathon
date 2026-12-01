# Speech to text (`POST /v1/stt`)

Real speech to text for Two Cents, with the user's **own** API key (BYOK) or the Two Cents Plan (§5). The Worker receives one short clip of raw PCM,
wraps it in a WAV container in memory, and sends it with the user's key to the provider's **pinned** transcription URL
and **pinned** model. It returns `{ text, provider }` and nothing else. All facts below were read on the official pages
on **2026-11-26**; verify again before changing a pin.

## 1. Which BYOK providers can transcribe

| Provider | Speech to text we can call? | Endpoint | Source |
| --- | --- | --- | --- |
| OpenAI | **Yes** | `POST https://api.openai.com/v1/audio/transcriptions` (multipart) | <https://platform.openai.com/docs/guides/speech-to-text> |
| OpenRouter | **Yes** (dedicated STT endpoint, also OpenAI-style multipart) | `POST https://openrouter.ai/api/v1/audio/transcriptions` | <https://openrouter.ai/docs/guides/overview/multimodal/speech-to-text> |
| Anthropic | **No** | none | <https://platform.claude.com/docs/en/build-with-claude/overview> |

### OpenAI (verified)
- Endpoint `/v1/audio/transcriptions`, `multipart/form-data`, fields `file` + `model` (+ optional hints).
  Source: <https://platform.openai.com/docs/guides/speech-to-text> ("Send the audio file to `/v1/audio/transcriptions`").
- File limit **25 MB**; accepted formats `flac, mp3, mp4, mpeg, mpga, m4a, ogg, wav, webm` (same page). Our clip is at most
  480 000 bytes of PCM (+44 header), far below the cap.
- **Current model: `gpt-transcribe`** ("the recommended model for transcribing recorded speech in its original language",
  same page; model page <https://platform.openai.com/docs/models/gpt-transcribe>). Response: `{ "text": "...", "languages": [{ "code": "fr" }] }`.
- **Deprecated:** `whisper-1`, `gpt-4o-transcribe`, **`gpt-4o-mini-transcribe`** (the model the old mock adapter in
  `pocketcap/src/bff/stt.ts` uses), `gpt-4o-transcribe-diarize` "will shut down on **February 26, 2027**" (same page;
  deprecation notice <https://platform.openai.com/docs/deprecations#2026-08-26-transcription-models>). We therefore do
  **not** pin `gpt-4o-mini-transcribe`.
- Language hint: for `gpt-transcribe` the field is **`languages`** (array, sent as `languages[]` in multipart) and "replaces the
  singular `language` field. Don't send both fields". Codes: ISO 639-1 (`en`, `es`, `fr`...), selected ISO 639-3, and `zh-cn/zh-tw/zh-hk`;
  "the API rejects unsupported or incorrectly formatted language codes" (same page, "Supported languages"). A hint, not a restriction.
- Pricing: **$0.0045 per minute** for `gpt-transcribe` (model page; pricing table <https://platform.openai.com/docs/pricing>:
  `gpt-transcribe` $0.0045/min, `gpt-4o-mini-transcribe` $0.003/min (deprecated), `gpt-4o-transcribe` $0.006/min, Whisper $0.006/min).
  A 15 s clip costs about **$0.0011**. The user pays (BYOK).

### OpenRouter (verified)
- Dedicated STT endpoint `POST /api/v1/audio/transcriptions`. Primary documented body is JSON:
  `{ model, input_audio: { data: <base64 raw bytes>, format: "wav" }, language? }`; it "also accepts OpenAI-style
  `multipart/form-data`". `language` is an ISO-639-1 code, auto-detected if omitted. Multipart uploads are limited to 25 MB.
  Source: <https://openrouter.ai/docs/guides/overview/multimodal/speech-to-text>; overview
  <https://openrouter.ai/docs/features/multimodal/audio> ("Dedicated Speech-to-Text (`POST /api/v1/audio/transcriptions`)").
- Model discovery `GET https://openrouter.ai/api/v1/models?output_modalities=transcription` lists, among others,
  **`openai/gpt-transcribe`** at `0.000075` USD per second of audio (= $0.0045/min, the same price as OpenAI direct), plus
  `openai/gpt-4o-mini-transcribe`, `openai/whisper-large-v3`, `elevenlabs/scribe-v2`, `deepgram/nova-3`, `google/gemini-3.5-transcribe`, ...
- Audio input to chat models (`/api/v1/responses` with `input_audio`) also exists but is for analysis/Q&A, not transcription; we do not use it.
- Response: `{ "text": "...", "usage": { "seconds", "cost" } }`.
- Not independently confirmed in the docs: whether OpenRouter maps its single `language` field to OpenAI's `gpt-transcribe`
  `languages[]`. If it ignores it, the model auto-detects (still works). See "Open risks".

### Anthropic (verified: no audio input)
The Messages API reference (<https://platform.claude.com/docs/en/api/messages>) has no audio content block (zero occurrences of
"audio"; content types are text, image, document, tool blocks), and the features overview
(<https://platform.claude.com/docs/en/build-with-claude/overview>) lists no speech or audio feature. Claude therefore **cannot
transcribe**. A saved Claude key gets the message **"Voice needs an OpenAI key (or switch provider)."** (Worker: `400 provider_unsupported`,
phone: blocked before any request). We never fake it and never silently use another provider's key.

## 2. Pinned choices

| Provider | URL (pinned) | Model (pinned) | Price | Request body |
| --- | --- | --- | --- | --- |
| `openai` | `https://api.openai.com/v1/audio/transcriptions` | `gpt-transcribe` | $0.0045 / min | multipart: `model`, `languages[]`, `file` (`clip.wav`, `audio/wav`) |
| `openrouter` | `https://openrouter.ai/api/v1/audio/transcriptions` | `openai/gpt-transcribe` | $0.0045 / min | JSON: `model`, `input_audio {data: base64 wav, format: "wav"}`, `language` |
| `anthropic` | none | none | n/a | rejected with `400 provider_unsupported` |

Same underlying model on both, so one accuracy profile, the cheapest current non-deprecated OpenAI option, and no model id
is ever taken from the request. Constants live in `src/stt.ts` (`OPENAI_STT_*`, `OPENROUTER_STT_*`); a unit test pins each URL and model.
The OpenRouter STT request sends only `authorization` and `content-type` (no attribution headers).

### Multilingual quality for the 7 app locales (en zh hi es ar fr bn)
OpenAI's pages state that `gpt-transcribe` is built for "multilingual audio" and accepts ISO 639-1 hints, and that the API
"identifies any languages that the model can reliably detect". **OpenAI publishes no per-language accuracy figures for
`gpt-transcribe` on these pages**, and the Whisper guidance is that "accuracy varies by language"
(<https://platform.openai.com/docs/guides/speech-to-text>, "Supported languages"). All seven locale codes are valid ISO 639-1
codes, so each is sent as the hint unchanged (`LANGUAGE_HINT` in `src/stt.ts`). We make **no accuracy claim** for hi, ar, bn
(lower-resource languages are the likely weak spots); a wrong transcript still has to survive the closed-world gate and the amount
validator on the phone, so the worst case is CLARIFY, never a wrong verdict.

The `language` hint comes from the app locale: the phone sends it in the `x-pocketcap-locale` header; the Worker validates it
against the 7 locales (anything else is `400`).

## 3. Even SDK audio format (what the phone captures)
- `pocketcap/src/shell/constants.ts`: `PCM_SAMPLE_RATE_HZ = 16000`, `PCM_BYTES_PER_SAMPLE = 2`, `MAX_MIC_CAPTURE_MS = 15000`.
- `pocketcap/src/shell/micCapture.ts` accumulates `AudioEvent.audioPcm` frames: **16 kHz, signed 16-bit little-endian, mono**, at most 15 s
  = **480 000 bytes**. This matches Even's docs (<https://hub.evenrealities.com/docs/build/device-apis>, Audio: "16 kHz s16le mono PCM", 100 ms / 3 200 byte frames).
- Even provides **no** speech-to-text of its own: the SDK only delivers raw PCM and the official `asr` template is a blank BYO-STT stub.
- The providers want a container, so the **Worker** wraps the PCM in a canonical 44-byte RIFF/WAVE header (PCM, 1 channel, 16 000 Hz,
  16-bit; `wrapPcmAsWav` in `src/stt.ts`, same layout as the mock BFF adapter) in memory. The phone sends the raw PCM (`application/octet-stream`).

## 4. The route

```
POST /v1/stt
content-type: application/octet-stream        (raw s16le mono 16 kHz PCM)
x-pocketcap-stt-consent: granted               (exactly this value, else 403 consent_required)
x-pocketcap-locale: en|zh|hi|es|ar|fr|bn       (else 400)
x-user-ai-provider: openai|openrouter|anthropic
x-user-ai-key: <the user's key>                (strict per-provider format, see byok.ts)
```

Order of checks: per-IP limiter (`RATE_LIMITER`) -> consent -> locale -> content type -> BYOK headers -> provider support -> content-length
-> BYOK limiter / daily counter -> **streamed** body read capped at `480000` bytes -> length rules -> upstream call.

| Result | Status | Body |
| --- | --- | --- |
| ok | 200 | `{ "text": "...", "provider": "openai" \| "openrouter" }` and nothing else |
| consent header missing/other | 403 | `{ "error": "consent_required" }` |
| bad locale / content type / malformed BYOK headers / PCM < 3 200 B or odd length | 400 | `{ "error": "invalid_request" }` |
| Anthropic key | 400 | `{ "error": "provider_unsupported" }` |
| no user key and server-key flag off | 401 | `{ "error": "key_required" }` |
| over 480 000 bytes (declared or streamed) | 413 | `{ "error": "payload_too_large" }` |
| upstream 401/403 (user key) | 401 | `{ "error": "key_rejected" }` |
| upstream 429/402 (user key) | 429 | `{ "error": "key_quota" }` |
| upstream timeout (8 s) | 504 | `{ "error": "upstream_timeout" }` |
| any other upstream failure, unusable reply | 502 | `{ "error": "upstream_error" }` |
| provider answered but the cleaned text is empty | 502 | `{ "error": "no_text" }` |

`text` is cleaned: control (Cc), format (Cf), surrogate/private/unassigned characters removed, line and paragraph separators become spaces,
whitespace collapsed, trimmed, capped at **300** characters (by code point). No audio, key or provider text is logged (only an
upstream status number on failure), stored, cached (`cache-control: no-store`) or echoed. CORS allow-headers include
`x-pocketcap-stt-consent` and `x-pocketcap-locale`.

## 5. Server-key path (Two Cents Plan)
`STT_SERVER_KEY_ENABLED=1` lets a request **without** a user key use the Worker's own AI key: **OpenRouter** (`OPENROUTER_API_KEY`,
`openai/gpt-transcribe`) when set, otherwise `OPENAI_API_KEY` (`gpt-transcribe`).
- Default (unset, or anything other than exactly `"1"`): such a request gets `401 key_required`; no server key is ever used for speech.
- Enabled: the request needs a trialing/active plan when `PLAN_GATE=1` and billing is configured (header `x-two-cents-sub`, else
  `402 plan_required`), counts toward the global `DAILY_REQUEST_CAP` on the hosted provider's counter (`openrouter` or `openai`), and
  upstream failures are never remapped to `key_rejected`/`key_quota` (the user's key is not involved): generic `502`. No hosted server key
  configured: `401 key_required`.
- BYOK requests bypass the plan gate and the server cap. The audio is never stored or logged, with either mode.

## 6. Open risks
- **Packaged app origin (UNVERIFIED, needs a real-device check).** What the docs say: the app is "a WebView the Even Realities App hosts"
  (Chromium on Android, WKWebView on iOS; <https://hub.evenrealities.com/docs/get-started/architecture>); outbound requests must pass the
  `app.json` `network.whitelist` (full origins, no wildcards) **and** normal browser CORS; the CORS examples say
  `Access-Control-Allow-Origin: *  # or specifically the WebView origin if you can identify it`
  (<https://hub.evenrealities.com/docs/build/networking>, <https://hub.evenrealities.com/docs/ship/packaging>). **No Even page states the origin
  (scheme/host) a packaged `.ehpk` page is served from.** Consequences for us: (1) the same-origin assumption (relative `/v1/...`, Worker
  serves the app, `ALLOWED_ORIGINS=""`) holds for the hosted web app but is **not** established inside the Even WebView, where a relative
  URL would resolve against the WebView's own origin, not the Worker; (2) the Worker allows only exact origins and never `*`, so a request
  from an unknown WebView origin would be answered without `Access-Control-Allow-Origin` and dropped. Smallest fix once the origin is
  known (not implemented because it would be a guess): an absolute API base URL constant for the transport in `pocketcap/src/main.ts`
  (`createFetchTransport(API_BASE, ...)`, now `''`) plus that origin in `ALLOWED_ORIGINS`. `pocketcap/app.json` now declares the `network`
  permission whitelisting `https://two-cents-backend.two-cents-backend.workers.dev` (the Worker URL given by the owner; confirm it is the real deployed host).
  **Update (1.0.1): point (2) no longer applies.** The Worker now answers every origin on `/v1/*` and `/health` with
  `access-control-allow-origin: *` (never credentials) and has no origin gate, so an unknown or `null` WebView origin can read the
  answers; `ALLOWED_ORIGINS` is only the ether.fi redirect list. See README "CORS". The absolute API base (point 1) is the app's side.
- OpenRouter `language` -> `gpt-transcribe` mapping unconfirmed (hint may be ignored; detection still works).
- `gpt-transcribe` per-language accuracy for hi/ar/bn is unpublished.
- Live provider calls were **not** made (no keys, by instruction); request shapes follow the docs and are covered by mocked-fetch tests only.
