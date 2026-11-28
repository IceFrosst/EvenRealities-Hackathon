# Two Cents — Full UI Redesign Spec

Scope: the `pocketcap` phone app (`src/phone/*`), the first run (`src/onboarding/view.ts`) and the Demo mode host (`index.html`).
Status: design pass only. This document changes no code. Section 6 is the build map.

All amounts in this document are sample values. Figures pinned by tests (€50.00 safe to spend, `Spent €645.00 so far.`) and the sample month's caps, goal and bills are taken from `src/engine/syntheticFixtures.ts`. Other figures (balances, totals after bills) are illustrative layout values. There is no personal data here.

---

## 0. Brief, restated

- **Subject.** Two Cents is a budget calculator that answers "Can I afford this?" on Even G2 glasses, with a phone companion that holds the numbers.
- **Audience.** People who already wear the glasses and want a yes or no at the till without opening a banking app.
- **Primary job of the phone.** Show the one number the glasses use (safe to spend until payday), keep the inputs honest (bills, limits, cash), and let a "no" be saved and checked again later.
- **Primary job of the redesign.** Give that utility a recognisable material identity taken from the real logo (a graphite tile with two struck silver coins and alabaster motion streaks). Add the best patterns from the Bilance audit. Do not dilute the YES / NO / CLARIFY answer.

---

## 1. Design direction and self-critique

### 1.1 Pass one: the first plan, written quickly

| Axis | First-pass idea |
|---|---|
| Colour | Near-black ground, one bright accent, silver text |
| Type | System sans everywhere, big bold hero number |
| Layout | Stack of identical rounded cards, each with an uppercase label, soft shadow under each |
| Hero | Big number, small label, gradient glow behind it |
| Charts | Donut and bars in a rainbow of category colours |
| Nav | Frosted bottom pill and a round `+` FAB with a speed dial |
| Motion | Cards fade and slide up on load, numbers count up |

### 1.2 Review against the brief and the skill's cliché list

| First-pass choice | Why it is a default, not a choice | Revision |
|---|---|---|
| Near-black with one bright accent | Cliché 2 ("near-black + single acid accent"). The obvious accent here is the lens green, which the tests also forbid on the phone. | The palette is **material, not accent-led**: graphite, sterling, reeded slate, alabaster. Colour appears only where it means something (verdicts, over-limit, waiting) or identifies something (category tiles). The phosphor green stays on the lens. |
| Identical rounded cards with uppercase labels and a grey shadow each | Clichés 4 and 5. The current Settings group titles are uppercase too. | **Radius and elevation encode hierarchy**: one struck graphite tile (the hero), flat inset lists, and floating chrome (nav, FAB, sheets). Group titles move to sentence case. Light mode drops card shadows; shadows are reserved for things that float. |
| Big number with gradient glow | The skill names this as the default hero. | The hero keeps the big number, because it is the product's answer, but the treatment comes from the subject. It is a **struck coin tile**: the logo's graphite gradient and 10% white rim, numerals set in a serif "engraved" face, and a **milled-edge day ring** (coin reeding) showing where payday falls. The status glow is a single radial pseudo-element, not a decorative wash. |
| Rainbow category colours | Generic dashboard. | Categories take a **jewel and alloy set** (verdigris, copper, cobalt, tanzanite, rhodolite, celestine, citrine, pewter, slate). Each is tuned against graphite and platinum, and none is green-dominant, so YES keeps sole ownership of green. |
| `+` FAB with speed dial | Home has exactly one quick action (Log cash). A one-item speed dial is theatre. | An **extended pill FAB** that reads `Log cash` with a `+` glyph and opens the existing sheet directly. |
| Fade-in on every card, count-up numbers | The skill calls scattered entrance motion an AI tell. The test suite also caps `animation:` at exactly 6 and durations at 200ms or less. | No new keyframe animations. Motion only answers actions: transitions of 200ms or less on ring and bar fills when data changes after a tap, and the existing sheet, toast, reveal and step animations. |
| Monospace data labels, `A · B · C` meta strings | Cliché 5. | No monospace on the phone. New strings use plain sentences or commas. Strings that tests pin (for example `Payday 26 Nov · in 6 days`, `PLAN_TITLE`, `Live · ether.fi`) keep their dots. That is a test constraint, recorded in §6.4. |

### 1.3 The one bold thing

**The hero tile is the app icon at full size.** It uses the same `#2B2D32 → #111214` gradient, the same `rgba(255,255,255,0.10)` rim and the same proportion of corner radius, in both light and dark themes. Inside it, the safe-to-spend figure is set like an engraved coin legend. It is encircled by a reeded edge in which each reed is a day of the month. Everything else on the phone is quiet, flat and disciplined so that this tile reads as the brand.

### 1.4 Principles

1. **Material, then meaning.** Graphite and silver carry the brand. Hue appears only for verdict, status or category identity, and always with a word or an icon next to it.
2. **Honest arithmetic.** Every chart is drawn from numbers the app already has. When a series cannot be itemised (for example cap totals with no day-by-day detail), the chart says so or uses a simpler honest form. It never interpolates or invents values.
3. **Thumb zone.** Primary actions sit in the bottom 40% of the screen. The FAB, sheet buttons, onboarding CTAs and bill `×`/`+` all have 44×44 px targets or larger.
4. **One disclosure per surface.** The "Sample data" chip stays the only sample notice on Home. Nothing in the redesign adds a second one.
5. **Same words on glasses and phone.** An action keeps its name. Recheck stays "Recheck" because the lens says "Recheck to view" (see §4.6).

### 1.5 Pass two: what was cut (the Chanel pass)

- The speed dial (one action does not need one).
- The original design omitted a weekly daily bar strip on Home. **Owner follow-up:** Home now includes a compact `Spent in the last 7 days` card ending today, with small amounts above each bar and no selected-day row. This is a quick check of recorded dated expenses, not a daily allocation of monthly cap totals; the full calendar still lives on Spending.
- A count-up animation on the hero figure.
- Phosphor-green "brand echo" on the phone. The tests forbid it (`m4.phone.ui.test.ts` bans lens hexes from `PHONE_CSS`), and it would compete with the YES colour. The echo lives only in Demo mode, on a `.g2-` prefixed element.
- A second glow on detail sheets in light mode. In light mode the glow is replaced by a 1 px platinum top rule.

---

## 2. Colour token system

### 2.1 Logo base (theme-independent "material" tokens)

These come verbatim from `#tc-lockup` in `index.html`. They are emitted in `PHONE_CSS` as `--pc-<name>: #hex;`.

Test constraint: token names may contain only `[a-z-]`, with no digits. The test `never carries the lens palette` strips only declarations that match `--pc-[a-z-]+: #[0-9a-f]{6};`, and any other hex anywhere in `PHONE_CSS` fails it.

| Token | Hex | Source / role |
|---|---|---|
| `--pc-tile-top` | `#2b2d32` | Logo tile gradient top. Hero tile, FAB in dark, phone frame |
| `--pc-tile-bottom` | `#111214` | Logo tile gradient bottom |
| `--pc-silver-hi` | `#ffffff` | Coin face highlight (tcFace stop 0) |
| `--pc-silver-mid` | `#d5d8dc` | Coin face body (tcFace stop 0.45); lit reeds |
| `--pc-silver-lo` | `#8f939a` | Coin face shadow (tcFace stop 1) |
| `--pc-reed-dark` | `#3e4146` | Reeded edge, darkest |
| `--pc-reed` | `#4c4f55` | Unlit reeds on the hero ring |
| `--pc-reed-mid` | `#7b7e85` | Reeded edge mid; control borders |
| `--pc-reed-light` | `#a9acb2` | Reeded edge highlight; muted text on graphite |
| `--pc-reed-shadow` | `#2a2c31` | Reed pattern stroke; hairlines on the tile |
| `--pc-alabaster` | `#e6e6e3` | Motion streaks; payday reed; dark `primaryHover` |
| `--pc-tile-ink` | `#eceeef` | Text on the hero tile (both themes) |
| `--pc-tile-muted` | `#a9acb2` | Secondary text on the tile (6.06:1 on `#2b2d32`) |
| `--pc-tile-accent` | `#93b4f5` | Focus ring and underline inside the tile (6.62:1 on `#2b2d32`) |
| `--pc-tile-ok` | `#82d3a9` | Status glow and positive marks on the tile (7.77:1) |
| `--pc-tile-pending` | `#e3b65e` | Stale or review glow on the tile (7.30:1) |
| `--pc-tile-fail` | `#f4a3a8` | Negative figure on the tile (6.99:1) |

**Lens-only, never in `PHONE_CSS`:** `#7dff9b` on `#020503`. This colour is used only by `.g2-lens*` rules and one `.g2-echo` dot in Demo mode (§4.9).

Rim hairline: `rgba(255, 255, 255, 0.10)`. Use it as an inset box-shadow on the tile, FAB and frame. An `rgba()` literal is allowed (it is not a `#` hex).

### 2.2 Theme tokens (`PHONE_THEMES`: same keys, new values)

`PhoneTheme` keeps its exact key set, so no test needs a new pair. Every value below must be mirrored into `index.html` `:root` / dark `--tc-*` tokens, because `shell.ui.test.ts` asserts that they are equal.

| Key | Dark (primary aesthetic) | Light (crisp) | Name |
|---|---|---|---|
| `ground` | `#121316` | `#eef0f2` | Graphite floor / Platinum floor |
| `surface` | `#1b1d21` | `#ffffff` | Inset list / Paper |
| `raised` | `#24262b` | `#f5f6f8` | Input well |
| `ink` | `#eceeef` | `#16171a` | Sterling / Graphite ink |
| `muted` | `#a9acb2` | `#555961` | Reed light / Reed slate |
| `rule` | `#2c2f35` | `#dde0e5` | Hairline (decorative only) |
| `controlBorder` | `#7b7e85` | `#7b7e85` | Reed mid (the same in both themes) |
| `primary` | `#d5d8dc` | `#1d1f23` | Coin face / Graphite |
| `onPrimary` | `#111214` | `#ffffff` | |
| `primaryHover` | `#e6e6e3` | `#2b2d32` | Alabaster / Tile top |
| `accent` | `#93b4f5` | `#2b59a8` | **Tempered blue** (blued steel): focus, links, selection |
| `pending` | `#e3b65e` | `#875800` | **Brass** (waiting, clarify, stale, to review) |
| `fail` | `#f4a3a8` | `#a6313b` | **Garnet** (NO, over limit, destructive) |
| `ok` | `#82d3a9` | `#1d6b4b` | **Jade** (YES, confirm `+`, paid ✓). The only green |
| `pendingBg` | `#2b2416` | `#fbf1dc` | Brass tint |
| `failBg` | `#2e1b1e` | `#fbe9ea` | Garnet tint |
| `track` | `#2e3137` | `#e1e4e8` | Progress / ring track |

Host-only tokens in `index.html` (not in `PhoneTheme`): `--tc-page` is `#0c0d0f` in dark and `#e3e6ea` in light. `--tc-bezel-top` stays `#2b2d32` and `--tc-bezel-bottom` stays `#111214`; both are asserted.

**Extra semantic tint (outside `PhoneTheme`, in a new `PHONE_TINTS` map per theme):** `--pc-ok-bg` is `#16291f` in dark and `#e0f1e8` in light. It is the fill of the bill `+` button. Contrast is 8.64:1 in dark and 5.50:1 in light.

### 2.3 Contrast verification (computed with the same WCAG formula as the tests)

All ratios below were computed for this spec. ✓ means the pair meets the threshold the test suite enforces.

| Pair | Dark | Light | Threshold |
|---|---|---|---|
| ink / ground | 15.96 | 15.69 | 4.5 ✓ |
| ink / surface | 14.50 | 17.92 | 7 (shell) ✓ |
| ink / page (host) | 16.70 | 14.32 | 7 ✓ |
| ink / raised | 13.01 | 16.58 | 4.5 ✓ |
| muted / ground | 8.17 | 6.15 | 4.5 ✓ |
| muted / surface | 7.42 | 7.03 | 4.5 ✓ |
| muted / raised | 6.65 | 6.50 | 4.5 ✓ |
| muted / page | 8.55 | 5.61 | 4.5 ✓ |
| onPrimary / primary | 13.11 | 16.50 | 4.5 ✓ |
| onPrimary / primaryHover | 14.99 | 13.78 | 4.5 ✓ |
| pending / surface | 8.94 | 6.13 | 4.5 ✓ |
| pending / pendingBg | 8.14 | 5.46 | 4.5 ✓ |
| pending / raised | 8.02 | 5.67 | 4.5 ✓ |
| fail / surface | 8.56 | 6.72 | 4.5 ✓ |
| fail / raised | 7.68 | 6.22 | 4.5 ✓ |
| fail / failBg | 8.25 | 5.74 | 4.5 ✓ |
| ok / surface | 9.52 | 6.45 | 4.5 ✓ |
| ok / raised | 8.54 | 5.96 | 4.5 ✓ |
| accent / ground | 8.92 | 5.94 | 4.5 (used as link) ✓ |
| accent / page | 9.34 | 5.42 | 4.5 (shell link) ✓ |
| accent / surface | 8.11 | 6.78 | 3 ✓ |
| accent / raised | 7.27 | 6.27 | 3 ✓ |
| accent / track (progress) | 6.26 | 5.32 | 3 ✓ |
| controlBorder / surface | 4.15 | 4.07 | 3 ✓ |
| controlBorder / raised | 3.72 | 3.76 | 3 ✓ |

Pairs the tests do not check, verified here:

- Badge text (`surface` on `pending`): 8.94 in dark, 6.13 in light.
- Danger button text (`surface` on `fail`): 8.56 in dark, 6.72 in light.
- Lit vs unlit reeds (`#d5d8dc` vs `#4c4f55`): 5.74.
- `.lens-caption` `#b9bcc2` on the bezel: 7.24.

**Green check.** `greenish(hex)` means G minus max(R, B) is greater than 24. Every value except `ok` passes in both themes, and the whole category set below passes too.

### 2.4 Category badge and chart palette ("jewels and alloys")

The palette is emitted from a new `PHONE_CATEGORY_TONES = { light, dark }` map as `--pc-cat-<id>` (glyph, chart segment, bar fill) and `--pc-cat-<id>-bg` (tile fill). Ids are the 11 built-in ids of §8.3 plus `other`. User-added categories hash to one of the 11 by `slug` char-code sum mod 8, so a custom category gets a stable tone. The label always names it.

