# Stage 2.7.1: retained history and persistent bookmarks (Issue #61)

The raw UI merge in `9391f7d` is repaired. The four persistence decisions were
approved on 23 December 2026: explicit country confirmation, durable occurrence
metadata, separate bookmarks per occurrence, and immediate server persistence
without a browser offline queue.

## Retained history

`GET /api/recommendations/history` lists the verified owner's zero to three retained
collections, with stored trip name, creation time and immutable snapshot countries.
It orders by creation descending and UUID ascending. This table metadata read does
not update access time or generation allowance.

`GET /api/recommendations/history?id=<uuid>` uses `load_my_recommendation(id)` to
select and touch the owner's collection. It reconstructs and validates all eight
response categories through the existing response contract and dashboard adapter.
Missing, evicted and inaccessible IDs have the same authenticated null outcome.
Malformed IDs and temporary failures are distinct from an empty history.

The selected display is independent of the current saved-profile request. History
selection never calls request completion, generation, cancellation or quota APIs.
The existing experience continues to resolve/follow the current request, while
notices, retries, cancellation and explicit preferences navigation stay accessible.
The UI labels retained viewing separately and offers Back to latest. A failed or
evicted selection refreshes available metadata and offers recovery without generation.
Late selections cannot replace a newer selected collection or another owner's data.

Fictional history and sample metadata are not imported by the active UI.
`sample-history.ts` remains only a legacy prototype/unit-test fixture.

## Bookmarks and country confirmation

`GET /api/recommendations/bookmarks` loads owner-scoped saved copies, using ordered
UUID cursor pages so the service's row limit cannot silently truncate the library.
Country confirmation shows the chosen generation's snapshot countries as suggestions.
A single-country snapshot provides a default that still requires confirmation;
multi-country snapshots start without a choice. The public canonical country catalog
validates input. Neither names nor the current Form infer a historical place's country.

POST to the same endpoint accepts canonical country, the four-field place payload,
and source generation/category/index. The authenticated writer overload verifies the
exact retained source occurrence and reuses `save_my_place(country, place)` to create
an independent copy. The returned saved-place UUID is retained for deletion through
`delete_my_saved_place(id)` via DELETE. User/session ownership comes only from verified
cookies/claims and existing database ownership rules, never request-body identities.
Every response is validated and uses no-store caching.

One bookmark represents one generation/category/zero-based-position occurrence.
Repeated saves of that occurrence return the same UUID, even if its response was lost
and the source has subsequently been evicted. Identical names or payloads in other
categories, positions or generations remain separate copies. Removing one UUID does
not remove other occurrences. Saves and metadata reads do not touch LRU or allowance.

The UI changes counts/hearts only after confirmed writes or authoritative reads.
Pending writes disable repeated actions. Failed saves retain country and retry state;
failed removals retain their copies and can be retried. Refresh/return re-reads server
state, including ambiguous operations that completed after navigation. No unsent-action
survival, offline queue or bookmark browser storage is promised or implemented.

Saved cards retain their original tags, category, description and personalised reason.
They survive recommendation eviction. Legacy rows without origin metadata are retained
as Unclassified, never guessed or merged by name. Counts/hearts share the same owned
library across recommendation and Bookmarks views.

## Migration and compatibility

Apply `20261223010000_saved_place_occurrences.sql` through the normal migration
process before using this implementation against a database. The task does not
deploy or apply hosted migrations.

The migration adds nullable source generation UUID, category and index columns,
an all-or-none provenance constraint and an owner/occurrence unique index. There is
deliberately no cascading reference to recommendation snapshots. Existing rows and
the two-argument writer remain compatible. The five-argument authenticated overload
uses the existing recommendation owner lock to serialize source verification, saves
and eviction, and returns an existing copy before looking for an evicted source.
The generation response, resolution, token/refund and retention policies are unchanged.

## UI and recovery

Named tab panels support arrows, Home and End. Hearts are labelled toggle buttons;
confirmed removal restores useful focus. Bookmark and cancellation button styles are
separate, and cards have one personalised-reason block and duplicate-safe tag keys.
The existing rails and responsive navigation remain intact.

Owned collection state resets immediately on the existing owner/session epoch change,
without remounting the generation loader. Independent read, selection and mutation
guards reject outdated responses. Starting a mutation invalidates earlier library
reads; settled writes reconcile with fresh reads. No new Auth flow or synchronization
framework is introduced. Other tabs reconcile bookmarks on their existing return path.

## Verification

- `npm test`: existing units plus API/session/origin/owner/pagination/contract tests.
- `npm run test:db`: existing offline SQL tests plus full-chain migration, legacy
  compatibility, exact-source validation, idempotency, identity and eviction tests.
- `npm run test:e2e`: controlled HTTP persistence/history, country, pending/error/retry,
  reload/eviction, stale-response, owner, focus and responsive checks.
- `npm run test:auth`: existing real-SDK protocol-fixture generation/cancellation/recovery
  regressions. Its metadata reads do not add quota/LRU RPCs.
- `npm run test:integration`: additional real-local-Supabase concurrent duplicate save,
  history/LRU, reload/eviction, legacy and ownership cases. These require the complete
  migration chain, local Supabase and the documented local test tooling.
- TypeScript, ESLint, formatting and production build checks.

Provider responses are controlled; no paid/live Gemini calls are needed. In-memory
SQL and protocol fixtures are separate evidence from real Supabase/native concurrency.
Those real-stack checks remain unverified when their local prerequisites are absent.
Deployment, hosted migrations and production smoke checks remain separate actions.
