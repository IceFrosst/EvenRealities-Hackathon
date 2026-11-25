# PocketCap M3 keyless shell acceptance

- Sonnet wired checkout to the G2 preview and fixed SDK connect-before-listen, push-to-talk/card ordering, and stale Save eligibility. Main-PC reviewer `pocketcap-m3-mMYgmu5P` returned PASS; nine proxy entries confirm `gemini-4-neon-high`.
- Typecheck, production build, whitespace check, and 34 affected shell and bundle tests passed (26 M3 shell, seven M1 shell and one bundle-security test); core's 122 tests passed in the previous checkout-only checkpoint.
- The Pi `verify-local` helper exercised the production preview on desktop and mobile: YES, NO, clarify, no save before NO, idempotent Save, Recheck after synthetic cash, and stale-data refresh, with no horizontal overflow, browser errors, or off-origin checkout requests. Parent inspected both PNGs: the English flow is readable; CJK, Hindi and Bengali selector labels render as missing glyphs in that environment. Resolve and recheck those scripts in M6.
- Verified only with typed or simulated transcripts in the browser harness; no official simulator, physical G2 or live speech claim. M4 cash flow and phone review are next.