| Category | Stone / alloy | Dark fg / bg | Light fg / bg | fg/bg · fg/surface · fg/track (dark ; light) | Glyph |
|---|---|---|---|---|---|
| groceries | Verdigris | `#5cc8b8` / `#15302d` | `#0f7468` / `#dcf1ee` | 6.97·8.37·6.46 ; 4.80·5.65·4.43 | basket |
| dining | Copper | `#e59a6e` / `#33231a` | `#a8542a` / `#f8e6dc` | 6.57·7.38·5.70 ; 4.37·5.29·4.15 | fork and knife |
| transport | Cobalt | `#7fa6f0` / `#18243a` | `#2f5bb0` / `#e1e9f8` | 6.37·6.92·5.35 ; 5.31·6.47·5.07 | tram front |
| electronics | Tanzanite | `#a99cf0` / `#221f3a` | `#5a49b8` / `#e9e5f8` | 6.57·6.99·5.40 ; 5.53·6.82·5.35 | headphones |
| entertainment | Rhodolite | `#ec8fb7` / `#36202b` | `#a83467` / `#f8e2ec` | 6.56·7.38·5.70 ; 5.10·6.26·4.91 | ticket |
| health | Celestine | `#79c4e6` / `#162b36` | `#1d6e93` / `#dcedf5` | 7.57·8.72·6.74 ; 4.72·5.67·4.45 | heart pulse |
| shopping | Citrine | `#d9be6a` / `#2f2a17` | `#7d6410` / `#f3ecd2` | 7.87·9.26·7.15 ; 4.79·5.67·4.45 | price tag |
| discretionary (shown as "Treats & fun") | Pewter | `#c4c8ce` / `#2a2d32` | `#5d6168` / `#e8eaed` | 8.22·10.05·7.76 ; 5.16·6.22·4.88 | two coins (logo echo) |
| home *(new, §8)* | Bronze | `#d4a373` / `#30241a` | `#8a5a28` / `#f3e7da` | 6.67·7.46·5.77 ; 4.83·5.88·4.61 | house with door |
| subscriptions *(new, §8)* | Iolite | `#93a3ee` / `#1c2138` | `#4453a8` / `#e3e6f7` | 6.58·7.00·5.41 ; 5.55·6.89·5.40 | circular arrows |
| travel *(new, §8)* | Aquamarine | `#6fcfd6` / `#142d30` | `#11707a` / `#d9eff1` | 7.99·9.30·7.18 ; 4.85·5.80·4.54 | suitcase |
| other | Slate | `#9a9ea6` / `#26282d` | `#6b6f77` / `#eceef0` | 5.49·6.28·4.85 ; 4.33·5.04·3.95 | dot grid |

- Every glyph meets 3:1 on its tile and every fill meets 3:1 on `surface` and `track`, in both themes. Every fg also meets 4.5:1 on `surface`, so it may colour a small amount if needed. The default is still `ink` for text.
- Citrine is not Brass (`pending`). Citrine is lighter and greener in dark and darker olive-gold in light, and it only ever appears inside a category tile or chart, never as status.
- No purple brand colour. Tanzanite is a single category tone, not a theme accent.

---

## 3. Typography, spacing, radii, elevation, motion

### 3.1 Type

Two families, clearly distinct, both local. There are no webfonts (`@font-face` and `url(` are banned).

| Role | Stack | Use |
|---|---|---|
| **Interface** | `system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif` | Everything except "struck" figures |
| **Struck numerals** | `ui-serif, 'New York', 'Noto Serif', 'Droid Serif', Cambria, 'Times New Roman', serif` with `font-variant-numeric: lining-nums tabular-nums` | The hero figure, ring centre figures, the Bills summary totals, onboarding quote. The look is an engraved coin legend. Georgia is deliberately excluded because its figures are old-style. |

Scale: minor third (×1.2) anchored at 16 px. Line height is 1.45 for body and 1.1 to 1.2 for display.

| Token | Size / weight / tracking | Use |
|---|---|---|
| `--pc-fs-hero` | 56 px / 600 serif / -0.02em (52 px at ≤480 px) | `home-safe` |
| `--pc-fs-figure` | 28 px / 600 serif / -0.01em | Ring centres, Bills totals |
| `--pc-fs-title` | 28 px / 700 / -0.02em | Screen `h1` |
| `--pc-fs-h2` | 19 px / 650 / -0.01em | Card titles |
| `--pc-fs-body` | 16 px / 450 | Body |
| `--pc-fs-row` | 15 px / 600 | Row titles |
| `--pc-fs-meta` | 14 px / 450 | Meta, notes |
| `--pc-fs-micro` | 12 px / 600 | Tab labels, chart axis labels (minimum size) |

- Every money or number display gets `font-variant-numeric: tabular-nums`. This is already true for `.pc-money`, `.pc-hero` and inputs, and it extends to chart labels, bill amounts, the per-day allowance and calendar day numbers.
- Settings `.pc-group-title` changes to **sentence case** (remove `text-transform: uppercase; letter-spacing`): 15 px / 600 / `muted`.
- Demo `.demo-label` on small screens also drops uppercase.
- No italics and no single-word colour accents in headings.

### 3.2 Spacing (4 pt grid)

`--pc-s1` 4 · `s2` 8 · `s3` 12 · `s4` 16 · `s5` 20 · `s6` 24 · `s8` 32 · `s10` 40.

- Screen gutter: 20 px, or 16 px at ≤480 px (unchanged). Gap between screen sections: 24 px. Gap inside a card: 12 px.
- Bottom clearance: `.pc-screens` padding-bottom is `calc(152px + env(safe-area-inset-bottom))` on Home (floating nav plus FAB) and `calc(112px + …)` on other tabs. Use `.pc-phone[data-tab='home'] .pc-screens`; `app.dataset.tab` is already set by `goTo`.

### 3.3 Radii: hierarchy, not one value

The logo tile uses rx 46 on 200, about 23%. That proportion becomes a "squircle family" scaled to each object.

| Object | Radius |
|---|---|
| Hero tile | 28 px |
| Bottom sheets (top corners) | 28 px |
| Inset lists and cards | 20 px |
| Category badge 40×40 | 11 px (≈27%, matching the icon) |
| Inputs, segmented control | 12 px (segment inner 9 px) |
| Pills (nav, FAB, chips, verdict pills, CTA) | 999 px |
| Bars | 999 px; track height 8 px (category rows) and 6 px (Home strip) |

### 3.4 Elevation

| Level | Dark | Light |
|---|---|---|
| 0 Ground | `ground` | `ground` |
| 1 Inset list | `surface` + `inset 0 1px 0 rgba(255,255,255,0.04)` | `surface` + 1 px `rule`, **no shadow** |
| 2 Hero tile | Tile gradient + `inset 0 0 0 1px rgba(255,255,255,0.10)` | Same tile + `0 10px 28px rgba(17,18,20,0.18)` (the only card that casts a shadow) |
| 3 Floating chrome (nav pill, FAB, toast) | Translucent `surface` + rim + `0 12px 32px rgba(0,0,0,0.45)` | Translucent paper + 1 px `rule` + `0 10px 30px rgba(17,18,20,0.14)` |
| 4 Sheet | `surface` + rim + `0 -12px 40px rgba(0,0,0,0.5)` | `surface` + `0 -10px 36px rgba(17,18,20,0.16)` |

**Frosted material** (nav pill, FAB in light): `background: rgba(27,29,33,0.78)` in dark or `rgba(255,255,255,0.80)` in light, with `backdrop-filter: saturate(140%) blur(18px)` and the `-webkit-` prefix. Under `@supports not (backdrop-filter: blur(1px))`, fall back to opaque `var(--pc-surface)`. Label contrast is computed against the opaque fallback (ink on surface ≥ 14.5:1), and the 0.78 to 0.80 alpha keeps the effective background within a few percent of it.

### 3.5 Motion

| Token | Value | Use |
|---|---|---|
| `--pc-t-press` | 120ms | Button background, border |
| `--pc-t-open` | 160ms | Disclosure chevrons, segmented thumb, `%`/`Amount` swap |
| `--pc-t-sheet` | 180ms | Existing `pc-sheet-in`, `pc-toast-in`, `ob-step-in` |
| `--pc-t-data` | 200ms | Ring `stroke-dashoffset`, bar `width` / `transform: scaleX` after a user action |
| `--pc-ease-strike` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Everything above |

Hard constraints (`m4.phone.ui.test.ts`, `onboarding.steps.test.ts`):

- The maximum `ms` anywhere in `PHONE_CSS` is 200.
- **`PHONE_CSS` contains exactly 6 `animation:` declarations.** Do not add any. Ring and bar changes are `transition`s.
- `@media (prefers-reduced-motion: reduce) { .pc-phone *, .pc-phone *::before, .pc-phone *::after { transition-duration: 0.01ms !important; animation: none !important; } }` stays verbatim.
- `.ob-enter` appears exactly once, inside its `no-preference` block.
- If custom-property durations are used, the literal values still appear as `NNNms` in the CSS and must be 200 or less.

### 3.6 Focus, targets, states

- `.pc-phone :focus-visible { outline: 3px solid var(--pc-accent); …` stays verbatim. Inside the hero tile, set `--pc-accent: var(--pc-tile-accent)` on `.pc-home-hero` so the ring reads on graphite.
- Pills get `outline-offset: 3px`. The nav pill buttons use `outline-offset: -3px` (as today).
- Every `button`, `input`, `select` and `summary` is at least 44×44 px. The browser `layout()` check flags **width** below 43.5 too, so icon buttons are exactly 44×44. Mini calendar cells are not focusable.
- Disabled or waiting states stay solid and muted. **The word `dashed` must not appear anywhere in `PHONE_CSS` or the host CSS**, including comments. The burn-up dashed lines use the SVG **attribute** `stroke-dasharray`, set from TypeScript (§5.2).

---

## 4. Screen-by-screen layout specs

Frame: 390×844 (the Playwright mobile viewport). Content width is 350 to 358 px. The ASCII art is schematic.

### 4.1 App bar (all tabs)

```
┌──────────────────────────────────────────────┐
│ [▣] two cents        (● Sample data)  [ 👁 ] │  56px, sticky, ground
└──────────────────────────────────────────────┘
   brand icon 28     phone-banner chip   privacy-toggle 44×44
```

- `phone-banner` (`.pc-chip`) is unchanged in DOM and text: `button('', 'phone-banner', () => openStatus(), 'pc-chip')` with `sampleChip.append(el('span', { text: 'Sample data' }))`.
- **Freshness dot.** Add `.pc-chip > span::before`, an 8 px dot with no text, driven by `app.dataset.freshness`:
  - `sample` → `--pc-silver-lo`
  - `live` → `--pc-ok`
  - `stale` → `--pc-pending`

  The chip text stays exactly `Sample data` / `Sample · ether.fi` / `Live · ether.fi`, and its `> span` stays under 34 px tall (the test at `etherfi.actions.mjs:481`).
- **Privacy toggle (new).** `privacy-toggle` is a 44×44 round quiet button with an inline eye or eye-off SVG, `aria-pressed`, and `aria-label="Hide amounts"`. It must **not** use class `pc-chip`, because `document.querySelector('.pc-chip')` is asserted to be the data chip. Use class `pc-iconbtn`.

### 4.2 Floating pill nav and FAB

```
                              ╭──────────────╮
                              │ +  Log cash  │  ← home-log-cash (Home only)
                              ╰──────────────╯
  ╭────────────────────────────────────────────╮
  │  ⌂ Home   ◇ Saved   ▥ Spending   ⚙ Settings │  ← .pc-tabbar, frosted pill
  ╰────────────────────────────────────────────╯
        12px from edges · 64px tall · radius 999
```

- **Tabs.** Order and labels are unchanged (`PHONE_TABS` and `TAB_LABELS`). The `nav` element string stays exactly `el('nav', { className: 'pc-tabbar', testId: 'tabbar', attrs: { 'aria-label': 'Main' } })`.
- **Nav pill.** `position: fixed; left: 12px; right: 12px; bottom: calc(12px + env(safe-area-inset-bottom))`, `max-width: 520px; margin: 0 auto`, frosted level 3, a 4-column grid, buttons at least 56 px tall.
  - Active tab: a `surface`→`raised` inner capsule (`::before`, radius 999, inset 4 px) behind a filled icon, with the label in ink.
  - Inactive tab: outline icon, label in `muted`.
  - The capsule is information (where you are), not hover decoration.
  - `tab-spending-badge` stays: a Brass count with a `surface` ring.
- **FAB.** The existing `button('Log cash', 'home-log-cash', () => openSheet(), 'pc-primary pc-block')` line stays verbatim. Then call `logCashBtn.classList.add('pc-fab')` and prepend a `plus` SVG.
  - Position: `position: fixed; right: max(16px, …); bottom: calc(88px + env(safe-area-inset-bottom))`, `min-height: 52px; padding: 0 22px 0 18px`, radius 999, `width: auto`.
  - Fill: dark uses `primary` (coin silver) with `onPrimary` text. Light uses graphite `primary` with the rim.
  - It is the **only** `button.pc-primary` visible on Home (asserted: `screen-home button.pc-primary:visible` count === 1).
  - It lives inside `homeScreen`, so it hides with the screen. The app is inert while a sheet is open.
- **Toast** (`.pc-toast`): `bottom: calc(88px + env(safe-area-inset-bottom))`, so it sits above the nav. Home hides the FAB with `.pc-phone[data-toast='open'] .pc-fab { visibility: hidden }` so they never overlap. Focus still returns to `home-log-cash` after Done, because `visibility` is restored first.
- Every rule keeps `.pc-tabbar` as the class (the inert check targets it).

### 4.3 Home: safe to spend until payday

