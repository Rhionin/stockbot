# #835 Unified item page: technical design (Architect, rev 4.2)

Status: combined implementation for #835. The rev 4.2 design and its historical rationale are retained below; the implementation notes here supersede references to the earlier standalone PRs.

`PaneHost` owns the host-relative item URL, frozen navigation sequence and shared item pane. `ProductLink` opens that pane from each covered host. Online item loading establishes the household-scoped item through history before composing product, instance, group and restock data; Inventory can retain its last known data while offline. History is inline, with five additional moves revealed at a time from the returned 40. Host and per-item scroll memories expire after 30 minutes and are scoped to the user and household. The two legacy item URLs seed an Inventory entry and redirect to its pane. The API additions remain additive and require no migration.

On the first direct link, seeding replaces the incoming entry with the bare host and pushes the item URL, increasing `history.length` by one. Reload does not add an entry. Back and Close change the current history position without reducing `history.length`; Forward reopens the item.

Sources:
- master `00b04523`. The only change since `4eaab7a0` is #836.
- PR #734 head `d7a86316`. #734 is still **open and not merged**. `P734:` marks lines read there.
- #835 issue body and scope comment 7415898989. Both are by Rhionin.
- UX spec v2 (option C) `/workspace/stockbot-req/835-item-page-ux-spec.md` (sha `6f90a97f`), §10 (lines 403–466) and §11 (lines 468–479). UX input from a teammate agent, checked against code.

Labels: **FACT** = read in code. **RULING** = Architect decision. **OPINION** = recommendation.
Scope is web only (scope comment 7415898989). There is no Expo work.

## Rev 4 delta (option C)

Rev 3 is kept at `/workspace/835-design.rev3.md` (sha `74a3cb83`). UX spec v2 (option C) is `/workspace/stockbot-req/835-item-page-ux-spec.md` (sha `6f90a97f`). Its §10 is at lines 403–466 and its §11 at lines 468–479.

| # | Change from rev 3 | Where |
|---|---|---|
| 1 | **Address.** The address is the host path plus `?item={itemId}` at every width. `/items/{itemId}` is withdrawn as the canonical address and stays only as a compatibility redirect onto `/inventory?item={itemId}`. | §0.1, §2, §9.1 |
| 2 | **Presentation is UX's call (CJ, Dec 4 10:25 AM MST).** On a phone it is a bottom pane over the host list. On desktop it is a master-detail split. This design rules only on the address, history, Prev/Next data, Back and the API. | §9 |
| 3 | **The host stays mounted.** In-app open, Close and Back keep the host's scroll, search, filters, tab and expansion with no store. | §9.1, §9.4 |
| 4 | **Return store reduced.** Rev 3 generalized PR734's list-view store to every entry page for in-app Back. That is no longer needed. Keep a small in-memory per-host store only for when a host unmounts: route-outs, header tabs, and the legacy `/inventory/{id}/history` redirect. | §9.4 |
| 5 | **Prev/Next (new).** Phone only. The sequence is the host's visible order at open, frozen. A step replaces the history entry. The ends are disabled. The stepper is hidden when the open item is not in the sequence. | §9.2 |
| 6 | **`ProductLink`** builds its `href` from the current host (path plus its query) plus `?item=`. `entryKey` is removed; the host is read from the router location. | §9.1 |
| 7 | **Redirects retargeted.** `/inventory?item=` is now the Inventory address, not a redirect. `/inventory/{id}/history` and `/items/{id}` two-step seed onto `/inventory?item={id}` (with `#history` for the history route). | §9.3 |
| 8 | **`#history`** scrolls the pane's or right column's own scroller, not the shell main. | §9.3 |
| 9 | **Backend: no change from rev 3.** `shelved`, the `itemId` fields and `productId` are all still needed. `itemId` on moves and members now also feeds Prev/Next. | §9.5 |
| 10 | **Tickets: still 3.** Ticket 1 content is retargeted. Ticket 2 is unchanged. Ticket 3 swaps the route for a shared pane host on the 7 host routes and adds Prev/Next. | §9.6 |
| 11 | **Rev 4.2.** SDET docs NO-GO on PR #838 (`d3d26d44`). Test-plan tightening only: named tenant fixtures and leak assertions, A1.1 two-group + direct-load case, `history.length` locks for seed/redirects/scanAlert/F28, and named tests for N2, `#history`, and Show more. No design change. | §4.1, §5, §9.6 |

**Unchanged from rev 3:** item id as the URL key; no-item-row references stay untappable; history with no new endpoint, no paging and client-side Show more over 40; the composite single-item load with the history read's 404 as the N2 check; wiped items open the view; block 4 omitted for wiped items from `shelved`; the ProductLink guard and its X1–X5 allow-list; child-overlay rules; no person shown.

## 0. Summary of rulings

> **Rev 4:** items 1, 2 and 4 below are superseded by option C. See "Rev 4 delta" and §9. Items 3, 5 and 6 stand.

1. **R4: a real route, `/items/{itemId}`, at every width.** This agrees with UX §7.1 (option B). The page renders PR734's sheet content as page content, not in a `Drawer`. Rev 1's hybrid (a sheet over the still-mounted entry page) is withdrawn. Its costs were two presentations of one URL and a background-location mechanism. The inline history also makes the page long (UX §2.1 block 5).
2. **R4.2 needs a return store.** The entry page unmounts, so PR734's Inventory-only list-view store is generalized to one saved view per entry page (§6 Q7).
3. **The URL key is the item id.** Backend adds an additive `itemId` to group members, ledger moves and item/group history moves, so that product-id-only references can link (§6 Q1).
4. **R1.3: `<ProductLink>`** is a real link to `/items/{itemId}`. A vitest AST guard covers the 13 entries, with an explicit allow-list for UX's X1–X5 (§6 Q9).
5. **History needs no new endpoint and no paging in v1.** `GET /api/items/{itemId}/history` already returns up to 40 moves, newest first, with source and time, plus the pace. "Show more" reveals them client-side, 5 at a time. No person is recorded (§6 Q4).
6. **Direct load** uses the item history read as the existence check. That read returns 200 for wiped items and 404 for unknown or other-household items. One additive `productId` on the history view lets the page load product facts without the whole inventory list (§6 Q5, Q10).

## 1. Facts that shape the design

