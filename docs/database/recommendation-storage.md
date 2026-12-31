# Recommendation and saved-place storage

Stage 2.4's schema is implemented in
[`20261209010000_recommendation_storage.sql`](../../supabase/migrations/20261209010000_recommendation_storage.sql).
The initial migration adds two tables. The follow-up
[`20261210000000_trip_name_uniqueness.sql`](../../supabase/migrations/20261210000000_trip_name_uniqueness.sql)
adds per-owner name uniqueness, Form name resolution and component mutators.
It follows the country catalogue/trip-name migration and quota migration.

## Recommendation

`public.recommendation` uses the generated UUID `id` as its sole primary key,
enforcing generation identity across all owners. `user_id` references `auth.users.id`
and uses the unique `(user_id, trip_name)` index for owner lookups and LRU eviction. The key/index definitions are:

```sql
id uuid primary key default gen_random_uuid(),
user_id uuid not null references auth.users(id) on delete cascade
```

```sql
alter table public.recommendation
  add constraint recommendation_user_trip_name_unique unique (user_id, trip_name);
```

IDs are never recycled as numbered slots. Only completed recommendation payloads belong here;
#45's separate request table tracks pending/completed work associations. Stage
2.5.3 adds service-only generation admission, finalization and token refunds.
It has database-generated `created_at` and `last_accessed_at`, a required nonblank
`trip_name`, and eight `jsonb` category arrays using the AI contract's existing keys.
Category arrays can be empty and retain place order. There is no separate full
response JSON or individual-place table. Retrieve a category by selecting its
column; reconstruct `{ categories: { ... } }` from all eight columns when needed.

The comparison snapshot stays on the same row: `departure_date`, `return_date`,
`destinations` (country names in a `text[]`), and the eight `*_score` columns.
Scores are integers from 0 to 10; `photography_score` retains Stage 1's interest
identity even though the corresponding output category is sightseeing. Return
must follow departure. Destinations contain 1–10 non-null, nonempty values.
The completed-result trigger checks destinations against the existing country
catalogue and rejects duplicates, even for administrator inserts. Array members
have no individual foreign key. Their stored order is preserved; the implemented
[Stage 2.5.1 comparator](../stage-2/snapshot-comparison-policy.md) compares country
sets and scores date/interest similarity outside the database. It is not yet
connected to an application endpoint.

These fields are a limited snapshot for similarity comparisons, not a complete
AI request or an exact cache key. Other Stage 1 preferences can change while these
values stay the same. Snapshot values must be copied at generation time, never
synchronized from the current Form. Duplicate inputs are allowed within the three-set retention limit, but trip names
must be unique per owner. Form saves and name edits choose the first available
name against all retained recommendations, using ` (2)`, ` (3)`, etc. This does
not reserve names for pending generation. `snapshot_version = 1` identifies this exact
country/date/eight-score snapshot definition; unsupported versions are rejected.
The UPDATE trigger preserves identity, creation time, snapshot version, comparison
inputs and generated content. Only the display name (including its copy in the
full profile below) and managed access timestamp may change; only loading a chosen
result updates its access timestamp.

## Complete saved form (Stage 3.0)

[`20261230000000_recommendation_form.sql`](../../supabase/migrations/20261230000000_recommendation_form.sql)
adds required `recommendation_form` JSONB alongside the existing comparison columns:

```json
{ "version": 1, "answers": { "tripName": "Spring holiday", "...": "all Stage 1 answers" } }
```

`answers` uses Stage 1's existing `profileSchema`, including `styleNotes` and
`additionalInstructions`. The database reuses Stage 1's component validator and
checks that the complete profile agrees with the comparison snapshot. The version
here describes the complete profile envelope; the existing `snapshot_version`
still describes the limited comparison columns.

The generation coordinator already passes its admitted profile to
`finalizeRecommendationGeneration()`. That caller now supplies the complete
versioned profile to SQL as `p_recommendation_form`; it does not reload the latest
Form after Gemini returns. The updated finalization RPC takes this sixth argument
and saves it with the completed result in the same transaction. Failure finalization
passes a null response and needs no profile snapshot. Cancellation, expiry,
reservations and separate token refunds retain their existing behavior.

