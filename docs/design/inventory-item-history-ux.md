# Inventory, item, and history UX discussion

Date: 2026-12-06. Revised: 2026-12-07 after owner feedback.
Status: implemented on 2026-12-07, with the owner decisions recorded below.
Where a decision differs from the proposal text, the decision wins.

[Open the interactive inventory UX mockup](mocks/inventory-ux.html). Download the HTML and open it in a browser to explore the customer paths and compare the row concepts. It uses illustrative data and is not production code.

## Evidence and scope

This review starts from the current web implementation, the [unified item pane
spec](../specs/835-unified-item-page.md), and the [restock target
spec](231-restock-targets/spec.md). The history verification notes in
`.agents/skills/verify-stockbot/features/history.md` describe existing tasks,
but some navigation instructions predate the unified pane. Current code and
the implementation notes at the top of #835 take precedence.

I found feature requirements and interaction contracts, rather than a single
current set of user stories covering these three views. The stories below
synthesize that evidence. Their priority is a design recommendation to discuss,
not a claim about observed user research.

The immediate code change removes product-source text from Inventory rows.
Product provenance remains available in the item pane. All broader changes
below are proposals.

## Owner feedback and mockup requirements

- Keep inventory rows a consistent height. Product and group names stay on
  one line and truncate with an ellipsis; never wrap row text to fit content.
  The item pane provides the complete name.
- Do not expect anyone to enter an expiry date manually. Finding stock,
  recording use, stocking in, and correcting events must work without dates.
  Expiry is a secondary enhancement, not a primary user story or workflow.
- Automatically estimated expiry would be welcome if the required data and
  calculation are available. Treat this as a future feasibility question,
  not a capability established by this review or a prerequisite for mockups.

## Owner decisions (2026-12-07) and what was built

- **Row concept A: no quick use in the list.** Rows never change stock. Stock in
  and Stock out live only in the item pane, because a list action is too easy
  to trigger by accident while browsing.
- **Keep the "Stock out" wording** everywhere. It is not renamed to "Use". The
  History filter keeps its existing "Used" label.
- **Manual expiry entry is removed from the item pane only.** The pane's Stock in
  asks for no date and shows no "No expiration date" text. The scan queue keeps
  its optional date field.
- **Undo for both Stock in and Stock out.** Stock-in now returns the id of the
  move it recorded (`moveId`), so its toast can undo it.
- **History limit.** The item pane reads at most 40 moves. When exactly 40 come
  back and all are shown, it says older ones are on the History page.

Built to the hierarchy below:

- Rows: one fixed height, a single-line name and a reserved note line (expiry
  warning, then "Not restocked", then package size such as "15 oz can"), and a
  pluralized quantity ("2 cans", "Out"). Category, source, History, suggestion
  and the row menu are gone; one "Review groups · N" chip opens group review.
- Group rows: pooled quantity in its unit with "combined", and one note (the
  goal blocker, or "Pooled group · N products"). Rules, pins and targets stay
  in group settings. Members have no menus.
- Item pane: identity, Stock in / Stock out with Undo, Recent activity (Usage
  pace collapsed below it), a compact Restock summary whose inheritance chain
  shows while editing, Categories and group (an Edit mode holds the add, move,
  remove and start-a-group actions), Product information (category, size and
  barcode; the product source is no longer shown anywhere) with Edit product,
  and collapsed Package details. While the item loads, the pane shows the
  cached photo, size and on-hand count with the stock actions off, so nothing
  moves when the details arrive.
- Household History: events first, with Usage trends collapsed below. Item and
  household history share one correction flow.

## User stories, before choosing a layout

### Inventory: understand what we have and find the next item

- As someone checking the pantry, I want to find an item and see how much is
  on hand without opening it, so I can decide whether we have enough.
- As someone thinking in interchangeable foods, I want a group to summarize
  our combined stock and let me inspect its members, so I do not count each
  brand as a separate need or double-count group members.
