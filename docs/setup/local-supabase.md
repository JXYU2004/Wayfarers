# Real Supabase tests on localhost

The repository can run a real local Supabase stack: PostgreSQL, Auth, PostgREST and
the API gateway. No cloud project or Supabase account is needed. This is separate
from the protocol fixture used by `npm run test:auth`.

## Windows setup

This workspace already has Ubuntu 26.04 under WSL 2. The helper uses that existing
distribution and Supabase CLI 3.5.0's experimental native Linux runtime, so Docker
Desktop is not required. Supabase currently supports native Linux on amd64/arm64;
this helper downloads the amd64 CLI used in this workspace. Other Windows machines
need a compatible Ubuntu WSL installation before using it.

From the repository root in PowerShell:

```powershell
npm run supabase:start
npm run test:integration
```

The first command downloads the official Linux CLI into the user's cache if needed,
verifies its published SHA-256 checksum, and starts only the services needed here.
The service downloads are also checksum-verified by Supabase. No elevated Linux
account or global CLI installation is used. First startup needs network access;
later starts reuse downloaded binaries and local database data.

The helper runs against this checkout's local stack. It applies the repository
migrations on first creation, including the Form cutover and factory functions,
and enables anonymous sign-ins from `supabase/config.toml`. `supabase/supabase.lock`
pins service artifacts. The native runtime stores its data under the WSL user's
`~/.supabase/stacks/` and caches binaries under `~/.supabase/cache/stack`.

Only the local API URL and publishable key are written to ignored `.env.local`.
Full status JSON, tokens and privileged keys are not saved in the repository.
The helper refuses to overwrite an existing nonlocal project URL in `.env.local`.
Local endpoint ports are assigned by Supabase and stay stable for this stack;
use the reported endpoint rather than assuming port 54321.

When new SQL migrations are added to an existing stack, apply them without
resetting the database:

```powershell
npm run supabase:migrate
```

The pinned CLI's migration command targets the current local stack. This helper
never supplies a remote target and retains existing accounts and saved Forms.
The #15 migration adds selective component updates and a Form timestamp trigger;
it does not rewrite existing answers. See [component contracts](../database/form-components.md).

## Use the survey yourself

```powershell
npm run supabase:start
npm run dev
```

Open `http://localhost:3000`, enter a fictional questionnaire and Save. This uses
real session authentication and the migrated database. The response still contains
the Supabase user UUID, Form timestamps and JSON answers. The database's replaceable
Form ID remains internal to the application.

The automated integration suite starts its own Next.js server on port 3002 and
does not intercept `/api/trips` or replace Supabase endpoints. Run it separately
from the other browser suites/build, which share Next.js output files.

## What the real integration test verifies

`tests/integration/saving.spec.ts` types into the actual survey and saves through
Next.js to Supabase. It then uses the browser's real session to read the database
and verify:

- The response UUID matches the verified Supabase user.
- Form.json matches the entered questionnaire and both returned timestamps match.
- Interest, Trip, Destination, Travel_Style and Practical_Preference rows exist.
- Editing and saving replaces the Form and cascades away the previous children.
- Reset alone preserves the saved Form.
- Missing credentials and bearer values containing leaked user/Form IDs are denied.
- A second real anonymous user cannot read the first user's Form or select them as
  owner by submitting forged IDs.
- Direct table mutations and private-helper access are denied.

`tests/integration/components.spec.ts` separately exercises selective updates with
real Auth tokens: nested scores, favourites, destination additions/removals,
stable Form identity/timestamps, rejected invalid values, owner isolation and
denied direct mutations/private helpers. Apply pending local migrations first.

The test reads BIGINT Form IDs as decimal text, so verification never loses numeric
precision. HTTP traces are disabled to avoid recording session credentials. The
test report attaches only non-secret record IDs and verification booleans.

Tests create fictional Forms, anonymous users and uniquely named destinations in
this local stack. Each scenario runs inside a cleanup scope that removes its own
Forms/dependent rows, anonymous users and unreferenced run-specific Location rows
in a transaction, including when an assertion fails. Browser signups are observed
so an account can be cleaned even if its first save fails. Existing user IDs are
protected, and cleanup refuses Forms with an unexpected test marker.

Cleanup deletes its test Auth users; foreign keys cascade their Forms and answer
rows. An account deletion also removes that owner's archived profiles. Session
expiry/logout does not delete accounts or saved Forms.

Cleanup uses a localhost-only PostgreSQL administrator connection in the test
harness. Application requests still use the publishable key and authenticated user;
table/helper privileges are unchanged. PostgreSQL 18's local psql executable is used
by default; set PG_BIN to its containing directory if installed elsewhere.

The suite rejects non-local project URLs. This scoped teardown is separate from
application retention/user cleanup; it does not change the UI or drafts. Manual
survey saves remain available for inspection. A force-killed test process cannot
guarantee that finally blocks execute; identify a leftover run by its unique marker
instead of clearing shared tables or unrelated users.

## Stop and resume

For pgAdmin queries and one-account deletion, see
[`tests/manual-testing/`](../../tests/manual-testing/README.md). The SQL helpers are
session-local and operate only when explicitly loaded/called in Query Tool.

```powershell
npm run supabase:status
npm run supabase:migrate
npm run supabase:stop
npm run supabase:start
```

Stopping retains database contents. Restarting uses the same local stack and
refreshes the public application configuration. Git branch or project-directory
changes can select a different stack; Supabase reports its endpoint on startup.

Verified in this workspace: the real browser-to-PostgreSQL integration test and a
separate simulated-failure cleanup check passed on 4 December 2026. Both verify
their cleanup against actual PostgreSQL. This establishes local integration;
hosted project settings still need checking separately before a hosted release.

References: [Supabase native runtime](https://supabase.com/docs/guides/local-development/docker-and-native-runtimes),
[local stack lifecycle](https://supabase.com/docs/guides/local-development/running-multiple-local-projects).