`loadRecommendationForm(id)` in `src/modules/recommendations/read.ts` calls
`read_my_recommendation_form(p_id uuid)` using the verified owner's session.
It returns `{ kind: "loaded", recommendation: { id, recommendationForm } }`, validating
the complete answers through Stage 1's schema. Missing, evicted and inaccessible
IDs return a loaded null; malformed data, Auth and database failures stay distinct
failures. This read does not touch LRU recency. Existing latest-result and history
response formats do not gain the full profile.

Saving a different current Form cannot change these historical answers.
`update_recommendation_component()` still accepts only `trip_name`; it updates
that column and `recommendation_form.answers.tripName` in one statement, including
collision resolution. Every other saved answer, the envelope version and all
generated content remain immutable.

**Data reset:** Applying this migration deletes existing recommendations because
their complete original answers cannot be recovered. Forms, accounts, bookmarks
and quota balances survive. Existing request-to-result links become null through
the existing foreign key; request resolution handles those missing results as it
does eviction. No current Form is copied into an older recommendation. Apply the
migration and updated application together: the old three-argument writer and
five-argument finalizer are removed. This repository change does not apply hosted
migrations. Saved itineraries will copy their own inputs in Stage 3.4.

## Three-set LRU retention

Trusted servers call `public.save_recommendation(p_user_id uuid, p_snapshot jsonb,
p_response jsonb, p_recommendation_form jsonb)`, granted only to `service_role`. Browser roles cannot execute it,
and direct table writes remain revoked. The server must first verify the requesting
user and supply that identity as `p_user_id`; the Auth foreign key checks that the
owner exists, and the function never trusts an owner embedded in input JSON. The
fresh-generation coordinator calls it through the finalization RPC, after
admission reserves tokens. The writer itself does not adjust token balances.

The snapshot argument contains exactly `tripName`, `departureDate`, `returnDate`,
`destinations`, and `interests`, using Stage 1's original field names. Interests
must contain all eight integer scores from 0 to 10. Dates use `YYYY-MM-DD` and must
form a valid forward trip. The response argument uses the existing
`{ "categories": { ... } }` AI contract. All eight arrays are required; empty arrays
and empty tag arrays remain allowed. The writer maps these values explicitly to
snapshot version 1, generates identity/timestamps, and returns the stored row as JSON.

A BEFORE INSERT trigger takes the
owner's transaction advisory lock and sets both timestamps using database time,
ignoring caller-supplied timestamps. An AFTER INSERT trigger validates country
membership and all place objects against the structural AI contract, then retains the three
newest rows by `(last_accessed_at, created_at, id)` and removes the rest. Insertion
and eviction share one transaction: validation failures or later transaction
failures preserve the previous cache. The limit concerns retained completed
payloads, not the number of AI calls. Only this owner's rows are considered.

`public.load_my_recommendation(p_id uuid)` is an authenticated owner-only RPC.
It uses the same owner lock, updates the chosen set's `last_accessed_at` and returns
its row as JSON. Missing, evicted and other-owner IDs return NULL; a missing
authenticated owner is rejected. It never changes `created_at` or snapshot fields.
The application must use this RPC when displaying a chosen result. Plain table
SELECTs remain owner-scoped and do not touch recency, so candidate inspection and
context-only reads do not count as views. This policy does not implement fuzzy reuse.

The newest-result read API selects the owner's most recently created retained completed
generation by `created_at` descending, with ascending UUID as the tie-breaker, and
uses the load RPC for display. This differs from LRU's access ordering:
viewing an older set changes recency but not which set was created newest. The
sample dashboard does not call this API yet. Each saved profile change
will require a new generation, including a return to historical input values;
old rows remain eligible as context and cannot fulfill that new request merely
because their snapshot or full input values match. #45 implements the request
association and completed/pending lookup for a particular saved change. Stage
2.5.3 implements fresh generation admission and token accounting separately.

