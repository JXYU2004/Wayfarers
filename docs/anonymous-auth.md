# Anonymous profile saving

The browser establishes a Supabase anonymous user on first Save, or reuses its
existing session. The Next.js service independently verifies the cookie JWT with
`auth.getClaims()` before invoking storage. A publishable-key client carries that
user's token to the database; submitted owner IDs and legacy draft UUIDs never
establish identity. Session setup, cookie refresh, the UI and v1 drafts are unchanged
by #14.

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
   `20261204020000_form_components.sql`, then deploy the #14 application before
   reopening writes. Fresh installs apply all six migrations. Never rerun applied
   history. See the [schema rollout](form-schema.md#verification-and-rollout).
5. Save, edit and save again. Confirm one current Form per user, the same response
   UUID, a new internal Form ID, and replacement Form timestamps/answers. Reset alone
   must leave the stored Form unchanged. Verify owner isolation with a second user
   through both the application and direct Data API access.

The application does not apply migrations or hosted settings itself. An
application-only rollback to the retired RPC is incompatible with the cutover.
Loading on return (#8), owner-aware draft recovery (#10), and public-launch
CAPTCHA/throttling/retention (#11) remain separate work.

## Database behavior and legacy records

`public.form.user_id` references the existing `auth.users(id)` with ON DELETE
CASCADE and is unique. Deleting an Auth account removes its Form and all dependent
answers. Owned archived profiles cascade from the same account; shared Location
entries, unowned archive rows and other accounts remain intact.
`insert_or_update_form(p_json)` derives `auth.uid()`, serializes writes for that
owner and atomically replaces only their Form. Cascades remove its dependent rows;
shared Location entries and the Supabase user remain. Any failure restores the
previous complete Form. Missing/unknown ownership never claims legacy rows.

Application roles can execute the public factory but cannot directly mutate tables
or call its private helper. Owner-only SELECT RLS protects Form and its dependent
rows. Authenticated users can read shared Location strings as specified by #12.
The restricted `wayfarers_legacy.trip_profiles` archive preserves original records
and UUIDs, including unowned records. Retention policy still determines which users
may be deleted; ending/expiring a session does not delete its user or Forms.

The database entry point itself enforces ownership for direct Data API clients.
It does not require all authenticated traffic to traverse Next.js or reproduce all
application Zod rules. Additional non-bypassable validation/quotas belong to #11.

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

The UI and v1 draft format are unchanged. Legacy `profileId` and `sessionId` draft
values are not submitted as owner selectors or authentication credentials. Reset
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
defaults and must not be used as account age. #8 can load the current Form by verified
owner into this same response. #10 can use its Form timestamps for draft baselines;
#11 must use persistent account/archive metadata when evaluating identity age.

The separate [#15 component RPC](form-components.md) preserves Form identity and
creation time while a BEFORE UPDATE trigger refreshes updated_at. It uses the same
authenticated owner lock and function-only write restrictions, and is not called
by the questionnaire's full-save flow.

## Verification

Run unit, database, browser/authentication, lint, typecheck and build checks as
listed in the [integration guide](form-integration.md). Run the browser suites and
production build sequentially because they own the same Next.js output directory.

The authentication suite uses the real Supabase SDK, cookies and RSA signature/
expiry verification against a local protocol fixture. Its refresh tokens are
independent opaque test credentials, never user IDs. Its simulated storage is not
evidence of PostgreSQL RLS: the separate real PostgreSQL/WASM and multi-connection
PostgreSQL suites verify database roles, RLS and factory behavior.

`supabase/tests/trip_profiles_ownership.sql` targets the historical three-migration
schema only. Use `npm run test:db` and `npm run test:db:concurrency` after the cutover.
The [localhost integration test](local-supabase.md) additionally verifies the
actual Auth/Data API/database path through the survey. Hosted JWT/Data API settings
still need verification before a hosted release. See the [two security checks](form-integration.md#security-sanity-check).

Official references: [Supabase Next.js integration](https://supabase.com/docs/guides/auth/server-side/creating-a-client?framework=nextjs),
[anonymous sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous), and
[Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security).
