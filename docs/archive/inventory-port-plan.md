Archived 2026-12-20: the Expo port plan was withdrawn, superseded by [ADR-004](../design/adr-004-web-led-react-native-migration.md).

# Inventory migration: previous mobile port plan withdrawn

- Status: The I1–I8 Expo replacement sequence is withdrawn as of 2026-12-02.
- Authority: [ADR-004](../design/adr-004-web-led-react-native-migration.md) and the [web-led readiness plan](../design/android-readiness-plan.md).

Evolve the current web Inventory rather than porting it into the rejected mobile app. Existing and subsequently accepted web work, including PR #734's detail/list-state work, defines the baseline. Do not freeze the web product to reproduce an older version elsewhere.

First prove incremental React Native-compatible component integration in the existing web build. Then migrate bounded Inventory components and interactions in place, retaining its search/filter state, item details, stock changes, expiry, groups, restock/product editing, accessibility, and regression coverage.

Android must consume the resulting shared implementation with native-specific adapters, not a separately rebuilt Inventory screen. Do not execute the old I8 switch to `mobile/dist` or delete the web implementation as a shortcut.

Specific slices and sequencing require a new implementation plan after the first web integration meets ADR-004's parity gates. The old port estimates and route-swap dependency are not active.