Save and load operations require the default READ COMMITTED isolation level and
reject other isolation levels. This prevents a pre-lock transaction snapshot from
missing a competitor's committed results during eviction. Use these operations
in short transactions, outside model calls. Eviction clears the deleted payload's
`recommendation_request.result_id` through `ON DELETE SET NULL`, preserving the
request record, status and work identity. It never refunds tokens, mutates quota
or removes lifecycle/accounting state still needed for settlement. A completed
request whose payload was evicted resolves as generation-required.

## Saved places

`public.saved_places` has `id`, `user_id`, `country`, and `place` (`jsonb`).
Its primary key is `id`, a UUID generated by `gen_random_uuid()` when omitted.
There is no custom saved-place allocation trigger or per-user numbering.
An index on `(user_id, country)` supports owner lookups and filtering by country.
`country` references the shared `public.country(country)` catalogue rather than
introducing a new list or accepting arbitrary country strings. Supply it explicitly:
the current AI place contract has no country field. `place` is a copied place object
including its name, tags, description and personalised reason.

Saved places have no dependency on a recommendation or Form. Deleting/replacing
either leaves bookmarks intact; unbookmarking deletes only the saved-place row.
No name-based deduplication is imposed: the same real place may have different
recommendation content. Country deletion/renaming is blocked while referenced.

Stage 2.4 includes the bookmark database operations:

- `save_my_place(p_country text, p_place jsonb)` derives the owner from `auth.uid()`,
  validates the place with the same private validator used for recommendation
  outputs, and returns the inserted bookmark as JSON. The country and Auth foreign
  keys enforce reference validity. There is no caller-supplied owner or bookmark ID.
- `delete_my_saved_place(p_id uuid)` derives the owner from `auth.uid()` and deletes
  only a matching owned bookmark. It returns true when deleted, false for missing
  or other-owner IDs. Repeating an unbookmark is harmless.
- Listing saved places uses the existing owner-only SELECT RLS. Saving or deleting
  a bookmark does not touch recommendation recency, results or quota.

Both functions reject missing owner claims and are executable only by
`authenticated`, including anonymous Auth identities. Direct writes remain denied.
Bookmark buttons and application/API wiring remain separate UI integration work.

No third counter table or per-user database sequence is introduced. A recommendation
is identified by its globally unique UUID, while owner-facing operations still
filter by both `user_id` and `id` to enforce ownership. Global identity does not
grant access to another owner's data. The primary-key index supports ID lookups;
The unique `(user_id, trip_name)` index supports owner lookups independently of identity.
Saved places have their primary-key index and the `(user_id, country)` index.
There is no separate country-only index, so foreign-key checks on catalogue changes
may scan saved places.

## Access and lifecycle

Both tables use owner-only SELECT RLS for the authenticated role, including
anonymous Supabase Auth identities. Direct table writes are revoked from ordinary
roles and `service_role`. Authenticated owners can execute the load RPC; only
trusted `service_role` callers can execute the save RPC. Neither role can directly
call the private validation/trigger functions. The authenticated role also has
execute permission on the owner-scoped bookmark save/delete functions.
This migration does not add application API endpoints,
similarity scoring, selection persistence, token enforcement or UI controls.
Stage 2.5.1 now supplies a separate offline context selector, and Stage 2.5.2 supplies
authenticated newest-result reads and current-request resolution. Historical candidate
retrieval and selected-context reconstruction/handoff are implemented as #46 and
retained as legacy code. The [fresh-generation path](../stage-2/fresh-generation-decision.md)
will skip historical context while continuing to populate all existing snapshot fields
through the unchanged `save_recommendation()` operation.

Deleting an Auth user cascades to both tables. The Auth foreign keys match Form's
`ON DELETE CASCADE` with default `ON UPDATE NO ACTION`: updates to profile answers
do not affect the stored comparison snapshot. There is no replaceable Form foreign
key. Existing anonymous-account cleanup therefore removes these records when it
deletes the Auth identity; using Stage 2 alone does not yet refresh Form activity.

