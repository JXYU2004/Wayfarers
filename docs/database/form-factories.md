# Full Form saves — issue #13

Current country-only destinations and required `tripName` are added by
`20261208000000_countries_trip_name.sql`. See [countries and trip names](countries.md)
for startup seeding, upgrade requirements and the current contract.

`supabase/migrations/20261204010000_form_factories.sql` adds the approved full-save
writer after the [Form schema cutover](form-schema.md). It adds no tables, columns,
enum types or triggers. The [#14 application integration](form-integration.md) now calls this RPC. Keep
writes closed during the coordinated #12/#13/#14 deployment until both migrations
and the compatible application are deployed and verified.

## Ownership and replacement

The implemented #12 decision uses the existing `auth.users(id)` as the persistent
identity. There is no separate live profile table or new profile-initialization
workflow. Original profile UUIDs and timestamps remain in the restricted legacy
archive. Issue #13's earlier references to a separate stable profile and Country
must be read against this approved schema: retain the Supabase user and archive,
and reference the predefined Country catalogue.

`public.insert_or_update_form(p_json jsonb)`:

1. Requires a verified `auth.uid()`; it never takes an owner argument.
2. Takes a transaction-scoped advisory lock keyed by the verified owner, including
   when no Form exists. The namespaced UUID hash is only a lock key, never an
   ownership key. A hash collision can serialize unrelated owners without granting access.
3. Deletes only that user's old Form. Existing foreign-key cascades delete its
   Interest, Trip, Destination, Travel_Style and Practical_Preference rows.
4. Calls `wayfarers_private.insert_form_helper(p_user_id uuid, p_json jsonb)` to
   insert Form.json, generate its ID/timestamps, and populate complete relational data.
5. Returns exactly one saved Form row using the contract below.

All steps participate in one transaction. Any error, including a late decomposition
failure, restores the old complete form and all its Destination links.
Successful saves only reference existing Country rows. Destination membership is
relational; original array order stays in JSON. `tripName` is required and maps to
`Trip.trip_name TEXT NOT NULL` without a uniqueness constraint.

The RPC uses PostgreSQL's default READ COMMITTED isolation. A waiting writer sees
the preceding committed replacement before deleting it. Higher isolation levels
can reject a conflicting transaction; callers must not assume every concurrent
attempt succeeds. There is at most one current Form per owner. Last successful
save wins, including a retry containing older answers; there is no stale-write
prevention or stable Form ID across retries. Failed inserts can consume identity
sequence values. Timestamps use insertion defaults (`now()`, the transaction start),
not client timestamps or an ordering/version token.

## Input and output contract for #14

Submit the complete validated questionnaire directly as `p_json`, using existing
camelCase keys and machine enum codes from the [field mapping](form-schema.md#field-mapping).
The input is the questionnaire itself, without the HTTP `{ profile: ... }` wrapper.

```ts
// Used by the #14 private storage implementation.
const { data, error } = await userScopedSupabase
  .rpc("insert_or_update_form", { p_json: validatedQuestionnaire })
  .single();
```

The result uses database field names:

```ts
type SavedFormRow = {
  form_id: string; // Decimal BIGINT text, including values above Number.MAX_SAFE_INTEGER.
  user_id: string; // Existing Supabase UUID; distinct from the replaceable form_id.
  json: TravelProfile;
  created_at: string; // This replacement Form's timestamp, not user/profile creation time.
  updated_at: string;
};
```

Only known questionnaire keys are retained. Submitted owner/profile IDs, Form IDs,
timestamps, and unknown top-level envelope keys are ignored. The helper verifies
its explicit owner against `auth.uid()` as a second ownership check.

The factory performs small shape checks needed for complete decomposition: required
string fields, numeric travellers/scores, eight known interests, three distinct
known favourites, and a nonempty destination string array. Existing enum, foreign-key,
uniqueness and range constraints reject unmappable values. This does not replace
application Zod validation or introduce a second complete questionnaire validator.
For example, the existing SQL date constraint still allows equal departure/return
dates while the application requires return after departure.

## Permissions and triggers

Only `authenticated` can execute the public RPC. It is SECURITY DEFINER with a
fixed `search_path = pg_catalog, pg_temp` and qualified application references.
Putting the trusted catalog first also prevents temporary types from shadowing
built-in types when PL/pgSQL compiles the function, following
[PostgreSQL's SECURITY DEFINER guidance](https://www.postgresql.org/docs/18/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY).
The private helper
is SECURITY INVOKER and runs with the wrapper owner's privileges. PUBLIC, anon,
authenticated and service_role cannot access the private schema or execute the
helper. The migration owner must be a trusted database administrator with the
table/sequence privileges needed by the definer function. No privileged client
or new authentication workflow is introduced.

Ordinary roles cannot insert, update, delete or truncate the live tables, or use
the identity sequence directly. Existing owner-only SELECT RLS remains in place
for Form and its dependent rows; authenticated users can read the Country catalogue.
The legacy archive stays restricted, and the old writable RPC stays absent.

The #13 migration adds no triggers. Cascades use existing foreign keys and full-save timestamps use
existing defaults. Reverse synchronization (relational rows -> Form.json) is
intentionally unimplemented. Supported direction: JSON -> Form.json -> relational
rows; RLS separately enforces access. The subsequent [#15 migration](form-components.md)
adds selective component updates and the Form BEFORE UPDATE timestamp trigger.
Retrieval belongs to #8, and session/retention cleanup to later issues.

## Verification and release

```sh
npm run test:db
npm run test:db:concurrency
```

The first command runs the existing migration suite and factory checks in PGlite's
actual PostgreSQL engine: full field/enum mappings, first/repeated saves, metadata
spoofing, BIGINT text output, owner-only reads, denied direct writes/helper access,
safe handling of temporary tables/types, rollback, cascades, shared lookups, and preservation
of converted profiles in the archive.

The concurrency command requires local PostgreSQL binaries (`initdb`, `pg_ctl`,
`psql`). Set `PG_BIN` to their directory; on Windows it defaults to
`C:\Program Files\PostgreSQL\18\bin`, and on other platforms it uses PATH.
It always initializes a disposable cluster in the OS temporary directory, binds
to loopback on a temporary port, and stops/removes that cluster when finished.
It does not use a hosted connection string or an existing database. On Unix, run
as a non-root user, as required by initdb.

Separate connections prove that a second writer waits on the owner lock during
both first saves and replacements, unrelated owners can save independently,
a failed waiting writer retains the preceding successful save, and overlapping
Destination links to shared countries can be inserted concurrently. The suite observes actual lock
waits rather than relying on launch timing.

Before reopening deployed writes, back up and dry-run the cutover, apply the Form
and factory migrations with the compatible #14 application, then verify the user-scoped RPC through hosted
Supabase/PostgREST with real Auth. Local PostgreSQL checks do not establish hosted
JWT verification, Data API exposure or deployment configuration. An application-only
rollback to the old RPC remains incompatible with the cutover.