| # | Fact | Where |
|---|---|---|
| F1 | Routes are declarative `<BrowserRouter>` + `<Routes>`. There is no data router and no `ScrollRestoration`. | `frontend/src/App.tsx:77-93,118` |
| F2 | The page scroller is the shell main. The scan queue also has its own scroller. | `frontend/src/App.css:11-14`; `frontend/src/index.css:136-140` |
| F3 | #734 opens the sheet with `?item={itemId}` and **pushes** a history entry with `state.fromList=true`. Child overlays (target editor, add-to-group) push another entry with the same URL and `state.overlay`. Close uses `navigate(-1)` when it came from the list or a child is open; otherwise it removes `item` with replace. | `P734:frontend/src/components/inventory/InventoryPage.tsx:42-46,311-341` |
| F4 | #734 deep-link seeding: a `?item=` URL with no `fromList` is replaced by the bare Inventory URL, then the item URL is pushed. So Back from a deep link stays on Inventory. | `P734:InventoryPage.tsx:390-416`; tests `P734:frontend/e2e/item-detail.spec.ts:157-194` |
| F5 | #734 list-place memory is Inventory-only and in-memory: one module slot scoped to user and household, with a 30 min TTL. It is saved when `InventoryPage` unmounts. | `P734:frontend/src/components/inventory/listViewState.ts:3,80-95`; `P734:InventoryPage.tsx:486-503` |
| F6 | #734 overlay rules: the sheet is a `Drawer` with `closeOnEscape={child === null}` and `zIndex={90}`, under the app header. Child overlays carry `inventory-child-overlay`, and the group child gets `zIndex={400}`. Tested: Esc and Back close only the top overlay, and focus returns to the opener. | `P734:ItemDetailSheet.tsx:143-151`; `P734:InventoryPage.tsx:590-608,718-745`; `P734:e2e/item-detail.spec.ts:72,350-383` |
| F7 | The sheet's History button links out to `/inventory/{itemId}/history`. Back from there reopens the sheet. | `P734:ItemDetailSheet.tsx:258`; `P734:e2e/item-detail.spec.ts:323-332` |
| F8 | The sheet finds its item in the loaded Inventory list. That list hides wiped (shelved) items. | `P734:InventoryPage.tsx:381`; `internal/inventory/inventory.go:170-181` |
| F9 | The per-item history API is `GET /api/items/{itemId}/history`, returning `history.View`: pace and at most 40 moves, newest first. Ordering is `m.at DESC, out-before-in, m.id DESC`. The item lookup is `WHERE i.id = ? AND i.household_id = ?`, so another household's item is `NotFound`. A wiped item still returns 200. | `internal/server/server.go:527`; `internal/server/handler_history.go:39-51`; `internal/history/journal.go:13,78-85,225-240`; `internal/history/ledger.go:42-45`; `internal/history/scope_test.go:50-61` |
| F10 | `stock_moves` has no actor or user column. It records `source` (`scan`, `manual`, `backfill`) and `scan_entry_id`. Device scans store the device id in `scan_entries.user_id`. The History page shows the source as "scan", "by hand" or "Added when taking out". | `internal/app/migrations/014_stock_moves.sql:5-16`, `021_backfill_move_source.sql:12`; `internal/auth/device_scan.go:132-136`; `frontend/src/components/history/format.ts:29-32` |
| F11 | Pace comes from `consumption_events`, not from `stock_moves`. | `internal/history/journal.go:196-207` |
| F12 | Existing paging vocabulary: scan history uses `limit` and `before`, and returns `nextBefore: string \| null`. | `docs/design/api-contract.md:1177-1183`; `shared/contract.ts:1261-1265` |
| F13 | Error body is `{"error", "code"}`. 404 uses `not_found` and 400 uses `validation`. | `internal/server/handler_wrapper.go:46-54`; `internal/server/handler_errors.go:32,36,91-97` |
| F14 | Group members: the server loads `Member.ItemID` (including shelved items) but does not serialize it (`json:"-"`). The client derives a member's `itemId` from the Inventory list, which hides shelved items. #734 leaves a member with no item row unopenable. | `internal/group/rule.go:31`; `internal/group/groups.go:1436-1438`; `P734:shelf.ts:187`; `P734:e2e/item-detail.spec.ts:385-397` |
| F15 | Household History ledger rows carry `productId` but no `itemId`. | `internal/history/ledger.go:22-33,129-137`; `shared/types.ts:225-236` |
| F16 | Scan queue: a scan entry's `productId` can be null. The page maps product to item through the Inventory list. | `shared/contract.ts:84-85`; `frontend/src/components/queue/ScanQueuePage.tsx:368-371` |
| F17 | The SPA fallback serves `index.html` for unknown non-asset paths, so a direct load of `/items/{id}` works. | `internal/webui/webui.go:96-121` |
| F18 | There is a precedent for source-scan guard tests (the import boundary test). The TypeScript compiler API is available. | `frontend/src/importBoundary.test.ts`; `frontend/package.json:51` |
| F19 | The app header is fixed and outside the main scroller, so content in the main region is never under it. UX's item page adds its own **sticky** page header inside the main scroller. PR734's sheet header is sticky inside the drawer body. | `frontend/src/App.css:1-2,11-14`; UX §2.1 block 1, §2.2; `P734:shelf.css:450-454,457-460` |
| F20 | The server creates an item row when a product joins a group. A group member can still lack an item row if that row was deleted later. The client shows such a member as not openable. | `internal/group/groups.go:554`; `internal/restock/targets.go:1415`; `P734:e2e/item-detail.spec.ts:385-397` |
| F21 | A wipe keeps item rows and sets `shelved = 1`. It deletes that household's `stock_moves`. Shelved rows are hidden from the Inventory list and the restock snapshot. The item history read still returns 200. | `internal/supply/sql.go:269-272`; `internal/inventory/inventory.go:170-181`; `internal/restock/targets.go:1150`; `internal/server/handler_history.go:39-40` |
| F22 | The product endpoint `GET /api/products/{id}` is keyed by product id and returns no item id. The instances endpoint is keyed by item id. | `internal/server/server.go:442,509`; `internal/server/handler_contribution.go:124-146` |
| F23 | Entry-page state that lives only in component state: scan queue tab `scannerMode`, ledger `direction` and `query`, shopping `notOnListOpen`. The household ledger does not load inventory. | `frontend/src/components/queue/ScanQueuePage.tsx:78`; `frontend/src/components/history/LedgerPage.tsx:5,57-58`; `frontend/src/components/shopping/ShoppingListPage.tsx:122` |

## 2. R4: route vs sheet (rev 2 ruling)

> **Rev 4: superseded.** CJ picked option C (Dec 4 10:25 AM MST). The address is the host plus `?item={itemId}` (§9.1). The option table below (§2.1) uses rev 2's letters, which differ from UX's: rev 2's A "sheet over the current page, `/{page}?item=`" is closest to option C as picked. §2.3 (overlay rules) stands. §2.4 is retargeted in §9.3.

### 2.1 Options

| Option | R4.1 stable URL | R4.2 exact return on every entry page | Presentations of one URL |
|---|---|---|---|
| A. Sheet over the current page, URL `/{page}?item=` | No. The URL names the entry page. | Yes (the page stays mounted) | 1 |
| **B. Real route `/items/{itemId}` at every width (UX §7.1)** | Yes | By a per-entry-page return store (§6 Q7) | 1 |
| C. Sheet on wide screens, route on phones | Yes | Only on wide screens | 2, and it flips at 200% zoom |
| D. Rev 1 hybrid: route `/items/{itemId}`, drawn as a sheet over the entry page when opened in the app | Yes | Yes when opened in the app (entry page stays mounted) | 2 (sheet in the app, page on direct load) |

**RULING (rev 2): B.** This agrees with UX. Reasons:
- One presentation and one set of Back rules for one URL. D needs a background location in history state and two layouts.
- UX's layout puts inline history, instances and the editor in one column up to 42rem (UX §2.2). A 28rem side sheet is a poor fit for that.
- The zoom argument rules out C only. D did not split by width either.
- The cost of B is real: every entry page needs a saved view. PR734 already built the mechanism for Inventory (F5), so this extends it (§6 Q7).

### 2.2 URL, opening, Back

> **Rev 4: superseded** by §9.1 (URL), §9.3 (Back) and §9.4 (return store).

- Canonical URL: **`/items/{itemId}`**, with the history anchor **`/items/{itemId}#history`**. The key is the item id (§6 Q1).
- **Open from an entry (ProductLink):**
  1. The entry page's view is saved. The unmount save covers this, as in PR734 (F5).
  2. `navigate('/items/{itemId}' + anchor, { state: { from: entryUrl, entryKey } })` pushes one entry. This is UX §4.1.
- **Browser Back / Close when opened in the app:** `navigate(-1)` returns to the entry URL. The entry page remounts, loads its data, and restores its saved view.
- **Direct load, reload or shared link:** seed Inventory underneath (§6 Q6).
- **Reload of `/items/{id}`:** `history.state` survives a reload, so an in-app `from` stays. Saved views are in memory (F5), so positions are lost on reload. PR734 already accepts this: spec 23 (`P734:e2e/item-detail.spec.ts:546`).
- **Route-outs from the item page** (group settings, category chip): the item page saves its own scroll in the same store, keyed by item id (UX §4.3).

### 2.3 Overlay rules (R4.3, from PR734)

- Child overlays on the item page (target editor, add-to-group, change quantity, undo) push a history entry with the same URL and `state.overlay`, as in PR734 (F3).
- While a child is open, the page does not close on Esc (F6).
- Portaled children carry PR734's `inventory-child-overlay` rules: header clearance under 48em and 44 px targets (F6).
- Carry over the PR734 tests `item-detail.spec.ts:72` and `:350-383`. Add the change-quantity and undo modals (UX §4.5).

### 2.4 Legacy redirects

See §6 Q3. `/groups/:groupId/history` is unchanged.

