# EvenRealities-Hackathon

Project for **Heads Up: Even Realities Hackathon** (Even Realities × TVM Ventures × Daos Hub), a 7-day online hackathon for apps on Even G2 smart glasses.

- Hackathon page (source of truth): <https://dorahacks.io/hackathon/even-realities>
- **Submission deadline: Nov 29, 2026, 23:59 Dubai** (19:59 UTC, 21:59 EET)
- Required: public repo with setup README, demo video up to 3 minutes, short description with track

## Docs

- [docs/HACKATHON_BRIEF.md](docs/HACKATHON_BRIEF.md): tracks, prizes, schedule, judging, rules, G2 platform constraints, setup steps
- [docs/HACKATHON_QA.md](docs/HACKATHON_QA.md): organizer clarifications from the Q&A tab
- [docs/FIELD_WATCH.md](docs/FIELD_WATCH.md): builds other teams have submitted and how crowded each track is (generated daily)
- [docs/EVEN_HUB_CATALOGUE.md](docs/EVEN_HUB_CATALOGUE.md): the 980 apps already published for G2, counted by track, with reviewed findings on what is saturated and what is open
- [docs/research/](docs/research/): idea reviews, competitor glasses, and the catalogue review reports
- [PROJECT_STATUS.md](PROJECT_STATUS.md): current state and next steps

## Field watch

`tools/field-watch/` reads the public builds list on DoraHacks once a day and rewrites `docs/FIELD_WATCH.md` and `docs/field/*.json`, then commits and pushes them.

- Run now: `node tools/field-watch/field-watch.mjs` (add `--no-git` to skip the commit)
- Daily timer (main PC only): `tools/field-watch/install.sh`, remove with `tools/field-watch/install.sh --remove`
- Flag builds close to our idea: put keywords in `tools/field-watch/our-idea.json`
- Tests: `node --test tools/field-watch/lib.test.mjs`

## What existed before Nov 23

Nothing. The repository was created on Nov 23, 2026 (hackathon rule: the README must state pre-existing work).

## Catalogue scan

`tools/catalogue-scan/` collects the public Even Hub catalogue through its search (which returns 6 results per query) and builds the catalogue report.

- Rescan (resumable, about an hour because the API rate-limits): `node tools/catalogue-scan/scan.mjs`
- Rebuild the report: `node tools/catalogue-scan/report.mjs` (reviewed conclusions live in `docs/catalogue/findings.md`)
- Tests: `node --test tools/catalogue-scan/report.test.mjs`
