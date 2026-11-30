# Media notes

All files recaptured 2026-11-30 after the 19:30 UTC redeploy (category limits apply only to the matching category; stale data shows REFRESH without an AI call), from the live demo (https://two-cents-backend.two-cents-backend.workers.dev/#/demo), sample data, a fresh browser context per scenario. AI answers can vary. Lens PNGs are the lens figure only (device scale factor 2).

| File | Steps | Lens text (alt text) |
|---|---|---|
| lens-ai-no-fx.png | Say `headphones for $150`, Ask | NO · $150 ≈ €137.69 / $150 is about €137.69, exceeding your €50 safe-to-spend balance. / Tap: Save for later |
| lens-ai-no.png | Say `headphones for 150 euros`, Ask | NO · €150 / The headphones exceed your €50 safe-to-spend balance. / Tap: Save for later |
| lens-ai-saved.png | Same, then the Tap chip (Session) | NO · €150 / The headphones exceed your €50 safe-to-spend balance. / Saved for later |
| lens-ai-yes.png | Say `groceries 18.50`, Ask | YES · €18.50 / It fits your safe-to-spend balance and grocery limit, though it exceeds one day's allowance. / Hold to ask again |
| lens-ai-spoken.png | Say `seventy five euros for shoes`, Ask (spelled-out price read as €75) | NO · €75 / The shoes cost €25 more than your €50 safe-to-spend balance. / Tap: Save for later |
| lens-ai-limit.png (new) | Say `birthday gift 25 euros`, Ask | NO · €25 / The gift exceeds your €20 remaining Treats & fun limit by €5. / Tap: Save for later |
| lens-yes-payday.png | Chip "Payday came early: +€200", then `headphones for 150 euros`, Ask | YES · €150 / It fits your safe-to-spend balance and electronics limit, leaving €100 until payday. / Hold to ask again |
| lens-refresh.png | Chip "Bank data is out of date", then `coffee for 3 euros`, Ask (no AI call) | REFRESH · €3.00 · Dining / Data uncertain: refresh first / Hold to ask again |
| lens-clarify.png (replaced) | Say `headphones`, Ask (AI answer) | CLARIFY · price? / How much do the headphones cost? / Hold to ask again |
| lens-session.png | Fresh page; chips Tonight, fifty euros, Drinks, twelve, Taxi, forty-five | NO · €7 over / + taxi €45.00 / Tap: drop · Double tap: end |
| lens-personalise.png | Fresh page; Change chip "Dining limit, 200 euros" | CHANGE · Dining limit €200 / Cost: €80 more a month / Tap: apply · Hold: say again |
| lens-personalise-done.png | Then the Tap chip | DONE · Dining limit €200 / Cost: €80 more a month / Tap: undo (5 s) |
| two-cents-demo.gif | Playwright video (1280x1500 viewport, cropped to lens + Say box + chips, 780 px wide, 10 fps, ~20.7 s, 1.5 MB): `headphones for 150 euros` -> NO -> Tap (save) -> scroll to and click "Payday came early: +€200" -> ask again | NO · €150 / The headphones exceed your €50 safe-to-spend amount, even though they fit your electronics limit. / Tap: Save for later; ends on YES · €150 / It fits your safe-to-spend balance and electronics limit, leaving €100 until payday. / Hold to ask again |
| demo-page.png | 1440x900 viewport, `headphones for 150 euros`, Ask, top of page | NO · €150 / The headphones exceed your €50 safe-to-spend balance. / Tap: Save for later |

The old on-device-engine files lens-no.png, lens-saved.png and lens-yes-groceries.png were deleted; README now uses the lens-ai-* files. The €20 Treats & fun limit only appears for the matching category (lens-ai-limit.png), not for headphones.