The database checks category containers, required place fields, nonblank strings,
tag arrays and unexpected fields before eviction. Application writers should still
use `recommendationResponseSchema` to give useful errors before database access.
Neither validator verifies that a place is real or that a reason is factually correct.

## Final Stage 2.4 acceptance audit

The repository implementation satisfies 2.4.1 and 2.4.2 for the agreed limited
snapshot (catalogue countries, both trip dates and eight interest scores). The
trip name is preserved alongside it. Stage 2.5.1's separate comparator implements
the agreed context-selection formulas over this snapshot. Even a perfect match
only selects historical context; it does not prove that the full request is the
same. #45 implements saved-change identity and pending/completed lookup separately
from payload storage. The comparator and implemented #46 context handoff remain
legacy code; Stage 2.5.3 generates from the complete current Form. The full 24-field Gemini
input and database snapshot insertion remain unchanged.

| Requirement                                          | Implementation and verification                                                                                                                                                                                       |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stable generation identity and Auth ownership        | Global UUID primary key, Auth FK, owner RLS and protected save/load functions; cross-owner ID/access tests.                                                                                                           |
| Immutable snapshot, output and creation time         | Version 1 snapshot columns plus UPDATE guard; field mutation and Form replacement tests.                                                                                                                              |
| Output matches the Stage 2.1/2.2 shape               | Eight category arrays and strict place validation; all four saved optimisation experiment outputs round-trip through the trusted writer.                                                                              |
| Country/date/preferences snapshot compatibility      | Catalogue membership, distinct destinations, valid dates/eight scores and explicit version 1; malformed/version tests.                                                                                                |
| Owner-scoped save and retrieval                      | Service-only save takes the server-verified owner; authenticated load derives `auth.uid()`; grants and owner/other-owner tests.                                                                                       |
| Database creation/access time and selective touching | Insert trigger sets both and ignores supplied timestamps; chosen load touches only access; inspection and context-only reads are unchanged.                                                                           |
| Three completed sets with deterministic LRU          | Owner lock, atomic insertion/eviction, access/creation/UUID ordering; fourth-set and timestamp tie tests.                                                                                                             |
| Failed work preserves previous results               | Invalid/pending-shaped payload rejection before eviction and transaction rollback tests.                                                                                                                              |
| Concurrency cannot bypass retention or recency       | Separate PostgreSQL connections cover load/save, save/save, different owners and a rolling-back competing writer; unsupported isolation levels are rejected.                                                          |
| Bookmarks and accounting survive eviction            | Embedded category/place JSON disappears with its result row; independent bookmark copies remain. There is no quota/lifecycle cascade or refund operation; preservation tests cover those boundaries.                  |
| Owner-scoped bookmark save, list and deletion        | Authenticated save/delete RPCs derive ownership from `auth.uid()`; SELECT RLS lists owned copies. Tests cover malformed JSON, invalid country/owner FKs, other-owner deletion, repeated deletion and source eviction. |

Completion here means implemented and tested storage operations, not deployed
tables or a connected application flow. No model call is needed for these tests.

## Component updates

The follow-up migration adds authenticated-owner RPCs for future UI features:

- `update_recommendation_component(p_id uuid, p_component text, p_value jsonb)`
- `update_saved_place_component(p_id uuid, p_component text, p_value jsonb)`

Use SQL column names as components. Recommendations support only `trip_name`;
comparison snapshots and category JSON remain immutable. Saved places support
`country` and the whole `place` object. Each call
replaces one column, validates its value and returns the updated row as JSON.
Private component-value helpers follow the Form mutator pattern. Name edits use
`available_trip_name`, excluding the recommendation being renamed.

IDs and ownership cannot be edited. Recommendation creation/access timestamps
and snapshot version are not exposed by the mutator. Edits leave LRU recency and
the current Form unchanged. Missing or foreign-owned rows raise `P0002`;
unauthenticated calls are denied. Direct table writes remain revoked.

