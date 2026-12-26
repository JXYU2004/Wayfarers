# Selective Form updates — issue #15

Current country-only destinations and required `tripName` are added by
`20261208000000_countries_trip_name.sql`. See [countries and trip names](countries.md)
for startup seeding, upgrade requirements and the current contract.

`supabase/migrations/20261204020000_form_components.sql` adds
`public.update_form_component(p_component text, p_value jsonb)`. It updates one
questionnaire attribute in place, preserving Form identity and unrelated data.
The existing questionnaire Save still calls `insert_or_update_form` and replaces
the complete Form. No UI, HTTP endpoint or browser-draft change activates this RPC.

## Contract

```sql
select * from public.update_form_component('walking', '"minimal"'::jsonb);
select * from public.update_form_component('additionalInstructions', '"Avoid stairs"'::jsonb);
select * from public.update_form_component('interests.hiddenGems', '10'::jsonb);
select * from public.update_form_component('topInterests', '["nature","food","hiddenGems"]'::jsonb);
select * from public.update_form_component('destinations', '["Japan","Italy"]'::jsonb);
```

Call with a genuine authenticated Supabase user client/token. The function derives
the owner from `auth.uid()`; there is no user ID or Form ID argument. In pgAdmin,
use the localhost-only transaction example in
[`tests/manual-testing/update-form-component.sql`](../../tests/manual-testing/update-form-component.sql).
It previews an update and rolls back by default, without needing a UUID when
exactly one local Auth account exists.

The result has the same SQL shape as the full-save factory:

```ts
{
  form_id: string; // Decimal BIGINT text, never a JavaScript number.
  user_id: string; // Existing Supabase user UUID.
  json: TravelProfile;
  created_at: string;
  updated_at: string;
}
```

The following paths are supported, with exact, case-sensitive names. No arbitrary
SQL identifiers, JSON paths, array indexes, metadata or additional object keys
are accepted. Each call replaces the complete value at its selected path.

| Path                                                         | JSON value                                                   | Relational effect                                                 |
| ------------------------------------------------------------ | ------------------------------------------------------------ | ----------------------------------------------------------------- |
| `tripName` | Required nonblank string | Update Trip.trip_name and Form.json.tripName |
| `destinations`                                               | 1–10 distinct catalogue countries | Reconcile Destination membership; never insert countries |
| `departureDate`, `returnDate`                                | Valid `YYYY-MM-DD` string; return strictly after departure   | Update the corresponding Trip date                                |
| `travellers`                                                 | Integer 1–50; must be 1 for `solo`                           | Update Trip traveller count                                       |
| `companions`                                                 | `solo`, `friends`, `family`, `partner`, `other`              | Update Trip companions                                            |
| `startingLocation`, `endingLocation`                         | Nonblank string, at most 120 characters                      | Update the corresponding Trip endpoint                            |
| `transport`                                                  | `public`, `car`, `combination`, `undecided`                  | Update Trip transport                                             |
| `interests`                                                  | Object with exactly eight known integer scores, each 0–10    | Update all eight Interest scores, retaining favourite flags       |
| `interests.<key>`                                            | Integer 0–10                                                 | Update only that Interest's score                                 |
| `topInterests`                                               | Exactly three distinct known interest keys                   | Update Interest favourite flags, retaining scores                 |
| `pace`                                                       | `relaxed`, `balanced`, `packed`                              | Update Travel_Style pace                                          |
| `adventureLevel`                                             | `easy`, `moderate`, `adventurous`                            | Update Travel_Style adventure level                               |
| `touristPreference`                                          | `iconic`, `local`, `mixture`                                 | Update Travel_Style tourist preference                            |
| `dailySchedule`                                              | `early`, `flexible`, `late`                                  | Update Travel_Style schedule                                      |
| `freeTime`                                                   | `structured`, `some`, `spontaneous`                          | Update Travel_Style free time                                     |
| `styleNotes`                                                 | String, at most 2,000 characters; empty allowed              | Update Travel_Style instructions                                  |
| `budget`                                                     | `budget`, `midrange`, `premium`, `luxury`, `undecided`       | Update Practical_Preference budget                                |
| `accommodation`                                              | `hostels`, `hotels`, `resorts`, `flexible`                   | Update Practical_Preference accommodation                         |
| `dailyTravelTime`                                            | `under1`, `1to2`, `2to3`, `3to5`, `flexible`                 | Update Practical_Preference travel limit                          |
| `walking`                                                    | `minimal`, `moderate`, `extensive`                           | Update Practical_Preference walking                               |
| `visitedPlaces`, `avoidActivities`, `additionalInstructions` | String, at most 2,000 characters; empty allowed              | Update the corresponding Practical_Preference column              |

