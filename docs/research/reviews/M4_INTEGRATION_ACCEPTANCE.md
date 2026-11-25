# PocketCap M4 integration acceptance — 2026-11-25

- **What was accepted:** the phone setup/review UI, the cash ledger and the glasses checkout running on one shared synthetic session state (`SyntheticSessionState`), wired in `src/main.ts`.
- **Blocker closed in the last pass:** after a wishlist recheck on the phone, the glasses panel and lens kept the superseded recheck verdict. `PocketCapCheckoutSession` now invalidates its own recheck result when the shared item advances, names the phone's answer in the notice, and replaces a stale recheck card on the lens with a neutral "Saved item updated" card. Opus 5.5 High worker `fc584321`; only `src/shell/checkoutSession.ts`, `tests/m4.integration.test.ts` and `tests/browser/m4-app.mjs` changed.
- **Gates (main PC):** typecheck and build pass; 262/262 tests across `m4.integration` (25), `m4.phone` (47), `m4.phone.regressions` (13), `m4.cash` (28), `m3.shell` (26), `m3.checkout` (122) and `m1.bundle-security` (1). The IA-04 command `npm --prefix pocketcap run test:cash` passes 113/113.
- **Live browser, desktop and mobile:** `m4-app.mjs` 136/136 and `m3-checkout.mjs` 70/70 against the production build, `m4-phone.mjs` 192/192 against the dev harness; no console, page or network errors. The phone-to-glasses step was inspected visually on both viewports.
- **Review:** run `e4d40ba5` returned PASS with no blockers; 11 ACP proxy log entries verified `gemini-4-neon-high`. The earlier NEEDS WORK finding is kept on branch `pocketcap/m4-handoff` (`docs/research/reviews/M4_INTEGRATION_BLOCKER.md`).

## Open, non-blocking

1. If a seven-script preview render is in flight when a phone recheck lands on a stale recheck card, the neutral card wins and the preview is not shown. Needs a pending-transition signal from `shellController.ts`.
2. During a glasses recheck on a slow bridge, the panel briefly pairs the previous verdict with the new `recheckCount` until the render resolves. Returning early from `onSharedStateChanged()` while `selfRecheck` is set would remove it.
3. The neutral lens card says "Rechecked on the phone" even if the item disappeared. Unreachable today: the wishlist has no delete.
4. Phone controller keeps a stale recheck view in state (not in the DOM) when a slow phone recheck is followed by a failed refresh.

## Not verified

- Cash is typed on the phone form; there is no voice entry and no speech recognition anywhere in this build.
- Official simulator, physical G2 and live providers. ZH, HI and BN labels render as empty boxes in the headless test browser.
