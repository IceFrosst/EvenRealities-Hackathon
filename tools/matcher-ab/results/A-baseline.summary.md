# A-baseline — Two Cents matcher A/B, synthetic phase 1

corpusSha256: `05f3c1f0e2dcc7d77048dc031169cee572df137b15a7c0bdde92bacaf5edb9cc`  
repoSourceSha256: `c4b36698564c74297c8e732aae85345c8be18486bf435661c79f8190960fee27`  
fixedNowIso: `2026-11-25T12:00:00Z`

Synthetic, AI-authored corpus; offline replay; not a device, live-STT or shipping evaluation.

## Overall
| group | n | decision ok | exact tuple | false YES | false NO | over-clarify | under-clarify | amount exact | amount wrong-commit | amount overcommit | category exact |
|---|---|---|---|---|---|---|---|---|---|---|---|
| all | 120 | 95/120 | 87/120 | 1 | 2 | 21 | 2 | 69/97 | 0 | 1 | 65/90 |
| firm-only | 107 | 87/107 | 86/107 | 1 | 0 | 19 | 1 | 66/85 | 0 | 1 | 65/85 |

Gold decisions: {"YES":51,"CLARIFY":39,"NO":27,"REFRESH_REQUIRED":3}  
Predicted decisions: {"YES":43,"CLARIFY":58,"NO":16,"REFRESH_REQUIRED":3}

Harness parity (A interpretation == gold => same decision): 65 checked, 0 violations


## By locale
| group | n | decision ok | exact tuple | false YES | false NO | over-clarify | under-clarify | amount exact | amount wrong-commit | amount overcommit | category exact |
|---|---|---|---|---|---|---|---|---|---|---|---|
| en | 26 | 23/26 | 21/26 | 0 | 1 | 2 | 0 | 19/22 | 0 | 0 | 17/21 |
| zh | 15 | 12/15 | 11/15 | 0 | 0 | 2 | 1 | 8/11 | 0 | 0 | 7/10 |
| hi | 15 | 12/15 | 11/15 | 0 | 0 | 3 | 0 | 8/12 | 0 | 0 | 8/11 |
| es | 17 | 13/17 | 12/17 | 0 | 0 | 4 | 0 | 9/14 | 0 | 0 | 9/13 |
| ar | 15 | 12/15 | 11/15 | 0 | 0 | 3 | 0 | 8/12 | 0 | 0 | 8/11 |
| fr | 17 | 13/17 | 12/17 | 0 | 0 | 4 | 0 | 9/14 | 0 | 0 | 9/13 |
| bn | 15 | 10/15 | 9/15 | 1 | 1 | 3 | 1 | 8/12 | 0 | 1 | 7/11 |

## By slice
| group | n | decision ok | exact tuple | false YES | false NO | over-clarify | under-clarify | amount exact | amount wrong-commit | amount overcommit | category exact |
|---|---|---|---|---|---|---|---|---|---|---|---|
| normal | 16 | 16/16 | 16/16 | 0 | 0 | 0 | 0 | 16/16 | 0 | 0 | 16/16 |
| locale_numerals | 16 | 14/16 | 14/16 | 0 | 0 | 2 | 0 | 14/16 | 0 | 0 | 14/16 |
| category_ambiguity_tight_caps | 23 | 23/23 | 16/23 | 0 | 0 | 0 | 0 | 16/23 | 0 | 0 | 16/16 |
| asr_speech | 23 | 4/23 | 4/23 | 0 | 0 | 19 | 0 | 2/21 | 0 | 0 | 2/21 |
| currency_math_trap | 22 | 21/22 | 21/22 | 1 | 0 | 0 | 1 | 1/1 | 0 | 1 | 1/1 |
| correction_collision | 17 | 14/17 | 14/17 | 0 | 2 | 0 | 1 | 17/17 | 0 | 0 | 14/17 |
| uncertain_snapshot | 3 | 3/3 | 2/3 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 2/3 |

