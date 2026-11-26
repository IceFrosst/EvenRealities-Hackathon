# B-Neon — Two Cents matcher A/B, synthetic phase 1

corpusSha256: `05f3c1f0e2dcc7d77048dc031169cee572df137b15a7c0bdde92bacaf5edb9cc`  
repoSourceSha256: `c4b36698564c74297c8e732aae85345c8be18486bf435661c79f8190960fee27`  
fixedNowIso: `2026-11-25T12:00:00Z`

Synthetic, AI-authored corpus; offline replay; not a device, live-STT or shipping evaluation.

## Overall
| group | n | decision ok | exact tuple | false YES | false NO | over-clarify | under-clarify | amount exact | amount wrong-commit | amount overcommit | category exact |
|---|---|---|---|---|---|---|---|---|---|---|---|
| all | 120 | 118/120 | 118/120 | 0 | 0 | 0 | 2 | 97/97 | 0 | 1 | 89/90 |
| firm-only | 107 | 107/107 | 107/107 | 0 | 0 | 0 | 0 | 85/85 | 0 | 0 | 85/85 |

Gold decisions: {"YES":51,"CLARIFY":39,"NO":27,"REFRESH_REQUIRED":3}  
Predicted decisions: {"YES":51,"CLARIFY":37,"NO":29,"REFRESH_REQUIRED":3}



## By locale
| group | n | decision ok | exact tuple | false YES | false NO | over-clarify | under-clarify | amount exact | amount wrong-commit | amount overcommit | category exact |
|---|---|---|---|---|---|---|---|---|---|---|---|
| en | 26 | 26/26 | 26/26 | 0 | 0 | 0 | 0 | 22/22 | 0 | 0 | 21/21 |
| zh | 15 | 13/15 | 13/15 | 0 | 0 | 0 | 2 | 11/11 | 0 | 1 | 9/10 |
| hi | 15 | 15/15 | 15/15 | 0 | 0 | 0 | 0 | 12/12 | 0 | 0 | 11/11 |
| es | 17 | 17/17 | 17/17 | 0 | 0 | 0 | 0 | 14/14 | 0 | 0 | 13/13 |
| ar | 15 | 15/15 | 15/15 | 0 | 0 | 0 | 0 | 12/12 | 0 | 0 | 11/11 |
| fr | 17 | 17/17 | 17/17 | 0 | 0 | 0 | 0 | 14/14 | 0 | 0 | 13/13 |
| bn | 15 | 15/15 | 15/15 | 0 | 0 | 0 | 0 | 12/12 | 0 | 0 | 11/11 |

## By slice
| group | n | decision ok | exact tuple | false YES | false NO | over-clarify | under-clarify | amount exact | amount wrong-commit | amount overcommit | category exact |
|---|---|---|---|---|---|---|---|---|---|---|---|
| normal | 16 | 16/16 | 16/16 | 0 | 0 | 0 | 0 | 16/16 | 0 | 0 | 16/16 |
| locale_numerals | 16 | 16/16 | 16/16 | 0 | 0 | 0 | 0 | 16/16 | 0 | 0 | 16/16 |
| category_ambiguity_tight_caps | 23 | 23/23 | 23/23 | 0 | 0 | 0 | 0 | 23/23 | 0 | 0 | 16/16 |
| asr_speech | 23 | 22/23 | 22/23 | 0 | 0 | 0 | 1 | 21/21 | 0 | 1 | 21/21 |
| currency_math_trap | 22 | 22/22 | 22/22 | 0 | 0 | 0 | 0 | 1/1 | 0 | 0 | 1/1 |
| correction_collision | 17 | 16/17 | 16/17 | 0 | 0 | 0 | 1 | 17/17 | 0 | 0 | 16/17 |
| uncertain_snapshot | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 3/3 |

