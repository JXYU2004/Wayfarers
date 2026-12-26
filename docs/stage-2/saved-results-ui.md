# Saved recommendations UI (Issue #54)

Opening or refreshing `/recommendations` displays the verified owner's newest-created retained completed collection. The page validates `GET /api/recommendations/latest/content` with the shared completed-result schema. That endpoint already uses `loadLatestRecommendation`, the `created_at DESC, id ASC` selection and the owner-scoped access-touching load. Access order affects retention only. No new SQL, RPC, schema or generation path is introduced.

## Content and current request

The page reads saved preferences (`GET /api/trips`) and current request metadata (`GET /api/recommendations/resolve`) separately from displayed content. It reuses #52's session observation guards and verifies current owner/request metadata after the content read. Only that metadata may confirm the current saved-change request. A retained older collection never clears a newer unresolved request; a current ready result also cannot replace the newest-created display. Metadata reads do not load or touch that current result's content.

Content does not require a current Form, a successful profile read or usable generation allowance. Without preferences, categories use the usual order with no stars or invented destinations. Auth loss and conflicting owner observations hide previous-owner content and retain explicit recovery. Existing browser storage remains a best-effort cache of request IDs, separate from survey drafts; no new cross-tab/recovery mechanism is added.

## Mapping and presentation

`src/lib/recommendations/results.ts` provides a pure adapter from an already validated completed result to the existing card view model:

| AI category                         | Frontend category |
| ----------------------------------- | ----------------- |
| `nature_and_scenery`                | `nature`          |
| `food_and_drinks`                   | `food`            |
| `culture_and_heritage`              | `culture`         |
| `attractions_and_sightseeing`       | `sightseeing`     |
| `adventure_and_activities`          | `adventure`       |
| `shopping_and_entertainment`        | `shopping`        |
| `relaxation_and_leisure`            | `relaxation`      |
| `hidden_gems_and_local_experiences` | `hiddenGems`      |

Within each category, the adapter preserves source order, repeated names, descriptions, tags and `personalised_reason`. Stable keys combine generation UUID, frontend category and occurrence index. They identify rendered occurrences and are not database place/bookmark IDs. The optional `personalisedReason` field extends only the frontend view model; the AI contract is unchanged.

Cards show reasons under “Why you may enjoy it” and retain the existing local illustrative SVGs and image fallback. The notice shows the actual saved trip name and creation time. Existing favourite ordering, category navigation, expansion, card rails, keyboard controls, responsive layouts and Trip preferences links remain in place. The production dashboard imports no sample cards.

## Empty results and retries

- No retained collection: explicit absence, with no fabricated cards.
- Valid collection with empty categories: the collection metadata and all eight sections remain available, each empty category has its existing message.
- Profile read failure: keep readable content, explain unavailable preferences and offer a profile read retry.
- Content/storage/schema/network failure: explicit failure with a content read retry; never report an empty history as proof of failure.
- Session loss: hide content and offer existing session/preferences recovery.

A content retry reloads the saved reads and may touch the selected collection's access time. Profile/status retries do not reload unchanged completed content; discovering a new completion refreshes the newest collection once. Read retries never save profile answers or call generation. Issue #55 adds the [automatic workflow](automatic-generation-ui.md), bounded observation, quota guidance and a separate explicit generation retry. Stage 2.6.3 reconciliation/eviction work is separate.

## Verification

`tests/unit/recommendation-results.test.ts` covers all mappings, order, reasons, duplicate occurrences, stable keys, empty arrays, immutability and malformed read boundaries. `tests/auth-e2e/saved-results.spec.ts` exercises newest creation versus access order, UUID ties, refresh, missing Forms, unavailable allowance, independent profile failure/retry, valid empty/missing collections, malformed/storage/network failures and read retries. It also checks that a different ready current result is neither displayed nor content-loaded and that viewing retained content cannot fulfill newer pending work.

The entry, save handoff and request-recovery suites preserve #50–#52's navigation, draft and owner/request safeguards. `tests/e2e/recommendations.spec.ts` uses saved-response fixtures for responsive navigation, rails, reasons, image fallback, keyboard controls and blocked storage. Fixtures use local isolated services; no live Gemini or production database writes are needed.
