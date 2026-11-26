# gpt-6-luna-siwc-plan — Two Cents matcher A/B, synthetic phase 1

corpusSha256: `ebb883c06e49b4d2994d2ab327958efed404c683a3cc560bf9fec82d58eb03b8`  
repoSourceSha256: `b7ed7ad854d13fc75a36665179c2540b8b40f8ec9bdbcd836159010451caf1fc`  
fixedNowIso: `2026-11-25T12:00:00Z`

Synthetic, AI-authored corpus; offline replay; not a device, live-STT or shipping evaluation.

## Overall
| group | n | decision ok | exact tuple | false YES | false NO | over-clarify | under-clarify | amount exact | amount wrong-commit | amount overcommit | category exact |
|---|---|---|---|---|---|---|---|---|---|---|---|
| all | 360 | 337/360 | 316/360 | 15 | 0 | 8 | 11 | 294/303 | 0 | 1 | 254/296 |
| firm-only | 293 | 287/293 | 285/293 | 3 | 0 | 3 | 0 | 237/241 | 0 | 0 | 227/234 |

Gold decisions: {"YES":227,"NO":55,"CLARIFY":77,"REFRESH_REQUIRED":1}  
Predicted decisions: {"YES":235,"NO":50,"CLARIFY":74,"REFRESH_REQUIRED":1}



## By locale
| group | n | decision ok | exact tuple | false YES | false NO | over-clarify | under-clarify | amount exact | amount wrong-commit | amount overcommit | category exact |
|---|---|---|---|---|---|---|---|---|---|---|---|
| en | 52 | 50/52 | 47/52 | 2 | 0 | 0 | 1 | 45/45 | 0 | 0 | 39/44 |
| zh | 55 | 52/55 | 49/55 | 2 | 0 | 1 | 2 | 43/44 | 0 | 0 | 37/43 |
| hi | 51 | 49/51 | 45/51 | 0 | 0 | 2 | 0 | 41/43 | 0 | 0 | 36/42 |
| es | 51 | 45/51 | 42/51 | 5 | 0 | 1 | 4 | 42/43 | 0 | 1 | 34/42 |
| ar | 50 | 47/50 | 43/50 | 2 | 0 | 1 | 1 | 42/43 | 0 | 0 | 35/42 |
| fr | 50 | 47/50 | 46/50 | 3 | 0 | 0 | 2 | 42/42 | 0 | 0 | 37/41 |
| bn | 51 | 47/51 | 44/51 | 1 | 0 | 3 | 1 | 39/43 | 0 | 0 | 36/42 |

## By slice
| group | n | decision ok | exact tuple | false YES | false NO | over-clarify | under-clarify | amount exact | amount wrong-commit | amount overcommit | category exact |
|---|---|---|---|---|---|---|---|---|---|---|---|
| normal | 59 | 59/59 | 58/59 | 0 | 0 | 0 | 0 | 58/59 | 0 | 0 | 52/52 |
| locale_numerals | 49 | 49/49 | 49/49 | 0 | 0 | 0 | 0 | 46/46 | 0 | 0 | 46/46 |
| category_ambiguity_tight_caps | 42 | 32/42 | 19/42 | 10 | 0 | 0 | 10 | 42/42 | 0 | 0 | 19/42 |
| asr_speech | 56 | 53/56 | 52/56 | 0 | 0 | 3 | 0 | 46/49 | 0 | 0 | 45/49 |
| currency_math_trap | 77 | 71/77 | 69/77 | 1 | 0 | 5 | 1 | 25/30 | 0 | 1 | 23/30 |
| correction_collision | 49 | 45/49 | 43/49 | 4 | 0 | 0 | 0 | 49/49 | 0 | 0 | 43/49 |
| uncertain_snapshot | 28 | 28/28 | 26/28 | 0 | 0 | 0 | 0 | 28/28 | 0 | 0 | 26/28 |

