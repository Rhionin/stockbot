# Expo web-serving ticket — withdrawn

- Status: Withdrawn under CJ's 2026-12-02 strategy clarification.
- Related issue: #764.
- Superseded by: [ADR-004](adr-004-web-led-react-native-migration.md).

Do not implement the former ticket to embed `mobile/dist`, add an Expo bundle selector to the Go server, map web routes to the current mobile app, or use that route swap to delete existing web screens. An initially empty route map does not make this an approved preparatory step.

The website continues to use its existing `frontend/` build while Mantine components are incrementally migrated within that application. Android will consume the accepted shared components afterward. A different web serving/build system is not a prerequisite for this migration.

Any future deployment change must support the web-led architecture, have a separately justified scope, and preserve current routing, sessions, asset behavior, and web-only capabilities. The old Docker/Go-serving work list and Q10 dependency from PR #753 are historical, not instructions to proceed.
