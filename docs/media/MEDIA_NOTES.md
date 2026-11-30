# Media notes

All files captured 2026-11-30 from the live demo (https://two-cents-backend.two-cents-backend.workers.dev/#/demo), sample data. AI answers are from openai/gpt-6.1-terra; AI answers can vary. Lens PNGs are the lens figure only (device scale factor 2).

| File | Steps | Lens text (alt text) |
|---|---|---|
| lens-ai-no-fx.png | Say `headphones for $150`, Ask | NO · $150 ≈ €137.69 / $150 ≈ €137.69, exceeding your €50 safe-to-spend balance and €20 discretionary limit. / Tap: Save for later |
| lens-ai-no.png | Say `headphones for 150 euros`, Ask | NO · €150 / The headphones exceed your €50 safe-to-spend amount and €20 discretionary limit. / Tap: Save for later |
| lens-ai-saved.png | After the previous one, press the Tap chip (Session) | NO · €150 / The headphones exceed your €50 safe-to-spend amount and €20 discretionary limit. / Saved for later |
| lens-ai-yes.png | Say `groceries 18.50`, Ask | YES · €18.50 / It fits your safe-to-spend balance and grocery limit, though it exceeds one day's allowance. / Hold to ask again |
| lens-ai-spoken.png | Say `seventy five euros for shoes`, Ask (spelled-out price read as €75; verdict is NO) | NO · €75 / The shoes exceed your €50 safe-to-spend balance and €20 discretionary limit. / Tap: Save for later |
| lens-clarify.png (replaced) | Say `headphones`, Ask (AI answer) | CLARIFY · price? / How much do the headphones cost? / Hold to ask again |
| lens-session.png | Fresh page; chips Tonight, fifty euros, Drinks, twelve, Taxi, forty-five | NO · €7 over / + taxi €45.00 / Tap: drop · Double tap: end |
| lens-personalise.png | Fresh page; Change chip "Dining limit, 200 euros" | CHANGE · Dining limit €200 / Cost: €80 more a month / Tap: apply · Hold: say again |
| lens-personalise-done.png | Then the Tap chip | DONE · Dining limit €200 / Cost: €80 more a month / Tap: undo (5 s) |
| two-cents-demo.gif (replaced) | Playwright video, 1280x720, ~25 s, 800 px wide: type `headphones for $150` -> NO card -> Tap (save) -> "Payday came early" chip (below the fold, not visible) -> `groceries 18.50` | Ends on YES · €18.50 / It fits your safe-to-spend balance, daily allowance, and remaining groceries limit. / Hold to ask again |
| demo-page.png (replaced) | 1440x900 viewport, `headphones for 150 euros`, Ask, top of page | NO · €150 / €150 exceeds your €50 safe-to-spend balance. Wait until you have more room in your budget. / Tap: Save for later |

Not replaced: lens-yes-payday.png and lens-refresh.png. With the AI, after "Payday came early" the €150 headphones are still NO (discretionary limit €20), and after "Bank data is out of date" groceries gives NO (safe-to-spend €0), not a REFRESH card. The old files (on-device engine) are kept.
Other old files (lens-no.png, lens-saved.png, lens-yes-groceries.png) are unchanged.
