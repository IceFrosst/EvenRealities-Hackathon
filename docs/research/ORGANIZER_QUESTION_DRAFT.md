# Draft question for the organizers (not sent)

Prepared 2026-11-24. Nothing has been posted or sent. The owner decides whether and where to send it.

**Where to send it.** The Q&A tab on the hackathon page is public, and other teams read it (this repo's field watch reads theirs). The full version below describes most of the idea. Two options:

- **Private (recommended):** the "Message" button next to TVM Ventures on the hackathon page sends a direct message to the organizer. An organizer told another team "We sent you a DoraHacks message", so they do use it.
- **Public:** post only the short version, which gives away much less.

The current scope is personal budgeting only. Wallets and trade checks are deferred, so this draft does not ask about either.

## Full version (for a private message)

> **Track 04: Google Sheets + Claude, with read-only bank data?**
>
> Hi! Three quick checks for a Track 04 personal-budgeting entry:
>
> 1. Does Google Sheets count under Google Workspace when it's the editable budget and expense ledger, with Claude interpreting spoken purchases?
> 2. May we optionally import balances and transactions through a licensed open-banking provider, with the user's explicit consent? Access is read-only: no payments, trades, or custody. We'd use synthetic data in the public demo.
> 3. Does your no-financial-advice rule allow Claude to explain the impact of a purchase on goals the user set, or suggest waiting to protect a goal? Example: “Buying today leaves €10.67 per day until payday. Waiting until Friday keeps your savings goal on track.” No investment or credit recommendations.
>
> Thanks!

## Short version (if it has to be public)

> **Does Google Sheets count as Google Workspace for Track 04?**
>
> Hi! The Track 04 list names Google Workspace (Gmail, Calendar, Drive). Can an entry build its core on Google Sheets together with Claude? And is reading the user's own account balances (read-only, no funds held) fine on top under the money-safety rule? Thanks!

## What each answer changes

| Question | If yes | If no |
|---|---|---|
| 1. Sheets as core | Build as planned | Keep the ledger in a Sheets file but make Gmail (receipts) or Calendar (bill dates) do visible work too, or move the ledger to Notion, which is listed |
| 2. Bank data on top | Investigate an optional read-only import after the voice loop works | Stick with manual/voice logging |
| 3. Goal-based purchase coaching | Explain the computed trade-off and suggest waiting where the user's goals support it | Show a neutral before/after comparison |

No organizer ruling on these questions has been confirmed.