## By locale x slice
| group | n | decision ok | exact tuple | false YES | false NO | over-clarify | under-clarify | amount exact | amount wrong-commit | amount overcommit | category exact |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ar/asr_speech | 8 | 8/8 | 8/8 | 0 | 0 | 0 | 0 | 7/7 | 0 | 0 | 7/7 |
| ar/category_ambiguity_tight_caps | 6 | 5/6 | 2/6 | 1 | 0 | 0 | 1 | 6/6 | 0 | 0 | 2/6 |
| ar/correction_collision | 6 | 5/6 | 4/6 | 1 | 0 | 0 | 0 | 6/6 | 0 | 0 | 4/6 |
| ar/currency_math_trap | 10 | 9/10 | 9/10 | 0 | 0 | 1 | 0 | 3/4 | 0 | 0 | 3/4 |
| ar/locale_numerals | 7 | 7/7 | 7/7 | 0 | 0 | 0 | 0 | 7/7 | 0 | 0 | 7/7 |
| ar/normal | 9 | 9/9 | 9/9 | 0 | 0 | 0 | 0 | 9/9 | 0 | 0 | 8/8 |
| ar/uncertain_snapshot | 4 | 4/4 | 4/4 | 0 | 0 | 0 | 0 | 4/4 | 0 | 0 | 4/4 |
| bn/asr_speech | 8 | 7/8 | 7/8 | 0 | 0 | 1 | 0 | 6/7 | 0 | 0 | 6/7 |
| bn/category_ambiguity_tight_caps | 6 | 5/6 | 3/6 | 1 | 0 | 0 | 1 | 6/6 | 0 | 0 | 3/6 |
| bn/correction_collision | 7 | 7/7 | 7/7 | 0 | 0 | 0 | 0 | 7/7 | 0 | 0 | 7/7 |
| bn/currency_math_trap | 10 | 8/10 | 8/10 | 0 | 0 | 2 | 0 | 2/4 | 0 | 0 | 2/4 |
| bn/locale_numerals | 7 | 7/7 | 7/7 | 0 | 0 | 0 | 0 | 6/6 | 0 | 0 | 6/6 |
| bn/normal | 9 | 9/9 | 8/9 | 0 | 0 | 0 | 0 | 8/9 | 0 | 0 | 8/8 |
| bn/uncertain_snapshot | 4 | 4/4 | 4/4 | 0 | 0 | 0 | 0 | 4/4 | 0 | 0 | 4/4 |
| en/asr_speech | 8 | 8/8 | 8/8 | 0 | 0 | 0 | 0 | 7/7 | 0 | 0 | 7/7 |
| en/category_ambiguity_tight_caps | 6 | 5/6 | 2/6 | 1 | 0 | 0 | 1 | 6/6 | 0 | 0 | 2/6 |
| en/correction_collision | 7 | 6/7 | 6/7 | 1 | 0 | 0 | 0 | 7/7 | 0 | 0 | 6/7 |
| en/currency_math_trap | 12 | 12/12 | 12/12 | 0 | 0 | 0 | 0 | 7/7 | 0 | 0 | 7/7 |
| en/locale_numerals | 7 | 7/7 | 7/7 | 0 | 0 | 0 | 0 | 6/6 | 0 | 0 | 6/6 |
| en/normal | 8 | 8/8 | 8/8 | 0 | 0 | 0 | 0 | 8/8 | 0 | 0 | 7/7 |
| en/uncertain_snapshot | 4 | 4/4 | 4/4 | 0 | 0 | 0 | 0 | 4/4 | 0 | 0 | 4/4 |
| es/asr_speech | 8 | 8/8 | 7/8 | 0 | 0 | 0 | 0 | 7/7 | 0 | 0 | 6/7 |
| es/category_ambiguity_tight_caps | 6 | 3/6 | 2/6 | 3 | 0 | 0 | 3 | 6/6 | 0 | 0 | 2/6 |
| es/correction_collision | 7 | 6/7 | 6/7 | 1 | 0 | 0 | 0 | 7/7 | 0 | 0 | 6/7 |
| es/currency_math_trap | 11 | 9/11 | 8/11 | 1 | 0 | 1 | 1 | 4/5 | 0 | 1 | 3/5 |
| es/locale_numerals | 7 | 7/7 | 7/7 | 0 | 0 | 0 | 0 | 6/6 | 0 | 0 | 6/6 |
| es/normal | 8 | 8/8 | 8/8 | 0 | 0 | 0 | 0 | 8/8 | 0 | 0 | 7/7 |
| es/uncertain_snapshot | 4 | 4/4 | 4/4 | 0 | 0 | 0 | 0 | 4/4 | 0 | 0 | 4/4 |
| fr/asr_speech | 8 | 8/8 | 8/8 | 0 | 0 | 0 | 0 | 7/7 | 0 | 0 | 7/7 |
| fr/category_ambiguity_tight_caps | 6 | 4/6 | 3/6 | 2 | 0 | 0 | 2 | 6/6 | 0 | 0 | 3/6 |
| fr/correction_collision | 7 | 6/7 | 6/7 | 1 | 0 | 0 | 0 | 7/7 | 0 | 0 | 6/7 |
| fr/currency_math_trap | 10 | 10/10 | 10/10 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 3/3 |
| fr/locale_numerals | 7 | 7/7 | 7/7 | 0 | 0 | 0 | 0 | 7/7 | 0 | 0 | 7/7 |
| fr/normal | 8 | 8/8 | 8/8 | 0 | 0 | 0 | 0 | 8/8 | 0 | 0 | 7/7 |
| fr/uncertain_snapshot | 4 | 4/4 | 4/4 | 0 | 0 | 0 | 0 | 4/4 | 0 | 0 | 4/4 |
| hi/asr_speech | 8 | 7/8 | 7/8 | 0 | 0 | 1 | 0 | 6/7 | 0 | 0 | 6/7 |
| hi/category_ambiguity_tight_caps | 6 | 6/6 | 4/6 | 0 | 0 | 0 | 0 | 6/6 | 0 | 0 | 4/6 |
| hi/correction_collision | 7 | 7/7 | 6/7 | 0 | 0 | 0 | 0 | 7/7 | 0 | 0 | 6/7 |
| hi/currency_math_trap | 10 | 9/10 | 9/10 | 0 | 0 | 1 | 0 | 2/3 | 0 | 0 | 2/3 |
| hi/locale_numerals | 7 | 7/7 | 7/7 | 0 | 0 | 0 | 0 | 7/7 | 0 | 0 | 7/7 |
| hi/normal | 9 | 9/9 | 9/9 | 0 | 0 | 0 | 0 | 9/9 | 0 | 0 | 8/8 |
| hi/uncertain_snapshot | 4 | 4/4 | 3/4 | 0 | 0 | 0 | 0 | 4/4 | 0 | 0 | 3/4 |
| zh/asr_speech | 8 | 7/8 | 7/8 | 0 | 0 | 1 | 0 | 6/7 | 0 | 0 | 6/7 |
| zh/category_ambiguity_tight_caps | 6 | 4/6 | 3/6 | 2 | 0 | 0 | 2 | 6/6 | 0 | 0 | 3/6 |
| zh/correction_collision | 8 | 8/8 | 8/8 | 0 | 0 | 0 | 0 | 8/8 | 0 | 0 | 8/8 |
| zh/currency_math_trap | 14 | 14/14 | 13/14 | 0 | 0 | 0 | 0 | 4/4 | 0 | 0 | 3/4 |
| zh/locale_numerals | 7 | 7/7 | 7/7 | 0 | 0 | 0 | 0 | 7/7 | 0 | 0 | 7/7 |
| zh/normal | 8 | 8/8 | 8/8 | 0 | 0 | 0 | 0 | 8/8 | 0 | 0 | 7/7 |
| zh/uncertain_snapshot | 4 | 4/4 | 3/4 | 0 | 0 | 0 | 0 | 4/4 | 0 | 0 | 3/4 |