- As someone about to record use, add stock, or investigate a count, I want
  one obvious way into the item, then to return to the same list position.
- As someone maintaining the pantry, I want to select several items for
  organization, without having to repeat the same change on each item.
- As someone reviewing shopping behavior, I want to find items we do not
  restock and exceptions that affect my decision, without reading the full
  target inheritance rules on every row.

### Item: act on one item and explain its current state

- As someone who just used or bought an item, I want to record that stock
  movement immediately, so the inventory remains accurate.
- As someone holding a package, I want to identify the exact product and size,
  so I can act on the right item without entering extra product information.
- As someone who doubts a count, I want to inspect recent movements and correct
  the mistaken event, so both stock and usage evidence reflect what happened.
- As someone planning replenishment, I want to understand and change this
  item's target, including where it comes from and any group implications.
- As someone maintaining product data, I want to edit facts, inspect source
  and barcode, and manage categories or groups when needed.
- As someone checking several items, I want to move between them and close
  the pane without losing my search, filters, expanded group, or scroll.

### Secondary opportunity: automatic freshness guidance

- As someone who does not record expiry dates, I would like the app to
  estimate when an item may need using, when it has enough information to
  do so automatically, without adding work when I stock in.

This opportunity is separate from the core inventory and item stories. The
existing stored expiry dates and date-based status calculation do not by
themselves establish an automatic shelf-life estimation feature.

### History: understand what changed and fix the record

- As someone checking recent household activity, I want to see what was
  stocked in or used, in time order, and narrow it to an item, group, or
  direction.
- As someone investigating a discrepancy, I want the event's product, amount,
  date, time, and recorded source, so I can find the mistaken movement.
- As someone correcting a mistake, I want to change its quantity or undo the
  event with a clear account of the effect on stock and linked movements.
- As someone noticing changing consumption, I want to inspect usage trends
  and their limits, without needing a chart to find a recent event.
- As someone who finds an item through an event, I want to open its current
  details and return to the same history context.

## Constraints to preserve

- The shared pane already works across Inventory and History. Desktop uses
  a list/detail split; phones use a bottom pane with previous/next navigation.
  Preserve its Back, Close, focus, deep-link, and list-state behavior.
- Inventory contains both individual products and pooled groups. Their
  quantities have different meanings; a group can be measured by combined
  volume or weight while an individual item's on-hand count is packages.
- The restock model can deliberately exclude an item. Zero stock alone does
  not establish that something should be bought. Shopping owns the buy plan.
- History records scan/manual/backfill sources, not the person responsible.
  Do not introduce a "who" label without supporting data.
- Inline item history currently exposes up to 40 returned moves, five at a
  time. A complete searchable archive would require additional work.
- History pace and shopping pace use different evidence thresholds. Do not
  put an unexplained days-left estimate on the inventory row as if it were
  the authoritative shopping decision.
- No proposed flow depends on manual expiry entry. Missing dates must not
  create warnings, empty expiry placeholders, or setup prompts in the normal
  browsing and stock-action experience.

## Proposed information hierarchy

### Inventory row

The row should answer which item and how much, with a secondary exception
only when useful. Use a small recognition photo, a single-line name with
ellipsis, and a consistent right-aligned on-hand quantity. Reserve the same
single secondary line in every row for a distinguishing qualifier or exception;
leave that space empty when unnecessary. Rows have the same height regardless
of name length, whether a status exists, or how many statuses apply.

```text
[photo]  Whole milk                         3 cartons
         Half gallon

[photo]  Crushed pineapple in unsweet…          2 cans
         15 oz cans

[photo]  Ground cumin                             Out
         Not restocked
```

These are content sketches, not a prescribed pixel width. At narrow widths,
reserve the quantity column and truncate the name and secondary line with
ellipsis. Never let either line wrap or increase row height. The full name
remains in the accessible link text and is visible in item details. Keep the
whole row easy to tap, with a real focusable name link and a clear selected
state when its pane is open. Do not make the count look like an editable field.