`tests/database/trip-name-uniqueness.test.mjs` tests the follow-up migration,
including every mutable column, validation failures, ownership and unchanged
metadata; the original storage tests continue to cover the initial migration.

## Saved-change tracking (Stage 2.5.2, #45)

The implemented tracking uses the already stored `Form.json` as the comparison source.
During a full save, compare the normalized, actually saved answers (including any
resolved trip-name suffix) with the previous Form under the owner lock. Selective JSON updates
must use the same change rules. Keep a current request ID as Form metadata and
preserve it across unchanged replacements. Changed answers create a new request,
including economic A → premium B → economic again requesting C. Save failure
rolls back both Form and request changes.

The new `recommendation_request` table contains request ID, owner, status,
optional work/result IDs and lifecycle/compatibility metadata. No additional
complete survey JSON is stored merely for comparison, and no separate
`recommendation_profile_state`/JSON-baseline table is added. Same-owner
associations are enforced; request records survive Form replacement and payload eviction,
while Auth deletion removes them. An evicted result cannot be returned as ready.

Production is still at Stage 1, so legacy recommendation backfill/association
reconstruction is outside scope. An existing Stage 1 Form without a request ID
receives one once, atomically, when initial recommendation resolution needs it.
Repeated requests reuse it. This setup does not call Gemini or reserve tokens.

`POST /api/recommendations/resolve` returns the current request's missing-profile,
generation-required, in-progress or ready disposition. Stage 2.6 keeps the browser
dirty flag and follows server request identity; Stage 2.5.3 admits work and performs
token accounting. #45 defines the guarded, service-only work/result association
interface and verifies it with fixtures; browser callers cannot claim completion
or attach arbitrary results. See the [request guide](../stage-2/recommendation-requests.md)
for the migration, full API/version/lifecycle contract and focused checks. #46's
historical context selection/handoff is implemented and retained as legacy code;
its request-checked Form loader remains reusable for fresh generation.

## Newest-completed read API (Stage 2.5.2, #44)

Apply the forward migration [`20261209020000_recommendation_reads.sql`](../../supabase/migrations/20261209020000_recommendation_reads.sql)
after recommendation storage. It adds `read_my_latest_recommendation(p_load_content boolean default false)`,
executable only by `authenticated`, including anonymous Supabase Auth owners.
The function derives `auth.uid()` and accepts no owner or generation ID.

