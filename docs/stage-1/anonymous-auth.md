# Anonymous profile saving

Opening the configured survey inspects the existing Supabase session and records
whether identity is available, absent or lost, without creating a user. Save
creates an anonymous identity only after recorded absence, then sends the answers.
The Next.js service independently verifies the cookie JWT with
`auth.getClaims()` before invoking storage. A publishable-key client carries that
user's token to the database; submitted owner IDs and legacy draft UUIDs never
establish identity. Cookie refresh is unchanged; [v2 drafts and legacy migration](draft-recovery.md) stay private to the profile module.

The application remains a modular monolith: the thin HTTP adapter calls the public
travel-profile server interface, and persistence remains in its private server-only
storage module. Shared infrastructure owns Supabase clients and authentication.
Request limits, origin checks, safe errors and no-store responses remain in place.

## Configure and deploy

1. Enable anonymous sign-ins in Supabase and obtain the project URL and publishable key.
2. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, as shown
   in `.env.example`. Set these public variables before building and when running the
   application. Secret/service-role keys are not used for normal requests.
3. For an existing deployment, stop writes, back up and dry-run the cutover on a
   disposable copy. Resolve reported legacy incompatibilities explicitly.
4. Apply unapplied migrations in filename order through
   `20261205010000_form_activity.sql`, then deploy the application before
   reopening writes. Fresh installs apply all six migrations. Never rerun applied
   history. See the [schema rollout](../database/form-schema.md#verification-and-rollout).
5. Save, edit and save again. Confirm one current Form per user, the same response
   UUID, a new internal Form ID, and replacement Form timestamps/answers. Reset alone
   must leave the stored Form unchanged. Verify owner isolation with a second user
   through both the application and direct Data API access.

The application does not apply migrations or hosted settings itself. An
application-only rollback to the retired RPC is incompatible with the cutover.
Loading on return (#8) and owner-aware draft recovery (#10) share the existing
Save envelope and [draft lifecycle](draft-recovery.md). See [Save limits and retention](../operations/profile-retention.md)
for #11 counter configuration and scheduled cleanup. CAPTCHA remains deferred.

## Database behavior and legacy records

`public.form.user_id` references the existing `auth.users(id)` with ON DELETE
CASCADE and is unique. Deleting an Auth account removes its Form and all dependent
answers. Owned archived profiles cascade from the same account; shared Country
entries, unowned archive rows and other accounts remain intact.
`insert_or_update_form(p_json)` derives `auth.uid()`, serializes writes for that
owner and atomically replaces only their Form. Cascades remove its dependent rows;
shared Country entries and the Supabase user remain. Any failure restores the
previous complete Form. Missing/unknown ownership never claims legacy rows.

Application roles can execute the public factory but cannot directly mutate tables
or call its private helper. Owner-only SELECT RLS protects Form and its dependent
rows. Authenticated users can read the shared Country catalogue as specified by #12.
The restricted `wayfarers_legacy.trip_profiles` archive preserves original records
and UUIDs, including unowned records. The [90-day inactivity policy](../operations/profile-retention.md) determines which anonymous users
may be deleted; ending/expiring a session does not delete its user or Forms.

The database entry point itself enforces ownership for direct Data API clients.
It does not require all authenticated traffic to traverse Next.js or reproduce all
application Zod rules. #11 limits only the Next.js API; direct Data API/function
quotas and additional sign-in protection remain outside its scope.

## Sessions, drafts and retries

Authentication tokens are persisted in cookies through `@supabase/ssr`. Proxy
refresh copies updated cookies to the downstream request and browser response.
The protected operation independently verifies claims; its responses are no-store.
The existing browser helper deduplicates session initialization within a tab and
uses Web Locks across tabs when available. Database writes additionally serialize
per verified owner, including first saves with no existing Form.

A network or refresh error preserves the draft. An unrecoverable previous session
requires the existing **Start a new session and save this draft** action to establish
a new identity. It cannot restore the previous owner's access. Clearing all site
data removes credentials and the previous-identity marker, yielding a fresh visitor.
Anonymous profiles do not automatically appear on another device.

V2 drafts record verified ownership and a saved baseline. V1 `profileId` and
`sessionId` values are used only for legacy validation, never as authentication
credentials or owner selectors. Reset
changes only local answers until another Save succeeds.

`POST /api/trips` still accepts `{ profile: TravelProfile }` and returns HTTP 200:

```ts
{
  profile: {
    id: row.user_id,           // Stable Supabase user UUID
    createdAt: row.created_at, // Current replacement Form
    updatedAt: row.updated_at,
    answers: row.json
  }
}
```

Storage validates this response and checks `row.user_id` against the verified JWT
subject. The internal BIGINT `form_id` is not exposed in this envelope or converted
to a JavaScript number. No live profile table or separate profile timestamps exist.

If a response is lost, retrying replaces the Form again under the same owner and
leaves at most one current Form. Last successful save wins, including older-answer
retries; there is no stale-write prevention. Full-save Form timestamps use database insertion
defaults and must not be used as account age. #8 loads the current Form by verified
owner into this same response. #10 uses its Form timestamps for draft baselines;
#11 records activity in `Form.last_active_at` separately from saved-answer
timestamps and uses persistent account/archive metadata when evaluating identity age; see [the retention guide](../operations/profile-retention.md).

The separate [#15 component RPC](../database/form-components.md) preserves Form identity and
creation time while a BEFORE UPDATE trigger refreshes updated_at. It uses the same
authenticated owner lock and function-only write restrictions, and is not called
by the questionnaire's full-save flow.

## Page opening and retrieval — issue #8

The page invokes `inspectAnonymousSession()` on opening, including when there
are half-filled local answers but no Auth session yet. It records the result in
memory: available, absent or lost. A failed check stays unknown rather than
becoming absence. Local draft UUIDs never count as a previous authenticated
identity. First visits and unsaved return visits create no Auth user or Form.
When Save sees recorded absence, it invokes `ensureAnonymousSession()`; that
helper rechecks under its cross-tab lock before creating a user, so another tab's
new session can be reused. Shared authentication verifies owner identity through
`auth.getUser()` before attaching or saving drafts, including when no Form exists.
Lost/unknown states never silently create users; explicit recovery remains available.

After session inspection, `GET /api/trips` retrieves the current Form when a
usable session exists. With unfinished local answers and a saved Form, the UI
offers **Resume unfinished answers** or **Load saved version**. Editing, Save and
draft autosaving pause until selection. Resume keeps the local answers and draft;
Load restores the server answers into editable review and clears the local draft.
Neither choice changes the database. Matching pre-auth drafts remain editable
without creating an identity. Unknown legacy drafts require explicit confirmation;
other owners’ drafts are retained separately. Changed saved baselines carry a
warning in the same choice UI. See [draft recovery](draft-recovery.md). Without unfinished local answers,
the saved Form opens directly. The route calls the public
server interface; private storage reads `form.json` with the user-scoped client
and owner-only RLS. Answers and metadata use the same validated envelope as Save.
Only a successful authenticated no-row query returns `profile: null`. Duplicate
rows, invalid stored data and query failures are safe errors. All responses are
no-store. No schema migration or profile selector is needed.

Inspection/retrieval failures retain answers and offer retry. Retrying preserves
in-memory edits, including when local storage is unavailable. Lost previous
credentials do not silently create a replacement identity or show a page-load
recovery warning. The existing explicitly acknowledged recovery action remains
available after a rejected Save. The server independently verifies credentials
on every GET/POST; the page's recorded state never authorizes database access.

## Verification

Run unit, database, browser/authentication, lint, typecheck and build checks as
listed in the [integration guide](../database/form-integration.md). Run the browser suites and
production build sequentially because they own the same Next.js output directory.

The authentication suite uses the real Supabase SDK, cookies and RSA signature/
expiry verification against a local protocol fixture. Its refresh tokens are
independent opaque test credentials, never user IDs. Its simulated storage is not
evidence of PostgreSQL RLS: the separate real PostgreSQL/WASM and multi-connection
PostgreSQL suites verify database roles, RLS and factory behavior.

`supabase/tests/trip_profiles_ownership.sql` targets the historical three-migration
schema only. Use `npm run test:db` and `npm run test:db:concurrency` after the cutover.
The [localhost integration test](../setup/local-supabase.md) additionally verifies the
actual Auth/Data API/database path through the survey. Hosted JWT/Data API settings
still need verification before a hosted release. See the [two security checks](../database/form-integration.md#security-sanity-check).

Official references: [Supabase Next.js integration](https://supabase.com/docs/guides/auth/server-side/creating-a-client?framework=nextjs),
[anonymous sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous), and
[Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security).
