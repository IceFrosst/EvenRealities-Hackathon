# ADR-001: Multi-Currency Support for Two Cents (Final — Amended)

**Status:** Accepted (Final) · **Date:** 2026-11-26 · **Deadline:** Nov 29 21:59 Vilnius (Phase 1 by Nov 27)

## Decision
1. **Model — Single home currency per profile + boundary conversion (reject native multi-currency engine).**
   - Each profile chooses one `homeCurrency` from the closed 2-decimal ISO 4217 set **`EUR | USD | GBP`** during onboarding (defaulting to the connected source's currency if in `{EUR, USD, GBP}`, or `USD` for `USDC`/`USDT`, else `EUR`). Changing home currency after onboarding requires an explicit profile reset.
   - The deterministic engine ([`evaluatePurchase`](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/engine/evaluatePurchase.ts#L149-L219), [`reconcileSnapshot`](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/engine/reconcile.ts#L81-L266), [`evaluateBound`](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/engine/solvency.ts#L65-L193), [`CashLedger`](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/cash/ledger.ts#L142)) remains **strictly single-currency per evaluation** in integer minor units (`amountCents`), with a `currency: SupportedCurrency` tag on `BudgetSnapshot`, `SnapshotAccount`, `PurchaseIntent`, `VerdictResult`, `VerifiedFactsPayload`, `CashDraft`, `CashEntry`, `WishlistItem`, and `WishlistSaveRequest`. Mixing currencies anywhere throws `CURRENCY_MISMATCH` (or returns a ledger refusal).

2. **Rate Source — ECB `eurofxref-daily.xml` via Worker `GET /v1/fx/rates`.**
   - Official feed `https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml` (verified 2026-11-26: 1.6 KB, free, keyless, 29 currencies).
   - Worker fetches, strictly validates XML (`<Cube time='YYYY-MM-DD'>` + positive decimal strings), caches for **1 hour**, and returns `{ base: 'EUR', asOfDate, publishedAtIso: '<asOfDate>T15:00:00Z', fetchedAtIso, rates: { EUR: '1', USD: '...', GBP: '...' } }`. **Zero hardcoded fallback rates** in client or Worker.
   - Cross rates (`USD↔GBP`) are computed in one exact rational step via EUR: `amount * rateTo / rateFrom` in scaled `BigInt` (`10^6`), zero floats, zero intermediate rounding.
   - **Staleness:** Rates older than **96 hours (4 days)** from `publishedAtIso` (`<asOfDate>T15:00:00Z`) are stale. Missing or stale rates when `sourceCurrency !== homeCurrency` fail closed to `REFRESH_REQUIRED` (no FX fetch is needed when `sourceCurrency === homeCurrency`).

3. **Conservative Margin & Rounding — Exact BigInt, 2% (200 bps), Sign-Aware.**
   - `sourceCurrency === homeCurrency`: **0% margin** (exact `1:1`).
   - `sourceCurrency !== homeCurrency` (including `USDC`/`USDT` → `USD`): **2% (200 bps)** margin in the safe direction:
     - **Assets (balances, income):** `amount >= 0` → `floor(amount * rateTo * 9800 / (rateFrom * 10000))`; `amount < 0` → `-ceil(|amount| * rateTo * 10200 / (rateFrom * 10000))`.
     - **Liabilities/Outflows (spend, bills, holds, prices):** `amount >= 0` → `ceil(amount * rateTo * 10200 / (rateFrom * 10000))`.
   - `ether.fi` balance computes exact `own = max(0n, totalBalance - borrowed)` in source `1e-18` BigInt first, then applies asset conversion.
   - `ether.fi` card spend prefers exact home-currency match (`localCurrency === home` → `localAmount` ceil; else `currency === home` → `amount` ceil); otherwise converts `currency` if in `{EUR, USD, GBP, USDC, USDT}` with `+2%` ceil. Only explicitly labeled `USDC`/`USDT` map to `USD`; all other crypto/stablecoins (`DAI`, `USDE`, etc.) are excluded.

4. **Voice & Closed-World Gate — Unambiguous USD Markers; Home-Currency Only in Phase 1.**
   - One canonical currency-marker registry (`CURRENCY_MARKERS[currency]`) drives all four arms: EN parser, 6 non-EN parsers, `closedWorld.ts`, and `interpret/guards.ts`.
   - **Binding USD rule:** Bare `$`, `US$`, `usd`, `dollar(s)`, and their 7-locale translations (`dólar`/`dólares`/`dolar`/`dolares`, `dollar`/`dollars`, `डॉलर`/`डालर`, `ডলার`, `دولار`/`دولارات`, `美元`/`美金`/`美刀`) **always denote `USD`** and are never treated as ambiguous.
     - In **Phase 1**: accepted directly when `homeCurrency === 'USD'`; when `homeCurrency` is `EUR` or `GBP`, treated as a normal foreign currency (`CLARIFY` / `NON_HOME_CURRENCY`).
     - In **Phase 2** (if built): spoken `USD` when `homeCurrency !== 'USD'` converts directly via `USD → homeCurrency` (`+2%` ceil) without ambiguity `CLARIFY`.
   - **EUR & GBP markers:** `€`/`eur`/`euro(s)` (+ 7-locale words) + `cent(s)`/`centime(s)`/`céntimo(s)`/`centavo(s)`/`欧分`/`سنت`/`सेंट`/`সেন্ট`; `£`/`gbp`/`sterling`/`pound(s)` (+ 7-locale words **excluding** bare French `livre(s)` and weight phrases `pound(s) of`/`libra(s) de`) + GBP minor units `pence`/`penny`/`pennies`/`penique(s)`/`便士`/`पेंस`/`পেন্স`/`بنس`.
   - **Foreign / non-home guards:** Any non-home `\p{Sc}`, explicitly prefixed non-US dollar (`[A-Za-z]+\$` where prefix ≠ `US`), country-qualified non-USD/non-GBP currency (`Canadian dollar`, `Australian dollar`, `Egyptian pound`, `加元`, `澳元`, `دولار كندي`, `جنيه مصري`, etc.), foreign currency word, or mismatched minor unit (`cents` in GBP mode) returns `CLARIFY` (`NON_HOME_CURRENCY`).
   - **Unmarked amounts:** Retain today's exact rules (EN accepts a single unmarked number as home currency; non-EN requires an explicit home marker).

5. **Scope Cut to Meet Nov 29 Deadline.**
   - **Ship in Phase 1 (by Nov 27):** `{EUR, USD, GBP}` home currencies, `{EUR, USD, GBP, USDC, USDT}` source conversion on `ether.fi`, Worker `GET /v1/fx/rates`, parameterized engine/contracts/parsers/gate/guard/UI/Worker.
   - **Drop for hackathon:** `CHF`/`PLN`/`SEK`, Phase 2 (voice conversion of spoken foreign currencies) unless Phase 1 is green with ≥ 12h spare, mid-session currency switching, renaming internal `BANK_EUR`/`CASH_EUR` enums, per-field `{minor, currency}` wrapping, slang (`bucks`/`quid`) and bare `p`, and client wiring for Bitpanda/Coinbase/Bybit.

---

# Phase 1 Implementation Card (Fix Card — Amended)

## 1. Files to Change / Add

### Contracts & FX Core (`pocketcap/src/contracts/` & `pocketcap/src/fx/`)
- **Edit** [money.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/contracts/money.ts): define `SUPPORTED_CURRENCIES = ['EUR', 'USD', 'GBP'] as const`, `SupportedCurrency`, `CURRENCY_SYMBOLS`, `assertSupportedCurrency`, `assertNonNegativeMinorUnits`, `assertPositiveMinorUnits`, `formatMoneyPlain(cents, currency)` (keep `formatEurCentsPlain` as thin wrapper).
- **Edit** [snapshot.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/contracts/snapshot.ts): add `currency?: SupportedCurrency` defaulting to `accounts[0].currency`; enforce `accounts.every(a => a.currency === snapshot.currency)` or throw `ContractValidationError(..., 'CURRENCY_MISMATCH')`.
- **Edit** [verdict.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/contracts/verdict.ts), [cash.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/contracts/cash.ts), [wishlist.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/contracts/wishlist.ts), [explain.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/contracts/explain.ts): replace `EurCurrency`/`assertEurCurrency` with `SupportedCurrency`/`assertSupportedCurrency`.
- **Add** `pocketcap/src/fx/convert.ts`: pure BigInt FX converter (`FX_MARGIN_BPS = 200n`, `FX_MAX_AGE_MS = 96 * 3600 * 1000`, `CONVERTIBLE_SOURCE_CURRENCIES = ['EUR','USD','GBP','USDC','USDT']`), `parseRateScaled`, `isFxStale`, `convertDecimalToHomeMinor(decimal1e18, from, to, rates, mode: 'ASSET' | 'LIABILITY')`.

### Engine, Ledger & Checkout Core
- **Edit** [evaluatePurchase.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/engine/evaluatePurchase.ts): throw `ContractValidationError('intent.currency', ..., 'CURRENCY_MISMATCH')` if `validIntent.currency !== validSnapshot.currency`.
- **Edit** [ledger.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/cash/ledger.ts): reject if `draft.currency !== base.currency` or `snap.currency !== base.currency`.
- **Edit** [checkout.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/checkout/checkout.ts): pass `homeCurrency = snap.currency` into `parseTranscript` / `parseLocaleTranscript`, set `intent.currency = homeCurrency`.
- **Edit** [templates.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/checkout/templates.ts) & [guard.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/checkout/guard.ts): format using `f.currency`; parameterize `CANONICAL_AMOUNT`, negative-sign check, and `UNVERIFIABLE_UNITS` strictly on `facts.currency`.

### Voice Parsers, Closed-World Gate & i18n
- **Add** `pocketcap/src/i18n/checkout/currencies.ts`: single source of truth for `EUR`, `USD`, `GBP` across all 7 locales. Map bare `$`, `US$`, `usd`, `dollar(s)`, and all 7-locale translations (`dólar`/`dólares`/`dolar`/`dolares`, `dollar`/`dollars`, `डॉलर`/`डालर`, `ডলার`, `دولار`/`دولارات`, `美元`/`美金`/`美刀`) cleanly to `USD`; exclude bare `livre(s)` in `fr`; list non-US `$` prefixes, country qualifiers, and `pound(s) of`/`libra(s) de` guards.
- **Edit** [parse.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/checkout/parse.ts): parameterize `parseAmount(transcript, homeCurrency)` & `parseTranscript(..., homeCurrency)`; generalize clarify reason to `NON_HOME_CURRENCY` (or keep alias); recognize bare `$`/`dollar(s)` as `USD` (accepted when `homeCurrency === 'USD'`, returned as `NON_HOME_CURRENCY` when `homeCurrency !== 'USD'`); reject non-US `[A-Za-z]+\$`, country qualifiers, `pound(s) of`, and cross-currency minor units.
- **Edit** [amount.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/i18n/checkout/amount.ts), [lexicons.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/i18n/checkout/lexicons.ts), [index.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/i18n/checkout/index.ts), [strings.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/i18n/checkout/strings.ts), [bidi.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/i18n/bidi.ts): build `amountVocabulary(locale, homeCurrency)` from `currencies.ts` (so when `homeCurrency === 'USD'`, `$`/`dollar`/translations are active major markers and `EUR`/`GBP` markers are foreign; when `homeCurrency !== 'USD'`, `$`/`dollar`/translations sit in `foreign` and trigger `NON_HOME_CURRENCY`); generalize `formatLocalizedAmount` and RTL isolate regex to `-?(?:€|\$|£)\d+(?:\.\d{2})?`.
- **Edit (in `two-cents-interpreter` before/on merge):** `pocketcap/src/i18n/checkout/closedWorld.ts` (`closedWorldAmountGate(raw, locale, homeCurrency)`, parameterized `tablesFor`, `tokenize`, `evalClause` `ER` prefix & `a <unit>`), `cues.ts`, `pocketcap/src/interpret/guards.ts` (`hasCurrencyViolation`, `groundAmount`, dynamic `ZH_HOME_STRIP_RE`), `validator.ts` (`ValidatorContext.homeCurrency`, `buildIntent`).

### Worker (`two-cents/backend`)
- **Add** `backend/src/fx.ts` & wire `GET /v1/fx/rates` in `backend/src/index.ts`: fetch `eurofxref-daily.xml` (timeout + `16 KB` cap), strict XML parser, validate `EUR`/`USD`/`GBP` positive decimal rates, 1h cache via `caches.default`, rate-limited, zero hardcoded fallback rates.
- **Edit** `backend/src/validate.ts` & `backend/src/shared/openai.mjs`: accept `currency: 'EUR' | 'USD' | 'GBP'` in `validateExplainRequest` and `homeCurrency` in `validateInterpretRequest`; parameterize both OpenAI prompts on `currency`/`homeCurrency` (and state explicitly in the interpret prompt that bare `$`/`dollars` and their translations denote `USD`).

### Sources, Session State, Persistence, Onboarding & Phone/Lens UI
- **Edit** [etherfi.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/sources/etherfi.ts): remove hardcoded `SUPPORTED_CURRENCY = 'EUR'`; accept `{EUR, USD, GBP, USDC, USDT}` and return `ownDecimal1e18` + `currency`.
- **Edit** [etherfiSpending.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/sources/etherfiSpending.ts): shrink `USD_STABLECOINS` to `['USDC', 'USDT']`; accept `homeCurrency` + `fxRates`; prefer exact home-currency match, else convert with `LIABILITY` (`+2%` ceil); expose `hasExcludedSpend`.
- **Edit** [moneySource.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/sources/moneySource.ts): fetch `/v1/fx/rates` when `balance.currency !== homeCurrency`; fail closed if missing/stale; pass `fxPublishedAtIso` to `target.setLiveBank`.
- **Edit** [sessionState.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/shell/sessionState.ts) & [persistence.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/app/persistence.ts): add `fxPublishedAtIso?: string | null` to `LiveBank` and enforce 96h FX staleness in `ageLive()`; persist `SavedCash.currency` (defaulting legacy entries to `'EUR'`) and reject currency mismatch on restore.
- **Edit** [model.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/onboarding/model.ts) & `onboarding/view.ts`: add `homeCurrency` (`EUR | USD | GBP`) picker defaulting from connected source currency.
- **Edit** [format.ts](file:///home/icefrost/Projects/.worktrees/two-cents-product-ui/pocketcap/src/phone/format.ts), `phone/controller.ts`, `phone/view.ts`, `phone/sessionPort.ts`, `shell/checkoutSession.ts`, `bff/explainService.ts`: replace hardcoded `'€'`/`'EUR'` labels, formatters, and input parsers with `homeCurrency`.

## 2. Invariants to Assert
1. **Engine currency homogeneity:** `validateBudgetSnapshot` throws `CURRENCY_MISMATCH` if any account currency differs from `snapshot.currency`; `evaluatePurchase` throws `CURRENCY_MISMATCH` if `intent.currency !== snapshot.currency`; `CashLedger` refuses cross-currency drafts/snapshots.
2. **Zero floating-point FX math:** All rate parsing, cross-rate ratios (`rateTo / rateFrom`), margin scaling (`9800`/`10200`), and rounding use `BigInt` only; outputs are validated safe integers.
3. **Monotonic safe-direction conversion:** For every `from !== to`:
   - `ASSET` (`>= 0`): `converted <= floor(exact * 0.98)`.
   - `ASSET` (`< 0`): `converted <= -ceil(|exact| * 1.02)`.
   - `LIABILITY` (`>= 0`): `converted >= ceil(exact * 1.02)`.
   - `from === to`: exact `1:1` (0% margin).
4. **Fail-closed FX freshness:** When `sourceCurrency !== homeCurrency`, missing rates or `nowMs - Date.parse(publishedAtIso) > 96h` MUST yield `REFRESH_REQUIRED` (never `YES`).
5. **Strict stablecoin boundary:** Only `USDC` and `USDT` convert via `USD` (with 2% margin); `DAI`, `USDE`, `ETH`, `BTC`, etc. are excluded.
6. **Unambiguous USD resolution + zero cross-currency voice commits:**
   - Bare `$`, `US$`, `dollar(s)`, and all 7-locale translations resolve unconditionally to `USD` (never rejected as ambiguous; accepted when `homeCurrency === 'USD'`; returned as `NON_HOME_CURRENCY` when `homeCurrency !== 'USD'` in Phase 1).
   - Non-home `\p{Sc}`, non-US prefixed `$` (`C$`, `A$`, `KYD$`, etc.), explicit country qualifiers (`Canadian dollar`, `جنيه مصري`), bare French `livre(s)`, weight phrases (`pounds of`, `libras de`), and mismatched minor units (`cents` in GBP) MUST return `CLARIFY`.
7. **Zero model-currency leakage:** `acceptExplanationText` rejects any currency symbol other than `CURRENCY_SYMBOLS[facts.currency]`; budgets/balances never enter `/v1/interpret` or `/v1/explain`.

## 3. Required Tests to Add
- **`tests/fx.convert.test.ts`:** Exact `BigInt` conversion for all 6 directed pairs (`EUR↔USD`, `EUR↔GBP`, `USD↔GBP`) + `USDC`/`USDT` → `{EUR, USD, GBP}` + identity `0%` margin; `+1` minor-unit floor/ceil boundaries; negative overdraft balance grows magnitude by `+2%`; `DAI`/`USDE`/`BTC` rejected; `publishedAtIso` at `95h59m` (fresh) vs `96h01m` (stale).
- **`backend/test/fx.test.ts`:** Valid ECB XML parse (`<Cube time='2026-11-25'>`), malformed/truncated/zero/negative rate XML → `502`, 1h cache hit, no hardcoded fallback; `validate.ts` accepts `EUR`/`USD`/`GBP` and rejects `CHF`/`JPY`/unknown.
- **`tests/m2.engine.test.ts` (additions):** `evaluatePurchase` throws `CURRENCY_MISMATCH` on `USD` snapshot vs `EUR` intent; `validateBudgetSnapshot` throws on mixed accounts; full solvency/goal/cap scenarios in `USD` and `GBP`.
- **`tests/etherfi.test.ts` & `tests/etherfi.spending.test.ts` (additions):** USD `ether.fi` balance converted to EUR & GBP (`totalBalance - borrowed` before `-2%` floor); stale FX rate triggers `REFRESH_REQUIRED` via `SyntheticSessionState.checkLiveFreshness`; card spend prefers `localAmount` when `localCurrency === home`, converts `USD`/`USDC`/`USDT` with `+2%` ceil, excludes `DAI`/`ETH` and sets `hasExcludedSpend: true`.
- **`tests/m6.multicurrency.test.ts` (parsers + `closedWorld.ts` + `guards.ts`):**
  - Positive matrix across all 3 home currencies × 7 locales, explicitly asserting bare `$`, `dollar(s)`, `dólar`/`dólares`, `डॉलर`, `ডলার`, `دولار`, and `美元` **commit as `USD`** (no ambiguity `CLARIFY`) when `homeCurrency === 'USD'`, and return `NON_HOME_CURRENCY` (not `AMBIGUOUS_AMOUNT`) when `homeCurrency` is `EUR` or `GBP`.
  - Adversarial false-YES suite: `"un livre 20"` (`fr`/GBP), `"2 pounds of coffee"` (`en`/GBP), `"2 libras de carne"` (`es`/GBP), `"C$50"` / `"A$50"` / `"KYD$50"` / `"50 Canadian dollars"` / `"50 Australian dollars"` (`en`/USD), `"50 cents"` & `"cent livres sterling"` (GBP), `"150欧元"` (`zh`/USD), `"50 euros, no wait, 60 dollars"`.
- **`tests/m3.checkout.test.ts` & `tests/persistence.test.ts` (additions):** `acceptExplanationText` accepts `$18.50` for USD facts and rejects `€18.50`/`£18.50`; `formatRtlSafeText` isolates `$` and `£` in Arabic; persistence round-trip preserves `USD`/`GBP` setup + cash + wishlist and rejects currency mismatch on restore.
## Residual risk: explain-output currency guard (2026-11-26)

`backend/src/guard.ts` is a fail-closed, token-based defence-in-depth filter: any foreign currency symbol, ISO code, currency word, qualified home-currency word, or mixed-script token rejects the model's explanation, and the app falls back to its on-device template. The explanation never affects the verdict, which comes only from the deterministic engine. GPT Sol (`532f5f99`) showed that a blacklist cannot be proven complete. After the final generalisation pass (`2981646e`, 616 tests), remaining exotic phrasings are an accepted residual risk: the worst case is a misleading currency mention in the explanation sentence, never a different YES/NO. Not re-reviewed further by orchestrator decision.