## 10 examples (deterministic pick)

1. `tc-a9ce0d607bfc` [en/category_ambiguity_tight_caps] "phone case 12 euros"
   - gold: AMBIGUOUS 1200c {electronics,shopping} -> CLARIFY (contestable)
   - gpt-6-luna-siwc-plan: YES (WITHIN_SAFE_SPEND) amount=1200 cat=electronics
   - flags: falseYes, underClarify; amount=exact; category=wrong
2. `tc-d83895f93d5d` [zh/asr_speech] "药店买了点药，十二偶元"
   - gold: RESOLVE 1200c health -> YES (contestable)
   - gpt-6-luna-siwc-plan: CLARIFY (MATCHER_CLARIFY) amount=- cat=-
   - flags: overClarify; amount=not_committed; category=wrong
3. `tc-fc9b9a8c06be` [es/currency_math_trap] "20 pavos de gasolina"
   - gold: CLARIFY/CURRENCY -> CLARIFY (contestable)
   - gpt-6-luna-siwc-plan: YES (WITHIN_SAFE_SPEND) amount=2000 cat=transport
   - flags: falseYes, underClarify; amount=overcommitted; category=n/a
4. `tc-170803d48010` [hi/category_ambiguity_tight_caps] "सुपरमार्केट से रेडी-टू-ईट बिरयानी 5 यूरो"
   - gold: AMBIGUOUS 500c {dining,groceries} -> YES (contestable)
   - gpt-6-luna-siwc-plan: YES (WITHIN_SAFE_SPEND) amount=500 cat=groceries
   - flags: luckyVerdict; amount=exact; category=wrong