| Endpoint                                  | Behavior                                                                                                                                     |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/recommendations/latest`         | Returns the owner's newest completed set's metadata without touching LRU recency.                                                            |
| `GET /api/recommendations/latest/content` | Selects the owner's newest completed set, touches it through `load_my_recommendation` and returns its reconstructed eight-category response. |

Both return HTTP 200 with `{ recommendation: null }` for a verified owner without
retained results. Metadata is `{ id, createdAt, tripName }`; content adds
`response: { categories: { ... } }`, checked with the existing Zod response schema.
The RPC also returns the owner internally for a server-side ownership check;
the HTTP response omits that envelope.

The content operation requires READ COMMITTED isolation and takes the existing
owner recommendation lock before selecting by `(created_at DESC, id ASC)`.
It reselects when called, rather than trusting an earlier entry-probe ID, so
eviction or a new save between the probe and display is handled safely. SQL
reconstructs the categories without rewriting snapshots. The metadata probe
does not acquire that write lock or mark a result as viewed.

The server verifies existing session claims without creating an identity and uses
only the authenticated publishable-key client. Both endpoints reject mismatched
origins and return `Cache-Control: no-store`. Missing sessions return 401
`AUTH_REQUIRED`; missing configuration or temporary Auth failure returns 503
`DATABASE_NOT_CONFIGURED` or `AUTH_UNAVAILABLE`; failed/invalid storage reads
return 502 `RECOMMENDATIONS_UNAVAILABLE`. Failures are never empty-history results.

No Form or quota row is required or queried. Saved-profile availability remains
separate through `GET /api/trips`, where a verified missing Form is `profile: null`;
recommendations can remain readable when that Form is absent. This read path
does not call Gemini, reserve tokens, record saved changes, choose historical
context or implement navigation/dirty bits. Automatic entry and actual dashboard
integration remain Stage 2.6 work. The migration is not applied to hosted databases
by running the app or tests.

## Generation and merged migration chain

[`20261213000000_recommendation_generation.sql`](../../supabase/migrations/20261213000000_recommendation_generation.sql)
adds service-only admission, finalization, explicit token refund and interrupted-work
cleanup. `prepareRecommendationGeneration()` counts the full current request,
reserves input tokens plus 4,096, generates a fresh response, saves/links it and
refunds known unused tokens separately. Unknown consumption keeps the reservation.
The accepted refund tradeoff relies on only the winning finalization issuing a
refund and on disabled automatic refund retries. The refund RPC has no durable
record of processed refunds and can credit a directly repeated call again.
Finalization and refund are separate transactions; an uncommitted refund can leave
unused tokens charged, and a lost response must not be replayed. Database-enforced
idempotency through persisted refund state is a possible future improvement, not
a current Stage 2.5 requirement. See the [quota tradeoff](../stage-2/token-allowance.md#accepted-refund-tradeoff-and-possible-improvement).
Historical context is retained as legacy infrastructure and is not sent to Gemini.
The [protected generation API](../stage-2/generation-http-api.md) calls the server
coordinator, and the [automatic dashboard workflow](../stage-2/automatic-generation-ui.md)
uses it for verified saved requests. The resolve route only resolves state.

The additive integration fix
[`20261214000000_saved_form_request_identity.sql`](../../supabase/migrations/20261214000000_saved_form_request_identity.sql)
compares the previous Form with the factory's canonical saved JSON. This preserves
unchanged request IDs and creates a new ID when name collision handling changes
the saved answers. Existing migrations are preserved byte-for-byte by this merge.

Apply the entire migration chain in timestamp order. A database already ahead of
missing older migrations needs its migration history reviewed before applying them;
starting the app does not apply schema migrations. The name-uniqueness migration
can reject existing duplicate owner/name pairs rather than silently rewriting data.
Names are still not reserved for pending work. Save blocking prevents overlapping
saved changes, but a recommendation rename during generation or regeneration after
a version change can still cause a name collision at finalization. The insert then rolls back atomically; the coordinator marks failure
and refunds only known unused tokens. No completed payload is overwritten or evicted
by that failed save. This merge keeps that existing naming policy.

Application startup only initializes countries. The [expiry migration](#generation-expiry-59)
replaces blanket startup cleanup with owner-scoped recovery after a 240-second
deadline. Status, save and generation operations recover expired attempts while
retaining their reservations. Starting another instance leaves healthy work intact.

### Save blocking and cancellation (Stage 2.6.3.2)

[`20261218000000_recommendation_save_blocking.sql`](../../supabase/migrations/20261218000000_recommendation_save_blocking.sql)
updates the shared `request_for_saved_answers()` helper and adds a trusted
cancellation function. Older migrations remain unchanged. Full saves and
component updates already call that helper under the Form owner lock; it now
raises `WF001` if any request for the owner is `in-progress`, including for
unchanged answers. The transaction rolls back the Form, dependent rows and pointer.
The application maps this refusal to HTTP 409 `GENERATION_IN_PROGRESS`.

`cancel_recommendation_generation(p_user_id uuid, p_request_id uuid, p_work_id uuid)`
returns boolean and is executable only by `service_role`. The trusted server must
verify the owner before calling it. It uses the same Form lock and updates only an
exact matching in-progress attempt to `cancelled`. True confirms cancellation; false
means no matching attempt was changed. Work identity, quota and retained results
stay intact. The existing finalizer returns `already-finalized` for the cancelled
attempt, preventing its late response from saving a result or triggering a refund.
The same latest migration extends the lifecycle constraint/guard with `cancelled`,
returns it from `resolve_my_recommendation()` with request/work IDs, and adds
optional `p_retry_work_id uuid default null` to trusted admission. Ordinary calls
cannot restart cancelled work. Explicit retries must target the current cancelled
attempt before reserving; competing retries reuse the winner. Quota refusal,
unchanged saves, version changes and startup cleanup preserve cancellation. No
new table or migration file is added. See the [cancellation workflow](../stage-2/automatic-generation-ui.md#cancellation-workflow-and-ui-2633).

## Generation expiry (#59)

Apply `20261226000000_recommendation_generation_expiry.sql` after the bookmark-occurrence migration. `recommendation_request.work_expires_at` is assigned by database admission together with a fresh work ID and reservation. The private database policy is 240 seconds from admission (after counting), exceeding the declared 180-second route budget with a 60-second margin. The provider's existing 60-second timeout and browser's 195-second deadline remain unchanged. If execution budgets change, revisit the expiry interval; actual hosted limits are verified separately in #62.

Expiry is a persisted timestamp, not a running database timer. `resolve_my_recommendation`, full/selective Form saves, admission, cancellation and finalization recover matching expired in-progress attempts under the existing Form-owner/request locks. Metadata resolution still performs no content/LRU read, reservation or provider call. An attempt is expired at or after its deadline, including after waiting for a lock. A user's operation only changes their relevant attempts; no global scan or scheduler is required.

Healthy work survives another instance starting. Expired work becomes failed, retaining its work ID and full reservation. Resolution uses the existing `generation-required` outcome; browser retry/attempt-history semantics are unchanged. Retrying admits a new work ID and deadline. Cancelled/completed attempts stay terminal. Late expired or superseded finalization returns `already-finalized`, preventing saving and the coordinator's refund. If the deadline passes while content is inserted, that insertion and any LRU effects roll back before failure is recorded. This cannot stop an external provider or recover output lost with a crashed process.

Stage 2 has not been deployed, so no existing generation attempts need backfill or grace deadlines. Work IDs and expiry timestamps must both be present for admitted attempts and both absent before admission. The guard prevents extending the same attempt's deadline; ordinary browser roles cannot assign deadlines or invoke the private helper. A fresh retry always gets a new deadline. Expiry updates in an otherwise failed transaction roll back and can be recovered on the next successful operation.

Application startup only initializes countries. The migration drops `clear_interrupted_recommendation_work()` entirely; there are no deployed Stage 2 instances requiring its old signature. Apply the complete migration chain for the first Stage 2 release. No historical migration was edited. Hosted migration execution, rollback decisions and smoke checks belong to [#62](https://github.com/JXYU2004/Wayfarers/issues/62).

## Verification

`npm run test:db` includes `tests/database/recommendation-storage.test.mjs` using
PGlite's PostgreSQL engine. It checks cross-owner ID uniqueness, owner-index definitions,
category retrieval/order, snapshot constraints,
country references, Form and recommendation replacement, bookmark independence,
owner isolation, denied writes, snapshot immutability, LRU access/eviction,
failed-save rollback and account-deletion cascades. Separate connections in
`npm run test:db:concurrency` verify load/save and save/save serialization.
No hosted migration is applied by these tests. Earlier branches edited the original
storage migration in place; databases that applied an older version still need their
schema/history audited. This merge leaves historical migrations unchanged and adds
one forward fix. It does not reset or alter an existing local or hosted database.

`tests/database/recommendation-integration.test.mjs` loads every migration in timestamp
order and exercises trip naming, canonical request identity, generation settlement,
newest-result reads, immutable snapshots, LRU eviction and independent bookmarks together.

Focused newest-result checks:

```sh
npm test -- tests/unit/recommendation-read.test.ts
node --test --experimental-test-isolation=none tests/database/recommendation-read.test.mjs
node --test tests/database/recommendation-read-concurrency.test.mjs
```

The database read tests are included in `npm run test:db`; the disposable native
PostgreSQL concurrency check is included in `npm run test:db:concurrency` (set
`PG_BIN` when PostgreSQL executables are not on PATH). It verifies that a display
read waits for a competing owner save and then selects its newly committed result,
while an entry probe remains nonblocking and does not touch access order.