- Keep package size or brand as a quiet identity qualifier when it is needed
  to tell similarly named products apart. Separate package size from the
  number of packages on hand: "15 oz can" and "2 cans" mean different things.
- Remove the always-visible catalog category, source, and duplicate details
  or history shortcuts. Keep category search/filtering and the details in the
  pane. A category should earn row space only if it resolves an actual identity
  ambiguity.
- Expiry must not dominate the standard row. If a recorded date already
  supports a warning, it may use the reserved secondary line. Multiple
  warnings must fit that line and leave complete information in item details.
  Use words as well as color; do not imply the entire stock is expired.
  Any future estimate must say it is estimated and must not label stock as
  definitively expired. Do not show an estimate until calculation is supported.
- Keep "Not restocked" as a quiet exception, because it explains why an empty
  item might not be bought. Move target values and inheritance explanations
  to the item pane. Do not add a "Buy" action based only on an empty count.
- Move suggested group invitations to the existing group review flow, with
  one discoverable summary entry. Pantry browsing should not repeatedly ask
  the user to organize the database.
- Prefer removing the per-item overflow menu in ordinary browsing once the
  pane gives those actions a clear home. Keep the visible Select control for
  bulk organization; long press can remain an accelerator.

For groups, retain the distinction: a stacked image, group name, pooled
quantity in its actual unit, and an explicit expand control. Expanding reveals
member rows with the same fixed-height item hierarchy. The collapsed group
summary also uses a single-line name with ellipsis and a reserved secondary
line. Keep a concise goal-blocker status in that line, with the full explanation
in group details. Expanding intentionally reveals more rows; it does not let
summary or member text wrap. Move routine rule, pinned-brand, and target
explanations into group details. Do not present a pooled quantity as a number
of packages or display group and members as independently additive inventory.

I considered visible plus/minus controls on every row. They shorten one
workflow but add two competing tap targets to every item and make accidental
stock movements easier. Start with row-to-item navigation; revisit a quick-use
action only if observed use shows that the extra tap is a frequent cost.

### Item pane

The present pane puts its stock controls after target settings, category
management, and history. This is the biggest obstacle to the everyday task.
Reorder it around action, then explanation:

1. **Identity and current stock.** Name, modest product image, distinguishing
   size/brand, and on-hand quantity. The pane reveals names truncated in rows.
2. **Stock actions.** "Stock in" and "Stock out" beside the quantity, with no
   expiry date entry or date prompt. (The owner kept the "Stock out" wording
   rather than renaming it to "Use".) Keep Stock out disabled with
   an explanation when nothing is on hand. Preserve feedback and provide an
   immediate Undo path with correct movement semantics.
3. **Recent activity.** A short movement list with quantity correction and
   undo on the specific event. Keep the existing Show more behavior and make
   the current history limit clear when it is reached.
4. **Restock and organization.** A compact current-target summary with Change;
   reveal inheritance rules while editing. Put category and group management
   behind an explicit edit action instead of displaying an array of remove
   buttons in the reading view.
5. **Product information.** Readable facts first, with Edit product as an
   intentional mode. Source and barcode belong here. The product editor
   should not be a permanent form at the bottom of routine item use.
6. **Package details, when useful.** Keep individual packages expandable.
   Show existing recorded dates or future automatic estimates here when
   available, clearly distinguishing the two. Do not reserve a prominent
   empty expiry section or ask the user to supply dates.

Keep direct links to History useful and preserve the existing pane on desktop,
bottom pane on phone, and previous/next behavior. Changing content hierarchy
does not require changing the navigation architecture.

### Automatic expiry: future feasibility, not a mockup dependency