```
┌──────────────────────────────────────────────┐
│ [▣] two cents          (● Sample data)  [👁] │
│                                              │
│ ╭──────────────────────────────────────────╮ │ ← .pc-home-hero (section-home)
│ │░░░░ status glow (radial, top, 18%) ░░░░░░│ │   graphite tile, 28px radius
│ │ Safe to spend until payday     ╭─‖‖‖‖─╮  │ │ h1 home-heading (tile-muted, 15px)
│ │                               ‖        ‖ │ │
│ │ €50.00                        ‖   6    ‖ │ │ home-safe (serif 56)  ← milled ring 96px
│ │                               ‖  days  ‖ │ │   (aria-hidden; days to payday)
│ │ Payday 26 Nov · in 6 days      ╰─‖‖‖‖─╯  │ │ home-payday (pinned string)
│ │ €8.33 left to spend per day              │ │ home-daily (new)
│ │ ─────────────────────────────────────    │ │ reed-shadow hairline
│ │ Laptop                      €450 of €600 │ │ home-goal (line + 4px silver bar)
│ │ ▰▰▰▰▰▰▰▱▱▱▱▱▱▱▱                         │ │
│ │ Protected: answers never spend …         │ │
│ ╰──────────────────────────────────────────╯ │
│                                              │
│ ╭ Bills to review ─────────────────────────╮ │ ← home-review (new, Brass edge)
│ │ [▦] Streaming Renewal · €30.00           │ │
│ │     Suggested bill, due 28 Nov   (×) (+) │ │ home-review-dismiss / -confirm
│ ╰──────────────────────────────────────────╯ │
│                                              │
│ Category pace                     See all    │ ← home-pace (new)
│ [🧺] Groceries  ▰▰▰▰▰▰▰│▱▱▱  €170 of €250     │   │ = even-pace tick for today
│ [🍴] Dining     ▰▰▰▱▱▱▱▱│▱▱  €45 of €120      │
│ [🪙] Treats & fun ▰▰▰▰▰▰▰▰│▱ €80 of €100  │
│                                              │
│ ╭ Last answer from your glasses ───────────╮ │ home-answer (unchanged content)
│ ╰──────────────────────────────────────────╯ │
│ ╭ Next bill ───────────────────────────────╮ │ home-next-bill
│ │ Rent · €350.00              Due 20 Nov   │ │
│ │ Balance after bills          €1,212.40   │ │ home-balance-after (new)
│ ╰──────────────────────────────────────────╯ │
│                              ╭────────────╮  │
│                              │ + Log cash │  │ FAB (home-log-cash)
│ ╭────────────────────────────╰────────────╯╮ │
│ │ Home   Saved   Spending   Settings       │ │
└──────────────────────────────────────────────┘
```

**Structure.** The source order is constrained by `m4.phone.ui.test.ts`:

```
screen('home', <section …>homeHeading, homeSafe, homePayday, homeConverted, homeStale, homeGoal, …</section>, …, answerCard, homeNextBill, logCashBtn, )
```

- New hero children (`homeRing`, `homeDaily`, `homeFreshness`) go **after `homeGoal`** inside the section.
- New Home blocks (`homeReview`, `homePace`) go **between the section and `answerCard`**.
- Nothing containing a `;` may sit in that call.
- Visual order comes from CSS grid on `.pc-home-hero`:

```css
grid-template-columns: minmax(0,1fr) 96px;
grid-template-areas: "head ring" "safe ring" "payday ring" "daily daily" "fresh fresh" "conv conv" "stale stale" "goal goal";
```

**Hero tile.**

- Background: `linear-gradient(180deg, var(--pc-tile-top), var(--pc-tile-bottom))`, with `inset 0 0 0 1px rgba(255,255,255,0.10)`, radius 28 and padding 20 px.
- Text uses `--pc-tile-*` tokens in both themes, and `color-scheme: dark` on the tile so native focus and selection read correctly.
- **Status glow.** A `::before` with `radial-gradient(120% 70% at 50% -10%, var(--pc-glow), transparent 70%)`, `opacity: 0.18`, `pointer-events: none`. `--pc-glow` is set by `data-*` that `renderHome` already writes:
  - `home-safe[data-negative='true']` → `--pc-tile-fail`
  - `[data-stale='true']` → `--pc-tile-pending`
  - one or more bills to review → `--pc-tile-pending`
  - otherwise → `--pc-silver-mid`. The neutral glow is silver, not green, so "fine" never looks like a YES answer.
- `home-safe`: serif 56 px, `tile-ink`. Negative: `tile-fail`. Stale: `tile-muted`. The text stays exactly `€50.00` (asserted).
- **Milled ring** (§5.1): 96×96, `aria-hidden`.
- `home-payday`: the text is pinned by a test (`/^Payday \d+ \w+ · in \d+ days?$/`).
- **`home-daily` (new):** `€8.33 left to spend per day`. The value is `deriveDailyAllowance()` (§6.2), rounded **down** to the cent so it is never overstated. It is hidden when the safe amount is 0 or less, payday is today, or the data is stale.
- **`home-freshness` (new):** `Updated 14:05`, shown **only** for a live ether.fi source with `updated` set. It is never shown for sample data, so the chip remains the only sample disclosure on Home.
- `home-stale`: a Brass pill on the tile (`tile-pending` text on `rgba(227,182,94,0.14)`). Keep `homeStale.hidden = !safe.isStale;` verbatim.
- `home-goal`: a 4 px bar with `silver-mid` fill on a `reed` track.

**Bills to review banner (`home-review`, new).**

- Visible when one or more suggested bills exist. Contents:
  - a `bill` category badge
  - the label and amount
  - the meta line `Suggested bill, due 28 Nov`
  - two 44×44 round buttons:
    - `button('Not a bill', \`home-review-dismiss-${id}\`, …, 'pc-round pc-round-no')`
    - `button('Confirm bill', \`home-review-confirm-${id}\`, …, 'pc-round pc-round-yes')`
- The button text moves into a `.visually-hidden` span after construction, next to a ×/+ SVG. Text never contains parentheses.
- **Not `pc-primary`** (keeps the one-primary rule).
- On click, they call `controller.decideBill`, the same call as Spending. Focus then moves to the banner heading.
- It replaces the visual role of the in-card `home-bills-review` row. The existing `home-bills-review` and `home-bill-review` hooks stay in `homeNextBill` and keep their asserted behaviour (`shell-ui.actions.mjs:248`). They stay visible, because the test asserts `home-bill-review` is visible inside `home-bills-review`. The banner therefore shows the 1-tap decision, and the Next bill card keeps its `Review` link row. To avoid saying the same thing twice, the banner shows **only when the suggested bill is not already the card's next bill**.

> Build note (honest trade-off): if the duplication still reads as noisy in screenshots, drop the banner and restyle `home-bills-review` itself as the banner, adding the ×/+ there. That keeps every existing assertion and adds no new hooks. Decide after the first screenshot review.

**Category pace strip (`home-pace`, new).**

- Up to 3 capped categories, ranked by `spent/limit`.
- Each row: a 28 px badge, the label, a 6 px bar coloured with the category fg, a 2 px `ink` **even-pace tick** at `dayOfMonth/daysInMonth`, and the right text `€170 of €250`. When over: `over by €5` in `fail`, and the bar turns `fail` past 100%.
- `See all` is a quiet text button (44 px tall) that runs `goTo('spending', true)`.
- Hidden when no caps exist.

**Next bill card.**

- Existing rows stay.
- **`home-balance-after` (new row):** `Balance after bills` on the left and `€1,212.40` on the right. The value is bank + cash minus confirmed unpaid bills due by payday (`deriveBillsOutlook`).
- It is labelled plainly so it is never confused with safe to spend. Safe to spend also protects goals and holds.

### 4.4 Spending → Month

```
┌──────────────────────────────────────────────┐
│ Spending                                     │ h1
│ ╭───────────────┬──────────────╮             │ spending-tabs (segmented, unchanged)
│ │    Month      │    Bills  ①  │             │
│ ╰───────────────┴──────────────╯             │
│ November 2026                                │ h2 (summaryTitle)
│ ╭──────────────────────────────────────────╮ │ ← pc-month-summary (new card)
│ │   ╭──────╮   Spent €645.00 so far.       │ │ summary-total (pinned text)
│ │  ╱ donut  ╲  top 3 categories + Other     │ │
│ │ │ €645.00  │ ● Groceries 26%             │ │
│ │  ╲        ╱  ● Shopping  19%             │ │
│ │   ╰──────╯   ● Other     55%             │ │
│ ├──────────────────────────────────────────┤ │
│ │ Pace against your limits                 │ │ burn-up (§5.2)
│ │  €   ┌──────────────────────────── cap ┐ │ │
│ │      │                ╱ ·  ·  ·  ·     │ │ │ projected (dotted)
│ │      │          ╱‾‾‾‾                  │ │ │ actual (solid ink)
│ │      │    ╱‾‾‾                         │ │ │ even pace (hairline)
│ │      └──1────────23──────────────30────┘ │ │
│ │ €290 of €450 by 23 Nov.                  │ │ caption (visible + aria-label)
│ │ At this pace, €378 by 30 Nov.            │ │
│ ╰──────────────────────────────────────────╯ │
│                                              │
│ By category                  ( % | Amount )  │ ← pc-unit-toggle (new)
│ ╭──────────────────────────────────────────╮ │ summary (ul.pc-bars)
│ │ [🧺] Groceries                           │ │ summary-groceries
│ │ €170.00 spent                 €80.00 left│ │
│ │ ▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▱▱▱▱▱             │ │ 8px bar, category fg
│ │ [🍴] Dining                              │ │
│ │ €45.00 spent                  €75.00 left│ │
│ │ ▰▰▰▰▰▰▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱             │ │
│ │ €12.50 cash                              │ │ (existing extra line)
│ ╰──────────────────────────────────────────╯ │
│                                              │
│ Day by day                                   │ ← pc-cal (new, §5.3)
│ M  T  W  T  F  S  S                          │
│ ▁  ▃  ▁  ·  █  ▂  ·   … 5 week rows          │
│ Listed purchases and cash you logged.        │ honest scope note
│                                              │
│ ── Thu 23 Nov ─────────────────────── €15.00 │ ← day-grouped card transactions
│ ╭──────────────────────────────────────────╮ │ card-transactions (live only)
│ │ [🍴] Corner Café        €15.00 Booked     │ │
│ │      Dining                              │ │
│ ╰──────────────────────────────────────────╯ │
│ Not counted · Cash you logged (unchanged)    │
└──────────────────────────────────────────────┘
```

- **Summary card (new wrapper)** around `summaryTotal`. `summary-total` text is pinned: `Spent €645.00 so far.` and `…, €9.00 of it in cash.`
- **Donut** (§5.1, 120 px): category shares from `buildMonthlySummary().rows`.
  - The legend is the top 3 plus "Other" if more than 4.
  - Legend dots are 8 px squircles in the category fg.
  - The centre shows the total, or `Hidden` when amounts are hidden.
- **Burn-up** (§5.2): only when one or more caps exist. It uses capped rows only (spent vs the sum of limits).
- **`%` / `Amount` toggle.** `pc-unit-toggle` is a two-button segmented control with `aria-pressed`. The test ids are `summary-unit-percent` and `summary-unit-amount`. Amount is the default.
  - It changes only the right-hand value of capped rows: `€80.00 left` ↔ `68% used`. Over-limit rows read `€5.00 over` ↔ `103% used`.
  - The left side always shows `€X spent`.
  - **Constraint:** each `summary-<id>` row must still contain the spent amount and the `€… cash` extra line (`m4-app.mjs:186`, `etherfi.actions.mjs:343`). Uncapped rows show `€X spent` with the right side `No limit`.
  - Row structure: the existing `[head, track, extra]` children stay in that order. The badge is **prepended inside `head`**, and the right value is the existing second span of `head`. The view's positional destructuring then needs no reordering.
- **Daily calendar** (§5.3): from `deriveDailySpend()`. The heading is `Day by day` and the note says what it contains. When the itemised total is below `totalSpentCents`, add the note `Category totals also include spending that isn't listed by day.`
- **Card transactions** (`card-transactions`): grouped into day sections.
  - Each section is a `li.pc-day` header (date on the left, day total on the right, `muted` 14 px, sticky under the app bar) followed by rows.
  - Rows: badge, merchant, category subtitle, right column with amount and `Booked`/`Pending` tag (the existing `card-tag-<id>`).
  - **FX sub-line** only if a row carries an original currency amount. `SpendingRow` does not today, so this is omitted and nothing is invented. When the whole balance is converted, the existing `home-converted` note covers it.
  - Keep the `card-tx-${r.id}` hooks. Day headers are separate `li`s keyed `day-YYYY-MM-DD` in the same `syncList`, or a wrapper. Pick whichever keeps `syncList` keyed stability.

### 4.5 Spending → Bills

```
┌──────────────────────────────────────────────┐
│ Bills before payday                          │ h2 (unchanged)
│ Payday 26 Nov                                │ bills-payday
│ ╭──────────────────────────────────────────╮ │ ← bills-summary (new)
│ │  Paid so far        ◔  ◑        To pay    │ │ twin 44px mini rings (% of count, % of amount)
│ │  €350.00            2 of 4      €412.99   │ │ serif 28 figures
│ │ ──────────────────────────────────────── │ │
│ │  Balance after bills         €1,212.40  ▾│ │ <details> bills-balance-after
│ │    Bank and cash          €1,625.39       │ │   (collapsed by default, no `open` attr)
│ │    Bills set aside       −€400.00        │ │
│ │    Suggested, if confirmed −€30.00       │ │
│ ╰──────────────────────────────────────────╯ │
│                                              │
│ ‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖‖              │ ← bills-calendar (reeded strip §5.4)
│ 1     ●✓      10      ◉ ●   20   ▲    30     │   ● due · ✓ paid · ◉ today · ▲ payday
│                                              │
│ Confirm suggested bills                      │ h3 (new, only when ≥1 suggested)
│ ╭──────────────────────────────────────────╮ │ bills (ul.pc-list)
│ │ [▶] Streaming Renewal          (×)  (+)  │ │ bill-dismiss-… / bill-confirm-…
│ │     €30.00 · due 28 Nov                  │ │
│ │     Suggested · not set aside yet        │ │
│ ├──────────────────────────────────────────┤ │
│ │ [⌂] Monthly Rent                         │ │
│ │     €350.00 · due 20 Nov            ✓    │ │
│ │     Paid this cycle                      │ │
│ ╰──────────────────────────────────────────╯ │
│ Confirm a bill and Two Cents sets it aside … │ (existing note)
└──────────────────────────────────────────────┘
```

**Summary card.**

- "Paid so far" is the sum of PAID rows. "To pay" is RESERVED plus SUGGESTED rows due by payday; suggested rows get their own breakdown line.
- Two 44 px mini rings: count share (`2 of 4`) and amount share. Both use `ok` on `track`. Each is labelled in text beside it.
- Balance after bills is a `<details class="pc-disclosure pc-inline">`. It must not be constructed with an `open` property literal (`/'details',\s*\{[^}]*open/` is banned).

**Bill rows.**

