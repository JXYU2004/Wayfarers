# Country catalogue and trip name

`20261208000000_countries_trip_name.sql` renames `Location(location)` to
`Country(country)` and `Destination.location` to `Destination.country`, retaining
the existing foreign keys and one-Form-per-owner model. `Trip.trip_name` is
`TEXT NOT NULL`, with a nonblank constraint and no uniqueness constraint.
The JSON/API field is `tripName`; both SQL writers update its Trip column and
`Form.json` together. Questionnaire submission requires it, but drafts may be empty.

## Country source

The fixed 249-entry ISO 3166-1-based English country/territory snapshot was retrieved
on 8 December 2026 from the [DataHub country-list dataset](https://github.com/datasets/country-list/blob/main/data.csv).
It includes territories and geographic areas, not only sovereign states.
[ISO's maintained catalogue](https://www.iso.org/obp/ui/#search) is the standard
reference; the dataset supplies a reusable machine-readable baseline, not a claim
that every spelling exactly matches today's ISO entry.

The database Country table is authoritative. The UI uses the permitted hardcoded
snapshot in `src/modules/travel-profile/countries.json`, also used by browser/server
validation. A database test compares every name against the migration's seed list.
Maintain both in a reviewed migration when the catalogue changes. Never rename a
referenced country without updating Destination and Form JSON together.

The themed combobox matches country-name prefixes (ignoring case and surrounding
spaces) as the user types and opens below the input,
with arrow-key navigation, Enter selection and Escape dismissal. Tab accepts the
highlighted option (or first match) for a nonempty search and advances focus;
empty searches and Shift+Tab do not autocomplete. It keeps the existing destination tags/add/remove flow.
Only exact country matches (ignoring typed case and surrounding whitespace) can be
added; storage uses the catalogue spelling. Commas are part of country names.
Starting/ending locations remain free text. Legacy unsupported draft destinations
are retained for manual removal/reselection; missing names default to empty and
restored drafts return to the first invalid page.

## Upgrade

Apply migrations with the matching application before accepting writes. The new
migration refuses existing Destination values outside the catalogue and reports
them, rolling back the whole migration. Explicitly map unsupported destinations in
both relational rows and JSON, deduplicating per Form, before retrying. No geography
is inferred and no saved destination is discarded. Unreferenced old lookup strings
outside the catalogue are removed. Historical migrations/reference SQL remain intact.

Existing saved Forms receive `tripName: "Untitled trip"` and the matching Trip
column. Their IDs, answers, ownership and saved/activity timestamps are preserved.
New Forms start with a blank name that the user must fill in.

## Server startup

The migration seeds all countries immediately. On each Node server-instance start,
`src/instrumentation.ts` calls `src/lib/seed-countries.ts`. With a configured database
and server-only `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`), this
calls the argument-free `seed_countries()` RPC before the server handles requests.
Missing credentials skip startup reseeding; the migration-seeded catalogue remains
usable, including public-key-only local development. Configured seeding failures
fail startup instead of being ignored. Never expose this key in `NEXT_PUBLIC_*`.

The RPC can insert only its fixed list, uses `ON CONFLICT DO NOTHING`, and is
executable only by `service_role`. Repeated/concurrent starts are safe. No network
download of the source list occurs at startup. Normal saves, selective updates,
account cleanup and integration-test cleanup never write to Country. The obsolete
unused-location inspection/deletion scripts have been removed.

## Verification

`npm run test:db` checks catalogue equality, seeding permissions/idempotence,
foreign-key enforcement, writer isolation, name backfill, rollback and timestamps.
`npm run test:db:concurrency` checks owner locking and independent owners selecting
overlapping countries. Unit and browser suites cover validation, drafts and UI.