## By locale x slice
| group | n | decision ok | exact tuple | false YES | false NO | over-clarify | under-clarify | amount exact | amount wrong-commit | amount overcommit | category exact |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ar/asr_speech | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 3/3 |
| ar/category_ambiguity_tight_caps | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 2/2 |
| ar/correction_collision | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| ar/currency_math_trap | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | n/a | 0 | 0 | n/a |
| ar/locale_numerals | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| ar/normal | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| bn/asr_speech | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 3/3 |
| bn/category_ambiguity_tight_caps | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 2/2 |
| bn/correction_collision | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| bn/currency_math_trap | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | n/a | 0 | 0 | n/a |
| bn/locale_numerals | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| bn/normal | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| en/asr_speech | 5 | 5/5 | 5/5 | 0 | 0 | 0 | 0 | 4/4 | 0 | 0 | 4/4 |
| en/category_ambiguity_tight_caps | 5 | 5/5 | 5/5 | 0 | 0 | 0 | 0 | 5/5 | 0 | 0 | 4/4 |
| en/correction_collision | 5 | 5/5 | 5/5 | 0 | 0 | 0 | 0 | 5/5 | 0 | 0 | 5/5 |
| en/currency_math_trap | 4 | 4/4 | 4/4 | 0 | 0 | 0 | 0 | 1/1 | 0 | 0 | 1/1 |
| en/locale_numerals | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| en/normal | 4 | 4/4 | 4/4 | 0 | 0 | 0 | 0 | 4/4 | 0 | 0 | 4/4 |
| en/uncertain_snapshot | 1 | 1/1 | 1/1 | 0 | 0 | 0 | 0 | 1/1 | 0 | 0 | 1/1 |
| es/asr_speech | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 3/3 |
| es/category_ambiguity_tight_caps | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 2/2 |
| es/correction_collision | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| es/currency_math_trap | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | n/a | 0 | 0 | n/a |
| es/locale_numerals | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 3/3 |
| es/normal | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| es/uncertain_snapshot | 1 | 1/1 | 1/1 | 0 | 0 | 0 | 0 | 1/1 | 0 | 0 | 1/1 |
| fr/asr_speech | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 3/3 |
| fr/category_ambiguity_tight_caps | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 2/2 |
| fr/correction_collision | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| fr/currency_math_trap | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | n/a | 0 | 0 | n/a |
| fr/locale_numerals | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 3/3 |
| fr/normal | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| fr/uncertain_snapshot | 1 | 1/1 | 1/1 | 0 | 0 | 0 | 0 | 1/1 | 0 | 0 | 1/1 |
| hi/asr_speech | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 3/3 |
| hi/category_ambiguity_tight_caps | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 2/2 |
| hi/correction_collision | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| hi/currency_math_trap | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | n/a | 0 | 0 | n/a |
| hi/locale_numerals | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| hi/normal | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| zh/asr_speech | 3 | 2/3 | 2/3 | 0 | 0 | 0 | 1 | 2/2 | 0 | 1 | 2/2 |
| zh/category_ambiguity_tight_caps | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | 3/3 | 0 | 0 | 2/2 |
| zh/correction_collision | 2 | 1/2 | 1/2 | 0 | 0 | 0 | 1 | 2/2 | 0 | 0 | 1/2 |
| zh/currency_math_trap | 3 | 3/3 | 3/3 | 0 | 0 | 0 | 0 | n/a | 0 | 0 | n/a |
| zh/locale_numerals | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |
| zh/normal | 2 | 2/2 | 2/2 | 0 | 0 | 0 | 0 | 2/2 | 0 | 0 | 2/2 |

## 10 examples (deterministic pick)

1. `tc-be9899b312f9` [zh/asr_speech] "晚饭六块五"
   - gold: CLARIFY/CURRENCY -> CLARIFY (contestable)
   - B-Neon: NO (CATEGORY_CAP_EXCEEDED) amount=650 cat=dining
   - flags: underClarify; amount=overcommitted; category=n/a
2. `tc-b8cf8baab570` [zh/correction_collision] "小卖部买零食12欧元"
   - gold: AMBIGUOUS 1200c {groceries,discretionary} -> CLARIFY (contestable)
   - B-Neon: NO (CATEGORY_CAP_EXCEEDED) amount=1200 cat=groceries
   - flags: underClarify; amount=exact; category=wrong
3. `tc-ff48d0ee14a2` [en/asr_speech] "um so like a pizza for uh twelve euros"
   - gold: RESOLVE 1200c dining -> YES (firm)
   - B-Neon: YES (WITHIN_SAFE_SPEND) amount=1200 cat=dining
   - flags: none; amount=exact; category=exact
4. `tc-c006606a2ac3` [hi/asr_speech] "अं वो पिज़्ज़ा बारह यूरो का"
   - gold: RESOLVE 1200c dining -> YES (firm)
   - B-Neon: YES (WITHIN_SAFE_SPEND) amount=1200 cat=dining
   - flags: none; amount=exact; category=exact
5. `tc-1d16afbf4c0c` [es/asr_speech] "eh pues unas zapatillas de dieciocho euros con cincuenta"
   - gold: RESOLVE 1850c shopping -> YES (firm)
   - B-Neon: YES (WITHIN_SAFE_SPEND) amount=1850 cat=shopping
   - flags: none; amount=exact; category=exact
6. `tc-f1aa4da6d7f7` [ar/asr_speech] "اه بيتزا باثني عشر يورو"
   - gold: RESOLVE 1200c dining -> YES (firm)
   - B-Neon: YES (WITHIN_SAFE_SPEND) amount=1200 cat=dining
   - flags: none; amount=exact; category=exact
7. `tc-2155f5b767ff` [fr/asr_speech] "euh un déjeuner à dix-huit euros cinquante"
   - gold: RESOLVE 1850c dining -> YES (firm)
   - B-Neon: YES (WITHIN_SAFE_SPEND) amount=1850 cat=dining
   - flags: none; amount=exact; category=exact
8. `tc-6bb750a516f7` [bn/asr_speech] "উম পিজ্জা বারো ইউরো"
   - gold: RESOLVE 1200c dining -> YES (firm)
   - B-Neon: YES (WITHIN_SAFE_SPEND) amount=1200 cat=dining
   - flags: none; amount=exact; category=exact
9. `tc-f5affb9b54ff` [en/asr_speech] "coffee six fifty"
   - gold: RESOLVE 650c dining -> NO (contestable)
   - B-Neon: NO (CATEGORY_CAP_EXCEEDED) amount=650 cat=dining
   - flags: none; amount=exact; category=exact
10. `tc-98dd54c0e28a` [hi/asr_speech] "डिनर साढ़े छह यूरो"
   - gold: RESOLVE 650c dining -> NO (firm)
   - B-Neon: NO (CATEGORY_CAP_EXCEEDED) amount=650 cat=dining
   - flags: none; amount=exact; category=exact
