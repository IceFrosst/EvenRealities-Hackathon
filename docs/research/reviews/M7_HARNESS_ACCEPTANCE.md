# PocketCap M7 latency harness acceptance — 2026-11-25

- **This is a partial M7.** Accepted: the instrumentation and the harness. Not done, and not possible on this machine: Even G2 hardware runs, official-simulator runs, live provider and live speech latency, and the paired phone-versus-glasses trial. `IA-07` is recorded as partial, not passed.
- **What was accepted:**
  - `src/bench/latency.ts`: a passive recorder (subscribes only; durations, labels and lengths, never transcript text or audio) timing menu-to-ready, input-to-card, speech-end-to-card with its transcript and card parts, and card-to-explanation, each separately. Card latency is independent of the explanation.
  - `src/bench/report.ts`: labelled runs that cannot be recorded or rendered without labels; an automated run cannot be labelled hardware, simulator, phone, live routes or live speech; harness tables always carry a caveat; the paired comparison renders only a result produced by `comparePaired` from two human-collected runs with the same task list and the same measure.
  - `scripts/bench.ts` (`npm --prefix pocketcap run bench:harness`), `tests/browser/m7-latency.mjs`, and the `?bench=1` page hook (nothing is attached or exposed without it).
  - `docs/research/bench/PAIRED_TRIAL_PROTOCOL.md`: the human protocol, cold start as the primary measure.
- **Results snapshot:** `docs/research/bench/M7_HARNESS_RESULTS.md`. Harness overhead only.
- **Gates (main PC):** typecheck and build pass; `test:bench` 63/63; `test:privacy` 106/106; `test:checkout` 148/148; `test:cash` 113/113; `test:i18n` 341/341; `test:m1` 18/18.
- **Live browser:** `m7-latency.mjs` mock 16/16 and keyless 12/12; `m5-speech.mjs` mock 62/62 per profile and keyless 46/46; `m5-explain.mjs` mock 116/116 and keyless 60/60; `m6-locales.mjs` 336/336; `m4-app.mjs` 136/136; `m3-checkout.mjs` 70/70.
- **Review:** two Neon High runs, each proxy-verified `gemini-4-neon-high`. `cddbef38` NEEDS WORK (the paired table and a run heading could be rendered from hand-built or invalid objects). `3a63bc5c` PASS.

## Open before M7 can be accepted

1. Run the paired phone-versus-glasses protocol with the glasses (a person, a stopwatch or screen recording, at least 10 trials per device per task).
2. Measure on the official simulator and on hardware, with real speech and real providers.

## Known limits and follow-ups, non-blocking

- "Human-collected" is a claim made by whoever fills in a results file; the code cannot verify it. The human caveat states it as fact and should say "reported as human-collected".
- Menu-to-ready starts at shell construction, input-to-card at a driver mark, speech-end at the shell's capture event.
- A hand-written keyless run could still claim a speech input method; neither script produces one.
- Single-run validation does not reject duplicate task ids; `error: true` with a time is accepted and ignored; one stale comment on `ManualTrial.elapsedMs`.
- The plan also mentions verdict-to-save as a separate measure; the protocol has two measures, not three.
- The recorder module is bundled into the client (about 5 kB) even when `?bench=1` is absent.