Investigate whether reliable product/category shelf-life data and an existing
estimation path are available before promising automatic dates. Stock-in time
is a possible input, but storage conditions and whether a package is opened
can change the result; the proposed daily flow must not ask the user to
maintain those fields. If the available inputs cannot support an estimate,
omit it and keep the ordinary stock workflow complete.

If pursued later, calculate automatically, label the result as an estimate,
and explain its basis in item details. Keep this separate from days until we
run out, which describes consumption rather than freshness. The current
review/mockup task should show the no-expiry-data case as the default; an
estimated-date example is an optional future-state variant.

### Household history

Lead with the event list, its search, and the existing All / Stocked in / Used
filters. Group by day. Each event should communicate product, action, quantity,
and time; its menu offers Change quantity and Undo with clear resulting effects.
The product opens the same item pane while preserving the history context.

Put the pulse chart in a secondary Trends section that can be expanded. It
helps answer a different question from "what just happened?" and currently
occupies space above the events. Keep its range controls and filter behavior
when opened. In the item pane, make usage pace a secondary explanation too;
show unknown pace plainly rather than filling the main action area with the
calculation prerequisites.

Use a shared presentation and correction flow for a stock movement in item
history and household history. Keep corrections attached to the event; record
fresh activity through Stock in / Stock out. This distinction helps people fix the
cause of a discrepancy rather than compensating with another unexplained move.

## Golden paths

| Intent | Path | Successful finish |
|---|---|---|
| Check whether we have something | Inventory → search → read quantity | No item opening required |
| Record use | Inventory → item → Stock out | Count updates, feedback with Undo, close returns to the same place |
| Put purchases away | Scan flow when using a scanner, or Inventory → item → Stock in | Quantity recorded without date entry or organization required first |
| Fix an incorrect scan | History → find event → Change quantity / Undo | Stock and usage evidence update; linked-movement effects explained |
| Investigate one item's count | Item → recent activity → correct event | Item count refreshes without losing context |
| Change replenishment | Item → restock summary → Change | Target and its scope are explicit before saving |

## Visual direction for a later implementation

Keep Stockbot's existing system sans-serif, theme, and shared primitives. The
distinctive element is the alignment of names and useful quantities across a
pantry list; additional decoration would compete with recognition.

- Base palette from the existing theme: white `#ffffff`, near-white `#f8f9fa`,
  primary text `#141414`, secondary text `#495057`, blue action `#1971c2`, and
  red expiry emphasis `#c92a2a`. Use the existing dark-theme equivalents.
- Use the existing 16px body and 14px secondary scale, readable name weight,
  and equally prominent tabular quantities. Avoid an oversized metric style.
- Left-align names and explanations; right-align quantities consistently.
  Use existing spacing tokens and restrained separators rather than separate
  decorated cards for every product. Keep rows the same height, with one-line
  names and one reserved secondary line, both using ellipsis when needed.
- Maintain 44px minimum interactive targets, visible focus, text alternatives
  for status, reduced-motion behavior, and usable truncation at phone widths.

Brief review: the row earns its space through pantry-specific quantities,
predictable height, and pooled-group meaning. It does not need new
branding or an additional dashboard. The rejected plus/minus option and the
secondary chart placement keep the primary tasks clear.

## Discussion and validation

The central choice to discuss is whether the row is primarily a place to
check stock and enter the item, or whether repeated manual stock changes
justify an inline action. My recommendation is the former, paired with much
more accessible actions in the pane.

Before adopting the broader redesign, compare the current and proposed rows
using real long product names, different package sizes, empty stock, mixed
statuses, and pooled groups. Verify equal row heights and ellipsis at phone
and desktop widths, including the reserved secondary line when it is empty.
Use a household with no expiry dates as the default test and mockup fixture;
existing recorded dates and any future estimated dates are secondary variants.
Check whether a person can find an item, read the right quantity, record use,
and correct a scan without explanation.
Verify keyboard and phone use, then close the pane and confirm list and
history position are preserved. This review is based on code and documented
requirements; these usability outcomes still need observation.