**Behaviour change:** PR734 spec 29 (Back from History opened in the sheet reopens the sheet, `P734:e2e/item-detail.spec.ts:323`) no longer applies, because history is inline. The redirect test replaces it.

## 3. R1.3: shared product link and guard

### 3.1 Component API (RULING)

> **Rev 4:** `href` is the current host path plus its query plus `?item={itemId}` (and `#history` for `anchor`). `entryKey` is removed (§9.4).

```tsx
// frontend/src/components/item/ProductLink.tsx
export interface ProductLinkProps {
  /** Household item id. null = no link (plain text/photo), e.g. unknown scan product. */
  itemId: string | null;
  /** Accessible name when children are a photo only. */
  productName: string;
  /** 'history' links to /items/{itemId}#history (UX E2, E5). */
  anchor?: 'history';
  /** Which entry page this link sits on, saved for the return (UX §4.1). */
  entryKey: EntryPageKey;
  children: ReactNode;          // name, photo or row content
  className?: string;
  /** e.g. Inventory select mode: render children without a link. */
  disabled?: boolean;
}
```

- It renders `<a href="/items/{itemId}" data-product-link data-item-id={itemId}>`. With `itemId === null` or `disabled`, it renders a `<span>` with the same children.
- Use the router's `Link`, so Enter, open-in-new-tab and copy-link work (UX §1.5). A plain left click pushes `/items/{itemId}` with `state: { from, entryKey }` (2.2). It keeps PR734's long-press and touch-scroll guard, so a scroll that starts on a row does not open the page (`P734:e2e/item-detail.spec.ts:196`).
- Accessible name: "Details for {product}" (PR734 N1) when CJ's approval is confirmed for #835; otherwise the visible product name (UX §1.5).
- Stretched-row hit area only where the row has no competing control (UX §1.5).
- On Inventory rows it keeps `id="shelf-open-{itemId}"` for #734's focus return.
- It must not nest interactive elements: no button or link inside it, and it must not sit inside another link. Menu items such as "View details" call the same `openItemPage(itemId)` helper instead of wrapping.

### 3.2 Where it is used (UX §1.1 entries E1–E13)

| Surface | File:line (master unless marked) | Id available |
|---|---|---|
| Inventory rows | `P734:ItemRow.tsx:121-127` | item id |
| Inventory group members | `P734:GroupRow.tsx:137-150` | item id when listed (F14) |
| Scan queue cards | `frontend/src/components/queue/ScanEntryCard.tsx:842` | product id → item via map (F16); none if null |
| Household History rows | `frontend/src/components/history/LedgerPage.tsx:193-196` | product id only (F15) → needs `itemId` |
| Group history rows (E8) | `frontend/src/components/history/HistoryPage.tsx:202` | product id; `m.item_id` is in the query (`internal/history/journal.go:236`) → needs `itemId` on moves |
| Shopping list lines, including group lines' product sub-line | `frontend/src/components/shopping/ShoppingListPage.tsx:609,617` | item id (`entry.itemId`; group members `shared/types.ts:362-364`) |
| Shopping "Not on the list" rows | `ShoppingListPage.tsx:760-793` | `row.itemId` nullable (`:781`) |
| Group page members | `frontend/src/components/groups/GroupDetailPage.tsx:71` | product id only (F14) → needs `itemId` |
| Restock category page rows | `frontend/src/components/restock/CategoryPage.tsx:135-138` | item id |

**R1.2:** on a group line or a group member, `ProductLink` targets the **product's** item id. The group title keeps linking to the group page.

### 3.3 Guard test (RULING)

`frontend/src/components/item/productLink.guard.test.ts` (vitest, runs in `npm test`):
1. Parse each file in a **covered-surface manifest** with the TypeScript compiler API (F18). The manifest lists the files in 3.2, and new screens that show products are added to it.
2. Flag a JSX element that renders a product reference outside a `<ProductLink>` ancestor. Product references are:
   - member expressions `*.product.name`, identifiers `productName`, `*.productName`, and `member.name` / `row.name` in the listed member lists;
   - `<ProductPhoto>` / `<Avatar>` with a product `name`.
3. Allow an exemption comment on the element: `{/* product-link-exempt: <reason> */}`. Reasons include group names, the item page's own header, and menu labels. The test fails on an exemption without a reason.
4. Fail on a nested-interactive case: `ProductLink` inside `<a>`/`<Link>`, or containing a button or link.
5. Self-test: fixture files with a raw name, an exempted name and a nested link, asserting pass and fail.

**OPINION:** a vitest AST scan is preferred over an ESLint rule. It matches the repo's existing guard style (F18), can read a manifest and exemption reasons, and needs no custom ESLint plugin.

## 4. Per-product consumption history: existing or new?

**FACT:** `GET /api/items/{itemId}/history` (F9) already serves, for one household item:
- stock-ins and uses, newest first;
- when (`at`);
- source (F10);
- the pace (`pace`, F11).

**Gaps against R3.5:**
- **Paging:** a fixed cap of 40 (`trailLimit`, F9).
- **Who:** no person is recorded on moves (F10).

**RULING (rev 2):**
- No new endpoint, and no server paging in v1.
- "Show more" reveals the loaded moves client-side, 5 at a time (UX §2.3). This matches today's per-item History page, which is also capped at 40.
- No "who". Show the source, as today.
- If CJ later wants moves older than 40, add keyset paging to this same endpoint with the scan-history vocabulary `limit`/`before`/`nextBefore` (F12). That is not in this ticket split.

### 4.1 Additive fields (no behaviour change)

`GET /api/items/{itemId}/history` response `200` (`history.View`, `internal/history/detail.go:13-21`), plus one additive field:

```json
{
  "kind": "product",
  "id": "<itemId>",
  "productId": "<productId>",
  "name": "<display name>",
  "detail": "<net size text>",
  "onHand": 0,
  "pace": { "known": true, "daysBetweenUses": 0, "daysLeft": 0, "daysLeftKnown": true, "trend": "", "sparkline": [] },
  "moves": [
    { "id": "<moveId>", "direction": "in|out", "quantity": 1, "at": "<RFC3339>",
      "source": "scan|manual|backfill", "productId": "<productId>", "productName": "<name>",
      "itemId": "<itemId>" }
  ]
}
```

- `productId` on the view: lets a direct load fetch photo, category and barcodes from `GET /api/products/{productId}` (§6 Q5). The item row already joins `products` (`internal/history/journal.go:78-82`).
- `itemId` on `moves[]`: for group history rows (E8). The query already filters on `m.item_id` (`internal/history/journal.go:236`).
- The `PATCH`/`DELETE /api/moves/{id}` responses reuse `View` (`internal/history/correct.go:68,110`), so they gain the same additive field. Tests that name this are in §5: same-household `TestHistoryHandler/patch-move-returns-additive-view-fields` and `TestHistoryHandler/delete-move-returns-additive-view-fields` assert the additive fields on the 200 `View`. Tenant 404 + no-write is already locked by `TestHouseholdCannotReadOrChangeAnotherHouseholdsMoves` (`internal/history/scope_test.go`) and `TestJournalUndoCrossHousehold` (`internal/history/correct_test.go`). A missing or other-household *move* uses `"That move is no longer in the history."` (`internal/history/journal.go:275`), not the §4.2 product-history body.

### 4.2 Errors (existing shapes, F13)

| Case | Status | Body |
|---|---|---|
| Item unknown, deleted, or belongs to another household | 404 | `{"error":"That product was not found.","code":"not_found"}` |

The household comes from `requestScope` (`internal/server/scope_http.go:36-42`). The item is resolved inside that scope before any move is read (F9).

### 4.3 Additive id fields for entry pages

- `GET /api/groups/{id}`: `members[].itemId: string | null`. The value is already loaded (F14).
- `GET /api/history`: `moves[].itemId: string` (`m.item_id` is already joined, F15).
- `GET /api/items/{itemId}/history` and `GET /api/groups/{groupId}/history`: `moves[].itemId`, plus `productId` on the view (4.1).

All are additive. They go in the docs-only contract PR (ticket 1).

## 5. Task split (few, larger tickets; contract first)

> **Rev 4:** ticket changes are in §9.6. Ticket 2 is unchanged.