- `button('Confirm bill', \`bill-confirm-${id}\`, …)` and `button('Not a bill', …)` keep their literal text. After construction, wrap the text in `.visually-hidden` and prepend the SVG.
- `+` button: `ok` glyph on `--pc-ok-bg`, 44 px circle, 1 px `ok` ring.
- `×` button: `fail` glyph on `failBg`, 1 px `fail` ring.
- The class changes from `pc-primary` to `pc-round pc-round-yes`. Nothing on Spending is constrained to one primary.
- `aria-label` is set to `Confirm Streaming Renewal` / `Not a bill: Streaming Renewal` for row context.
- Keyboard `Enter` on `bill-confirm-…` must still work. Focus then moves to the row (unchanged logic).
- Row text keeps `Set aside before payday` (asserted).
- PAID rows show a jade ✓ glyph (decorative; the tag text says "Paid this cycle").
- **Row structure.** `[item, actions]` and `[title, meta, tag, status]` stay positional. The badge goes in a new leading element, so update the destructuring in the same change (`const [badge, item, actions]`), or put the badge inside `item` as a 5th child at the end and position it with CSS grid. **The latter is preferred** because it means zero logic edits.

### 4.6 Saved (wishlist)

```
┌──────────────────────────────────────────────┐
│ Saved for later                              │ h1 (unchanged)
│ Recheck any time to see if the answer has …  │
│ ╭──────────────────────────────────────────╮ │ wish-<id> (li, data-decision)
│ │ [🎧] €150.00 · Electronics     ( No )    │ │ badge · title · verdict pill
│ │      Saved 23 Nov · Puts your goal at risk│ │ meta (SAVED_REASON)
│ │      ▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰│▰▰▰▰▰▰▰▰▰▰▰▰▰ │ │ impact bar (new)
│ │      €150.00 against €50.00 safe to spend │ │ impact caption (new)
│ │      Now No: €150.00 would leave a …     │ │ wish-result (pinned prefix)
│ │ ╭────────────────────────────────────╮   │ │
│ │ │              Recheck               │   │ │ wish-recheck (pc-primary, full width)
│ │ ╰────────────────────────────────────╯   │ │
│ ╰──────────────────────────────────────────╯ │
└──────────────────────────────────────────────┘
```

- Each saved item becomes its own elevated card. This is a list of independent decisions, not rows of one list, so in this case cards are the information. Use `ul.pc-list.pc-cards`: the gap is 12 px and each `li` gets the surface, a 20 px radius, and the rule border in light.
- **Verdict pill** (new `span.pc-verdict`): the text comes from `DECISION_WORDS` for `row.dataset.decision`, coloured via `--pc-decision`. Keep these lines verbatim:
  - `.pc-phone li[data-decision='YES'] { --pc-decision: var(--pc-ok); }`
  - `.pc-phone li[data-decision='NO'] { --pc-decision: var(--pc-fail); }`
- **Budget impact bar (new).** The scale is `max(item, safe)`. The safe portion is `silver-lo` (dark) or `reed-mid` (light). The portion of the item that fits within safe is `ok`. The part beyond safe is `fail`. A 2 px `ink` tick marks the safe boundary.
  - Caption: `€150.00 against €50.00 safe to spend`.
  - This is plain arithmetic from `deriveSafeToSpend` (the same figure as Home) and makes no claim beyond it.
  - When stale, the bar is muted with the caption `Balances are out of date`. That reuses the gist of `STALE_NOTE`; write it with no new internal words.
- **Recheck stays "Recheck"** (and "Rechecking…"). The brief asked for "Recheck now". This spec deliberately keeps the existing word because the glasses show `Recheck to view` and the Demo page says `Press Recheck`, and an action keeps one name across surfaces. If the owner still wants "now", change only the idle label; no test pins it.
- New children go at the **end** of `.pc-item` (after `status`), so the `[title, meta, result, status]` destructuring is untouched.

### 4.7 Settings and detail sheets

```
┌──────────────────────────────────────────────┐
│ Settings                                     │ h1
│ ╭──────────────────────────────────────────╮ │ ← pc-privacy-row (new, NOT a group)
│ │ [👁] Hide amounts                 (◯━━)  │ │ settings-privacy-toggle (role=switch)
│ │      Masks money on this phone. Your     │ │
│ │      numbers don't change.               │ │
│ ╰──────────────────────────────────────────╯ │
│ Your money                                   │ .pc-group-title (sentence case)
│ ╭──────────────────────────────────────────╮ │
│ │ [◎] Money source            Sample data ›│ │ settings-source
│ │ [▤] Categories & limits   9 categories… ›│ │ settings-caps
│ │ [🎙] Voice shortcuts          No shortcuts›│ │ settings-corrections
│ ╰──────────────────────────────────────────╯ │
│ Explanations                                 │
│ ╭ Explanation style      On this phone    › ╮ │ settings-explain (PLAN_TITLE inside, once)
│ Preview                                      │
│ ╭ Sample profile  ›  ·  Demo mode  (switch) ╮ │
│ About                                        │
│ ╭ About this data   Sample month, nothing… › ╮ │ settings-about (NOT_ADVICE inside, once)
└──────────────────────────────────────────────┘
```

- **Privacy row (new).** It sits above the first group, built like `section-demo` (`pc-setting-row`, `button.pc-switch[role=switch]`, `aria-checked`).
  - Hook: `section-privacy` with toggle `settings-privacy-toggle`.
  - Title class: **`pc-row-title`, not `pc-summary-title`**.
  - It must not be a `group(...)` with a `.pc-group-title`.

  This is required because `shell-ui.actions.mjs:283–286` asserts the exact `.pc-summary-title` sequence `Money source|Categories & limits|Voice shortcuts|Explanation style|Sample profile|Demo mode|About this data` and the exact `.pc-group-title` sequence `Your money|Explanations|Preview|About`.
- **Groups.** The four `group(...)` lines stay verbatim. Group lists are inset: surface, radius 20, hairline separators inset 56 px (past the icon).
- **Row icons.** Each `summary` gets a 32 px rounded-square neutral badge (`raised` bg, `muted` glyph) inserted **before** `.pc-summary-text`. It is decorative (`aria-hidden`).
- **Detail bodies** (`.pc-disclosure-body`). Rows still open in place: `<details>` and `openSetting()` focus and scroll behaviour are unchanged. When a row is open, it lifts slightly:
  - `details[open]` gets `raised` background.
  - A 1 px `rule` top border is added.
  - In **dark only**, an ambient glow: `details[open]::before` with a radial `--pc-silver-mid` at 6% opacity behind the summary.

  This gives the "detail sheet" feeling without changing navigation, which the Playwright flows depend on. Forms inside use **quiet fields**. The 1 px `controlBorder` stays at rest, because a 3:1 control boundary is required. The light feel comes from a 12 px radius and the `raised` well, not from removing the boundary.
- **Status sheet and Log cash sheet** (`pc-sheet`):
  - 28 px top radius, grabber, `surface`.
  - Dark: radial top glow (`silver-mid`, 8%). Light: 1 px `silver-mid` top rule.
  - `max-height: 72%`.
  - Primary sheet buttons are full-width pills at least 52 px tall.
  - The status sheet keeps exactly two buttons (`data-status-source` primary, `data-status-about` quiet).
- **Cash sheet:** the category `select` gains no icon (native select). The impact line becomes a 2-column row with `cash-impact-after` in serif 22 px.

### 4.8 First run (onboarding)

```
Welcome (no progress bar — asserted)            Step (Money source, 3 cards)
┌──────────────────────────────────────┐        ┌──────────────────────────────────────┐
│                                Skip  │        │ Back   ▬▬▬▬ ▬▬▬▬ ▭▭▭▭           Skip │ ob-dots → segmented bar
│  ◌ ◌ concentric hairline rings ◌     │        │                                      │
│  ‖‖‖‖‖ reeding arc (backdrop) ‖‖‖    │        │ Where should answers come from?      │ h1 onboarding-heading
│  [ Two Cents lockup 72px ]           │        │ ╭──────────────────────────────────╮ │
│                                      │        │ │[◎] Sample data      Recommended ◉│ │ ob-option (64px)
│ Check purchases against your own     │        │ │    Try Two Cents with a made-up …│ │
│ budget.                              │        │ ╰──────────────────────────────────╯ │
│ Ask your glasses "Can I afford       │        │ ╭──────────────────────────────────╮ │
│ this?" and get a yes or no …         │        │ │[⛓] Connect ether.fi (read-only) ○│ │
│ This preview uses sample money data. │        │ ╰──────────────────────────────────╯ │
│ Nothing is connected.                │        │ ╭──────────────────────────────────╮ │
│                                      │        │ │[⌗] Public wallet address        ○│ │
│                                      │        │ ╰──────────────────────────────────╯ │
│ ╭──────────────────────────────────╮ │        │ More sources soon …                  │
│ │           Get started            │ │        │ ╭──────────────────────────────────╮ │
│ ╰──────────────────────────────────╯ │        │ │             Continue             │ │ ob-foot (sticky)
└──────────────────────────────────────┘        └──────────────────────────────────────┘
```

- **Progress.** `const dots = el('div', 'ob-dots', undefined, 'onboarding-progress');` and `dots.setAttribute('aria-hidden', 'true');` stay verbatim, along with one `span` per step and `data-total`/`data-at`. CSS turns `.ob-dots` into a flex bar: `flex: 1 1 auto; gap: 4px; max-width: 180px`, with spans at `flex: 1; height: 4px; radius 999`. `[data-on='true']` is `ink` and the rest are `track`. The bar is a segmented progress bar, and Welcome still has none.
- **Backdrop motif (Welcome only).** An inline SVG (`ob-backdrop`, `aria-hidden`, `position: absolute; inset: 0 0 auto 0; height: 300px; z-index: 0; pointer-events: none`) inserted as the first child of `.ob-welcome`. It contains:
  - three concentric ellipses (rx 150/118/86, ry ×0.5, matching the coin aspect in the logo), stroke `--pc-silver-lo` at 0.35 opacity (light: `--pc-reed-mid` 0.25), 0.75 px
  - an arc of 48 reeds (1.2 × 10 px rects) on the outer ellipse from 200° to 340°, `--pc-reed-light` 0.3
  - a mask fading downward via an SVG `linearGradient` mask with unique ids (use the `cloneLockup` suffix pattern)

  It is absolutely positioned and **adds no height**. Every step must still fit 390×844 with no scrolling (`etherfi.actions.mjs` `fits()`). Strokes use `style="stroke: var(--pc-…)"`, with no hex in TS.
- **Lockup:** `cloneLockup('full', 'ob-lockup')` is unchanged, 72 px tall.
- **Title:** `.ob-title` is 30 px / 700 system sans (not serif; the serif is reserved for money). `COPY.welcomeTitle` and `COPY.welcomeSample` are unchanged, and `COPY.welcomeSample` is referenced once.
- **Option cards** (`.ob-option`):
  - min-height 64 (and `.ob-option-compact` stays **56 px**, asserted)
  - a 36 px rounded-square icon badge **before** `.ob-option-text`: Sample data is two coins, ether.fi is a linked card, wallet is a key
  - the radio stays visible at the right (`order: 2`)
  - checked state: 2 px `accent` ring via `box-shadow: inset 0 0 0 2px` and `raised` bg

  The count of `.ob-option` stays 3. The label textContent still contains `Connect ether.fi (read-only)`, so the icon is SVG with no text.
- `.ob-choice` stays at least 48 px. `.ob-body > .ob-foot` stays `position: sticky; bottom: 0;`. `.ob-foot button.primary` stays at least 52 px and becomes a full-width pill (radius 999).
- **Tip step:** `.ob-quote` uses the serif at 24 px on a tile-gradient card with `tile-ink`. It is a struck legend and echoes the hero.
- `.ob-status` check glyph stays CSS borders, coloured `ok`.

### 4.9 Demo mode host (`index.html`)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ [▣] two cents  (Demo mode)  Sample data. Nothing is connected.   [Exit demo] │ demo-bar
│ ( 1 Ask on the glasses ) ( 2 Save a no for later ) ( 3 Find it on the phone ) │ walkthrough pills
│                                                                              │
│ ╭ Try it on the glasses ───────────────────╮   ╭───────────────────────╮     │
│ │ ╭ bezel (tile gradient + rim) ─────────╮ │   │  phone-frame 410×864   │     │
│ │ │ ▓▓ g2-lens #7dff9b on #020503 ▓▓▓▓▓▓ │ │   │  brushed graphite edge │     │
│ │ ╰──────────────────────────────────────╯ │   │  ┌──────────────────┐  │     │
│ │ ● Simulated Even G2 lens, 576 × 288      │   │  │ redesigned app   │  │     │
│ │   (g2-echo dot)                          │   │  └──────────────────┘  │     │
│ │ Say  [ Headphones, 150 euros    ][Check] │   ╰───────────────────────╯     │
│ │ ( Headphones, €150 ) ( Groceries … )     │   The phone app, exactly as …    │
│ │ ▸ Advanced                               │                                 │
│ ╰──────────────────────────────────────────╯                                 │
└──────────────────────────────────────────────────────────────────────────────┘
```

- **Page.** Dark is a graphite studio: `--tc-page` `#0c0d0f` with one `radial-gradient` behind the stage from `rgba(213,216,220,0.06)`. Light is platinum `#e3e6ea`. No `url(`, no `dashed`, no green outside `.g2-`.
- **Walkthrough.** The steps are a real sequence, so numbers are justified. Each becomes a 999-radius pill: `surface`, 1 px `rule`, a 28 px number disc. Current state: `accent` ring and number disc. Done: graphite or silver disc with ✓. `data-state` logic is unchanged.
- **Lens.** Every `.g2-*` rule is byte-for-byte as today: `.g2-lens { … background: #020503; … color: #7dff9b; font-size: 16px; aspect-ratio: 2 / 1; … }`. No weights or sizes on `.g2-banner/headline/reason/hint/body`. The bezel uses `--tc-bezel-top` / `--tc-bezel-bottom` (asserted `#2b2d32` / `#111214`) plus the 0.10 rim.
- **Phosphor brand echo.** A new `.g2-echo` 6 px dot before the lens caption text (`#7dff9b` on the bezel; ratio ≥ 4.5 against the lens bg, as the test checks every green in a `.g2-` rule). The selector **must start with `.g2-`**. This is the only phosphor outside the lens.
- **Phone frame.** The tile gradient stays, plus `inset 0 0 0 1px rgba(255,255,255,0.10)` and an inner 1 px `rgba(0,0,0,0.6)` ring at the viewport edge. Two 3×48 px side "buttons" via `::before`/`::after` in `--tc-bezel-top`. `.phone-viewport` keeps `contain: layout paint`, which keeps the fixed nav, FAB and sheets inside the frame.
- `.phone-panel` keeps `border: 0; background: none;` and no other `.phone-panel` rule may set a background or border.
- **Small screens (≤640 px).** The amber Demo bar stays (meaning: Demo mode) but `.demo-label` drops `text-transform: uppercase; letter-spacing`.
- Buttons in `.demo-panel`/`.demo-bar` keep `min-height: 44px; min-width: 44px;`. Inputs keep 48 px. The primary-button `:active` cascade rules stay intact (shell specificity test).