Known interest keys are `nature`, `adventure`, `culture`, `food`, `shopping`,
`photography`, `relaxation` and `hiddenGems`. Nested paths are supported only for
these scores. Arrays and the full `interests` object must be supplied completely;
this is replacement at a selected path, not recursive merge or JSON Patch.

SQL preserves the supplied string and array order in JSON. It does not trim or
infer geography, normalize case, select favourites from scores, or accept SQL
display labels instead of machine codes. For example, use `"public"`, not
`"Public transport"`. Unknown fields, SQL NULL and JSON null are rejected.

Cross-field checks use the patched current JSON. To change coupled attributes,
make calls in an order that remains valid after each call, optionally in one
transaction, or use the existing full-save operation. Selective changes do not
weaken full-save validation or extend the API's current request contract.

## Atomicity, identity and timestamps

Both writers use the same transaction-scoped advisory lock, namespaced by the
verified owner UUID. The selective writer reads and row-locks the Form only after
acquiring that lock. Under the default READ COMMITTED isolation, a waiting updater
patches the preceding committed Form, including a newly inserted/replaced Form.
Higher isolation levels can reject conflicts and require transaction retry.

The selective function never inserts/deletes Form, Trip, Interest, Travel_Style or
Practical_Preference rows. Scalar updates address only the corresponding column;
whole-interest and favourite updates address only their respective columns.
Unchanged Destination links are retained, removed links are deleted and new links
are inserted. Countries are a predefined catalogue and are never inserted or
deleted by either profile writer.

`form_id`, `user_id`, `created_at`, Auth users and archived profiles are preserved.
The private `set_form_updated_at()` trigger function runs BEFORE UPDATE OF json on Form,
setting `updated_at` and `last_active_at` from the database clock at the actual
answer update, including time spent waiting. Accepted same-value updates also
refresh both. Activity-only loads update `last_active_at` without changing
`updated_at`; see [retention](../operations/profile-retention.md). These timestamps are not
account age or optimistic version tokens.

Missing Forms or incomplete affected relational rows raise `P0002`. Missing
authentication raises `42501`; invalid paths/values fail with data exceptions.
Any failure, including one after the JSON update or Destination insertion,
rolls back JSON, timestamps and all affected relational changes together.

## Permissions and direction

Only `authenticated` can execute the SECURITY DEFINER public RPC. Its private
SECURITY INVOKER validation/mapping helper and trigger function are not executable
by application roles. Fixed catalog-first search paths and qualified table/helper
references prevent temporary object shadowing. Existing function-only write
restrictions, owner SELECT policies and account-deletion cascades remain intact.

Reverse synchronization (relational rows initiating changes to Form.json) remains
intentionally unimplemented. The supported direction is component JSON ->
Form.json and the affected relational rows. The timestamp trigger does not
decompose answers or create an alternative direct-table write path.

## Verification and rollout

```sh
npm run test:db
npm run test:db:concurrency
```

The component suite compares every supported path and enum option with the full
writer's relational output. It blocks Form/scalar-child insertion/deletion during
selective updates, checks retained Destination row identity, BIGINT text IDs,
timestamps, unrelated owners/data, invalid values, private-helper/direct-write
denial, temporary-object shadowing and late-failure rollback. The concurrency
suite uses disposable native PostgreSQL clusters and observes actual lock waits
for component/full saves in both orders, initial saves, distinct component updates,
failure rollback and overlapping selected countries across owners.

Apply this migration after the existing five migrations. It adds functions and one
Form UPDATE trigger, without changing existing rows or adding tables/columns.
An existing #14 application remains compatible. Existing databases need this new
migration before the RPC/manual example is available; use `npm run supabase:migrate`
for an existing localhost stack. Starting the UI alone does not install it. The
real local integration suite also checks this RPC with actual Auth tokens. No
hosted migration or component-editing UI is activated here.

Verified on 4 December 2026: 162 database checks (including subtests), 12 native
PostgreSQL concurrency checks, 4 real localhost integration tests and 67 unit tests
passed, together with typecheck, lint and whitespace checks. Applying the additive
migration to the running local stack preserved fingerprints of all application
tables, Auth users and archived records. Integration cleanup removed its own test
accounts and run-specific Locations.
