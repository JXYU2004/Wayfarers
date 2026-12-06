# Stage 1 Form schema — issue #12

This is the database schema/data cutover for the approved design. The original
suggestion is preserved unchanged in
[`supabase/reference/stage-1-database.original.sql`](../../supabase/reference/stage-1-database.original.sql).
That file is a reference, not an executable migration. The new migration is
[`20261204000000_form_schema.sql`](../../supabase/migrations/20261204000000_form_schema.sql).

## Release boundary

**Do not apply this migration to the current application outside a coordinated
write-maintenance window.** It intentionally removes `save_my_trip_profile` and
disables direct application writes. The [SQL factories](form-factories.md) are
provided by issue #13; [application integration](form-integration.md) is #14.
Keep writes closed until both are deployed and verified.
There is no permissive interim writer and no second writable copy of the answers.

The #12 change alone leaves the historical application incompatible with the
cutover. The #14 application now calls the #13 factory and requires its first five
migrations. Fresh installs also include the additive #15 component migration.
UI and draft code remain unchanged. `supabase db push`
on this branch includes the cutover; it is not a command for updating an otherwise
unchanged running application.

## Relationships

```mermaid
erDiagram
    AUTH_USERS ||--o| FORM : owns
    FORM ||--o{ INTEREST : contains
    FORM ||--o| TRIP : describes
    FORM ||--o| TRAVEL_STYLE : contains
    FORM ||--o| PRACTICAL_PREFERENCE : contains
    TRIP ||--o{ DESTINATION : includes
    LOCATION ||--o{ DESTINATION : referenced_by

    FORM {
        bigint form_id PK "generated; replaceable"
        uuid user_id FK,UK "existing Supabase owner"
        jsonb json "authoritative questionnaire"
        timestamptz created_at
        timestamptz updated_at
    }
    INTEREST {
        TRAVEL_INTERESTS type PK
        bigint form_id PK,FK
        int score
        boolean top_3
    }
    TRIP {
        bigint form_id PK,FK
    }
    DESTINATION {
        varchar location PK,FK
        bigint form_id PK,FK
    }
    LOCATION {
        varchar location PK
    }
    TRAVEL_STYLE {
        bigint form_id PK,FK
    }
    PRACTICAL_PREFERENCE {
        bigint form_id PK,FK
    }
```

Names in the suggested SQL are unquoted. PostgreSQL therefore stores `Form` as
`public.form`, `Interest` as `public.interest`, and so on. The migration retains
those names and `form_id`. `Form.user_id` directly references the already-existing
`auth.users(id)` with NOT NULL and UNIQUE constraints and ON DELETE CASCADE.
Deleting the Auth account removes its Form and all cascading answer rows; ending
an authentication session does not delete the account or Form. There is no additional
public Profile/trip_profiles table or profile_id relationship. Children inherit
ownership through Form and SELECT RLS policies; they have no independently
supplied owner column. The original application profile UUIDs remain preserved in
the legacy archive, not reinterpreted as Supabase user IDs.

The follow-up `20261205010000_form_activity.sql` migration adds
`Form.last_active_at` for successful loads and saves. It preserves historical
activity without changing saved-answer timestamps and removes the former private
activity table. See [retention and upgrade details](../operations/profile-retention.md).

The diagram shows what the schema itself enforces: at most one form per user,
and at most one Trip/Travel_Style/Practical_Preference per form. The #13 factory
creates complete related records; foreign keys alone do not require a parent
to have all child records. A Supabase user/session can exist before any form save.

## Destination decision

Countries **and cities** can be destinations. The approved adjustment is
`Country(country)` -> `Location(location)` and
`Destination.country` -> `Destination.location`. All other reference names remain.

Location accepts nonblank strings up to 120 characters, matching the current
destination input. It is populated from exact distinct values in owned legacy
profiles, without a country seed list, geocoding, case folding, or inferred country.
For example `Japan`, `Kyoto, Japan`, and `Osaka, Japan` are three distinct entries.
Starting/ending locations remain separate Trip fields. The #13 factories add
new shared Location values as part of their transaction.

The relational destination key remains `(location, form_id)`; it represents
membership, not order. The exact array order is retained in `Form.json`.
Deleting a Form cascades through its Trip and Destination records but preserves
shared Location entries. Removing unused lookup values is not part of this issue.

## Conversion and ownership

The migration runs as one transaction with an exclusive lock on the old table:

1. Remove the old write RPC so its composite return type cannot expose archived
   rows or keep the old write path callable.
2. Move the original `trip_profiles` table into the restricted
   `wayfarers_legacy` schema. Preserve every original row and column, including
   unowned records. Revoke schema/table access from PUBLIC, anon, authenticated
   and service_role; database administrators retain maintenance access.
3. Create the new public schema. Reference existing Supabase users directly from
   Form; do not create authentication users or a separate profile identity table.
4. Convert each owned legacy record into one Form with its original user_id,
   a generated BIGINT, complete questionnaire JSON, and existing timestamps.
   Populate all related rows using explicit maps.
5. Enable owner-only SELECT RLS and grant no application writes. Existing legacy
   triggers stay attached to archived records; they do not define a new live profile.

The archive is nonexposed historical storage, not a supported second representation
for application writes. Both owned and unowned source records remain intact.
Its auth.users foreign key also uses ON DELETE CASCADE, so deleting an account
removes that owner's archived profiles without blocking deletion of the live Form.
Unowned archive rows and other owners' records remain during this migration.
The [90-day retention policy](../operations/profile-retention.md) defines subsequent cleanup;
the administrator installs its schedule separately after a preview.
Nothing is automatically deleted when authentication sessions end.

