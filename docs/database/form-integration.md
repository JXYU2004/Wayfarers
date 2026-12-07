# Form application integration — issue #14

The existing survey now saves through `public.insert_or_update_form(p_json)`.
Production code changes are confined to the private `storage.ts` and its service
call in `server.ts`. The HTTP adapter, UI, draft format/logic, public TypeScript and
Zod response shapes, shared authentication infrastructure and triggers are unchanged.
SQL owns all questionnaire decomposition. A separate ownership fix in the existing
schema migration adds ON DELETE CASCADE from Auth users to Forms and owned archived
profiles, allowing account deletion to remove owned data automatically.

## Save contract

The HTTP request stays `{ profile: TravelProfile }` with the existing limits,
validation, cookie authentication, safe errors and no-store headers. After verified
JWT claims are obtained, storage submits the validated questionnaire as `p_json`.
It uses the same request-scoped user client and never sends an owner selector.

The SQL result is checked against the verified user UUID, then mapped into the
unchanged HTTP 200 response:

```ts
{
  profile: {
    id: data.user_id,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
    answers: data.json
  }
}
```

`id` means the existing Supabase user UUID. Timestamps and answers describe the
current Form. The internal BIGINT Form ID changes after full saves and retries;
it is never converted to a JavaScript number or exposed as the API id. Database
Form.json is not renamed. Original profile UUIDs/timestamps remain in the archive.

Repeated saves retain one current Form per owner through the #13 transaction and
owner lock. A failure preserves the prior complete form. Reset still changes only
local answers until another Save. The existing lost-session acknowledgement and
draft preservation behavior remain intact.

#8 loads the current Form for the verified owner into this same response through
`GET /api/trips` when a usable session exists. With unfinished local answers,
the server snapshot is held for an explicit resume-draft/load-saved choice;
otherwise it opens in editable review. Session inspection is recorded on page
opening; identity creation stays on Save after recorded absence.
#10 compares Form timestamps for saved baselines without treating the owner UUID
as a Form revision; see [shared draft recovery](../stage-1/draft-recovery.md). The separate
[#11 retention policy](../operations/profile-retention.md) records `Form.last_active_at` separately
from saved-answer timestamps and defines account/archive age handling.

## Verification

Run browser suites and the build sequentially; they share Next.js output files:

```sh
npm test
npm run typecheck
npm run lint
npm run test:db
npm run test:db:concurrency
npm run test:auth
npm run test:e2e
npm run supabase:start
npm run test:integration
npm run build
```

The unit suite checks exact whole-questionnaire arguments, response owner matching,
canonical JSON/timestamps, invalid responses and safe failures. The browser protocol
fixture models replacing Forms with BIGINT-safe IDs and independently generated
refresh credentials. Browser journeys cover retries, editing, reset, session reuse,
explicit recovery and the stable owner UUID shown through the unchanged UI.
Database tests exercise the actual PostgreSQL engine and separate connections.
The [localhost integration suite](../setup/local-supabase.md) also drives the real survey
through Next.js and real Supabase Auth/PostgREST into migrated PostgreSQL, with
no request interception or simulated database service.

Local verification on 4 December 2026: 67 unit tests, 38 database tests, 3 real
localhost integration tests, 5
PostgreSQL concurrency tests, 9 authentication browser tests and 10 survey browser
tests passed. Two existing desktop-only survey cases were skipped on tablet/mobile
by the suite's configuration. Lint, typecheck, whitespace checks and the production
build passed. Git diff inspection confirmed no changes to UI, drafts, response
types/validation, HTTP adapter or shared authentication code.

## Security sanity check

The agreed review has two acceptance criteria:

1. Leaked application records must not contain reusable authentication credentials,
   and their identifiers must not authenticate or impersonate the user.
2. Data access must require a valid Supabase session and enforce private-row ownership.

Evidence is collected at separate boundaries:

| Check | Evidence |
| --- | --- |
| Application rows do not carry platform credentials | Application-table schema inspection in disposable PostgreSQL and a real SQL canary test: injected access/refresh tokens, a secret key and session metadata are discarded; stored JSON is exactly the questionnaire. No application client reads privileged keys. |
| UUID/Form IDs and saved answers do not authenticate | Protocol tests replay leaked IDs/answers without a JWT, as bearer credentials and as a refresh credential; all are rejected. |
| Application verifies session before storage | Existing `getClaims()` validates signature and expiry; unit tests assert no RPC call on failed/missing authentication. Browser tests use the actual installed SDK with tampered JWTs and a signed-but-expired JWT whose cookie falsely claims freshness. |
| Owner isolation survives forged row IDs | Two independently authenticated browser contexts submit the other owner's UUID/Form ID; only the caller's Form changes. Real SQL tests deny stranger reads by known Form ID and ignore forged submitted ownership. |
| Direct database path requires authenticated privileges | Real SQL roles deny anon reads/writes/RPC execution even with a supplied victim claim; authenticated callers with no subject cannot read private rows or save. Private-helper calls, direct table mutations and archive access remain denied. |

The protocol fixture has fake Auth/storage endpoints and is test-only. Its private
RSA key, credential map and administrative test routes exist only in that process.
It provides real SDK/JWT verification evidence, not proof of hosted PostgREST.
PGlite's role tests simulate claims after the trusted JWT boundary; they do not
validate JWTs themselves. Together these cover the checked-in application and SQL.

The real localhost suite independently passed a browser save/read/replacement
journey, related-row checks, Reset preservation, denied missing/forged credentials,
second-owner isolation and denied direct writes/private-helper access. Its report
contains non-secret record references only.

The reviewed scope is live application tables and the write path; no hosted database
export or Supabase-managed credential store was inspected. This is a targeted check
of the two criteria, not a claim that arbitrary questionnaire text can never contain
a secret entered by its author.

Issue #24 added [verified hosted setup and a repeatable check](../setup/hosted-supabase.md#verified-wayfarers-project--issue-24)
on 7 December 2026. The ignored `.env.local` now connects the local application to
the Wayfarers hosted project. Two real anonymous-user sessions verified owner-only
Form/child reads, denied forged ownership, denied direct mutations/private-helper/
archive access, and rejection of missing/invalid credentials. The publishable key
alone cannot read private data. The verification uses no service-role key.
Browser save, edit and reload also passed; synthetic accounts and owned records
were removed afterwards. The main deployment subsequently passed deployed-origin
save/edit/reload and ownership checks with the same hosted Supabase and Redis.
A valid signed JWT was not held until expiry; that remains a release check.
The localhost suite retains its separate local-only cleanup guard.

References: [Supabase verified server claims](https://supabase.com/docs/guides/auth/server-side/creating-a-client?framework=nextjs),
[owner RLS](https://supabase.com/docs/guides/database/postgres/row-level-security),
and the [factory contract](form-factories.md).

## Deployment

Stop writes, back up, dry-run the legacy cutover, apply unapplied migrations through
`20261207000000_recommendation_generations.sql`, deploy this application and run the hosted
checks before reopening writes. See [authentication setup](../stage-1/anonymous-auth.md).
Committing repository files does not deploy the app or apply hosted migrations;
apply infrastructure changes explicitly. The already-applied recommendation migration
is retained as an infrastructure record; the current sample dashboard does not
use recommendation storage. The approved cleanup does not alter hosted schema or data.
