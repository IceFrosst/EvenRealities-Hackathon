# PocketCap M6 integration acceptance — 2026-11-25

- **What was accepted:** the reviewed seven-locale library (`src/i18n/checkout/`, from `pocketcap/language` `053d9d4`, logic unchanged) wired into `runCheckout` and `PocketCapCheckoutSession`. Non-English transcripts are parsed by the locale parser; the lens shows the localized verdict word, category label and clarification line; the checkout panel offers labelled simulated fixture phrases per locale and labels the long explanation as English.
- **This is not a full M6 pass.** `IA-06` also requires provider grounding checks, which depend on M5. The plan gate asks for simulator rendering; only headless Chromium was used.
- **Gates (main PC):** typecheck and build pass; `test:i18n` 341/341 (`m6.amount` 230, `m6.category` 60, `m6.strings` 6, `m6.integration` 45); `test:checkout` 148/148; `test:cash` 113/113; `test:m1` 18/18.
- **Live browser, desktop and mobile, production build:** `m6-locales.mjs` 336/336, `m4-app.mjs` 136/136, `m3-checkout.mjs` 70/70; no console, page or network errors. The host has no Chinese, Hindi or Bengali fonts, so Noto fonts were supplied to the test browser from a temporary folder. Screenshots inspected: zh, hi, ar, bn, es, fr on desktop; hi, ar, bn on mobile.
- **Review:** three Neon High runs, each proxy-verified `gemini-4-neon-high`. `8c52c4a4` NEEDS WORK (English category label changed; same phrase in two locales collided in the wishlist). `4d3bdff8` NEEDS WORK (an English transcript containing `|` could still collide with another locale). `5f1e6bc6` PASS.
- **One M3 assertion changed on purpose:** `m3.checkout.test.ts` used to assert that Chinese is unsupported. It now asserts that Chinese with an English category word clarifies with no verdict, and that Lithuanian is refused as unsupported.

## Open, recorded as not supported

1. On non-English verdict cards the lens reason line repeats the verdict word. The specific reason (amount left safe, goal shortfall) is shown only in English in the panel. The library has no translated reason strings.
2. Lens action hints, the M4 "Saved item updated" card and all panel notices are English in every locale.
3. The long explanation is the English verified-facts template for every locale, labelled as English. The English-only provider guard is unchanged.
4. No per-locale provider grounding (M5 is not integrated).
5. Translations and lexicons are agent-drafted, not reviewed by native speakers.
6. Nothing is verified on the official simulator or a physical G2, including glyph shaping. There is no speech input; every transcript is typed or a fixture.
7. A shell constructed with an invalid locale fails at boot; the checkout session itself falls back to English. `checkout/templates.ts` still says "Only English is available in this build." on that unreachable path.
