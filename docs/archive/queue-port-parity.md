Archived 2026-12-20: the Expo port plan was withdrawn, superseded by [ADR-004](../design/adr-004-web-led-react-native-migration.md).

# Queue migration: previous Expo port plan withdrawn

- Status: The Q1–Q10 replacement-app sequence is withdrawn as of 2026-12-02.
- Authority: [ADR-004](../design/adr-004-web-led-react-native-migration.md) and the [web-led readiness plan](../design/android-readiness-plan.md).

The existing web queue is the product/design baseline. Preserve its customer-visible states, scan/confirm/batch/resolve behavior, keyboard and camera flows, accessibility, and existing regression tests while migrating its components incrementally away from Mantine in the working web app.

Do not substitute the Expo queue, map `/` to `mobile/dist`, or delete `ScanQueuePage`/`ScanEntryCard` to complete the former Q10. Component extraction/refactoring can change source organization only when the web product and tested behavior are preserved; it is not a route swap to the rejected prototype.

Shared pure queue logic and tests from the previous work may be retained after review against the current web behavior. They do not establish that the prototype's rendering is acceptable. A replacement component must first prove parity on the existing web route, then be consumed by Android from the same implementation.

The previous gap inventory and Q1–Q9 results in PR #753 are historical reference, not an active migration sequence or completion claim.