### 4.10 Privacy mask ("Hide amounts")

- **State:** `privacy: boolean` in the view closure. Default `false`. In memory for v1; persisting it needs the encrypted preference store, which is out of scope here and flagged in §7.
- **Sources of truth:** `privacy-toggle` (app bar, `aria-pressed`) and `settings-privacy-toggle` (Settings, `role=switch`, `aria-checked`), kept in sync.
- **Mechanism:** a render-time formatter. Replace the view's local money formatter with `const eur = (c: number) => privacy ? maskMoney(currency) : formatMoney(c, currency)`, where `maskMoney` returns `${symbol}••••`. The mask is a fixed 4 bullets, so magnitude and sign never leak. On toggle, re-render from the last `PhoneData`. **Data, the controller, ports and the glasses are never touched.**
- **Also:**
  - `app.dataset.private = 'true'`
  - charts hide amount axis labels and the donut centre shows `Hidden`
  - bars and rings **stay visible** (proportions are useful and not amounts)
  - the hero figure gets `aria-label="Amount hidden"`
- **Not masked:** input values the person is editing (cash amount, profile, limits). Masking those would make the forms unusable.
- **Default off** means `home-safe === '€50.00'` and every Playwright text assertion is unchanged.

---

## 5. Pure SVG chart and icon specifications

General rules for all charts:

- Created with `document.createElementNS(SVG_NS, …)`, never with HTML strings.
- `aria-hidden="true"` unless stated otherwise. The adjacent text carries the data.
- Colours come only from CSS classes and `var(--pc-…)`. There are no hex values in TS. `stop-color` is set through `style` so variables resolve.
- Gradient and mask ids are suffixed per instance (`-c${seq}`, as in `cloneLockup`) because Demo and app can coexist.
- Strokes use `vector-effect: non-scaling-stroke` where a chart scales with width.

### 5.1 Ring family (`charts.ts → ringChart`, `milledRing`, `miniRing`)

**Donut / share ring** `ringChart(segments: {id, value}[], opts {size=120, stroke=12, gap=2.5})`:

- `viewBox="0 0 120 120"`, r = 54, C = 2πr = 339.29.
- The track circle uses `stroke: var(--pc-track)`.
- Each segment is a `<circle>` with:
  - `stroke-dasharray = "${len} ${C-len}"`
  - `stroke-dashoffset = -${start}`
  - `transform="rotate(-90 60 60)"`
  - `stroke-linecap: butt`
  - class `pc-seg pc-cat-<id>` → `stroke: var(--pc-cat-<id>)`
- Segment length is `max(3, share×C − gap)` when there is more than one segment. The 2.5 gap shows `surface` between segments, so adjacent tones never need to contrast with each other.
- Transition: `stroke-dasharray 200ms, stroke-dashoffset 200ms`.
- The centre label is an HTML overlay (`position:absolute; inset:0; display:grid; place-items:center`) in serif 20 px tabular.

**Milled ring (hero)** `milledRing({daysInMonth, today, payday, size=96})`:

- `viewBox="0 0 96 96"`, centre 48. There is one reed per day of the current month, at angle `θ = -90° + (d-1)·360/daysInMonth`.
- Each reed is a `<rect x="47.2" y="4" width="1.6" height="9" rx="0.8" transform="rotate(θ 48 48)">`:
  - days before today: `fill: var(--pc-reed)`
  - today through payday: `fill: var(--pc-silver-mid)`, the "struck" days you still have to cover
  - today: height 12, `fill: var(--pc-tile-ink)`
  - payday: height 14, `fill: var(--pc-alabaster)`, plus a 3 px circle at r = 47 (the coin)
- If payday falls in the next month, the lit run goes to the month end and a small `›` notch sits at the last reed.
- Inner hairline ring: r = 36, `stroke: var(--pc-reed-shadow)`, 1 px.
- Centre text (HTML overlay): `6` in serif 24 px with `days` in 12 px `tile-muted`. When payday is today: `Today`.

**Mini ring** `miniRing(fraction, size=44)`: r = 18, stroke 5, track plus one `ok` arc, used in the Bills summary.

### 5.2 Budget burn-up with projected pace (`charts.ts → burnUp`)

Input: `PaceView` from `deriveLimitPace` (§6.2), plus an optional `DaySpend[]` when `reconciles`.

- `viewBox="0 0 320 140"`, plot area x 28 to 312 and y 12 to 116. The width scales to 100% with `preserveAspectRatio="none"` on the plot group, so text must stay outside that group.
- `x(d) = 28 + (d-1)/(daysInMonth-1)·284`. `y(c) = 116 − c/max·104`, where `max = max(limit, projected, spent)·1.08`.
- **Elements, in paint order:**
  1. Baseline: `x1=28 x2=312 y=116`, `stroke: var(--pc-rule)`.
  2. **Cap line** (`pc-cap`): horizontal at `y(limit)`, `stroke: var(--pc-reed-mid)` (light) or `var(--pc-silver-lo)` (dark), 1.25 px, **attribute** `stroke-dasharray="4 4"`. A label `Limit €450` sits at the right end, above the line (12 px `muted`, HTML-free `<text>` with class `pc-axis`; masked when private).
  3. **Even pace** (`pc-even`): from `(1, 0)` to `(daysInMonth, limit)`, `stroke: var(--pc-track)` 1.5 px.
  4. **Actual** (`pc-actual`), `stroke: var(--pc-ink)` 2.25 px, round joins:
     - `reconciles === true`: a stepped cumulative polyline from the day series.
     - Otherwise: a straight **chord** from `(1, 0)` to `(today, spent)`. The chart never draws a fake curve.
     - Over pace (`spent > evenPace`): the stroke turns `var(--pc-pending)`. Over cap: `var(--pc-fail)`.
  5. **Projection** (`pc-proj`): from `(today, spent)` to `(daysInMonth, projected)`, same colour as actual at 0.7 opacity, **attribute** `stroke-dasharray="1.5 4"` with round caps (a dotted line).
  6. **Today marker:** a 4 px circle at `(today, spent)` with `fill: var(--pc-surface)` and a 2 px stroke.
  7. **Axis labels:** `1`, `today`, and the last day, 12 px `muted` tabular.
- **Caption (visible, `pc-note`, also the SVG `aria-label` with `role="img"`):** `€290 of €450 by 23 Nov. At this pace, €378 by 30 Nov.` When over: `At this pace, €40 over by 30 Nov.`
- Projection maths: `projected = floor(spent × daysInMonth / today)`. This is integer arithmetic and makes no advice claim.
- Hidden when there are no caps, or when `today < 3`. Early-month projections are noise; in that case the caption alone is shown.

### 5.3 Daily spend calendar (`charts.ts → dayCalendar`)

- An HTML grid (not SVG): 7 columns with day initials `M T W T F S S` (12 px `muted`), then 5 to 6 week rows of cells.
- Each cell is 44 px wide (flexible) and 40 px tall. It holds the day number (12 px) plus a **bar** at the bottom: `height = max(2, round(cents/maxDay·22))` px, radius 2, `background: var(--pc-accent)`. Cash days get a 2 px `ink` top cap. Future days are dimmed (`opacity .45`). Today has a 1 px `ink` ring.
- Cells are not interactive (no target-size rule applies, since they are not buttons). Each cell has a `title` for pointer users. An equivalent `visually-hidden` `<ul>` lists non-zero days: `23 Nov, €15.00`.
- Data comes from `deriveDailySpend` (§6.2):
  - non-transfer `postedDebits` this month
  - `POSTED` cash entries by `confirmedAtIso`
  - when `liveSpending` is active, counted card rows instead of debits

### 5.4 Mini bill calendar: reeded strip (`charts.ts → billStrip`)

- `viewBox="0 0 320 44"`. One reed per day: `x = 4 + (d-1)·(312/(N-1))`, a `rect` of 1.5 × 14 at y 4, `fill: var(--pc-rule)`.
- Markers:
  - Due bill: a 6 px circle at y 26. RESERVED uses `fill: var(--pc-ink)`. SUGGESTED is a `pending` ring (`fill: var(--pc-surface)`, stroke `pending` 1.5).
  - PAID: a ✓ path `M-3 0l2 2 4-4` translated to the day, `stroke: var(--pc-ok)` 1.75.
  - Today: the reed becomes `ink` with height 18.
  - Payday: the reed becomes 20 tall with `fill: var(--pc-accent)` and a small triangle cap.
- Labels `1`, `10`, `20` and the last day, 12 px `muted` (outside a scaled group).
- Accessibility: `aria-hidden`, followed by a `visually-hidden` `<ol>`: `Due 20 Nov: Monthly Rent, €350.00, paid.`
- The same reed glyph appears on the hero, in onboarding and here. **That is the deliberate repetition that makes the identity.**

### 5.5 Icon set (`icons.ts`)

`icon(name, {size=24, stroke=1.75})` builds an SVG with `viewBox="0 0 24 24"`, `fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round`, `aria-hidden`.

`categoryBadge(id, size=40|36|32|28)` builds `<span class="pc-badge-cat pc-cat-<id>">`. It is a rounded square (radius ≈ 27% of size) with `background: var(--pc-cat-<id>-bg); color: var(--pc-cat-<id>)` and a glyph at 55% of the size.

Do not confuse `pc-badge-cat` with the existing `.pc-badge` (the tab count).

| Name | Path data (24 grid) |
|---|---|
| groceries | `M4 9h16l-1.6 9.2a2 2 0 0 1-2 1.8H7.6a2 2 0 0 1-2-1.8L4 9Z M8.5 9 11 4.5 M15.5 9 13 4.5 M9.5 13v3 M14.5 13v3` |
| dining | `M7 3v7a2 2 0 0 0 2 2v9 M11 3v7a2 2 0 0 1-2 2 M9 3v6 M17 21V3c-2 1.5-3 4-3 7v3h3` |
| transport | `M7 4h10a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V6a2 2 0 0 1 2-2Z M5 11h14 M8.5 15h.01 M15.5 15h.01 M8 18l-2 3 M16 18l2 3` |
| electronics | `M4 15v-3a8 8 0 0 1 16 0v3 M4 15a2 2 0 0 1 2-2h1v7H6a2 2 0 0 1-2-2v-3Z M20 15a2 2 0 0 0-2-2h-1v7h1a2 2 0 0 0 2-2v-3Z` |
| entertainment | `M4 7a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v3a2 2 0 0 0 0 4v3a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-3a2 2 0 0 0 0-4V7Z M14 6v12` |
| health | `M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z M8 12h2l1.2-2 1.6 4 1.2-2h2` |
| shopping | `M3.5 12.2V5A1.5 1.5 0 0 1 5 3.5h7.2l8.3 8.3a1.5 1.5 0 0 1 0 2.1l-6.9 6.9a1.5 1.5 0 0 1-2.1 0Z M8.5 8.5h.01` |
| discretionary (two coins) | `M4 9.5C4 8.1 6.2 7 9 7s5 1.1 5 2.5S11.8 12 9 12 4 10.9 4 9.5Z M4 9.5v3C4 13.9 6.2 15 9 15 M10 14.5c0-1.4 2.2-2.5 5-2.5s5 1.1 5 2.5S17.8 17 15 17s-5-1.1-5-2.5Z M10 14.5v3c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5v-3` |
| other | `M7 7h.01 M12 7h.01 M17 7h.01 M7 12h.01 M12 12h.01 M17 12h.01 M7 17h.01 M12 17h.01 M17 17h.01` (stroke 2.4) |
| cash | `M3 7h18v10H3Z M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z M6 10v4 M18 10v4` |
| bill | `M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z M4 9h16 M8 3v4 M16 3v4` |
| eye | `M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z` |
| eye-off | `M3 3l18 18 M10.6 5.6A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4 M6.5 6.9C4 8.6 2.5 12 2.5 12S6 18.5 12 18.5c1.6 0 3-.4 4.2-1 M9.9 9.9a3 3 0 0 0 4.2 4.2` |
| plus | `M12 5v14 M5 12h14` (stroke 2.25) |
| close | `M6 6l12 12 M18 6 6 18` (stroke 2.25) |
| check | `M5 12.5l4.5 4.5L19 7.5` (stroke 2.25) |
| source (Settings) | `M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 7v10 M9 10h6` |
| limits | `M4 6h16 M4 12h10 M4 18h6 M18 10v8 M15 15l3 3 3-3` |
| voice | `M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Z M6 11a6 6 0 0 0 12 0 M12 17v4` |
| link (ether.fi) | `M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1` |
| key (wallet) | `M14.5 9.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Z M13.2 12.7 20 19.5 M17 16.5l2-2 M15.5 15l1.5-1.5` |

The existing tab icons (`ICONS`/`FILLED_ICONS` in `view.ts`) move into `icons.ts` unchanged.

Every glyph must be reviewed at 1× and 2× in both themes during build. Adjust coordinates, not stroke weights.

---

## 6. Implementation map

### 6.1 Files that change

| File | Change |
|---|---|
| `index.html` | Mirror the new `PHONE_THEMES` values into `--tc-*` (light `:root` and dark media block). Add `--tc-page` values from §2.2. Studio radial behind `.demo-stage`. Walkthrough pills. Phone frame rim and side buttons. `.g2-echo` dot. `.demo-label` sentence case. **Leave every `.g2-*` declaration, the lockup template, the viewport meta and the guard rules untouched.** |
| `src/phone/styles.ts` | New `PHONE_THEMES` values (same keys). New exports `PHONE_MATERIAL`, `PHONE_TINTS`, `PHONE_CATEGORY_TONES` emitted via `themeVars`-style helpers inside `.pc-phone { }` and the dark media block. Type, radius and elevation rules from §3. Floating nav, FAB, hero tile, privacy, charts, onboarding bar and backdrop CSS. Keep every asserted rule string (§6.4). |
| `src/phone/derive.ts` | New pure functions (§6.2). No change to existing exports' behaviour. |
| `src/phone/charts.ts` (new) | `ringChart`, `milledRing`, `miniRing`, `burnUp`, `dayCalendar`, `billStrip`. DOM factories, plus pure geometry helpers exported for tests (`ringSegments`, `burnUpPoints`, `stripPositions`). |
| `src/phone/icons.ts` (new) | `icon`, `categoryBadge`, `CATEGORY_GLYPH`, `toneFor(categoryId)`, the moved tab icons. |
| `src/phone/view.ts` | Privacy state and formatter. App bar eye button. Hero grid children (`homeRing`, `homeDaily`, `homeFreshness`). `homeReview`, `homePace`, `home-balance-after`. FAB class. Month summary card, unit toggle, calendar, day groups. Bills summary, strip, round buttons. Saved cards, verdict pill, impact bar. Privacy row. Settings row icons. All within the invariants. |
| `src/onboarding/view.ts` | Welcome backdrop SVG. Option icon badges. Nothing else structural. |
| `src/phone/copy.ts` / `messages.ts` | Optional: new plain strings (`DAILY_LINE`, `BALANCE_AFTER`, `HIDE_AMOUNTS_DETAIL`). Run them through `INTERNAL_WORDS`. |

