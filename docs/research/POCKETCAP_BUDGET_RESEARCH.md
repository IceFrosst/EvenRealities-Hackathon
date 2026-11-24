# PocketCap: what to borrow from budgeting apps

Scope set by the owner: personal budgeting first. No household Telegram bot. TON wallet support and checks against self-imposed trading rules are deferred until the budgeting loop works well; no trade execution in scope. This is research, not an implementation or architecture decision. No bank account was linked.

## Independent reviews and adoption evidence

Claude Fable 5.2 run `e9fabe8d-89e1-46de-a45f-4249ecf8b1f9`; Gemini 4 Neon high run `cfbc18d5-2066-422f-886b-c2879fcbfacc`. The post-run Antigravity proxy check showed 11 `gemini-4-neon-high` requests and no other model lines. Both independently recommended one spendable number, a purchase preview, explicit voice-log confirmation, deterministic math, and setup/history off the lens. Both found no comparable active-user ranking. The figures below were rechecked on the linked first-party sites; they are company-reported, and metric definitions differ.

| Product | Published scale | What to borrow or learn |
|---|---|---|
| [Wallet by BudgetBakers](https://budgetbakers.com/) | 14M+ cumulative downloads | European bank sync benchmark: import and categorize once, avoid making people enter every card payment. |
| [Rocket Money](https://www.rocketmoney.com/about) | 10M+ app users reported; not defined as active | Surface recurring obligations first. Skip subscription cancellation in v1. |
| [Spendee](https://www.spendee.com/) | 4.5M+ users claimed; activity unknown | Another European comparator for bank-linked budgets. Gemini found a different figure; use the one on the vendor's current homepage. |
| [Monarch](https://www.monarch.com/about) | >1M members as of March 2026 | [Flex Budgeting](https://www.monarch.com/features/budgeting): protect fixed and non-monthly expenses, focus on one flexible-spend number. |
| [Bilance](https://www.bilanceapp.com/) | “150,000 Europeans”; not an active-user figure | Baltic comparison for automatic categorization and bank sync. |
| [YNAB](https://support.ynab.com/en_us/getting-started-categories-in-ynab-rkWG3rp6x) | No comparable current active-user count found | An account says where money lives; categories say what it's for. Protect bills and goals, not a dozen categories on the lens. |
| [Today's Budget](https://www.todays-budget.com/) / [Daily Budget Original](https://apps.apple.com/us/app/daily-budget-original/id651896614) | No comparable current active-user count found | Closest direct analogue: one daily number, no required bank link, unused money rolls forward and overspending reduces future allowance. |

Revolut is the most relevant bank-app baseline for this user's test. Its bank customer count would not measure usage of budgeting features. [Revolut LT analytics help](https://help.revolut.com/en-LT/help/accounts/budget-and-analytics/what-is-the-analytics-dashboard/) was blocked on direct access; search results describe built-in spending, cashflow and budgets, not verified in this pass. [PocketGuard Leftover](https://pocketguard.com/help/leftover/) was also blocked; search results describe subtracting expenses and goals from income. Neither changes the key comparison: a daily number already exists on phones. PocketCap must make checking a purchase and logging it materially quicker, not just move a dashboard onto glasses.

## What the glasses should do

1. **See:** `€24 left today · 6 days to payday`. Flag missing or stale bank data, rather than implying a current bank balance.
2. **Check:** “Check €80 shoes” runs a reversible what-if. Example for a €144 flexible pool over six days including today: `€80 uses 3⅓ days at today's pace` and `€64 left until payday · €10.67/day after purchase`. Don't log a hypothetical spend. Avoid presenting a skipped purchase as money actually saved.
3. **Log:** “Log €4.50 coffee” shows amount and category; tap to confirm or correct. A voice-entered card spend and its imported counterpart represent one purchase, not two. For the skeleton, use voice logging with manual or fixture data; do not turn on both write paths until matching/unmatched review is ready.

Leave setup, pay-cycle dates, due bills and reserves, categories, bank consent, corrections and reconciliation on phone/web. V1 can use one active account/currency and one pay cycle. A bank balance is not an allowance: calculate a flexible pool after protected bills and savings, minus applicable spending, then allocate it over the remaining days according to a defined rollover rule. Use integer cents and deterministic tests; never count already-posted purchases twice if using a live cash balance. No positive affordability verdict when data is stale or required inputs are missing.

**Claude can help the wearer decide** by interpreting the utterance, explaining the computed trade-off, or proposing a less disruptive option grounded in their stated priority. Example: “If keeping Lisbon on schedule matters most, waiting until Friday keeps that goal intact.” Only say that when the calculator has actually evaluated Friday and the goal. Feed Claude the computed scenario and user priorities, not raw bank history. It must neither invent a figure nor change the ledger or budget. The contest bans financial advice, so default the demo to descriptive comparisons; confirm conditional coaching wording with the organizers. No investing, borrowing or product recommendations.

## Sheets versus app storage

Sheets is not the whole app. For the first demo, use it as the editable budget and ledger, with a thin backend for access control, confirmation, deterministic math, and Claude. No separate DB is necessary for a single-user manual demo. If automatic bank sync is added, store provider credentials and consent server-side outside Sheets, and keep a durable record of import IDs, consent expiry and matching status. At that point a DB is a better operational store; Sheets can still be where the user changes their budget and sees/export the ledger, not a token store or a decorative export added just for track credit. Sheets still needs organizer confirmation as a listed Workspace integration.

## Revolut and launch feasibility

- [Enable Banking Lithuania docs](https://enablebanking.com/docs/markets/lt) explicitly document the Revolut redirect and mobile approval flow; its [FAQ](https://enablebanking.com/docs/faq/) allows restricted production for your own linked accounts (other accounts won't be returned). This is a plausible read-only test after the owner authorizes it and approves consent on their phone. First validate one account, its currency, balance and recent transactions; then measure how quickly a card purchase appears, including any pending-to-booked transition. No login, consent, signup or bank request performed. Keep real data private and use synthetic data in recorded/public demos. Bank connection must not block the core demo.
- The [Even Hub FAQ](https://hub.evenrealities.com/docs/reference/faq) documents opening a beta/published plugin from the glasses menu without the phone. Plugins are foreground-only; the [overview](https://hub.evenrealities.com/docs/get-started/overview) calls AI skills upcoming. No documented third-party `Hey Even, open PocketCap` integration found. Voice commands inside the open app are a separate capability; don't make an always-listening wake word a dependency.

Next: approve the product brief and run the architecture gate before code. Validate the one-glance purchase loop and exact ledger write first, then privately test Revolut if the owner authorizes it. Only revisit TON wallet reads and user-defined trade checks after the core is solid.
