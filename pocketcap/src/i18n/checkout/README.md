# M6 locale checkout library (`en zh hi es ar fr bn`)

Pure, synchronous, no network. Wired into `runCheckout` and the glasses checkout session (see `docs/research/reviews/M6_INTEGRATION_ACCEPTANCE.md`).

## API (`src/i18n/checkout/index.ts`)
- `parseLocaleAmountEur(text, locale)` -> `{ok:true, amountCents, numeralSystem}` | `{ok:false, reason: ClarifyReason}`.
  Reasons reuse the M3 `ClarifyReason` set. English delegates to `parseAmountEur` unchanged.
- `classifyLocaleCategory(text, locale, corrections?)` -> M3 `CategoryParse` (corrections first, then alias lexicon;
  several hits -> `AMBIGUOUS` + candidates; none -> `MISSING_CATEGORY`). Fixed `KNOWN_CATEGORY_IDS`; user IDs pass through.
- `parseLocaleTranscript(text, locale, corrections?)` -> M3 `TranscriptParse` (drop-in for `parseTranscript`).
- `clarifyLine(locale, reason)`, `verdictShortLine(locale, decision)`, `categoryLabel(locale, id)`:
  one-line strings, <= 36 display units (tests use `measureDisplayUnits`).

## Amount grammar (non-English)
Digits only, one numeral system per utterance (latin, Arabic-Indic, extended, Devanagari, Bengali; fullwidth via NFKC).
Accepted: `€18,50` `EUR 18` `18,50 euros` `18.50欧元` `١٨٫٥٠ يورو`; `<euros> [connector] <1..99> <cents word>`;
`<n> <cents word>`; French glued `18€50`. Decimals must have exactly two digits. A single `x.yyy` / `x,yyy` is a
thousands group only in the locale's native grouping (es `.`, zh/hi/bn `,`, any locale NBSP/NNBSP/`٬`); hi/bn also
accept lakh grouping (`1,50,000`). Result must be 1..99,999,999 cents.
Clarify (never guess): no explicit EUR marker, several numbers/markers (item counts as digits too), `.50`, `1,5`,
`1.234` outside native grouping, plain-space grouping, ranges/alternatives, negatives, `% + * / :`, thousand/million/half/
dozen/discount/tax/tip/free/approximation words, foreign currency words/symbols/codes, mixed or unsupported numerals,
bidi/format characters inside a number.

## Known limits
- Spelled-out amounts ("dieciocho euros") are not parsed outside English -> `MISSING_AMOUNT`. Spelled counts
  ("dos cafés por 5 euros") are ordinary words; per-unit words (cada/chacun/每) clarify.
- English keeps M3 behaviour (bare numbers accepted, "18 euros 50" accepted); other locales require a marker.
- Lexicons are starter lists; translations are agent-drafted, not native-reviewed.
- Colloquial zh `块`/`元` are treated as non-EUR; `欧` is a marker except in `欧洲`.

## Integration guidance
Call `parseLocaleTranscript` where `parseTranscript` is used; render `clarifyLine(locale, reason)` for failures, and
`formatLocalizedEurAmount` for amounts (Arabic gets LRI/PDI). Templates in `checkout/templates.ts` are still English-only.

## Still needs real devices/audio (not claimed by tests)
Glyph rendering of hi/bn/ar/zh on the G2 576x288 display (shaping, fallback fonts, RTL), real STT output for each
locale (digits vs words, separators, spacing, how "euro cent" is transcribed), native-speaker review of strings/aliases.