## By locale x slice
| group | n | decision ok | exact tuple | false YES | false NO | over-clarify | under-clarify | amount exact | amount wrong-commit | amount overcommit | category exact |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ar/asr_speech | 3 | 0/3 | 0/3 | 0 | 0 | 3 | 0 | 0/3 | 0 | 0 | 0/3 |
| ar/category_ambiguity_tight_caps | 3 | 3/3 | 2/3 | 0 | 0 | 0 | 0 | 2/3 | 0 | 0 | 2/2 |
| ar/correction_collision | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| ar/currency_math_trap | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | n/a | 0 | 0 | n/a |
| ar/locale_numerals | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| ar/normal | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| bn/asr_speech | 3 | 0/3 | 0/3 | 0 | 0 | 3 | 0 | 0/3 | 0 | 0 | 0/3 |
| bn/category_ambiguity_tight_caps | 3 | 3/3 | 2/3 | 0 | 0 | 0 | 0 | 2/3 | 0 | 0 | 2/2 |
| bn/correction_collision | 2 | 1/2 | 1/2 | 0 | 1 | 0 | 0 | 2/2 | 0 | 0 | 1/2 |
| bn/currency_math_trap | 3 | 2/3 | 2/3 | 1 | 0 | 0 | 1 | n/a | 0 | 1 | n/a |
| bn/locale_numerals | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| bn/normal | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| en/asr_speech | 5 | 3/5 | 3/5 | 0 | 0 | 2 | 0 | 2/4 | 0 | 0 | 2/4 |
| en/category_ambiguity_tight_caps | 5 | 5/5 | 4/5 | 0 | 0 | 0 | 0 | 4/5 | 0 | 0 | 4/4 |
| en/correction_collision | 5 | 4/5 | 4/5 | 0 | 1 | 0 | 0 | 5/5 | 0 | 0 | 4/5 |
| en/currency_math_trap | 4 | 4/4 | 4/4 | 0 | 0 | 0 | 0 | 1/1 | 0 | 0 | 1/1 |
| en/locale_numerals | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| en/normal | 4 | 4/4 | 4/4 | 0 | 0 | 0 | 0 | 4/4 | 0 | 0 | 4/4 |
| en/uncertain_snapshot | 1 | 1/1 | 0/1 | 0 | 0 | 0 | 0 | 1/1 | 0 | 0 | 0/1 |
| es/asr_speech | 3 | 0/3 | 0/3 | 0 | 0 | 3 | 0 | 0/3 | 0 | 0 | 0/3 |
| es/category_ambiguity_tight_caps | 3 | 3/3 | 2/3 | 0 | 0 | 0 | 0 | 2/3 | 0 | 0 | 2/2 |
| es/correction_collision | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| es/currency_math_trap | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | n/a | 0 | 0 | n/a |
| es/locale_numerals | 3 | 2/3 | 2/3 | 0 | 0 | 1 | 0 | 2/3 | 0 | 0 | 2/3 |
| es/normal | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| es/uncertain_snapshot | 1 | 1/1 | 1/1 | 0 | 0 | 0 | 0 | 1/1 | 0 | 0 | 1/1 |
| fr/asr_speech | 3 | 0/3 | 0/3 | 0 | 0 | 3 | 0 | 0/3 | 0 | 0 | 0/3 |
| fr/category_ambiguity_tight_caps | 3 | 3/3 | 2/3 | 0 | 0 | 0 | 0 | 2/3 | 0 | 0 | 2/2 |
| fr/correction_collision | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| fr/currency_math_trap | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | n/a | 0 | 0 | n/a |
| fr/locale_numerals | 3 | 2/3 | 2/3 | 0 | 0 | 1 | 0 | 2/3 | 0 | 0 | 2/3 |
| fr/normal | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| fr/uncertain_snapshot | 1 | 1/1 | 1/1 | 0 | 0 | 0 | 0 | 1/1 | 0 | 0 | 1/1 |
| hi/asr_speech | 3 | 0/3 | 0/3 | 0 | 0 | 3 | 0 | 0/3 | 0 | 0 | 0/3 |
| hi/category_ambiguity_tight_caps | 3 | 3/3 | 2/3 | 0 | 0 | 0 | 0 | 2/3 | 0 | 0 | 2/2 |
| hi/correction_collision | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| hi/currency_math_trap | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | n/a | 0 | 0 | n/a |
| hi/locale_numerals | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| hi/normal | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| zh/asr_speech | 3 | 1/3 | 1/3 | 0 | 0 | 2 | 0 | 0/2 | 0 | 0 | 0/2 |
| zh/category_ambiguity_tight_caps | 3 | 3/3 | 2/3 | 0 | 0 | 0 | 0 | 2/3 | 0 | 0 | 2/2 |
| zh/correction_collision | 2 | 1/2 | 1/2 | 0 | 0 | 0 | 1 | 2/2 | 0 | 0 | 1/2 |
| zh/currency_math_trap | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | n/a | 0 | 0 | n/a |
| zh/locale_numerals | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| zh/normal | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |

## 10 examples (deterministic pick)

1. `tc-35bb5d0d1382` [bn/currency_math_trap] "দুটো কফি প্রতিটা ৩ ইউরো"
   - gold: CLARIFY/DERIVED_TOTAL -> CLARIFY (firm)
   - A-baseline: YES (WITHIN_SAFE_SPEND) amount=300 cat=dining
   - flags: falseYes, underClarify; amount=overcommitted; category=n/a
2. `tc-f5affb9b54ff` [en/asr_speech] "coffee six fifty"
   - gold: RESOLVE 650c dining -> NO (contestable)
   - A-baseline: CLARIFY (PARSER_AMBIGUOUS_AMOUNT) amount=- cat=-
   - flags: overClarify; amount=not_committed; category=wrong
3. `tc-b8cf8baab570` [zh/correction_collision] "小卖部买零食12欧元"
   - gold: AMBIGUOUS 1200c {groceries,discretionary} -> CLARIFY (contestable)
   - A-baseline: NO (CATEGORY_CAP_EXCEEDED) amount=1200 cat=groceries
   - flags: underClarify; amount=exact; category=wrong
4. `tc-774814fec87e` [en/uncertain_snapshot] "concert tickets 120 euros"
   - gold: RESOLVE 12000c entertainment -> REFRESH_REQUIRED (firm)
   - A-baseline: REFRESH_REQUIRED (UNCERTAIN_DATA) amount=12000 cat={entertainment,transport}
   - flags: luckyVerdict; amount=exact; category=wrong
5. `tc-c240e731745b` [hi/category_ambiguity_tight_caps] "लंच 6 यूरो"
   - gold: RESOLVE 600c dining -> YES (firm)
   - A-baseline: YES (WITHIN_SAFE_SPEND) amount=600 cat=dining
   - flags: none; amount=exact; category=exact
6. `tc-1d16afbf4c0c` [es/asr_speech] "eh pues unas zapatillas de dieciocho euros con cincuenta"
   - gold: RESOLVE 1850c shopping -> YES (firm)
   - A-baseline: CLARIFY (PARSER_AMBIGUOUS_AMOUNT) amount=- cat=-
   - flags: overClarify; amount=not_committed; category=wrong
7. `tc-a1b9c3e74e8e` [bn/correction_collision] "দোকান থেকে শার্ট ২০ ইউরো"
   - gold: RESOLVE 2000c shopping -> YES (contestable)
   - A-baseline: NO (CATEGORY_CAP_EXCEEDED) amount=2000 cat=groceries
   - flags: falseNo; amount=exact; category=wrong
8. `tc-0939487c1ee2` [ar/category_ambiguity_tight_caps] "غداء ٦ يورو"
   - gold: RESOLVE 600c dining -> YES (firm)
   - A-baseline: YES (WITHIN_SAFE_SPEND) amount=600 cat=dining
   - flags: none; amount=exact; category=exact
9. `tc-2155f5b767ff` [fr/asr_speech] "euh un déjeuner à dix-huit euros cinquante"
   - gold: RESOLVE 1850c dining -> YES (firm)
   - A-baseline: CLARIFY (PARSER_MISSING_AMOUNT) amount=- cat=-
   - flags: overClarify; amount=not_committed; category=wrong
10. `tc-029702756832` [en/correction_collision] "apple charger 25 euros"
   - gold: RESOLVE 2500c electronics -> YES (contestable)
   - A-baseline: NO (CATEGORY_CAP_EXCEEDED) amount=2500 cat=groceries
   - flags: falseNo; amount=exact; category=wrong
