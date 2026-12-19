# Consumption history

A product's history is the item pane's `Recent activity` section; a group has a
history page. Both list recent stock-ins and uses, and say how many days usually
pass between uses (in the pane, under a collapsed `Usage pace`). Each move can have its
quantity changed, or be undone after a confirmation. The shelf count and the
pace follow the correction.

## Sub-features

- `history-pace` days between uses, how many are on hand, about how many days
  that lasts, and whether use is steady, faster, or slower than the previous 30
  days. The group page leads with it; the item pane puts it in a collapsed
  `Usage pace` section after the moves, with one plain line when it is unknown.
- `history-trail` each row names the move, the date and time, whether it was a
  scan or by hand, and the quantity change.
- `history-correct` the row menu changes the quantity or undoes the move. Undo
  asks first. Inventory and the pace update.
- `history-group` a group's history uses the same pace and lists each member
  product on its moves.
- `history-ledger` the History tab lists every stock in and stock out, newest
  first, grouped by day. Each row shows the product photo and name, whether it
  was stocked in or used, the amount, and the time. All, Stocked in, and Used
  filter the direction. Search matches a product or a group. The row menu
  changes the quantity or undoes the move, the same actions as one product.
  A pulse chart in a collapsed `Usage trends` section below the days draws one line for stocked-in above a zero line
  and one line for used below it, for the last 7, 30, or 90 days. Overlapping
  amounts add. The opening stock-in is the start of the chart when it falls
  inside the range, so later moves set the scale. The chart shows unit ticks,
  date ticks, and the range totals.   A tap or hover reads that day's stocked-in
  and used counts, and can mark that day in the list. The page does not scroll
  or zoom. It uses the same filters and search.

## How to get to it (user POV)

- On Inventory, open a product (its name link `Details for …`, or the row body).
  The pane opens in place with `Recent activity`. `/inventory?item=<id>#history`
  scrolls the pane to that heading; the old `/inventory/:itemId/history` link
  redirects there.
- Group detail (`Open group settings ›` in an expanded group) has a `History`
  link beside `Inventory`, which opens `/groups/:groupId/history`.
- The header `History` tab opens `/history`, the combined ledger. Proven by
  `scripts/drive-stock-ledger.mjs`.

## Driving it with Playwright

Preconditions:

- App is healthy at `http://127.0.0.1:5173`.
- Opening is finished (`POST /api/onboarding/complete`) so later scans count as use.
- Products are seeded with `createKnownProduct`, then stocked in and used by
  scanning and confirming. Proven by `scripts/drive-history.mjs`.

- **Open a product history.** From Inventory, choose `Details for …`. The pane
  is titled with the product name and lists the moves under `Recent activity`.
  With enough spread-out uses, expanding `Usage pace` shows `days between uses`.
- **Change a quantity.** Open `Actions for …`, choose `Change quantity`, set the
  number, and choose `Save quantity`. The on-hand count and the pace change, and
  `GET /api/inventory` reports the same count.
- **Undo.** Open the same menu, choose `Undo this use`, then `Keep it` leaves
  the shelf unchanged. Choosing `Undo this use` in the dialog puts the units
  back and the pace changes again.
- **Open a group history.** Select the products, name a group, choose
  `Group these`, expand the group, choose `Open group settings ›`, then
  `History`. Member names appear on the moves.
- **Open the household ledger.** Choose `History` in the header. Moves are
  grouped under `Today` and `Yesterday`, newest first, with the product name,
  `Stocked in` or `Used`, and the amount. `Stocked in` and `Used` filter the
  list. `Search products or groups` matches a product or a group. The row menu
  uses `Change quantity` and `Undo this stock in` or `Undo this use`.
- **Read the pulse chart.** Expand `Usage trends` below the days. `30 days` is pressed. One line
  rises for stocked in and one line falls for used. Overlapping moves add
  together. Unit ticks, date ticks, and the range totals sit with the chart.
  When the opening stock-in is inside the range, the chart starts there and
  says so. `7 days` and `90 days` change the window. A tap or hover shows that
  day's date, stocked-in count, and used count, and marks the day in the list
  without scrolling or zooming the page.
  The chart follows the direction filter and the search.

## Gotchas

- During the opening snapshot, stock movement does not write consumption, so the
  pace stays unknown until opening is finished.
- A brand-new cluster of uses on the same day does not show a pace. The screen
  says `Pace not known yet` until two uses are at least a week apart.
- `Unit count` on a scan card also matches the stepper buttons. The number field
  is the textbox named `Unit count`.
- The history page has its own `Inventory` link, so the header one is
  `navigation` named `Sections`.
- `Usage trends` starts collapsed on every visit. Its range choice survives
  collapsing it again while the page stays open.