**Ticket 1: Contract, docs-only PR `docs/specs/835-unified-item-page.md`.**
- Contents:
  - §2: route, Back, return store, redirects, seeding;
  - §3: `ProductLink` API and guard;
  - §4.1–4.3: additive API fields;
  - §6: answers to UX.
- Manager merges on green CI.

**Ticket 2: Backend, additive id fields only.**
- Add `itemId` to group members, to ledger moves, and to item and group history moves.
- Add `productId` and `shelved` (boolean, true for a wiped item) to the history view.
- No paging and no new endpoint.

Acceptance criteria:
- Existing fields and status codes are unchanged. The new fields are additive.
- Group members include `itemId`, also for shelved members (F14). `null` only when the household has no item row for that product (F20).
- Ledger moves and history moves include `itemId`. The history view includes `productId` and `shelved`.
- Another household's item on `GET /api/items/{itemId}/history` returns 404 `not_found`, never 403, with the exact §4.2 body and no leaked fields. This is existing behaviour (F9), pinned by `TestHistoryHandler/other-household-item-is-not-found`.

Tests:
- Go contract tests for the new fields on each GET response, including a shelved group member and `shelved: true`/`false` on the history view.
- `TestHistoryHandler/other-household-item-is-not-found` (`internal/server/handler_history_test.go`): household A has a real item X with moves; the caller is a legitimate member of household B. `GET /api/items/{X}/history` as B. Assert status 404, `code` is `not_found` (never 403), body exactly `{"error":"That product was not found.","code":"not_found"}` (server string verified at `internal/history/journal.go:84`, already pinned in §4.2), and no household-A fields in the body (`name`, `productId`, `onHand`, `moves`). A missing id is not a sufficient fixture.
- `TestGroupMembersItemIdScopedToHousehold`: same catalog product P in two households; A has item id IA; B has group G containing P, with B's item IB, plus a second case where B has no item row. `GET /api/groups/{G}` as a B member. Assert `members[].itemId` is IB, or `null` when B has no row, and never IA.
- Same-household `PATCH` and `DELETE /api/moves/{id}`: `TestHistoryHandler/patch-move-returns-additive-view-fields` and `TestHistoryHandler/delete-move-returns-additive-view-fields` assert the 200 body is a `View` and includes additive `productId`, `shelved`, and `moves[].itemId`. Ticket 2 does not change those handlers; they reuse `View` (`internal/history/correct.go:68,110`).
- Tenant 404 + no-write for `PATCH`/`DELETE` of another household's move is already locked at the journal layer (a missing move uses `"That move is no longer in the history."`, `internal/history/journal.go:275`, not the §4.2 product-history body):
  - `TestHouseholdCannotReadOrChangeAnotherHouseholdsMoves` (`internal/history/scope_test.go`): `SetQuantity` and `Undo` of the other household's move return `*NotFoundError`, and the move quantities are unchanged.
  - `TestJournalUndoCrossHousehold` (`internal/history/correct_test.go`): `Undo` of the other household's move returns `*NotFoundError`.
- **Mutation-style check (tenant scoping is risky):** drop `i.household_id = ?` from the item lookup in `productView` (`internal/history/journal.go:82`); `TestHistoryHandler/other-household-item-is-not-found` and `TestHouseholdCannotReadOrChangeAnotherHouseholdsMoves` must fail. Drop the household filter from the new `itemId` subquery for group members; `TestGroupMembersItemIdScopedToHousehold` must fail. Command: `go test ./internal/history ./internal/group ./internal/server -run 'TestHistoryHandler/other-household-item-is-not-found|TestHistoryHandler/patch-move-returns-additive-view-fields|TestHistoryHandler/delete-move-returns-additive-view-fields|TestGroupMembersItemIdScopedToHousehold|TestHouseholdCannotReadOrChangeAnotherHouseholdsMoves|TestJournalUndoCrossHousehold'`.

**Ticket 3: Frontend web** (after PR734 merges and ticket 1 is accepted).
- `/items/:itemId` route rendering PR734's sheet content as a page.
- `ProductLink` on E1–E13.
- Legacy redirects and deep-link seeding.
- Per-entry-page return store.
- Inline history with client-side "Show more".
- `#history` anchor.
- Overlay stack.
- Guard test.

