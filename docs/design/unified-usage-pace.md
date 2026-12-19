# Unified usage pace: implementation plan

Status: agreed with CJ on 2026-12-08 and built. Where the build differs from the plan below, the notes at the end say how.

## Problem

Two separate calculations estimate how fast a household uses an item, and both fail everyday use.

- **History pace** (`internal/history/pace.go`) only counts uses from the last 30 days. Anything used less than about twice a month never gets a pace, and an item loses its pace when a use drops out of the window. When it does answer, it is biased fast: it divides the time from the oldest recent use to *now* by the number of uses.
- **Shopping rate** (`internal/supply/rate.go`, `derive` / `DeriveAmount`) waits 30 days after onboarding. It ignores every use before the first stock-in and needs two restock-to-use gaps spanning 21 days. It refuses outright when one gap is 4× the median (the burst check), and with two gaps it takes the slower one.

Real case: peanut butter, onboarded Oct 7 with 3, used Oct 18, Nov 4, Dec 2 and restocked after each. On Dec 8 History says "Pace not known yet". Shopping only got a rate on Dec 2.

Items also silently failed to restock. Causes in the code:

1. Once a rate exists, the plan stops replacing uses and buys only up to `round(rate × window)`. That can sit below what the household keeps, so a use is never bought back.
2. Replace mode counts uses after the *latest* stock-in, so any stock-in, even a partial one, erases earlier uses. In a group, one member's stock-in erases every member's uses.
3. `roundHalfUp` can make a target 0 for slow items, so the item is never bought.
4. Nothing tells the person why an item is or isn't being bought.

## Rules

### One pace

The History page, group page and shopping plan all use one pace, computed by one pure function.

- **Inputs:** consumption events only, each row one unit. Count only events strictly after the onboarding start (`Phase.StartedAt`). Stock-ins never affect the pace; they only change on hand.
- **Every event counts**, including several on the same day. There is no burst check, no outlier handling and no "unusual" marking.
- **Learning:** with fewer than 3 events since the start, the pace is unknown.
- **Lookback.** `N` is the item's supply window in months (see "Which N"), and `Months.Days()` is 30 days per month.
  - `start = max(onboarding start, now − N×30 days)`.
  - If fewer than 3 events fall in `[start, now]`, move `start` back to the time of the 3rd most recent event.
  - `length = max(now − start, 14 days)`. The 14-day floor stops a burst in the first days from producing an enormous target.
- **Pace** = units in `[start, now]` ÷ `length`, in units per day. For a group sized in mass or volume, units are net amount; the learning threshold still counts events.

The lookback ends at *now*, so a stretch without use lowers the pace on its own. No separate decay rule is needed.

### Which N

- **Item with a months target** (household default, product window override, or category months target): that months value, i.e. the window the plan already uses for this fact. Check how `plan` chooses it today, including `Resolved`.
- **Group:** the group's window if set, otherwise the household default.
- **Item with a fixed amount target, or set to don't restock:** the household default. Its pace is shown on History only and does not change its target.

### Target and buy

- **Months target with a known pace:** `target = ceil(pace × N×30)`, at least 1. Buy = `max(0, target − on hand)`. Always round up. Guard float noise before `ceil`, so that 4.0000000001 stays 4.
- **Sized group window:** keep `ceilDivide(par − on, size)`. The par itself isn't rounded, so it already rounds up.
- **Item-count group window:** `buyItemWindow` changes from `roundHalfUp` to the same ceil with a minimum of 1.
- **Pace unknown (learning):** replace mode, below.
- **Fixed amounts, group item and amount goals, don't restock, opening:** unchanged.
- **Opening stock never sets or limits a target.** It is assumed to be wrong.

### Replace mode (learning only)

`owed = max(0, units used since start − units restocked since start)`.

- Today `stock_in_events` has one row per commit with no quantity, so units restocked needs a source. Recommended: add `quantity` to `stock_in_events`, written by `recordStockInTx` (`internal/scan/commit.go`). Backfill it from the linked `stock_moves` row where `stock_move_id` is set, otherwise 1. Check how a wipe and move corrections (`internal/history/correct.go`) affect both counts.
- **Groups:** uses of restockable members minus stock-ins of all members. A don't-restock member's stock is on the shelf, as today.
- Lock it with the case that fails today: use 2, restock 1, owed 1. Also: a group with crunchy restocked does not erase creamy's uses.

### History page

- When known: "About 1 every N days" (`1 / pace`, rounded to a tenth). Days left = `floor(on hand / pace)`.
- While learning: "Learning your pace: k of 3 uses" in place of "Pace not known yet".
- **Remove the trend label** ("faster / slower / steady") and its prior-30-day comparison. Keep the 30-day sparkline: it is a picture of uses, not a pace.
- Remove the notes "Two uses, at least a week apart…" and "Shopping uses a separate pace…".

### Reason line (item page only)

Every item, and every group on its page, shows one line saying why it is or isn't being bought. It is shown on the item page (`ItemDetailSheet`, beside `TargetCard`) and the group page. **The shopping list does not show reasons for items it isn't buying.** The existing "Not on the list" section is for lines a person zeroed for a trip and stays as is.

The server sends a structured reason; the client writes the copy. Final wording goes through the usual copy review. Illustrative copy:

| Kind | Example |
|---|---|
| rate, buying | "Buying 2. You use about 1 every 3 weeks; 5 covers 3 months and you have 3." |
| rate, not buying | "Not buying. You have 6, enough for about 4 months." |
| replace, owed | "Replacing 1 you used. Learning your pace: 2 of 3 uses." |
| replace, nothing owed | "Nothing used since it was restocked. Learning your pace: 1 of 3 uses." |
| fixed amount | "Keeping 4 on hand. You have 4." |
| in a group | "Bought through the Peanut butter group." (link) |
| don't restock | "Set to don't restock." |
| opening | "Restocking starts when you finish setting up inventory." |

## Code changes

### Backend

1. **New pure function.** A small leaf package with no DB access (e.g. `internal/pace`), so `supply` and `history` can share it without an import cycle. It takes `(now, started, N, events []{At, Qty})` and returns `{Known, PerDay, UsesSoFar, LookbackStart, LookbackDays}`. Constants: 3 uses and the 14-day floor. Write the unit tests for the lookback edge cases here.
2. **`internal/supply`**
   - Delete `derive` / `DeriveAmount` and the 30-day hold, 21-day span, first-stock-in cut, median and burst check.
   - `groupRate` / `planGroup` call the new function with the right N. `group.UsageRate` stays as the carrier.
   - Ceil targets in `planGroup` and `group.buyItemWindow`. Update `noteRate` copy.
   - Replace mode: new `unreplacedQty` / `groupUnreplaced` using net units.
   - `LinePlanView` gains what the reason needs: uses so far, pace, target units, N. `TakenOffReason` gains the rate-not-buying case; today that falls through to `nothing_to_replace`.
   - Add a single-item and single-group plan read for the item and group pages, built on `PlanView`, without a whole-list round trip per item.
3. **`internal/history`.** Drop the pace calculation and trend from `pace.go`; keep the sparkline. The history handler (`internal/server/handler_history.go`) fills `pace` and the new `reason` from supply, so History and shopping can't disagree. `listUses` remains only for the sparkline.
4. **Migration** for `stock_in_events.quantity`, if that source is chosen.

### Frontend and shared types

- `shared/types.ts`:
  - pace: drop `trend`, add `usesSoFar` / `usesNeeded`;
  - add the reason type;
  - remove the unused `TargetQuantitySuggestion.dataInsufficient` if nothing reads it.
- `HistoryPage.tsx` and `format.ts`: learning copy, no trend, remove the two notes.
- `ItemDetailSheet.tsx`: show the reason line beside `TargetCard`. `GroupDetailPage.tsx`: same for groups. `seesaw.ts` and `groupGoalCopy.ts`: "Fills in once usage is known" becomes the learning count.
- Search the frontend copy for other mentions of the 30-day hold or "replace-only" period.

### Docs

Update `docs/design/api-contract.md` for the history view and plan fields. Update the specs that describe the old rate (`docs/specs/771-group-goals.md`; `docs/design/571-w3-replan-contract.md` if it covers the rate).

## Tests

API tests through `internal/server` handler tests where the behaviour is visible over HTTP; unit tests only for the pure pace function.

- **Peanut butter**, now Dec 8: History says about 1 every 20.7 days; the item plan has target 5 and buy 2; the reason says buying 2.
- **Learning:** 2 uses gives unknown, replace mode and the learning count.
- **Same-day burst:** 3 uses on day 2 after onboarding. The 14-day floor gives pace 3/14 and a 3-month target of 20. Locks the floor: without it the target is in the hundreds.
- **Slow item:** 3 uses over 8 months with N = 3. The lookback stretches to the 3rd use.
- **Stopped using:** the last use is 5 months ago. The pace keeps falling as now advances.
- **Rounding:** exact 4.0 stays 4, 4.01 gives 5, and a tiny pace gives a target of 1, not 0.
- **Partial restock** (negative-path lock): use 2, restock 1, owed 1, with a fixture where today's code returns 0. Also the group-member version.
- **Uses before onboarding** are ignored.
- **One pace:** the history view and the plan agree for the same item.
- **Shopping list:** items with buy 0 add no reason rows to the list response.

Delete or rewrite the old rate tests (`internal/supply/rate_test.go`, `internal/history/pace_test.go`, and supply tests asserting the 30-day hold or burst behaviour).

## Delivery

It can ship as one PR. If review size matters, split it:

1. Unified pace, ceil targets, replace fix. This fixes the missed restocks.
2. The reason line on the item and group pages.

CI's coverage script may raise its threshold; commit that change with the code.

## As built

- **Pace function:** `internal/pace` (`Compute`, `Par`, `CeilUnits`). `supply` and `history` both call it.
- **Replace mode** walks restocks and uses in time order: a use adds what is owed, and a restock removes up to its quantity, never below zero. A restock covers the uses before it, not the ones after, so stocking up first doesn't hide a later use. A use at the same instant as a restock counts first. A group pools its members' restocks and its restockable members' uses.
- **No migration.** A restock's quantity is read from the linked `stock_moves` row (`stock_in_events.stock_move_id`), falling back to 1. A corrected move quantity is therefore counted without extra work.
- **One read for History and the reason line:** `supply.PaceFor` runs inside the History transaction, so History's pace and the shopping plan come from the same facts. A start stamp that can't be parsed reads as "still setting up" instead of failing the page.
- **History `Pace`** has `usesSoFar` and `usesNeeded` and no trend. `days between uses` is `1 / pace` for units, and `daysLeft` is on hand ÷ pace, rounded down.
- **Reason** is part of the History view for items and groups (`reason`), written by `frontend/src/components/history/format.ts`. The shopping list shows no reason rows.
- **Shopping note** for a rate line reads "about N a month, so P for M months", with N rounded up.
