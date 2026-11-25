# PocketCap M3 checkout core — 2026-11-25

- Sonnet implemented the core and addressed two rounds of findings on amount ambiguity, explanation guarding, egress allowlisting, and stale rechecks.
- Typecheck, Vite build, 122 checkout tests, and whitespace checks passed. The running job also passed 22 M2 tests and 18 M1 tests; future isolated M3 fixes require the affected checkout tests only, plus build and typecheck.
- Fresh read-only review PASS: main-PC run `pocketcap-m3-l627BdNz`, with ten ACP proxy entries for `gemini-4-neon-high`. Optional hardening: typed ASCII multiplication shorthand and additional verbal or typographic sign variants.
- Keyless synthetic core only. IA-03 stays pending: next wire and verify the shell's verdict and save/recheck paths; live STT, provider calls, and seven-language support have not been verified.