If an owned record cannot be represented faithfully, the migration reports the
profile UUIDs and rolls back. Preflight covers blank/oversized/duplicate destinations,
unknown interest keys, noninteger/out-of-range scores, and favourites with no score.
It does not infer missing answers or repair them silently. The original table and
RPC remain intact after rollback. Review/repair the source records explicitly and
retry; do not disable constraints or claim unowned records to get past a failure.

## Field mapping

The JSON document keeps existing application keys and machine values. Relational
enum columns use the readable labels from the suggested SQL.

| Original column         | Form.json key          | Relational destination                              |
| ----------------------- | ---------------------- | --------------------------------------------------- |
| destinations            | destinations           | Destination.location / shared Location.location     |
| departure_date          | departureDate          | Trip.departure_date                                 |
| return_date             | returnDate             | Trip.return_date                                    |
| travellers              | travellers             | Trip.number_of_travellers                           |
| companions              | companions             | Trip.travel_companions                              |
| starting_location       | startingLocation       | Trip.starting_location                              |
| ending_location         | endingLocation         | Trip.ending_location                                |
| transport               | transport              | Trip.transport_preference                           |
| interest_scores         | interests              | Interest.type / score                               |
| top_interests           | topInterests           | Interest.top_3                                      |
| travel_pace             | pace                   | Travel_Style.travel_pace                            |
| adventure_level         | adventureLevel         | Travel_Style.adventure_level                        |
| tourist_preference      | touristPreference      | Travel_Style.tourist_preference                     |
| daily_schedule          | dailySchedule          | Travel_Style.daily_schedule                         |
| free_time_preference    | freeTime               | Travel_Style.free_time_preference                   |
| style_notes             | styleNotes             | Travel_Style.additional_travel_instructions         |
| budget                  | budget                 | Practical_Preference.budget_preference              |
| accommodation           | accommodation          | Practical_Preference.accommodation_preference       |
| max_daily_travel_time   | dailyTravelTime        | Practical_Preference.max_daily_travel_time          |
| walking                 | walking                | Practical_Preference.walking_preference             |
| visited_places          | visitedPlaces          | Practical_Preference.previously_visited_places      |
| activities_to_avoid     | avoidActivities        | Practical_Preference.activities_to_avoid            |
| additional_instructions | additionalInstructions | Practical_Preference.additional_travel_instructions |

Machine-to-enum mappings are explicit CASE expressions in the migration, with a
migration-only interest dictionary. Examples: `solo` -> `Solo`, `public` ->
`Public transport`, `midrange` -> `Mid-range`, `1to2` -> `1–2 hours`, and
`hiddenGems` -> `Hidden gems & local discoveries`. JSON keeps the original codes.
These mappings are backfill code, not an additional callable save implementation.

The Trip date constraint preserves the reference's `departure_date <= return_date`;
the application continues its stricter return-after-departure validation. No new
SQL questionnaire validation framework is introduced. Simple reference constraints
and existing application validation serve their respective roles.

## Functions, triggers and subsequent work

Issue #12 does not add the #13 factories, #8 retrieval function, or #15 component
writer. The only active application reads after migration are owner-scoped table
SELECTs; archive reads and all ordinary role writes are denied.

Full-save Form timestamps use insertion defaults. The subsequent
[#15 migration](form-components.md) adds a Form BEFORE UPDATE timestamp trigger
alongside in-place component updates. Existing legacy
profile triggers are retained only with the archived table.

Full saves in #13 preserve the Supabase user but delete their old Form and
insert a new one in one serialized transaction. New form IDs/timestamps must not
be confused with the existing Supabase user UUID. The factory serializes BIGINT
form IDs as decimal strings to avoid JavaScript precision loss. The #14 API keeps
its existing envelope: id is the Supabase user UUID, answers is Form.json, and
timestamps belong to the current Form. The BIGINT form_id stays
internal; no duplicate ownership table is introduced.

```sql
-- Reverse synchronization (relational rows -> Form.json) is not implemented.
-- Supported write direction: JSON -> Form.json -> relational rows.
-- Keeping one direction simplifies validation and dependency handling.
-- RLS separately enforces ownership and access.
```

## Verification and rollout

Run `npm ci` and `npm run test:db`. This uses PGlite's actual PostgreSQL engine in
memory with minimal Supabase-compatible roles/auth.uid(), not mocked SQL. It checks
fresh migrations, owned-data conversion, JSON and relational values, original
timestamps/UUIDs, unclaimed legacy data, RLS, denied writes, cascades, uniqueness,
and complete rollback on incompatible input. It needs no hosted credentials.
It does not prove hosted Auth integration or PostgREST configuration. The #13
[factory checks](form-factories.md#verification-and-release) add multi-backend
concurrency verification through `npm run test:db:concurrency` against a disposable
local PostgreSQL cluster. Run hosted release checks with the compatible #14 application before reopening writes.

`supabase/tests/trip_profiles_ownership.sql` targets the historical three-migration
schema and its old RPC. Run it before the Form migration when auditing that version;
it is not the post-cutover suite. The #14 browser Auth protocol fixture models the factory response and Form replacement;
its storage remains simulated. Real SQL behavior is checked by the database suites.

For an existing deployment: stop writes, take a backup, dry-run the migration on a
disposable copy, resolve any reported source data, then apply the cutover with the
#13 factories/#14 application. Verify first save, replacement, unchanged Supabase user UUID,
new form ID, JSON/row consistency, failed-save rollback, owner isolation and denied
old writes before reopening traffic. An application-only rollback to the old RPC
is not compatible; preserve the backup and coordinate any database rollback. This
repository change does not apply migrations or change a hosted Supabase project.
