# Stage 2.7: bookmarks and history UI prototype

This UI-only prototype adds heart controls, a Bookmarks view and a History selector
to the existing sample recommendation dashboard. It does not read the new
recommendation APIs or connect bookmark operations to Supabase. Existing saved-profile
loading, notices and retries through `GET /api/trips` are unchanged.

## Sample data and state

- `src/lib/recommendations/sample-history.ts` supplies one latest collection and
  two fictional historical collections in one illustrative library. They are not
  another person's data or records retrieved for the current Auth owner.
- The latest collection preserves all 40 existing Japan sample cards. Kyoto Relaxed
  and Singapore Weekend adapt the committed fictional Stage 2.2 response fixtures.
  Their trip names and generation timestamps are illustrative UI metadata, not
  claims about the actual experiment timestamps or the visitor's saved trip.
- The adapter preserves `place_name` as `name`, `tags`, `description`, and
  `personalised_reason` as `personalisedReason`. Empty categories stay empty.
  Illustrations remain category placeholders. No individual-place country is inferred.
- `RecommendationCollectionProvider` owns the selected generation, active view and
  bookmark map in React state above saved-profile loading. Switching categories,
  views or history entries, and retrying profile loading, preserves bookmarks.
  Reloading or leaving the page clears them.
  No localStorage, sessionStorage, API or fake backend is used for these features.
- A bookmark is an independent copy of a recommendation entry, keyed by its stable
  UI ID. Toggling the same entry never adds duplicates. Historical entries use
  generation-scoped IDs; distinct recommendation copies are not automatically
  merged by similar place names, which could discard different reasons or descriptions.
- History changes the actual card source. The existing saved-profile destinations
  and category ordering remain separate from each sample generation's metadata.
  Browsing history does not call the comparator, generate new results or update LRU.

## Accessibility and layout

Hearts are labelled toggle buttons with tooltips, pressed states and 44px targets.
The collection tabs support arrows, Home and End; History is a native labelled
select. Category navigation also returns from Bookmarks to the chosen category.
Removing a bookmarked card moves focus to the next available remove button or the
return control. The existing category rails, image fallbacks, responsive sidebar,
focus indicators and reduced-motion preferences are retained.

## Later persistence integration

The existing storage design provides `save_my_place(country, place)`,
`delete_my_saved_place(id)` and owner-only `saved_places` reads. A later stage must
connect authenticated operations, load saved state, retain database bookmark IDs,
handle pending/error states and settle the real-place/duplicate identity policy.
The caller must provide a reliably known country; the current place contract does
not contain one, and a multi-country trip cannot supply that attribution by itself.

Real history needs authenticated owner-scoped metadata and selected-result reads.
Use stable generation IDs and stored creation times/trip metadata. Follow the
database's load/touch policy for an explicitly displayed result, and handle evicted
or unavailable sets. The existing newest-result API is not a history-list API.
Do not silently replace this illustrative history with other users' records.

## Verification

`tests/unit/recommendation-history.test.ts` checks sample adaptation, preserved
fields, unique entry IDs, chronological metadata and the intentionally empty category.
`tests/e2e/recommendation-collections.spec.ts` exercises real components for
bookmark toggling/counts/removal, category and history switching, content changes,
keyboard controls, session-only state and responsive layouts. Requests for the
existing saved profile are mocked; no database or AI calls are needed.
