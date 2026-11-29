# Two Cents: Even Hub listing kit

Package: `com.twocents.g2`, version 1.0.0. Build: [`two-cents-1.0.0.ehpk`](two-cents-1.0.0.ehpk) (packed with `evenhub pack`, SDK 0.0.16, min app 2.2.10).

## Listing fields

| Field | Value |
|---|---|
| Name (max 20) | `Two Cents` (matches `app.json`; no "Even" in the name) |
| Tagline (max 50) | `Can I afford it? Ask aloud, see YES or NO.` |
| Description (max 2000) | [`description.txt`](description.txt) (1,344 characters) |
| Icon | [`icon-24.png`](icon-24.png) (24x24). Larger brand version: [`icon-512.png`](icon-512.png) |
| Category | Finance if the portal offers it, otherwise Productivity (the portal's category list is not in the public docs; pick the closest) |
| Search tags (10) | `budget`, `money`, `spending`, `afford`, `savings`, `finance`, `voice`, `purchase`, `wallet`, `crypto` |
| Support URL | <https://github.com/IceFrosst/EvenRealities-Hackathon> |
| Privacy policy URL | <https://github.com/IceFrosst/EvenRealities-Hackathon/blob/main/PRIVACY.md> (merge the PR first so this URL exists) |
| Release notes (per language: en, zh, es, fr; 1-3 lines) | First release: hold to talk, ask "can I afford this?" and get YES, NO or CLARIFY on your lens in three short lines. Save a NO for later and recheck. Read-only; not financial advice. |

Tagline is 43 characters. The portal and CLI count Unicode code points.

## Rules found in the Even Hub docs

- Store icon: PNG, at most 1 MB, exactly 24x24, every pixel fully transparent or opaque `#F4F4F4`, built from complete 2x2 blocks (1-bit monochrome, strokes at least 2 px). `icon-24.png` is drawn on a 12x12 grid of 2x2 blocks in `#F4F4F4` on transparent. `icon-512.png` is a colour preview only; do not upload it to the icon field (colour is rejected).
- Screenshots: the docs give no pixel size for the portal's product screenshots. They say screenshots must match what the app renders on the device, and the simulator's glasses screenshot is 576x288. So the lens shots are 576x288 (the lens area cropped from the simulator view); phone shots are 585x1266.
- Reviewers test with the phone locked and a beta build, expect a root-page double-tap to open the system exit dialog, and flag financial advice. Not tested on hardware by us; do the beta lock test before submitting if you can.

## Screenshots (`screenshots/`)

| State | File |
|---|---|
| NO | `lens-no-576x288.png` |
| Saved for later | `lens-saved-576x288.png` |
| YES | `lens-yes-payday-576x288.png`, `lens-yes-groceries-576x288.png` |
| CLARIFY | `lens-clarify-576x288.png` |
| Phone | `app-home.png`, `app-spending.png`, `app-chat.png` |

All on sample data from the simulator, not from real glasses.

## Owner steps

1. Merge the PR so `PRIVACY.md` is live at the privacy URL.
2. In a terminal (the password prompt cannot be scripted): `cd pocketcap && npm ci && npx evenhub login`.
3. Optional pre-check (needs login): `npx evenhub pack app.json dist -o ../store/two-cents-1.0.0.ehpk --sdk-ver 0.0.16 -c` after `npm run build`.
4. Create the app and first build:
   ```bash
   cd pocketcap
   npx evenhub create ../store/two-cents-1.0.0.ehpk \
     --name "Two Cents" \
     --tagline "Can I afford it? Ask aloud, see YES or NO." \
     --description-file ../store/description.txt \
     --icon ../store/icon-24.png
   npx evenhub ls com.twocents.g2 --verbose
   ```
   Exit 9 means a rejected field or icon; exit 4 means the app already exists (use `upload -m "<changelog>"` with a higher version).
5. Optional but recommended: beta-test it first. `npx evenhub testers add <email>`, `npx evenhub promote 1.0.0 --to beta`, install from Me, Beta tester in the Even Realities app, lock the phone for 5 minutes.
6. Developer portal (<https://evenhub.evenrealities.com>), open the app, then:
   1. Edit listing: confirm name, tagline, description, icon; add the screenshots from `store/screenshots/`; set the category and the search tags above; paste the support URL and privacy policy URL; fill developer information and permission information (mic: only while holding to talk; network: Two Cents server only).
   2. Builds tab: click the `1.0.0` build's `Private` tag, choose Public, then Submit this build for review. Confirm stays disabled until the listing is complete.
   3. Enter release notes for en, zh, es and fr.
7. Watch `npx evenhub ls com.twocents.g2 --verbose` and the portal inbox for the decision (the email only links to the portal).