### 6.2 New pure derivations (`derive.ts`)

```ts
/** Whole cents per day until payday, rounded down; undefined when not meaningful. */
export function deriveDailyAllowance(safe: SafeToSpendView): number | undefined;
//  safe.isStale || safe.safeCents <= 0 || safe.daysToPayday <= 0  → undefined
//  else Math.floor(safe.safeCents / safe.daysToPayday)

export interface BillsOutlook {
  readonly paidCents: number; readonly paidCount: number;
  readonly toPayCents: number; readonly toPayCount: number;        // RESERVED, due ≤ payday
  readonly suggestedCents: number; readonly suggestedCount: number; // SUGGESTED, due ≤ payday
  readonly liquidityCents: number;                                  // reconcileSnapshot(...).totalLiquidityCents
  readonly balanceAfterBillsCents: number;                          // liquidity − toPay
}
export function deriveBillsOutlook(snapshot: BudgetSnapshot, nowIso: string): BillsOutlook;

export interface DaySpend { readonly day: string /* YYYY-MM-DD (UTC) */; readonly cents: number; readonly cashCents: number }
export function deriveDailySpend(snapshot: BudgetSnapshot, cashEntries: readonly CashEntry[], card?: CardSpending | null):
  { readonly days: readonly DaySpend[]; readonly itemisedCents: number; readonly reconciles: boolean };
//  reconciles = itemisedCents === buildMonthlySummary(...).totalSpentCents

export interface LimitPace {
  readonly spentCents: number; readonly limitCents: number;  // capped rows only
  readonly today: number; readonly daysInMonth: number;
  readonly evenPaceCents: number;   // floor(limit × today / daysInMonth)
  readonly projectedCents: number;  // floor(spent × daysInMonth / today)
  readonly overPace: boolean; readonly overLimit: boolean;
}
export function deriveLimitPace(summary: MonthlySummary, nowIso: string): LimitPace | undefined; // undefined without caps

export function deriveCategoryShares(summary: MonthlySummary): ReadonlyArray<{ categoryId: string; cents: number; share: number }>;
```

All of these use integer cents with no floats in stored values. Shares are floats used only for geometry.

### 6.3 Tests to add in the build pass (not in this design pass)

- `tests/redesign.derive.test.ts`:
  - allowance rounding and the hidden cases
  - bills outlook sums on the sample month
  - `reconciles` is false on the sample month (caps are not itemised) and true with live card spending
  - pace projection integer maths
  - shares sum to about 1
- `tests/redesign.charts.test.ts`: segment geometry (gaps, minimum length), milled ring reed count equals days in month, burn-up never draws a curve when `reconciles` is false.
- Extend `m4.phone.ui.test.ts`:
  - category tones meet 3:1 (fg/bg, fg/surface, fg/track) in both themes
  - no greenish tone
  - material tokens are present
- Browser: a privacy toggle round trip (mask on: `home-safe` is `€••••`; off: back to `€50.00`) and FAB focus return.

### 6.4 Invariants preserved (checklist for the builder and reviewer)

**`tests/product.ui.test.ts`**

- `PHONE_TABS` is `['home','saved','spending','settings']` and `TAB_LABELS` is `Home/Saved/Spending/Settings`. `tabForKey` is unchanged.
- `displayLabel`, `firstSentence`, `DECISION_WORDS`, `SAVED_REASON`, `daysText` and `deriveSafeToSpend` / `deriveNextBill` semantics are unchanged. The new derivations are additive.
- `view.ts` contains `homeStale.hidden = !safe.isStale;`.
- `COPY.welcomeSample` is exact and referenced once in `onboarding/view.ts`, with `'welcome-sample-note'` present.
- `'phone-banner'` occurs **once** in `view.ts`. `el('span', { text: 'Sample data' })` occurs once. `button('', 'phone-banner', () => openStatus(), 'pc-chip')` is verbatim. `function openAbout(): void {\n openSetting(aboutDetails);` is intact. `'data-status-source'` is present.
- `PHONE_LIMITATIONS.map` occurs once. `'About this data'` occurs exactly **2** times in `view.ts`; the new privacy row must not add a third. `NOT_ADVICE` occurs exactly 2 times (import plus one use). `'reset-app-data'` and `'reset-confirm'` are present.
- `COPY.welcomeTitle` is exact. No timing claims.
- No `SYNTHETIC · SESSION ONLY | KEYLESS ONLY | …` in the phone or onboarding.
- **`INTERNAL_WORDS`:** every new user-facing string in `view.ts` and `onboarding/view.ts` must avoid synthetic, keyless, MOCK, route, BFF, harness, PTT, fixture, engine, "verified facts", and "read-only" outside the allowed ether.fi phrase. Watch out for the word "engine" in comments: comments are stripped, but template strings are not.
- **No `(` inside any `button('…'` or `btn('…'` first argument.** The ×/+ buttons keep the plain labels `Confirm bill` / `Not a bill`, and the eye button is created with plain text `Hide amounts` before its text moves into a hidden span.
- `PLAN_TITLE` occurs exactly 2 times in `view.ts`, and the plan stays only in Explanations.

**`tests/m4.phone.ui.test.ts`**

- Theme contrast pairs: verified in §2.3. No greenish theme value except `ok`.
- `.pc-phone {…color-scheme: light;` and the dark media block `.pc-phone {…color-scheme: dark;` are present. Every dark value appears in the CSS.
- Durations ≤ 200ms. Exactly 6 `animation:`. The reduced-motion block and the `no-preference` ordering for `.pc-sheet` / `.pc-consent` are intact.
- No `@import`, `url(`, `@font-face`, `http:`/`https:` in `PHONE_CSS`.
- `.pc-phone button {…min-height: ≥44px`, `.pc-phone input, .pc-phone select {…min-height`, `.pc-phone summary {…min-height`, `.pc-phone :focus-visible { outline: 3px solid var(--pc-accent);`.
- **No hex outside `--pc-[a-z-]+: #xxxxxx;` declarations**, and no lens hexes.
- The two `li[data-decision]` lines are verbatim. No `var(--decision`.
- Every listed test hook and template prefix stays.
- `screens.append(homeScreen, savedScreen, spendingScreen, settingsScreen);` is verbatim.
- The Home `screen('home', …)` regex order holds (§4.3).
- `button('Log cash', 'home-log-cash', () => openSheet(), 'pc-primary pc-block')` is verbatim.
- The cash sheet regexes hold. `confirmCash()` occurs ×2. `grabber(() => closeSheet())` is present.
- The four `group(...)` lines are verbatim. No `'Phrases'`. No `'details', {…open`.
- The focus-restoration regexes (`doneBtn`, `actions!.hidden`, `undo.hidden`) are unchanged.
- No `dashed` anywhere in `PHONE_CSS`.

**`tests/shell.ui.test.ts`, `tests/g2.qa.test.ts`**

- The host `--tc-*` tokens equal `PHONE_THEMES` and meet the shell contrast pairs.
- Bezel tokens are `#2b2d32`/`#111214`. The lens rules are exact.
- Greens appear only in `.g2-` rules. The `.lens-caption` colour has contrast ≥4.5 on the bezel.
- No `url(`/`@font-face`/`<link>`. No `dashed`.
- Demo control sizes are kept. The primary-button `:active` cascade is unchanged.
- `cloneLockup('full', 'ob-lockup')` and `el('span', 'visually-hidden', 'Two Cents')` are kept.

**`tests/onboarding.steps.test.ts`**

- `const dots = el('div', 'ob-dots', undefined, 'onboarding-progress');` is verbatim.
- The `.ob-body > .ob-foot` sticky rule, the `.ob-foot button.primary` 52px rule, `.ob-option-compact` 56px, `.ob-choice` 48px.
- One `.ob-enter`, inside `no-preference`.

**Browser actions (`tests/browser/*.mjs`)**

- Text assertions:
  - `home-safe` is `€50.00` or `€37.50` (privacy defaults off)
  - `phone-banner` is `Sample data`
  - the chip `> span` height is under 34 px
  - `home-payday` matches `/^Payday \d+ \w+ · in \d+ days?$/`
  - `summary-total` sentences are exact
  - `summary-<id>` rows contain the spent amount and `€… cash`
  - `wish-result-*` starts with `Now …`
  - bill rows contain `Set aside before payday`
- Exactly one visible `button.pc-primary` on Home.
- The Settings `.pc-summary-title` and `.pc-group-title` sequences are exact (the privacy row uses other classes).
- `.pc-tabbar` is inert under a sheet.
- No button narrower or shorter than 43.5 px. No horizontal overflow. No clipped button text: icon-button labels sit in `.visually-hidden` and the button gets `position: relative; overflow: hidden`.
- Each onboarding step fits 390×844 with its primary button on screen. The backdrop is absolutely positioned.
- `.ob-option` count is 3. `.ob-dots span` count equals the steps in the path. Welcome has no `onboarding-progress`.
- No off-origin requests (all icons are inline).

---

## 7. Product, category and workflow rethink

The owner asked us to look past the visuals: "take into account how categories and the whole app works … think what's best for the user". This section is the analysis. **The scope actually approved by the owner is locked in §8, which overrides the Phase tags below wherever they differ.** Every proposal is tagged:

- **Phase 1 (ship with the redesign).** Uses only existing controller and port methods (`saveCategoryCap`, `removeCategoryCap`, `addCorrection`, `removeCorrection`, `decideBill`, `recheck`, `saveProfile`, `previewCash`/`confirmCash`) and the existing checkout session (`session.submitTranscript(text, 'typed')` in `main.ts`). It changes no contract types, no stored data shape and no frozen test.
- **Phase 2 (confirm with the owner first).** Needs a contract, port, storage, vocabulary or test change. Each Phase 2 item lists exactly what it touches.

### 7.1 Diagnosis: where the app works against the user today

| # | Today (from the code) | Why it hurts |
|---|---|---|
| D1 | Limits (`settings-caps`), Voice shortcuts (`settings-corrections`) and payday/goal (`settings-profile`) sit in collapsed `<details>` rows in Settings. Spending only shows read-only bars. | The screen where you *see* a category is not where you can *change* it. Budgeting becomes a hunt. |
| D2 | `discretionary` is a built-in category shown as "Discretionary". Its voice words are `gift, treat, fun, snack, stuff, misc`. ether.fi `travel` maps to it. | Nobody says "discretionary". The label and the spoken words disagree, and travel is silently filed as treats. |
| D3 | The built-in list has no home and utilities, subscriptions, travel or personal. The sample rent bill uses `housing`, which is not a known id, and unknown ether.fi categories fall to `other`. | Big recurring money lands in "Other", so the donut and limits under-explain the month. |
| D4 | A custom category (`cap-label`) and its voice phrase (`corr-phrase`) are created in two separate accordions. | A new "Pets" limit is not recognised when spoken until the person finds Voice shortcuts and repeats themselves. |
| D5 | Card transactions are read-only rows. | A wrong category cannot be fixed, so the same merchant is wrong every month. |
| D6 | Home only shows "Last answer from your glasses". Outside Demo mode the phone cannot ask "Can I afford this?". | The core promise is unavailable whenever the glasses are off, charging or not yet bought. |
| D7 | `home-safe` is a bare number. | A number you can't take apart is one you don't trust. |
| D8 | Editing the goal or payday means Settings, then Preview, then Sample profile. | The two most consequential inputs to the answer are three levels deep. |
| D9 | Saved items can be rechecked one at a time and **cannot be removed** (the port has no remove method). | After payday the list grows forever, and "what changed?" needs one tap per item. |
| D10 | Onboarding asks for source, currency and the glasses tip, but never payday, goal or a first limit. | Answers start on made-up payday and goal values the person never saw. |

### 7.2 Categories and limits: one mental model

**Model the user should hold:** *A category is a name you'd say out loud. It can have a monthly limit, words your glasses understand, and the purchases filed under it, all in one place.*

**Phase 1**

1. **Human label for `discretionary`.** Display it as **"Treats & fun"**. That label matches its own voice words (treat, gift, snack, fun). The id stays `discretionary`, so egress, lexicons and checks are untouched.
   - Implement as `CATEGORY_DISPLAY: Record<string, string>` in `copy.ts`, applied in `starterLabel()` and wherever a cap label equals the old default (`'Discretionary'`). A label the user typed themselves is never overridden.
   - The badge glyph is the two-coins icon (§5.5).
   - Check: `m2.engine.test.ts` pins the fixture label `Discretionary` in engine data only. Engine data stays unchanged; only the phone's display mapping changes.
2. **Spending becomes the budgeting workspace.** Every `summary-<id>` row gets a stretched hit button, `button('', \`summary-open-${id}\`, …, 'pc-row-hit')`, with the `aria-label` `Groceries: limit and details`. It overlays the row at 44 px or more, so the row's `textContent` assertions still match. Tapping it opens a **Category sheet** (§7.9 A):
   - The header shows the badge, the name and `€170.00 of €250.00`.
   - The pace pair: **`€8.00 left per day`** against **`€7.39 average per day so far`**. The first is `floor((limit − spent) / daysLeftInMonth)` and the second is `floor(spent / today)`.
   - The purchases in this category this month: card rows plus cash entries. When the cap total is larger than the listed items, show one note: `Some of this month's spending isn't listed here.`
   - **Monthly limit:** an amount field with `Save limit` / `Remove limit`, calling `controller.saveCategoryCap` and `removeCategoryCap`.
   - **Words your glasses know:** chips for the corrections that map to this category, each removable (`removeCorrection`), plus an `Add a word` field (`addCorrection`).
   - New hooks use a `cat-sheet-` prefix. The Settings rows keep their own hooks and keep working unchanged.