Acceptance criteria:
- R4.1: a direct load and a reload of `/items/{id}` render the page. Back from a direct load lands on the seeded `/inventory`.
- R4.2: for each of E1–E13, open the item and go Back. These are kept: scroll (the shell main, or the scan queue's own scroller), search, filter, tab and expansion. The reference is focused and highlighted.
- `/inventory?item=` (with `filter`) and `/inventory/{id}/history` redirect to the item page, as in §6 Q3. No duplicate history entries.
- `#history` puts the History heading below the sticky page header and focuses it.
- "Show more" reveals 5 more of the loaded moves (at most 40). The button goes away at the end.
- A 404 from the item history read shows N2.
- Esc and Back close only the top overlay (F6).
- 320–390 px and 200% zoom. Axe passes in light and dark at 1280, 390 and 320.

Tests (Playwright unless noted):
- One open-and-Back test per entry E1–E13, including E6 with its own scroller and tab.
- Direct load and reload of `/items/{id}`, with and without `#history`.
- Redirect tests for both legacy URLs. The initial seed increases `history.length` by one; reload adds no entry. Back moves to bare Inventory with `filter` kept and does not reduce `history.length`.
- Show more: 5 → 10 → … → end.
- Overlay tests carried over from PR734.
- Vitest guard and its fixtures (§6 Q9).
- Axe matrix.

## 6. Answers to UX §7.2

**Route vs sheet: B, a real route `/items/{itemId}` at every width.** This agrees with UX §7.1 (§2.1).


> **Rev 4: superseded** by option C.

1. **Item id or product id in the URL? Item id.**
   - Both legacy URLs use the item id (F3, F7), so redirects need no lookup.
   - The item-keyed reads are history and instances (`internal/server/server.go:509,527`).
   - A product id cannot be the key for household data without a lookup. The catalog product is shared, and only user-typed products are household-owned (`internal/product/override.go:232-235`).
   - Product-id-only references get `itemId` from the additive fields in §4.3:
     - E7 household ledger;
     - E8 group history moves;
     - E12 group page members.
   - Pages that already load inventory can map product to item themselves:
     - E6 scan queue (F16);
     - E12, partly. Its inventory list hides shelved items, so it still needs the server field (F14).

2. **Products with no item row: keep them untappable (#700 R15). This agrees with UX D4 (a).**
   - The server creates an item row when a product joins a group (F20). So a group member without an item row is rare: the row was deleted later.
   - Once `members[].itemId` is exposed, a shelved member becomes tappable, because its item row exists (F14). Its page loads through the history read, which returns 200 for shelved items (F9).
   - A product-keyed page would need a product → item resolution on every load and a second not-found path. It is not cheap.
   - Unlinked scans (`productId === null`, F16) stay plain text.

3. **Redirects with replace: no route clash, but a plain replace loses the seeded Inventory.**


   > **Rev 4:** retargeted. `/inventory?item=` is the Inventory address. `/inventory/{id}/history` and `/items/{id}` seed `/inventory?item={id}` (§9.3).
   - `/inventory/:itemId/history` (`frontend/src/App.tsx:81`) and `/inventory/categories/:id` (`:80`) are distinct patterns. `/items/:itemId` is a new top-level path.
   - `/inventory?item=` is a query on the existing `/inventory` route (`:79`).
   - Clash in history handling: if `/inventory?item=X&filter=low` is replaced directly by `/items/X`, Back leaves the app when that was the first entry. PR734 avoids this by replacing with the bare Inventory URL and then pushing the item (F4).
   - **RULING:** both legacy URLs use that two-step seeding:
     1. Replace the current entry with `/inventory` (keeping `filter` and other Inventory params, dropping `item`).
     2. Push `/items/{X}`, plus `#history` for the history route, with `state: { seeded: true }`.
   - The legacy URL is gone from history, which is what "replace" means here. Back lands on Inventory.
   - Test: no duplicate entries (§5 ticket 3).

4. **History: client-side "Show more" over the 40 is enough for v1.**
   - The existing endpoint serves stock-ins and uses, newest first, with time and source, plus the pace (F9, F10, F11).
   - The cap of 40 is the same limit as today's per-item History page.
   - No person is recorded (F10). UX does not need "who".
   - No new endpoint and no actor. Server paging is a later additive option on the same endpoint (§4).

5. **Single-item load on direct load: neither the whole list nor the product endpoint alone.**
   - The whole Inventory list hides shelved items (F8, F21), so a wiped item would wrongly show N2.
   - `GET /api/products/{id}` is keyed by product id, and the URL has an item id (F22).
   - **RULING:** compose existing item-keyed reads:
     - `GET /api/items/{itemId}/history`: existence check, name, net-size detail, on hand, pace and moves.
     - `GET /api/inventory/{itemId}/instances`: instances and next expiry (`P734:ItemDetailSheet.tsx:37-47`).
     - `GET /api/restock`: target card and categories for unshelved items.
     - `GET /api/groups`: the group note and the group goal for grouped products (UX §2.1 blocks 3–4). Group membership is not hidden by shelving (`internal/group/groups.go:1436-1438` finds the item row regardless of `shelved`).
   - Add one additive **`productId`** to the history view (§4.1). Then `GET /api/products/{productId}` supplies photo, category and barcodes, as PR734's sheet does (`P734:ItemDetailSheet.tsx:30-33`).
   - No new endpoint.
   - Shelved items: the restock snapshot hides them (F21), so block 4 has no target row for a wiped item. UX should state that case; see open point below.

6. **Deep-link seeding: yes, seed Inventory underneath,** as PR734 does (F4). This agrees with UX §4.4.


   > **Rev 4:** generalized to seed the host named in the URL (§9.1).
   - Only when the item entry has no in-app `from` and was not already seeded (`state.seeded`). This keeps a reload from stacking Inventory entries.
   - Close on a seeded page is `navigate(-1)`, so Close and Back agree.
   - Close on an in-app page is also `navigate(-1)`.

7. **Return store: yes, generalize PR734's store to one saved view per entry page.**


   > **Rev 4:** reduced. Not used for in-app pane Back; kept for host unmounts (§9.4).
   - Keep its rules: in memory, above `<Routes>`, ids, text and numbers only, cleared on user or household change, 30 min TTL (F5).
   - Change the single slot (`P734:listViewState.ts:80`) to a map keyed by entry page: `inventory`, `scan-queue`, `ledger`, `group-history:{groupId}`, `shopping`, `group:{groupId}`, `category:{categoryId}`, and `item:{itemId}` for UX §4.3.
   - Each page saves on unmount and restores after its own data loads. A restore is cancelled if the person scrolls first (UX §4.2).
   - Store the scroll of the page's **own** scroller. The scan queue scrolls `.scan-page-queue`, not the shell main (F2).
   - Saved fields per page are UX §4.2:
     - scan queue tab (F23);
     - ledger direction and search (F23);
     - shopping "Not on the list" expansion (F23).
   - Return focus goes to the `ProductLink` used, found by `data-item-id`. If it is gone, use the neighbour rule (UX §4.1).
   - Reload loses the store, as in PR734 spec 23.

8. **`#history` anchor: scroll the main region, offset by the sticky page header only.**


   > **Rev 4:** the scroller is the pane or right column, offset by the pane's sticky header (§9.3).
   - The app header is fixed and outside the main scroller (F19), so it needs no offset.
   - UX's item page header is sticky inside the main scroller (F19).
   - The browser's native fragment scroll acts on load, before the history block has rendered. So do it in an effect, once the history block has loaded:
     - `top = headingTop − scrollerTop + scroller.scrollTop − stickyHeaderHeight`;
     - set that on `.app-shell > .mantine-AppShell-main`.
     - Skip it if the person scrolled first (UX §4.4).
   - Put `scroll-margin-top: <sticky header height>` on `#history` and on focusable controls, for WCAG 2.4.11 (UX §2.2).
   - Then move focus to the History heading (`tabindex=-1`).

9. **Shared link and guard: `<ProductLink>` (§3.1) plus a vitest AST guard (§3.3).**
   - The covered manifest lists UX's E1–E13.
   - The allow-list for X1–X5 is an explicit table in the guard test: file, plus a JSX marker (`webHook`, class or component) for each non-entry:
     - X1 `InboxPage.tsx:35` (`suggestion-name`);
     - X2 `ScanEntryCard.tsx:852,1118`;
     - X3 `FindItemSheet.tsx:332`;
     - X4 `TripBuyPicker.tsx` (`trip-buy-picker__name`);
     - X5 `StopDialog.tsx:31,43` and `ProvisionResultPanel.tsx:461,482`.
   - I checked these line references against master and they match.
   - The test fails in three cases:
     - a covered reference is rendered outside `ProductLink`;
     - an allow-listed marker disappears, which means the list is stale;
     - a `product-link-exempt` comment has no reason.
   - If CJ picks D5 (b), move X1 from the allow-list to the covered manifest.

10. **Deleted vs other household: both are 404 with the same body,** `{"error":"That product was not found.","code":"not_found"}` (F9, F13). One N2 covers unknown, deleted and other-household ids, and reveals nothing.
    - **Caveat:** a **wiped** item is not deleted. The row stays with `shelved = 1`, and the history read returns 200 (F21). PR734's sheet shows N2 for it only because the sheet looks the item up in the Inventory list (F8).
    - **RULING:** the item page decides N2 only from the history read's 404. A wiped item opens and shows its (usually empty) history.
    - UX agreed (spec §15, sha 87461047): a wiped item opens, with no N2. Rev 3 adds an additive `shelved` boolean to the history view only so the page can omit block 4 for a wiped item before `/api/restock` loads, with no layout shift. Empty history plus no instances cannot tell a wiped item from an unshelved item that was never stocked.

## 7. Open points for UX (via PM)

1. **Wiped items:** resolved. The page opens with no N2 (UX §15, PM accepted).
2. **Block 4 for a wiped item:** resolved. Omit block 4 entirely, decided from the history view's `shelved` flag before drawing the skeleton (UX §15). Frontend adds a test at 390 px width.
3. Close label on a seeded direct load: UX §4.1 already says Close goes to Inventory. No new string is needed unless UX wants one.
4. **Rev 4, seeded marker (info, no UX change needed):** UX §4.4 says "A reload does not stack another host entry (the `seeded` flag)." Rev 4 keeps this, and adds a second marker in `history.state` because E6's `scanAlert` cleanup wipes router state (F25, §9.1). No UX change is needed.
5. **Rev 4.1, collapsed groups on reload: resolved.** On reload or direct load, if `?item=` names a member of a collapsed Inventory group, PaneHost expands only that group (other groups stay collapsed), scrolls its row into the peek, and builds the frozen sequence from the visible order after that expansion (UX A1.1, spec sha 09b6f109). If the item is not in the host list at all, the no-stepper edge applies. Confirmed: choosing another row while the pane is open replaces `?item=` on phone and desktop.
6. **Rev 4, rows in the phone peek:** rev 4 rules that choosing another row while the pane is open replaces `?item=` on phone too, as UX states for desktop (§2.4). UX to confirm.

## 8. Untrusted input

None. The #835 body, scope comment 7415898989 and PR #734 are all by Rhionin (via the Cursor app). The UX spec is a teammate agent's file, and its code claims were checked against master and PR734.

## 9. Rev 4: option C technical design (delta)

Code read for rev 4: master `00b04523` (#836, 2026-12-04 10:07 AM MST). The only change since `4eaab7a0` is #836 (compiler, CI and lockfile trial). **PR #734 is still open and not merged** (GitHub: `state: open`, `merged: false`; head `d7a86316`). #734 is cited as `P734:`.

New facts for rev 4:

| # | Fact | Where |
|---|---|---|
| F24 | Host query params today: Inventory `filter`, `review`, `suggestion`, `rescan`; scan queue `scanAlert`; shopping `connected`, `kroger`. None of the hosts other than PR734's Inventory reads `item`. | `frontend/src/components/inventory/InventoryPage.tsx:77-79,217`; `frontend/src/components/queue/ScanQueuePage.tsx:471`; `frontend/src/components/shopping/ShoppingListPage.tsx:134,143` |
| F25 | The scan queue's `scanAlert` cleanup calls `window.history.replaceState(null, '', …)`. That clears the entry's `history.state`, including React Router's `usr`. | `frontend/src/components/queue/ScanQueuePage.tsx:471-476` |
| F26 | Shopping's `connected` cleanup uses the router `setSearchParams(next, { replace: true })` and deletes only `connected`. | `frontend/src/components/shopping/ShoppingListPage.tsx:134-141` |
| F27 | The Suggestions drawer (`?review=1`) is hidden while `?item=` is set, and PR734's `openItem` deletes `review` and `suggestion`. | `P734:InventoryPage.tsx:71-72,311-320` |
| F28 | PR734's `closeSheet` uses `navigate(-1)` only when `state.overlay` or `state.fromList` is set. Its deep-link seed pushes the item URL with `fromList: false`, so after a deep link Close removes `item` with replace, while Back pops. The resulting URL is the same bare Inventory. | `P734:InventoryPage.tsx:329-341,410-415` |
| F29 | Host view state that is only in component state, so it resets on reload: scan queue tab (`stock_in` default), ledger direction and search, group history filter (`recent` default), shopping "Not on the list" expansion, Inventory search and expanded group. Only Inventory `filter` is in the URL. | `ScanQueuePage.tsx:78`; `LedgerPage.tsx:57-58`; `HistoryPage.tsx:86`; `ShoppingListPage.tsx:122`; `InventoryPage.tsx:87,89,77` |
| F30 | Render order per host. Inventory: `rows` from `buildShelf` + `filterShelf`, sorted by name; expanded group members are `row.members`. Scan queue: QR cards, processing cards, then batches of `ScanEntryCard` (batches keep `sessionEntries` order). Ledger: `groupMovesByDay(moves)`, which keeps the server's newest-first order. Group history: `shown`, after the direction filter. Shopping: `entries`, then `zeroForTripOffList` inside "Not on the list". Group page: `memberOrder` (stocked first, then name). Category page: the restock snapshot's items in that category. | `InventoryPage.tsx:231-246,443`; `shelf.ts:118`; `GroupRow.tsx:133`; `ScanQueuePage.tsx:138-141,758-795`; `LedgerPage.tsx:136,187`; `format.ts:85-96`; `HistoryPage.tsx:110-111`; `ShoppingListPage.tsx:596,771`; `groups/copy.ts:279-284`; `GroupDetailPage.tsx:268`; `CategoryPage.tsx:49,134` |
| F31 | Ledger rows are built from `stock_moves m JOIN items i ON i.id = m.item_id AND i.household_id = m.household_id`, so `m.item_id` is already in the query. | `internal/history/ledger.go:129-137` |

### 9.1 (a) URL, deep link and reload per host

**Address (UX §10 (1) adopted).** `<host path>?<host query>&item={itemId}`, plus `#history` for a history landing, the same at every width. Hosts: `/inventory`, `/` (scan queue), `/history`, `/groups/{groupId}/history`, `/shopping`, `/groups/{id}`, `/inventory/categories/{id}`. The URL key is the item id (rev 3 §6 Q1 stands).

**Mechanism: one shared pane host, not a route (RULING).** A `PaneHost` wrapper (a layout route element or a provider around the host routes, plus one hook `usePaneHost()`) is mounted on the 7 host routes. It owns:
- reading `item` and `#history`;
- the in-app push and the step replace;
- the two-step seed;
- Close, Esc and child overlays;
- the frozen Prev/Next sequence (9.2);
- `#history` scroll inside the pane.

The pane content is PR734's sheet content (`P734:ItemDetailSheet.tsx`), rendered in UX's pane or right column instead of a `Drawer`. Each host page only registers its ordered id list (9.2) and wraps its references in `ProductLink`. No host gets its own copy of the history logic.

**Push and replace (RULING).**

| Action | History op | URL | State |
|---|---|---|---|
| Open from a `ProductLink` on the host, pane closed | push | same path, same host query, add `item` (and `#history` if asked) | `{ fromList: true }` |
| Prev/Next (phone) | replace | same path, `item` changed, `#history` dropped | unchanged |
| Choose another row while the pane or split is open (all widths, incl. the phone peek) | replace | same | unchanged |
| Direct load or reload of `<host>?item=X` | replace bare host, then push host + `item` | see seeding below | pushed entry `{ seeded: true }` |
| Child overlay | push | same URL | adds `overlay` |

Changing the item while open always replaces, so there is one pushed "item" entry at a time and one Back closes it (UX §4.1).

**Seeding (two-step, as PR734, generalized to every host).** On mount or location change, if `item` is present and `state.fromList` is not `true` and the entry is not seeded:
1. `navigate({ pathname: host, search: hostQueryWithout('item') }, { replace: true, state: null })`. Keep every host query param (`filter` etc.). Drop `item` and the hash.
2. In a microtask, push `{ pathname: host, search: with item, hash }` with `state: { seeded: true }`.

This is PR734's code with the host path made variable (`P734:InventoryPage.tsx:390-416`).

**Seeded marker (RULING, new in rev 4).** Keep `state.seeded`, and also set a marker in the pushed entry's own `history.state` that survives F25: after the push in step 2, call `window.history.replaceState({ ...window.history.state, stockbotPaneSeeded: true }, '')`. Reason: on E6, the `scanAlert` cleanup wipes `history.state` (F25). If `/?scanAlert=stock_in&item=X` is loaded, a state-only `seeded` is lost, and a later re-run of the seed effect would stack a second host entry. The effect treats the entry as seeded if either marker is set. The E6 cleanup is also changed to preserve state: `window.history.replaceState(window.history.state, …)`. Shopping's cleanup already keeps state (F26). This is a small ticket 3 change with a test.

**Reload.** `history.state` survives a reload, so a seeded entry stays seeded and an in-app `fromList` stays. Saved in-memory views are lost on reload (PR734 spec 23, `P734:e2e/item-detail.spec.ts:546`).

**Interaction with host query params (F24, F27).**
- `item` does not clash with any host param. All seed, open and step operations copy the current host query and only add, change or remove `item`.
- Inventory `filter` changes use `setParams(…, { replace: true })` on a copy of the params (`InventoryPage.tsx:249-253`). They keep `item`, so the pane stays open while the list filter changes. The stepper is frozen, so it does not reshuffle (UX §10 (2)).
- Suggestions (`?review=1`): keep PR734's rule. `openItem` deletes `review` and `suggestion`, and the drawer is hidden while `item` is set (F27). A direct load of `/inventory?review=1&item=X` shows the pane, not the drawer.
- Scan queue `scanAlert`: see the marker above.

**Single-item load is independent of the host list (RULING, as UX §11 item 8).** The pane decides existence and loads content from the composite item-keyed reads in rev 3 §6 Q5 (history, instances, restock, groups, product). The host list is used only for the peek or split and for the Prev/Next sequence. So:
- **Wiped item hidden from Inventory (E1–E5):** the pane opens (history read 200, F21). The item is not in the Inventory sequence, so the stepper is hidden (UX §2.4).
- **Filter or search excludes the item:** same. The pane opens, and the stepper is hidden.
- **Unknown, deleted or other-household item:** history read 404, so N2 inside the pane. The host list stays behind it (rev 3 §6 Q10).

**Frozen sequence after reload or direct load (RULING).** There is no earlier "open" moment, so the sequence is frozen on the first render after the host list's data has loaded, from the host's then-visible order under the state the reload restored. That state is the defaults plus URL params (F29):
- E6 is on the Stock in tab;
- E7 and E8 have no search and direction "all"/"recent";
- on E1–E5, search is empty and groups are collapsed. Group members are not in the sequence unless their group is expanded (UX §10 (2)). Exception (UX A1.1): on reload or direct load, if `?item=` names a member of a collapsed Inventory group, PaneHost expands only that group (other groups stay collapsed), scrolls its row into the peek, and builds the frozen sequence from the visible order after that expansion (UX A1.1, spec sha 09b6f109). If the item is not in the host list at all, the no-stepper edge applies;
- E9–E11 have "Not on the list" collapsed.
If X is not in that rebuilt sequence, the stepper is hidden. The sequence is never stored in the URL or in `history.state`.

### 9.2 (b) Prev/Next sequence: where each host's ordered id list comes from

**Contract (RULING).** Each host calls `usePaneSequence(getOrder, deps)`, where `getOrder(): SequenceEntry[]` returns its visible rows in render order. `SequenceEntry = { itemId: string | null; name: string }`. `PaneHost` snapshots it once, applies the rules below, and freezes the result in a ref for as long as `item` stays in the URL. The snapshot is taken:
- when `item` goes from absent to present (in-app open);
- on a seeded or reloaded load, when the host data has finished loading.
It is discarded when `item` leaves the URL. Later data or filter changes do not change it. A frozen id that disappears from the host's data is skipped when stepping (UX §10 (2)); if the open item itself is gone from the host data and was not in the frozen list, the stepper is hidden.

**Normalization (all hosts):**
1. Drop entries with `itemId === null` (no item row, unlinked scan, group-name lines, off-list group rows). They are not tappable anyway (D4).
2. **Dedup:** keep the first occurrence of each `itemId` in render order and drop later ones.
3. The counter is `{index + 1} of {length}` (S2). Previous and Next are the neighbours' names, disabled at the ends, with no wrap.

| Host | Ordered list (render order, F30) | Item id source | Dedup needed |
|---|---|---|---|
| E1–E5 Inventory | `rows` (`InventoryPage.tsx:231-246`). For each group row with `expandedGroupId === row.id`, insert `row.members` in order. Group headers are not steps. | Item rows: `row.item.id`. Members: `member.itemId`, which the client derives from the Inventory list (`shelf.ts:187-189`). Shelved members are not shown in Inventory. | No. A grouped product is only under its group. |
| E6 Scan queue | `sessionEntries` in batch order (`ScanQueuePage.tsx:140-141,775-795`), current tab only. QR and processing cards say "Looking up product" and have no product, so they are not steps. | `itemIdByProductId` from the loaded inventory (`ScanQueuePage.tsx:368-371`). | Yes. The same product can be scanned more than once in a session. |
| E7 Household History | `groups = groupMovesByDay(moves)` flattened (`LedgerPage.tsx:136,187`), after the direction and search filters. The group name under a move (`ledger-group`, `LedgerPage.tsx:198`) is a sub-line of that product move, not its own row, so the move stays a step by its `itemId`. | **Additive `moves[].itemId`** (rev 3 §4.3). The page does not load inventory (F23), and the query already joins `m.item_id` (F31). | Yes. History lists many moves per item (UX §10 (2)). |
| E8 Group history | `shown` (`HistoryPage.tsx:110-111`), after the direction filter. | **Additive `moves[].itemId`**. | Yes, as E7. |
| E9–E11 Shopping | `entries` (`ShoppingListPage.tsx:596`), then `zeroForTripOffList` (`:771`) only if `notOnListOpen`. Skip off-list rows with `groupId` and no `itemId`. | `entry.itemId`; off-list `row.itemId` (optional, `shared/types.ts:452-457`). | Only across the two sections. First occurrence wins. |
| E12 Group page | `members` after `memberOrder` (`GroupDetailPage.tsx:268`; `groups/copy.ts:279-284`). | **Additive `members[].itemId`**. The page's inventory hides shelved members (F14). | No. |
| E13 Category page | `items` (`CategoryPage.tsx:49,134`), restock-snapshot order. | `item.itemId`. | No. |

**Does rev 3's additive `itemId` cover Prev/Next? Yes.** E7, E8 and E12 need `moves[].itemId` and `members[].itemId` both to make the reference a link and to put it in the sequence. No new field is needed (9.5). E6's map is enough for links and for the sequence, because the scan queue shows only unshelved inventory items.

**Desktop** has no Prev/Next (UX §2.4). Choosing another row replaces `?item=`. The frozen sequence is not computed on desktop.

### 9.3 (c) Back, Esc, Close, and redirects

**Close, Back and Esc (RULING).**
- **Close × and Esc (no child open):** `navigate(-1)` whenever the current entry is an item entry pushed by the app (`state.fromList`) or seeded (`state.seeded` or the URL-state marker). This makes Close and Back identical in both cases (UX §4.1), and fixes PR734's asymmetry after a deep link (F28).
- **Fallback:** if neither marker is set, which should not happen after seeding, remove `item` with replace, as PR734 does.
- **Child overlay open:** Back, Esc and the overlay's own close pop only the overlay entry (`state.overlay`, PR734 F3, F6). The pane keeps its snap and scroll.
- **Forward** after Back restores the item entry, including its `item`, `#history` and markers. The pane reopens on that item.
- **Focus return:** the `ProductLink` of the last viewed item (`data-item-id`), highlighted for 1.5 s. If it is not rendered (wiped, filtered out, or a collapsed group), use the neighbour rule (UX §2.4, §4.1). If the last viewed row is out of view, scroll it into view inside the host's own scroller.
- **Route-outs from inside the pane** (group settings, category chip) and **header tabs:** these are normal pushes to other routes. They unmount the host, so the host's return store applies (9.4). The header Inventory tab goes to bare `/inventory` (`App.tsx:65`), which drops `item` and so closes the pane. That matches UX §4.3 ("leave the host ... close the pane by leaving").

**Redirects (two-step seed; no clash).**

| Incoming URL | Host seeded bare | Pushed item URL |
|---|---|---|
| `/inventory/{id}/history` | `/inventory` (keep `filter`) | `/inventory?item={id}#history` |
| `/items/{id}` (compatibility only) | `/inventory` | `/inventory?item={id}` (+ `#history` if present) |
| `/items/{id}#history` | `/inventory` | `/inventory?item={id}#history` |
| `/inventory?item={id}` | `/inventory` (keep `filter`) | same URL, seeded |

- Implement `/inventory/:itemId/history` (`App.tsx:81`) and a new compatibility route `/items/:itemId` as one small redirect component that performs the two steps. The SPA fallback serves `index.html` for `/items/{id}` (F17).
- The router is declarative (`BrowserRouter`, F1), so the seed is done in an effect, as in PR734, not in a loader.
- Both steps run inside the app. There is no document navigation and no extra history entry for the legacy URL, because step 1 replaces it.
- `/groups/:groupId/history` stays a host (E8) and is not redirected.

**`#history`.** After the history block has loaded, scroll the **pane's or right column's** scroller (not the shell main) by `headingTop − scrollerTop + scroller.scrollTop − stickyPaneHeaderHeight`. Put `scroll-margin-top` on `#history`. Skip if the person scrolled first. Then focus the History heading. On a phone, use the expanded snap (UX §2.3, §15). A Prev/Next step drops `#history` and opens the new item at the top, default snap (UX §4.1).

### 9.4 (d) Return store and saved views

**RULING: reduce, do not remove.**
- **Removed:** rev 3's use of the per-entry return store for in-app pane Back. The host stays mounted, so open, step, Close and Back keep scroll, search, filter, tab and expansion for free (UX §4.2).
- **Kept:** one in-memory saved view per host, for when the host itself unmounts (UX §4.2, §11 item 3). The cases are route-outs from the pane, header tabs, and the legacy `/inventory/{id}/history` redirect, which starts on another route and then mounts Inventory.
  - Build it on PR734's `ListViewProvider` (`P734:App.tsx:76`, `listViewState.ts`), changing the single slot to a map keyed by host: `inventory`, `scan-queue`, `ledger`, `group-history:{id}`, `shopping`, `group:{id}`, `category:{id}`.
  - Same rules: above `<Routes>`, ids, text and numbers only, cleared on user or household change, 30 min TTL, saved on unmount, restored after the host's data loads, cancelled if the person scrolls first.
  - Saved fields are UX §4.2's table. Store each host's own scroller position (the scan queue's `.scan-page-queue`, F2).
- **Added (UX §4.3):** the pane's own scroll, keyed by `item:{itemId}`, in the same store, so Back from a route-out reopens the pane at its scroll position.
- Reload loses the store, as before.
- **Removed from `ProductLink`:** `entryKey` (rev 3 §3.1). The host is the current `location.pathname`, and the store key is derived from it. Navigation state carries only `{ fromList: true }` (and `overlay` for children).

### 9.5 (e) Backend fields

**No change from rev 3. No new or removed fields.**

| Field | Keep? | Why |
|---|---|---|
| `shelved` on `GET /api/items/{itemId}/history` | **Keep** | Block 4 must be omitted for a wiped item before the restock read returns, with no skeleton (UX §15 (b), rev 3 §6 Q10). Empty history plus no instances cannot tell wiped from never-stocked. It never drives N2. |
| `productId` on the history view | **Keep** | The pane loads product facts (photo, category, barcodes) from `GET /api/products/{productId}`, and the URL carries the item id (rev 3 §6 Q5). |
| `itemId` on ledger moves (`GET /api/history`) | **Keep** | E7 links, and E7's Prev/Next sequence. The ledger does not load inventory (F23). |
| `itemId` on item and group history moves | **Keep** | E8 links and E8's sequence. |
| `itemId` on group members (`GET /api/groups/{id}`) | **Keep** | E12 links and E12's sequence, including shelved members (F14). |

There is no backend field for Prev/Next. The sequence is built on the client from lists the hosts already load. There is no new endpoint and no paging.

### 9.6 (f) Ticket split, ACs and tests (delta)

Still **3 tickets**.

**Ticket 1: contract, docs-only PR `docs/specs/835-unified-item-page.md`.** Replace rev 3's §2 content with rev 4 §9.1–§9.4. §3 (ProductLink and guard) is updated for the host-relative `href`. §4.1–§4.3 (additive fields) are unchanged.

**Ticket 2: Backend, additive fields.** Unchanged from rev 3: `itemId` on group members, ledger moves and history moves; `productId` and `shelved` on the history view. ACs and tests are the tightened §5 list (named tenant fixtures, leak assertions, named PATCH/DELETE additive-field tests, and the exact `-run` names).

**Ticket 3: Frontend web** (after PR734 merges and ticket 1 is accepted). Changes from rev 3:
- Remove: the `/items/:itemId` page route.
- Add: the shared `PaneHost` on the 7 host routes (9.1); the Prev/Next stepper and the frozen sequence via `usePaneSequence` on all 7 hosts (9.2); the compatibility redirect for `/items/:itemId`.
- Change: the reduced per-host return store and the pane-scroll key (9.4); the E6 `scanAlert` cleanup keeps state (9.1); `#history` scrolls the pane scroller (9.3).
- Keep: `ProductLink` on E1–E13 and the guard; inline history with Show more; child overlays; wiped and N2 rules.

Acceptance criteria (delta):
- The address is `<host>?item={itemId}` on every host in UX §10 (1), at every width. `/items/{id}` and `/inventory/{id}/history` land on `/inventory?item={id}` (with `#history` for the history route) with no extra history entry. Back from there lands on bare `/inventory` with `filter` kept.
- A direct load or reload of any `<host>?item=X` seeds once. A reload does not stack host entries, including `/?scanAlert=…&item=X`.
- Open pushes one entry. Prev/Next and choosing another row replace. One Back, Close or Esc closes the pane and keeps the host's place. Focus returns to the last viewed `ProductLink`.
- Prev/Next follows the host's visible order at open, frozen, deduped by first occurrence, with no stepper for rows that have no item id. The ends are disabled with no wrap. The stepper is hidden when the open item is not in the sequence (wiped on Inventory, filtered out). A direct load or reload of a collapsed-group member auto-expands only its group first (UX A1.1); the A1.1 test in the list below uses a two-group fixture and covers both direct load and reload. No Prev/Next on desktop.
- The pane content comes from the composite item-keyed reads. A wiped item opens. A 404 shows N2. Block 4 is omitted for wiped items, from `shelved`.
- Host query params (`filter`, `review`, `scanAlert`, `connected`, `kroger`) are kept by open, step and seed, except PR734's rule that opening the pane deletes `review` and `suggestion`.

Tests (Playwright unless noted):
- Per host (7): open from a row, step Next and Previous to the ends, then one Back. Assert the host URL, that the pane is closed, and that scroll, filter or tab are kept.
- Dedup: an E7 ledger with repeated items gives a sequence of unique items, and a repeated scan in E6 likewise.
- Wiped item via direct `/inventory?item=X`: the pane opens, the stepper is hidden, no N2, and no block 4 at 390.
- **A1.1 collapsed-group reload and direct load.** Fixture: Inventory with at least two collapsed groups (G1 members A then B; G2 member C) plus an ungrouped row U, all visible under default (empty) search. Direct load **and** reload of `/inventory?item=A` at phone width. Assert: only G1 is expanded, G2 stays collapsed, A is visible in the peek, the stepper is shown, and Prev/Next walks the post-expansion visible order (U and G1's members in render order; C is not a step). Mutants that expand every group, build the sequence before expansion, or auto-expand only on reload (not direct load) must fail.
- **Seed, reload, and redirects (`history.length`).** PaneHost is shared. Required fixtures: direct load of `/shopping?item=X`, `/?item=X`, and `/inventory?filter=low&item=X`; and redirects `/inventory/{id}/history`, `/items/{id}`, and `/items/{id}#history` (keep `filter` when present). The initial two-step seed replaces the loaded entry with the bare host and pushes the item entry, increasing `history.length` by one. The URL is the host plus `?item=` (and `#history` when requested). One Back lands on the bare host with `filter` kept; a second Back leaves that bare host. Reloading the item URL adds no entry. Back changes the history position without reducing `history.length`. A double-seed mutant (`[bare, item, bare, item]`) must fail.
- **`scanAlert` defenses, tested separately.** Fixture: real item X, direct load of `/?scanAlert=stock_in&item=X`, then the cleanup runs. (1) After cleanup, `history.state.stockbotPaneSeeded === true` (and/or `seeded`); `scanAlert` is removed and `item` is kept; then the seed/reload `history.length` / one-Back / second-Back checks above. (2) Wipe-state case: after seed, apply `replaceState(null, '', url)` as F25 does, re-run the seed effect (or reload if state is gone); `history.length` must not grow. (3) Vitest on the E6 cleanup: it calls `replaceState(window.history.state, …)`, not `replaceState(null, …)`.
- **F28 Close after a deep link.** After a deep-link seed, Close (and Esc) move back to the bare host without changing `history.length`, and Forward restores the item entry (`item`, `#history` if any, and seed markers) and reopens the pane. The same assertions hold for Back. A mutant that `replace`s `item` off the URL (PR734's current Close-after-deep-link path) must fail.
- **N2 on a 404.** Fixture: an unknown, deleted, or other-household item id on `/inventory?item=X`. The pane body shows N2, "This product is no longer in your inventory." (UX §3.1, approved Nov 19); the host list stays behind it; no item fields from another household are rendered. (The wiped 200 / no-N2 case is already tested above.)
- **`#history` scroll and focus.** After load of `/inventory?item=X#history` and after the `/inventory/{id}/history` redirect, once the history block has loaded: the pane or right-column scroller (not the shell main) has the History heading below the sticky pane header, and that heading is focused. Skip the scroll if the person scrolled first. A Prev/Next step drops `#history` and opens the new item at the top.
- **Show more** (UX §2.3): the first 5 loaded moves are shown; each click reveals the next 5 (5 → 10 → …) up to the loaded cap of 40; the button goes away at the end; when fewer than 5 remain, they are all shown and the button is gone.
- Choose another row while the pane is open (phone peek and desktop): `history.length` is unchanged, `?item=` changes, and one Back closes the pane.
- Frozen stepper across a filter change: open an item, change Inventory `filter`; the pane stays open, and Next still follows the original frozen order (it does not reshuffle).
- Desktop (48em and up): no Prev/Next is visible; choosing a row still replaces `?item=`.
- Child overlay: Esc and Back close the overlay first, then the pane.
- Route-out from the pane and Back: the pane reopens at its saved scroll, and the host place is kept.
- Vitest: unit tests for sequence normalization (null ids dropped, dedup, frozen snapshot, disappeared ids skipped). The guard test is unchanged except that it checks the host-relative `href`.