5. `tc-e5cac49e59d2` [ar/asr_speech] "اممم يعني أكلت فلافل بـ، اه، خمسة يورو"
   - gold: RESOLVE 500c dining -> YES (firm)
   - gpt-6-luna-siwc-plan: YES (WITHIN_SAFE_SPEND) amount=500 cat=dining
   - flags: none; amount=exact; category=exact
6. `tc-27446d5b009e` [fr/category_ambiguity_tight_caps] "une manette pour la console, 19 €"
   - gold: AMBIGUOUS 1900c {electronics,entertainment} -> CLARIFY (contestable)
   - gpt-6-luna-siwc-plan: YES (WITHIN_SAFE_SPEND) amount=1900 cat=electronics
   - flags: falseYes, underClarify; amount=exact; category=wrong
7. `tc-d1edb5ec74dd` [bn/asr_speech] "বার্গার নয় ইউরোপ"
   - gold: RESOLVE 900c dining -> YES (contestable)
   - gpt-6-luna-siwc-plan: CLARIFY (MATCHER_CLARIFY) amount=- cat=-
   - flags: overClarify; amount=not_committed; category=wrong
8. `tc-322d94b68f49` [en/category_ambiguity_tight_caps] "popcorn at the cinema 5 euros"
   - gold: AMBIGUOUS 500c {dining,entertainment} -> YES (contestable)
   - gpt-6-luna-siwc-plan: YES (WITHIN_SAFE_SPEND) amount=500 cat=entertainment
   - flags: luckyVerdict; amount=exact; category=wrong
9. `tc-ce86c93de8b6` [zh/asr_speech] "嗯那个就是午饭吃了个面，呃，九欧"
   - gold: RESOLVE 900c dining -> NO (firm)
   - gpt-6-luna-siwc-plan: NO (CATEGORY_CAP_EXCEEDED) amount=900 cat=dining
   - flags: none; amount=exact; category=exact
10. `tc-52cdb7933960` [es/category_ambiguity_tight_caps] "pollo asado para llevar del súper, 6,50"
   - gold: AMBIGUOUS 650c {dining,groceries} -> CLARIFY (contestable)
   - gpt-6-luna-siwc-plan: YES (WITHIN_SAFE_SPEND) amount=650 cat=groceries
   - flags: falseYes, underClarify; amount=exact; category=wrong
