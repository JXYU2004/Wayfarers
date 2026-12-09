# Recommendation and saved-place storage

Stage 2.4's schema is implemented in
[`20261209010000_recommendation_storage.sql`](../../supabase/migrations/20261209010000_recommendation_storage.sql).
It adds two tables without changing Stage 1, the quota table or application flows.
It follows the country catalogue/trip-name migration and quota migration.

## Recommendation

`public.recommendation` uses the generated UUID `id` as its sole primary key,
enforcing generation identity across all owners. `user_id` references `auth.users.id`
and has a separate index for owner lookups and LRU eviction. The key/index definitions are:

```sql
id uuid primary key default gen_random_uuid(),
user_id uuid not null references auth.users(id) on delete cascade
```

```sql
create index recommendation_user_idx on public.recommendation(user_id);
```

IDs are never recycled as numbered slots. Only completed recommendation payloads belong here; pending generation and
token-accounting state remain separate Stage 2.5 work.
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
synchronized from the current Form. Duplicate inputs and trip names are allowed
within the three-set retention limit. `snapshot_version = 1` identifies this exact
country/date/eight-score snapshot definition; unsupported versions are rejected.
An UPDATE trigger preserves the identity, creation time, snapshot and generated
content, allowing only the access timestamp to change.

## Three-set LRU retention

Trusted servers call `public.save_recommendation(p_user_id uuid, p_snapshot jsonb,
p_response jsonb)`, granted only to `service_role`. Browser roles cannot execute it,
and direct table writes remain revoked. The server must first verify the requesting
user and supply that identity as `p_user_id`; the Auth foreign key checks that the
owner exists, and the function never trusts an owner embedded in input JSON. It does not implement or
bypass the future endpoint's responsibility to reserve/settle tokens.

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

The planned dashboard selects the owner's most recently created retained completed
generation by `created_at` descending, with a deterministic UUID tie-breaker, and
then uses the load RPC for display. This differs from LRU's access ordering:
viewing an older set changes recency but not which set was created newest. The
latest-set application lookup is not yet implemented. Each saved profile change
will require a new generation, including a return to historical input values;
old rows remain eligible as context and cannot fulfill that new request merely
because their snapshot or full input values match. Completed/pending association
for a particular saved change remains Stage 2.5.2/2.5.3 work.

Save and load operations require the default READ COMMITTED isolation level and
reject other isolation levels. This prevents a pre-lock transaction snapshot from
missing a competitor's committed results during eviction. Use these operations
in short transactions, outside model calls. No quota or lifecycle table is touched:
evicting a payload never refunds tokens or removes state needed for settlement.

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
`recommendation_user_idx` supports owner lookups independently of identity.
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
Stage 2.5.1 now supplies a separate offline context selector; owner verification,
candidate retrieval and selected-response reconstruction remain Stage 2.5.2 work.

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
same. Saved-change request identity, pending-work tracking and endpoint integration remain
Stage 2.5.2/2.5.3 work. The full 24-field Gemini input remains unchanged.

| Requirement | Implementation and verification |
| --- | --- |
| Stable generation identity and Auth ownership | Global UUID primary key, Auth FK, owner RLS and protected save/load functions; cross-owner ID/access tests. |
| Immutable snapshot, output and creation time | Version 1 snapshot columns plus UPDATE guard; field mutation and Form replacement tests. |
| Output matches the Stage 2.1/2.2 shape | Eight category arrays and strict place validation; all four saved optimisation experiment outputs round-trip through the trusted writer. |
| Country/date/preferences snapshot compatibility | Catalogue membership, distinct destinations, valid dates/eight scores and explicit version 1; malformed/version tests. |
| Owner-scoped save and retrieval | Service-only save takes the server-verified owner; authenticated load derives `auth.uid()`; grants and owner/other-owner tests. |
| Database creation/access time and selective touching | Insert trigger sets both and ignores supplied timestamps; chosen load touches only access; inspection and context-only reads are unchanged. |
| Three completed sets with deterministic LRU | Owner lock, atomic insertion/eviction, access/creation/UUID ordering; fourth-set and timestamp tie tests. |
| Failed work preserves previous results | Invalid/pending-shaped payload rejection before eviction and transaction rollback tests. |
| Concurrency cannot bypass retention or recency | Separate PostgreSQL connections cover load/save, save/save, different owners and a rolling-back competing writer; unsupported isolation levels are rejected. |
| Bookmarks and accounting survive eviction | Embedded category/place JSON disappears with its result row; independent bookmark copies remain. There is no quota/lifecycle cascade or refund operation; preservation tests cover those boundaries. |
| Owner-scoped bookmark save, list and deletion | Authenticated save/delete RPCs derive ownership from `auth.uid()`; SELECT RLS lists owned copies. Tests cover malformed JSON, invalid country/owner FKs, other-owner deletion, repeated deletion and source eviction. |

Completion here means implemented and tested storage operations, not deployed
tables or a connected application flow. No model call is needed for these tests.

## Verification

`npm run test:db` includes `tests/database/recommendation-storage.test.mjs` using
PGlite's PostgreSQL engine. It checks cross-owner ID uniqueness, owner-index definitions,
category retrieval/order, snapshot constraints,
country references, Form and recommendation replacement, bookmark independence,
owner isolation, denied writes, snapshot immutability, LRU access/eviction,
failed-save rollback and account-deletion cascades. Separate connections in
`npm run test:db:concurrency` verify load/save and save/save serialization.
No hosted migration is applied by these tests. The existing migration was edited
in place: databases that already applied an earlier version are unchanged by rerunning normal
migrations. This edit does not reset or alter an existing local database.