3. **`+ Add a budget` on Spending.** A quiet full-width row under the category list opens the same sheet in "new" mode (name and limit).
4. **A category's name becomes a voice word.** After a new custom category saves, the view calls `controller.addCorrection({ phrase: label, categoryId: id })`. It skips this when the phrase already maps somewhere. The sheet confirms it in one line: `Your glasses now understand "Pets".` That is a two-call sequence over existing port methods; no contract change.
5. **Settings stays the index, not the workspace.** The `Categories & limits` and `Voice shortcuts` rows keep their titles, order and hooks (all are asserted). Their summary meta gains `Also on Spending` so people learn where the work lives.

**Phase 2 (contract and vocabulary changes, confirm first)**

| Change | Touches |
|---|---|
| Add built-in ids **`home`** (rent, utilities, energy), **`subscriptions`**, **`travel`**, **`personal`** (gifts, care, clothes). Keep `discretionary` as "Treats & fun". Proposed set: groceries, dining, transport, home, subscriptions, shopping, electronics, entertainment, health, travel, personal, discretionary, other. | `KNOWN_CATEGORY_IDS` (also the explain egress vocabulary), `categories.ts` and `i18n/checkout/lexicons.ts` words in every locale, the interpret validator and its tests, `m6.category.test.ts`, the bench, and fixtures (`housing` becomes `home`). Four new tones are needed in §2.4 (proposal: home Bronze, subscriptions Iolite, travel Aquamarine, personal Morganite), each checked for 3:1 and non-green. |
| ether.fi `CATEGORY_MAP`: `travel` maps to `travel` instead of `discretionary`. | `etherfiSpending.ts` and its tests. |
| **Tap a card transaction to recategorise it**, with an optional `Always file Corner Café as Dining` merchant rule (the "learns from your changes" pattern). | A new port method and a new encrypted store of merchant rules (merchant names currently stay in memory only, never saved). The data note and `aboutLines` copy must say the rules are saved on this phone. Card rows must carry the override, and `byCategory` totals must be re-derived. |
| Remove the duplicated Limits and Voice rows from Settings once the Category sheet has proven itself. | `m4.phone.ui.test.ts` hook list, the Settings order assertions in `shell-ui.actions.mjs`, and `m4-phone*.mjs` flows that open `settings-caps`. |

### 7.3 Phone-native "Check a purchase"

**Phase 1.** This is the most important change in the section, because it gives the product its core answer without glasses.

- **Entry point:** a **check bar** directly under the hero tile on Home: a 52 px pill shaped like an input, reading `Check a purchase` with a coin glyph. Hook: `home-check`, class `pc-checkbar`, **not** `pc-primary`, so Home still shows exactly one visible primary (the Log cash FAB).
- **Sheet** (`check-sheet`, `role=dialog`, same mechanics as the cash sheet: scrim, inert app, Escape, grabber):
  - one text field `check-text` with the placeholder `Headphones, 150`, then the `Check` button (`check-submit`, primary inside the sheet)
  - a result card in the hero's struck style: verdict word (`DECISION_WORDS`), one reason (`firstSentence`), and `Save for later` when the answer is No
- **Same answer as the glasses.** `main.ts` passes a new `MountOptions.checkPurchase` hook to the view. It calls the **same** `session.submitTranscript(text, 'typed')` the Demo Say box uses, so the verdict, interpretation, safe figure and wishlist save are identical to the lens. The hook is passed in both the WebView and the browser harness, outside the `...(browserHarness ? { demoMode … sampleCheck … } : {})` spread that `product.ui.test.ts` pins.
- The Home card heading becomes **`Last answer`**, with a meta line `From your glasses` or `From this phone`. The heading text is not pinned by any test.
- The empty-state hint `HOW_TO_ASK` gains a second option: `Or tap Check a purchase above.`
- Copy check: none of these strings use `INTERNAL_WORDS`, and no button label has parentheses.

### 7.4 Home and the safe-to-spend figure

**Phase 1**

1. **The breakdown behind the number.** The hero tile becomes a button-wrapped region. Tapping the figure (`home-safe-why`, a stretched hit button with the label `How this is worked out`) opens the **Safe-to-spend sheet** (§7.9 B). It contains a receipt-style column, serif and tabular:

   ```
   Bank and cash                 €1,625.39
   Bills before payday           −  €380.00
   Card holds                    −   €15.00
   Protected goal: Laptop        −  €150.00
   Other adjustments             − €1,030.39
   ────────────────────────────────────────
   Safe to spend until payday       €50.00
   €8.33 a day for 6 days
   ```

   The values come from a new `deriveSafeBreakdown(snapshot, nowIso)`. It reads the same `reconcileSnapshot` fields that `deriveSafeToSpend` already feeds to `evaluateBound`: `totalLiquidityCents`, `baselineHoldsCents`, `unretiredConfirmedBills`, `confirmedIncomes` and `protectedGoalFloorCents`. **It must sum exactly to `safeCents`.** Anything the bound applies that is not itemised above goes in one explicit `Other adjustments` line, which is hidden when it is zero. A unit test asserts the identity on the sample month and after each scenario change (`ADD_CASH`, `ADD_BANK_DEPOSIT`). The figures above are illustrative except the €50.00 total.
2. **Tap to edit payday and goal.** `home-payday` and `home-goal` get hit buttons (`home-edit-payday`, `home-edit-goal`) that call `openSetting(profileDetails)` and focus `profile-payday` or `profile-goal-target`. This is a deep link over the existing form and `saveProfile`, so no form is duplicated. An inline edit sheet is Phase 2, once the profile form can be shared between two places without duplicating hooks.
3. **Hide amounts** in the header: already specified in §4.1 and §4.10.
4. **Set-up nudge (sample source only).** One compact `Make it yours` row under the check bar lists what is still a made-up default: `Payday`, `Goal`, `A limit`. It takes one tap per item and is dismissible. It is hidden once all three were changed or after it is dismissed (in memory in Phase 1). This replaces asking for these in onboarding (§7.7).

### 7.5 Bills and recurring

**Phase 1:** `Balance after bills` as the summary figure above the Bills list, the reeded bill calendar strip, and one-tap `×` / `+` on suggested bills. All are specified in §4.5 and run on `deriveBillsOutlook` and `decideBill`.

**Phase 2:** `+ Add a bill` (name, amount, day of month, category) and editing an existing bill's amount or due date. This needs a new `addRecurringBill` / `editRecurringBill` port method, snapshot persistence of user-created bills, and engine tests to cover user-confirmed bills before payday.

### 7.6 The `+` action and manual logging

**Decision (Phase 1):** keep **two distinct, always-visible entries** instead of a speed dial.

- The **FAB stays `Log cash`** and opens the cash sheet directly. This is required anyway: `button('Log cash', 'home-log-cash', () => openSheet(), 'pc-primary pc-block')` is pinned, and the browser flows focus it, press it and expect the cash sheet with focus returning to it. It is also the right call for the user: logging cash is a write action and deserves its own unambiguous button.
- **Check a purchase** is the bar under the hero (§7.3). It asks a question and logs nothing. Keeping "ask" and "log" physically apart matches the existing rule that asking never logs spending (`PHONE_LIMITATIONS`).

**Phase 2: log any manual expense, not only cash.** When no card source is connected, people also need to log card or bank purchases by hand. Generalise the cash sheet into `Log a purchase` with a `Paid with: Cash / Card or bank` choice. Card or bank entries add to category spend but must not lower cash on hand. This needs a new entry kind in `contracts/cash.ts` (or a sibling contract), the ledger projection, `buildMonthlySummary`, the About lines (which currently say logging cash lowers cash on hand only), and `m4.cash` tests. Until then the FAB label stays `Log cash`.

### 7.7 Onboarding: the leanest useful setup

The principle: get to a first real answer fast, and ask only for what changes that answer.

**Phase 1 (no step change).** Onboarding keeps its steps, which are pinned: `data-total` is 4 on the ether.fi path, `.ob-option` count is 3, and each step must fit 390×844. Two changes:

- The Tip step's `COPY.tipAfter` stays. Below it, a second quiet line in the view (not in `COPY`): `You can set your payday and goal on Home.`
- The Home `Make it yours` nudge (§7.4) carries the setup after onboarding, one tap per item.

**Phase 2 (proposed flow, confirm first).** The path becomes Welcome, Source, (Connect), **Your month**, Tip:

- **Your month** is one screen with three fields:
  - home currency (pre-filled, as today)
  - next payday (date, pre-filled with the sample value and marked `Example`)
  - one protected goal (optional: name and amount)

  It replaces the Currency step, so the step count stays at 3 or 4. Starter limits are *not* asked here; they are suggested later on Spending from real spend.
- This touches `OnboardingModel` and its persisted shape, `COPY`, `onboarding.steps.test.ts`, `onboarding.model.test.ts`, the fits-on-screen checks in `etherfi.actions.mjs`, and `onboarding.actions.mjs`.

### 7.8 Saved items

**Phase 1**

- **`Recheck all`** (`wish-recheck-all`, a quiet button at the top right of Saved, shown when there are 2 or more items). It calls `controller.recheck(id)` for each item in sequence; each row shows its own `Rechecking…` state. The label is plain, with no parentheses.
- **"Now yes" flip.** When an item saved from a No now rechecks as `YES` (`wishlistRowView(...).decision === 'YES'`), the verdict pill reads `Now yes` in jade with a ✓. The card sorts to the top. The **Saved tab gets a jade dot badge** (`tab-saved-badge`, `aria-hidden`). The tab's accessible name becomes `Saved, 1 item can be bought now`, mirroring the Spending badge pattern. All of this is derived from existing state.
- Sort order: Now yes, then Needs details or Needs fresh data, then No (newest first).

**Phase 2:** **Remove a saved item** (`Remove` on each card, with Undo in the toast). The port has no remove method today. This needs `removeWishlistItem` on `PhonePort`, the `CheckoutStateSource` and the wishlist contract. The glasses' saved count (`Saved items: N · Rechecked …` in `m4-app.mjs`) must follow it. This is the most-requested missing basic and should be first in Phase 2.

### 7.9 Blueprints for the new sheets

```
A. Category sheet (Phase 1)                  B. Safe-to-spend sheet (Phase 1)
┌──────────────────────────────────────┐     ┌──────────────────────────────────────┐
│              ───                     │     │              ───                     │
│ [🧺] Groceries                  Close │     │ How safe to spend is worked out Close│
│ €170.00 of €250.00                   │     │ Bank and cash              €1,625.39 │
│ ▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰│▱▱▱▱▱▱▱           │     │ Bills before payday         −€380.00 │
│ €8.00 left per day   €7.39 avg so far│     │ Card holds                   −€15.00 │
│                                      │     │ Protected goal: Laptop      −€150.00 │
│ Monthly limit                        │     │ Other adjustments         −€1,030.39 │
│ [ €250.00            ] [Save limit]  │     │ ──────────────────────────────────── │
│ Remove limit                         │     │ Safe to spend until payday    €50.00 │
│                                      │     │ €8.33 a day for 6 days               │
│ Words your glasses know              │     │                                      │
│ (groceries ×) (supermarket ×)        │     │ Edit payday        Edit goal         │
│ [ Add a word          ] [Add]        │     │ ╭──────────────────────────────────╮ │
│                                      │     │ │              Done                │ │
│ This month                           │     │ ╰──────────────────────────────────╯ │
│ 23 Nov  Cash                  €9.00  │     └──────────────────────────────────────┘
│ Some of this month's spending isn't  │
│ listed here.                         │     C. Check a purchase (Phase 1)
└──────────────────────────────────────┘     ┌──────────────────────────────────────┐
                                             │ Check a purchase               Close │
                                             │ [ Headphones, 150            ][Check]│
                                             │ ╭ graphite struck card ────────────╮ │
                                             │ │ No                               │ │
                                             │ │ €150.00 would leave a protected  │ │
                                             │ │ goal short.                      │ │
                                             │ │ [ Save for later ]               │ │
                                             │ ╰──────────────────────────────────╯ │
                                             └──────────────────────────────────────┘
```

All three sheets share the existing `.pc-sheet` mechanics: one sheet at a time, `setInert`, Escape, grabber, and focus returned to the opener. Their open and close use the existing `pc-sheet-in` animation through the `.pc-sheet:not([hidden])` rule, so the `animation:` count stays at 6.

### 7.10 Phase 1 additions to the implementation map

| File | Phase 1 additions from this section |
|---|---|
| `src/main.ts` | Pass `checkPurchase: { submit: (text) => session.submitTranscript(text, 'typed') }` to `mountPhoneSetup`, outside the harness-only spread. Extend `toLastAnswer` with an `origin` field. |
| `src/phone/view.ts` | Check bar and check sheet; safe-to-spend sheet; `summary-open-*` hit buttons; category sheet; `+ Add a budget`; custom category auto voice word; `Recheck all`; Now yes pill and sort; Saved tab badge; set-up nudge; payday and goal deep links. |
| `src/phone/derive.ts` | `deriveSafeBreakdown`, `deriveCategoryPace(row, nowIso)`, `deriveCategoryItems(snapshot, cashEntries, card, id)`. |
| `src/phone/copy.ts` | `CATEGORY_DISPLAY` (`discretionary` → `Treats & fun`), applied in `starterLabel` through `derive.ts`. |
| Tests (build pass) | Breakdown sums to `safeCents` in every scenario. Category pace maths. The display label never overrides a user label. The check sheet verdict equals the lens verdict for the same text (browser). Recheck all rechecks every item. One visible primary on Home still holds with the check bar present. |

### 7.11 What the user gets, in one line each

- Ask from the phone, and get the same answer as the glasses.
- See why the number is what it is.
- Fix a category where you see it, and have it understood when you say it.
- Categories named the way people talk (Phase 1 label; Phase 2 fuller set).
- Bills that show what is left after them.
- Saved items that tell you when the answer turns to yes (Phase 2: and can be removed).

### 7.12 About the Even G2 mint accent

The owner's list includes an "Even G2 mint accent". It stays where it means something: the lens preview and one `.g2-echo` dot in Demo mode (§4.9). It is kept off the phone for two reasons:

- `m4.phone.ui.test.ts` bans the lens hexes from `PHONE_CSS` and allows no green theme token except `ok`.
- On the phone, green already means **Yes**, so a brand mint would blur the verdict.

Putting a mint mark on the phone (for example a "glasses connected" indicator) is a Phase 2 decision that needs that test relaxed.

