Archived 2026-12-20: withdrawn, and `mobile/` was removed on 2026-12-03, superseded by [ADR-004](../design/adr-004-web-led-react-native-migration.md).

# ADR-003: Expo-first replacement strategy — withdrawn

- Status: Withdrawn by CJ's clarification on 2026-12-02.
- Superseded by: [ADR-004: Evolve the web app into the shared React Native UI](../design/adr-004-web-led-react-native-migration.md).

The unmerged ADR-003 in PR #753 proposed growing `mobile/` into the only UI, serving its Expo web export on the website, and retiring `frontend/`. That reverses the intended migration direction and is not approved.

Do not execute that plan, adopt the current mobile UI as the design baseline, or treat its technical spike as product acceptance. Evolve the existing web app's Mantine components toward React Native compatibility in place, then derive Android from those accepted shared components.

The [readiness plan](../design/android-readiness-plan.md) now follows ADR-004. The former Q10 queue swap, inventory port, and Expo web-serving ticket (issue #764) are withdrawn. Historical spike results remain available in PR #753's history, but are not instructions to continue the replacement.