## 8. Product, category and workflow upgrades (user-approved)

This section locks the build scope. It overrides §7 wherever the two differ. Everything here ships together with the visual redesign (§1–§6).

### 8.1 Approved scope

| # | Item | Spec | Contract or test change? |
|---|---|---|---|
| 1 | Spending as the budgeting workspace: category sheet (left per day against average per day, edit or remove limit, voice words in context), `+ Add a budget` | §7.2 items 2–3, §7.9 A | No |
| 2 | A new custom category's name is registered as a voice word automatically | §7.2 item 4 | No |
| 3 | Check a purchase from the phone (Home check bar; same session as the glasses) | §7.3, §7.9 C | No (`MountOptions.checkPurchase` only) |
| 4 | Safe-to-spend breakdown, per-day allowance, tappable payday and goal, Hide amounts | §4.3, §4.10, §7.4, §7.9 B | No |
| 5 | Balance after bills and the bill calendar strip | §4.5, §5.4 | No |
| 6 | `Recheck all` and the "Now yes" flip on Saved | §7.8 | No |
| 7 | **Remove saved items** | §8.2 | Yes |
| 8 | **Add your own recurring bills** | §8.4 | Yes |
| 9 | **Expanded built-in categories** (home, subscriptions, travel; discretionary shown as "Treats & fun") | §8.3 | Yes |
| 10 | **Optional "Payday and goal" onboarding step** | §8.5 | Yes |

**Still out of scope:**

- one-tap recategorisation of card transactions and merchant rules
- non-cash manual expenses (the FAB stays `Log cash`)
- removing the Settings rows for limits and voice words
- a mint accent on the phone

### 8.2 Remove saved items

- **Contract and store.** Add `WishlistStore.remove(itemId): { status: 'REMOVED' | 'NOT_FOUND' }` in `src/checkout/wishlist.ts`. Removing an item also drops its record from what `records()` returns, so the next persisted save forgets it. Add `removeWishlist(itemId)` to `CheckoutStateSource` (`src/shell/checkoutSession.ts`) and to `SyntheticSessionState`, which then notifies subscribers.
- **Port.** Add `PhonePort.removeWishlistItem(itemId): Promise<PortResult<object>>`, implemented in `sessionPort.ts` and `fixtures/fixturePort.ts`. Add `PhoneController.removeWishlistItem(itemId)` with op key `remove:<id>`. The unknown-id failure text is the existing `NOT_FOUND`: `That item no longer exists.`
- **UI.** Each saved card gets a quiet 44×44 `×` button: `button('Remove', \`wish-remove-${id}\`, …, 'pc-iconbtn')`. Its text sits in a `.visually-hidden` span and its `aria-label` is `Remove €150.00 Electronics`. Removing **does not ask first**. Instead, the toast reads `Removed from Saved` with an `Undo` button (`wish-remove-undo`) for 6 seconds. Undo re-saves the same record through a new store method, `restoreItem(record)`, which keeps the original `itemId`, `savedAtIso` and `recheckCount`.
- **Glasses.** The lens saved count (`Saved items: N …`) follows the shared state automatically, and `m4-app.mjs` gains a check for it.
- **Tests.** Add store remove and restore unit tests, a persistence round trip without the removed item, and a browser flow (remove → Undo → item back → remove → gone after reload).

### 8.3 Category taxonomy

**Decision: keep the id `discretionary` and show it as "Treats & fun".** Do not rename the id to `treats`. The id is already in saved caps, voice corrections, the explain egress vocabulary, fixtures and four lexicons, so renaming it would need a stored-data migration and would gain the user nothing. The person only ever sees the label.

**Built-in set (11 plus the `other` bucket), in the order shown everywhere:**

| Id | Label | Tone | New? |
|---|---|---|---|
| groceries | Groceries | Verdigris | |
| dining | Eating out | Copper | label only |
| transport | Transport | Cobalt | |
| home | Home & utilities | Bronze | **new** |
| subscriptions | Subscriptions | Iolite | **new** |
| shopping | Shopping | Citrine | |
| electronics | Electronics | Tanzanite | |
| entertainment | Entertainment | Rhodolite | |
| health | Health | Celestine | |
| travel | Travel | Aquamarine | **new** |
| discretionary | Treats & fun | Pewter (two-coins glyph) | label only |
| other | Other | Slate | (bucket, not offered as a choice) |

- `Eating out` replaces "Dining" as the display label because that is what people say. The id is unchanged. If the owner prefers "Dining", this is a one-line change.
- **Code changes:**
  - `KNOWN_CATEGORY_IDS` gains `home`, `subscriptions` and `travel`, placed in the order above.
  - `src/checkout/categories.ts` gets English words:
    - home: `rent, electricity, gas bill, water, internet, utilities, home`
    - subscriptions: `subscription, streaming, membership, app`
    - travel: `flight, hotel, train ticket, travel, holiday`
  - `src/i18n/checkout/lexicons.ts` gets the equivalent words for es, fr and zh. A native-speaker check is required.
  - The display labels live in `CATEGORY_DISPLAY` (`copy.ts`), used by `starterLabel`.
  - ether.fi `CATEGORY_MAP` changes `travel` from `discretionary` to `travel`. If the ether.fi category set has utilities or subscription values, map them to `home` or `subscriptions` after checking the real values; never guess.
  - Fixtures: `bill-rent.categoryId` changes `housing` → `home`, and the streaming bill changes `discretionary` → `subscriptions`. The sample month's €50.00 safe figure and `Spent €645.00 so far.` must not move, so re-run `m2.engine`, `m4-app` and `product.ui` to confirm.
  - Tones, glyphs and contrast for the new ids are in §2.4. All are at least 3:1 and none is green.
  - Glyph paths (24 grid):
    - home: `M4 11 12 4l8 7v9H4Z M10 20v-5h4v5`
    - subscriptions: `M19 8a7.5 7.5 0 0 0-13.4 1.5 M5 16a7.5 7.5 0 0 0 13.4-1.5 M19 4v4h-4 M5 20v-4h4`
    - travel: `M5 8h14v11H5Z M9 8V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V8 M9 12v3 M15 12v3`
- **Tests to update.** These are the tests pinned to the 8-id list or the travel mapping: `m6.category.test.ts`, `interpret.validator.test.ts` and the other `interpret.*` vocabulary tests, `etherfi.spending.test.ts`, `m5.explain.test.ts` (egress vocabulary), and the bench data. Each change is reviewed as a vocabulary change, not loosened.
- **Saved data.** Existing caps and corrections keep working because no id was removed. A user category whose slug collides with a new built-in id (for example a custom `travel`) keeps its own label, and the built-in simply gains its cap.

### 8.4 Add your own recurring bills

- **Contract.** Add `PhonePort.addRecurringBill({ label, amountCents, dueAtIso, categoryId }): Promise<PortResult<{ billId: string }>>`.
  - The bill is created with `status` **confirmed** (whatever confirmed member `BILL_STATUSES` uses). The person typed it in themselves, so it is set aside before payday immediately.
  - The id is `bill-user-<slug>-<n>`.
  - Validation: a label of 2 to 60 characters, an amount above 0 and at most `MAX_INPUT_CENTS`, and a due date on or after today.
- **Persistence.** Add user bills to the encrypted profile edits (the same store as caps and corrections), so they survive a reload and are erased by Reset app data. Implement it in `sessionPort.ts`, `SyntheticSessionState` and `fixturePort.ts`.
- **Repeat model.** Monthly only, in v1: the bill is due on that day each month. When it is paid or its date passes, the next occurrence is created by the existing cycle logic. If that logic cannot roll bills forward, the bill is one-off in v1 and the sheet says `Due once on 28 Nov`. Decide after reading the engine's bill cycle; don't promise "monthly" until it works.
- **UI.** Spending → Bills gets a quiet full-width `+ Add a bill` row under the list (`bills-add`). It opens the **Add bill sheet** (`bill-sheet`), which uses the `.pc-sheet` mechanics:

  ```
  ┌──────────────────────────────────────┐
  │              ───                     │
  │ Add a bill                     Close │
  │ Name      [ Phone plan             ] │ bill-add-label
  │ Amount    [ €25.00                 ] │ bill-add-amount (inputmode=decimal)
  │ Due on    [ 28 Nov 2026            ] │ bill-add-due (type=date)
  │ Category  [ Home & utilities     ▾ ] │ bill-add-category
  │ Safe to spend after this: €25.00     │ live impact (same pattern as cash)
  │ ╭──────────────────────────────────╮ │
  │ │            Add bill              │ │ bill-add-save (primary)
  │ ╰──────────────────────────────────╯ │
  └──────────────────────────────────────┘
  ```

  The new bill's row gets focus after saving. Removing a user-added bill uses the existing `Not a bill` path (`decideBill(id, 'DISMISS')`), labelled `Remove bill` on user bills.
- **Tests.** Port validation, a persistence round trip, the safe-to-spend figure dropping by the bill amount when it is due before payday (and not when it is due after), and a browser add flow.

### 8.5 Onboarding: optional "Payday and goal" step

- **Path.** `['source', 'currency', 'month', 'tip']`, or `['source', 'connect', 'currency', 'month', 'tip']` on the ether.fi path. `data-total` becomes **4 or 5** (update `etherfi.actions.mjs` and `onboarding.actions.mjs`).
- **The step**, with screen `month`, heading `Payday and goal`:

  ```
  ┌──────────────────────────────────────┐
  │ Back   ▬▬ ▬▬ ▬▬ ▭▭              Skip │
  │ Payday and goal                      │ h1 onboarding-heading
  │ Answers keep this money safe until   │ ob-lede
  │ your next pay.                       │
  │ Next payday   [ 26 Nov 2026        ] │ ob-payday (type=date, pre-filled)
  │ Protect a goal (optional)            │ ob-legend
  │ Name          [ Laptop             ] │ ob-goal-name
  │ Amount        [ €600.00            ] │ ob-goal-target
  │ You can change both on Home.         │ ob-note
  │ ╭──────────────────────────────────╮ │
  │ │            Continue              │ │ onboarding-next (sticky ob-foot)
  │ ╰──────────────────────────────────╯ │
  └──────────────────────────────────────┘
  ```

- **Defaults.** Fields are pre-filled with the current profile values (sample payday and goal), so `Continue` with no edits changes nothing. Empty goal fields mean "keep the current goal". There is no separate skip on this step; the existing top `Skip` skips the rest of setup as today.
- **On Continue,** validate (the date must be after today; the amount uses `parseMoneyInput`), then call the existing `saveProfile` through a new `OnboardingOptions.onPaydayGoal(form)` hook wired in `main.ts`. The onboarding model stores no money values.
- **Fit.** Three inputs at 48 px, plus heading, lede, note and the 52 px CTA, fit within 844 px with the keyboard closed. `fits()` must pass in both themes. If it is tight, drop the lede first, never the note.
- **Copy.** New `COPY` keys `monthTitle`, `monthBody`, `monthGoalLegend`, `monthNote`. None contains `$` or a timing claim, and all pass `INTERNAL_WORDS`.
- **§7.4 item 4** (the "Make it yours" nudge) then shrinks to `A limit` only. It is hidden when the person edited payday or goal in onboarding.

### 8.6 Implementation map additions

| File | Change |
|---|---|
| `src/checkout/categories.ts`, `src/i18n/checkout/lexicons.ts` | Three new ids and their words (§8.3) |
| `src/sources/etherfiSpending.ts` | `travel` → `travel` |
| `src/engine/syntheticFixtures.ts` | `housing` → `home`, streaming → `subscriptions` (figures unchanged) |
| `src/checkout/wishlist.ts`, `src/shell/checkoutSession.ts`, `src/shell/sessionState.ts` | `remove`, `restoreItem`, `removeWishlist` |
| `src/phone/port.ts`, `sessionPort.ts`, `fixtures/fixturePort.ts`, `controller.ts` | `removeWishlistItem`, `addRecurringBill` and the controller ops |
| `src/phone/copy.ts`, `styles.ts`, `icons.ts` | `CATEGORY_DISPLAY`; the three new tones (both themes) and glyphs |
| `src/phone/view.ts` | Saved remove plus Undo toast; `+ Add a bill` and its sheet |
| `src/onboarding/model.ts`, `view.ts`, `src/main.ts` | `month` step, `onPaydayGoal` hook |
| Tests | As listed in §8.2–§8.5, plus the existing static invariants of §6.4, which stay green |

## 9. Residual risks and open decisions

1. **Recheck label.** This spec keeps "Recheck" instead of the brief's "Recheck now", to keep one action name across the glasses and the phone. The owner should confirm.
2. **Home review banner vs the existing review row.** There is a duplication risk (§4.3). The fallback is to restyle `home-bills-review` in place. Decide from screenshots.
3. **Privacy persistence.** It is in memory for v1. Persisting it needs the encrypted preference store (`src/app/*` or `persistence`), which is outside this file map.
4. **Serif numerals on Android WebView** depend on `Noto Serif` being present. It is on stock Android, but some OEM builds may fall back to the default `serif`. Lining figures are requested with `font-variant-numeric`; check on a real device.
5. **`backdrop-filter` cost** inside the Demo frame's `contain: paint` and on low-end Android. The opaque fallback is specified; profile it on device.
6. **Daily calendar honesty on the sample month.** Most sample spend is cap-reported and not itemised, so the calendar looks sparse. The note says so. That is intended, and it is better than inventing days.
7. **The Settings "detail sheet" look** is achieved with in-place `<details>`, not real full-screen sheets, because `openSetting()` and the Playwright flows depend on in-place rows. A true navigation-stack sheet is a separate, larger change.
8. **Two places edit limits and voice words in Phase 1** (the Spending category sheet and the Settings rows). This is accepted until Phase 2 migrates the tests. Both call the same controller methods, so they cannot disagree.
9. **The Phase 1 check-a-purchase path in the native WebView** depends on how the interpreter is configured there (local rules or BYOK). It behaves exactly like the glasses on the same device, which is the requirement. It still needs a real-device check that typing (not speech) is accepted by the `'typed'` source.
10. **Approved contract changes (§8)** edit pinned tests: category vocabulary, onboarding step counts and the new port methods. Each edit must change the assertion to the new truth, never weaken it. Merchant rules and non-cash expenses remain unapproved.
11. **New lexicon words** for es, fr and zh need a native-speaker check. A wrong word means a wrong category on the glasses.
12. **Recurring roll-forward** for user bills depends on the existing bill cycle logic (§8.4). Ship one-off bills if monthly repeat isn't supported yet, and say so in the sheet.
