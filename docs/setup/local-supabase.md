# Real Supabase tests on localhost

The repository can run a real local Supabase stack: PostgreSQL, Auth, PostgREST and
the API gateway. No cloud project or Supabase account is needed. This is separate
from the protocol fixture used by `npm run test:auth`.

## Issue #62 real Supabase integration — 26 December 2026

**Local integration passed: 15 cases, no failures or skips.** Tested
`stage-2-AI-integration` commit `da7e4144524479058ab8f2ceb0e9acaa1c029e93`,
which contains the expiry fix and bookmarks/history integration. No application,
migration, test, package manifest or lockfile changes were needed.

Environment: Windows PowerShell, Node.js 24.15.0, npm 11.14.1, Next.js 16.4.6,
Playwright 1.65.1 and Chromium 159.0.8154.6 (revision 1255). Supabase CLI 3.5.0
ran its native services under Ubuntu 26.04 LTS in WSL 2: PostgreSQL 17.12,
Auth v2.199.0 and a responding PostgREST API. The Windows PostgreSQL client was
18.6. Auth health and the PostgREST OpenAPI endpoint returned HTTP 200.

The local API was `http://127.0.0.1:26715`, with PostgreSQL on loopback port
`25505`. These are this run's endpoints; obtain current values from the CLI.
The database started empty. All 20 repository migration versions exactly matched
the applied versions; the local migration command succeeded with none pending:

```text
20261201000000  20261203000000  20261203010000  20261204000000
20261204010000  20261204020000  20261205000000  20261205010000
20261208000000  20261209000000  20261209010000  20261209020000
20261209030000  20261210000000  20261211000000  20261213000000
20261214000000  20261218000000  20261223010000  20261226000000
```

Read-only definition checks confirmed the four-minute expiry policy, removal of
`clear_interrupted_recommendation_work()` and denial of authenticated-browser
execution of generation admission. The expiry case exercised the actual policy
through Auth, HTTP and PostgreSQL rather than a protocol fixture.

### Setup and commands

Dependencies were restored from the committed lockfile:

```powershell
npm ci --ignore-scripts
$env:PLAYWRIGHT_SKIP_BROWSER_GC = '1'
npx --no-install playwright install chromium
```

Used the [direct native startup](#stage-263-prerequisites-59) with `--frozen`,
then the [process-only connection/service-key setup](#recommendation-integration-coverage-59-item-2).
The CLI command for pending migrations was `migration up --output-format json`,
without a remote target. The local service key stayed in process memory;
`SUPABASE_SERVICE_ROLE_KEY` was blanked to avoid an inherited fallback,
`GEMINI_API_KEY` was blank and `NEXT_TELEMETRY_DISABLED` was `1`.

| Command                                                                                                                                      | Result                            |
| -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `npm run test:integration -- tests/integration/recommendations.spec.ts --grep expired --output "$env:TEMP\wayfarers-issue62-expiry-da7e414"` | 1 passed, no skips; 11.9 seconds  |
| `npm run test:integration -- --output "$env:TEMP\wayfarers-issue62-integration-da7e414"`                                                     | 15 passed, no skips; 41.4 seconds |

The full run covered real survey saves/component updates, cleanup on failure,
authentication/ownership, request/profile consistency, immutable snapshots,
newest-content/LRU behavior, admission/finalization, cancellation, history and
bookmark persistence/isolation. Actual browser cases exercised fourth-set
eviction on return and an old HTTP response delayed across newer saves.

The expiry case verified that unexpired work remains in progress and blocks
saving; a status read recovers expired work without changing its token balance;
late output is rejected; an unchanged save retains the request; and retry uses a
new work ID and can complete. Existing native concurrency evidence remains in
the #59 record below; it is not substituted for these real Supabase results.

Setup-only launches initially matched no tests with a multiword filter and then
failed because Chromium was missing. An initial dependency install also selected
newer range-compatible versions; `npm ci` restored the committed versions before
the passing runs. No application assertions failed. Nonblocking output included
WSL's user-session warning, Next.js's parent-lockfile warning and terminal color
warnings.

Post-run SQL confirmed zero test Auth users, Forms, requests, recommendations,
saved places and quota rows, matching the empty baseline. Hash checks confirmed
`.env.local` was unchanged. HTTP traces were disabled; the final output directory
contained only Playwright's result-status JSON. No credentials were recorded,
and no live Gemini call or hosted write occurred.

This completes #62's real local Supabase integration work. Hosted configuration,
migration definitions/application, deployment and smoke verification remain
separate, unverified release gates in the
[readiness record](vercel-deployment-readiness.md#generation-expiry-implementation-59-26-december-2026).

## Issue #59 expiry verification — 26 December 2026

The expiry implementation is on `2.7.1-saved-places-integration`, based on
`6d4d351`. The full-suite results below cover commit `26d68eb` before the
pre-deployment simplification described below. These results
are separate from the historical 20 December Stage 2.6 verification below.

Environment: Linux, Node.js 22.23.2, npm 10.9.8, installed Chromium and native
PostgreSQL 18 (`PG_BIN=/usr/lib/postgresql/18/bin`). No hosted data or live Gemini
calls were used. The new migration is applied only to disposable test databases.

| Check                                                                                                   | Result                                                                           |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `npm test -- --maxWorkers=2`                                                                            | 617 passed across 28 files                                                       |
| Full `test:db` file list with `node --test --experimental-test-isolation=none --test-concurrency=1`     | 250 passed; no skips                                                             |
| Full `test:db:concurrency` file list with `PG_BIN` and `node --test --experimental-test-isolation=none` | 21 passed; no skips                                                              |
| `npm run test:auth`                                                                                     | 127 passed; no skips                                                             |
| `npm run test:e2e`                                                                                      | 134 passed; four existing desktop-only duplicate sweeps skipped on tablet/mobile |
| `npm run build` with process-only Supabase/Gemini settings blanked                                      | Passed                                                                           |
| `npm run lint`, `npm run typecheck`                                                                     | Passed                                                                           |

Both review passes completed; the timing-policy finding was corrected and its focused test passed. Formatting and diff checks passed. The four responsive skips are existing desktop-only checks that passed in the desktop project.

The native concurrency cases prove competing expiry/retry admission reserves once,
expiry after an owner-lock wait rejects late finalization, and expiry during result
insertion rolls back output. Focused database cases cover attempt deadlines, owner
isolation, immutable deadlines, status recovery, full/selective saves, admission,
cancellation and unchanged accounting. The timing check compares the database
policy with the actual route/browser budget exports. Browser/Auth transport
fixtures remain distinct evidence from real Supabase.

**Pre-deployment simplification:** Stage 2 has not been deployed. The expiry
migration now drops the old startup RPC and omits legacy-attempt backfill/grace.
All admitted work IDs require a paired expiry. Rechecked the generation and full
migration-chain suites (26 passed), native generation concurrency (five passed),
ESLint, TypeScript, formatting and diff checks. Both review passes found no issues.
The full-suite counts above remain the earlier `26d68eb` baseline; application/UI
code did not change in this simplification.

**Real local Supabase was unverified during this #59 attempt.**
`npm run test:integration -- --list` stops at the configuration guard because this
checkout has no configured real local URL/publishable key. The existing local-stack
helper also expects Windows/WSL tooling. A focused real-stack expiry case is added,
but was not executed; a disposable PostgreSQL cluster does not substitute for Auth
and PostgREST integration. This remaining verification has moved to #62 and no
longer blocks closing implementation issue #59. No additional integration pass is
claimed by that scope change. Hosted settings, migrations, deployment and smoke
checks also belong to #62. The later [#62 integration run](#issue-62-real-supabase-integration--26-december-2026)
above supplies the real-stack results; the limitation here records the earlier attempt.

## Windows setup

This workspace already has Ubuntu 26.04 under WSL 2. The helper uses that existing
distribution and Supabase CLI 3.5.0's experimental native Linux runtime, so Docker
Desktop is not required. Supabase currently supports native Linux on amd64/arm64;
this helper downloads the amd64 CLI used in this workspace. Other Windows machines
need a compatible Ubuntu WSL installation before using it.

From the repository root in PowerShell:

```powershell
npm run supabase:start
```

The first command downloads the official Linux CLI into the user's cache if needed,
verifies its published SHA-256 checksum, and starts only the services needed here.
The service downloads are also checksum-verified by Supabase. No elevated Linux
account or global CLI installation is used. First startup needs network access;
later starts reuse downloaded binaries and local database data.

Before running `npm run test:integration`, follow the
[process-only service-key setup](#recommendation-integration-coverage-59-item-2).
The recommendation cases need the local stack's private key for trusted test
arrangement; the start helper writes only public configuration.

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

Stage 3.0's `20261230000000_recommendation_form.sql` deliberately
clears pre-3.0 recommendation results before requiring complete profile snapshots.
Forms, accounts, bookmarks and quota balances remain. This is a one-time result
reset, not a full-stack reset; old results cannot be backfilled from the current
Form. See the [snapshot reset procedure](../database/recommendation-storage.md#complete-saved-form-stage-30).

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

## Stage 2.6.3 prerequisites (#59)

Verified on 20 December 2026 against `stage-2.6` commit `0dab993`:

| Component           | Verified version/state                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------- |
| Host tooling        | Node.js 24.15.0, npm 11.14.1, Windows PostgreSQL client 18.6                                 |
| Local runtime       | Supabase CLI 3.5.0, native runtime, Ubuntu 26.04 LTS on WSL 2                                |
| Supabase PostgreSQL | 17.12; distinct from the Windows client/concurrency binaries                                 |
| Auth                | v2.199.0; health/settings return HTTP 200 and anonymous sign-ins are enabled                 |
| PostgREST           | OpenAPI endpoint returns HTTP 200 through the local gateway                                  |
| Migration chain     | All 18 repository versions applied, through `20261218000000`; none pending                   |
| Network             | API `http://127.0.0.1:31053`, PostgreSQL port `23684`; native service listeners use loopback |

Read-only SQL inspection also confirmed the `cancelled` constraint/transition,
cancellation-aware resolution and explicit retry admission. Cancellation and
admission RPC execution is granted to `service_role`, not `anon` or
`authenticated`. The existing migration helper completed successfully; Auth
identities and saved Form answers/timestamps were unchanged. No database reset,
test users, application changes or new test cases were needed for this step.

The saved public connection settings did not match this stack and `.env.local`
was left unchanged. With the pinned CLI already installed, this starts the same
runtime without the start helper's environment-file update:

```powershell
$cliPath = Join-Path $env:USERPROFILE '.cache\wayfarers-supabase\cli-3.5.0\supabase'
$linuxCli = (& wsl -d Ubuntu --exec wslpath -a -u $cliPath).Trim()
$localOutput = & wsl -d Ubuntu --cd $PWD.Path --exec env `
  SUPABASE_TELEMETRY_DISABLED=1 SUPABASE_NO_UPDATE_NOTIFIER=1 `
  $linuxCli start --runtime native --exclude `
  realtime,storage,functions,studio,mail,analytics,pooler --eager --frozen --output-format json
if ($LASTEXITCODE -ne 0) { throw 'Local Supabase startup failed.' }
$localStack = ($localOutput -join "`n") | ConvertFrom-Json
if (([uri]$localStack.env.API_URL).Host -notin @('localhost', '127.0.0.1') -or
    ([uri]$localStack.env.DB_URL).Host -notin @('localhost', '127.0.0.1')) {
  throw 'Only the local test stack is permitted.'
}
$env:NEXT_PUBLIC_SUPABASE_URL = $localStack.env.API_URL
$env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = $localStack.env.PUBLISHABLE_KEY
npm run supabase:migrate
npm run supabase:status
```

Keep `$localOutput` and `$localStack` in memory: full CLI status includes private
credentials and must not be printed or attached to reports. The two assignments
above affect only the current PowerShell process and its children. Obtain fresh
values on each run rather than hardcoding the ports or keys. The existing
integration configuration accepts process-level settings before loading
`.env.local` and rejects non-loopback URLs.

This establishes the real-stack prerequisite. Integration and browser recovery
coverage are described below; hosted release gates for
[issue #59](https://github.com/JXYU2004/Wayfarers/issues/59) are recorded in the
[current readiness review](vercel-deployment-readiness.md#current-stage-263-review-59).

## Recommendation integration coverage (#59, item 2)

`tests/integration/recommendations.spec.ts` adds six real-stack cases:

- Authentication, owner isolation and service-only RPC permissions.
- Unchanged saves, A → B → A request identities and stale preparation rejection.
- Complete response JSON round-tripping and immutable comparison snapshots.
- Newest creation versus latest access, LRU touches and fourth-set eviction.
- Concurrent admission/finalization, one reservation, save blocking and unused-token refunds.
- Persistent cancellation, explicit retry races and rejection of late completion/refunds.

These use real Supabase Auth sessions, HTTP routes and PostgreSQL functions.
Trusted fixture calls supply the committed recommendation example; Gemini is
disabled in the integration web server. No Auth, database or application route is
mocked. Existing scoped cleanup removes only each run's test accounts and dependent
rows, and HTTP traces remain disabled.

With the local stack running, obtain its current settings and pass its private
key only to the test process. This also works after the normal start helper;
it does not require the earlier `$localStack` variable or edit `.env.local`:

```powershell
$cliPath = Join-Path $env:USERPROFILE '.cache\wayfarers-supabase\cli-3.5.0\supabase'
$linuxCli = (& wsl -d Ubuntu --exec wslpath -a -u $cliPath).Trim()
$localOutput = & wsl -d Ubuntu --cd $PWD.Path --exec env `
  SUPABASE_TELEMETRY_DISABLED=1 SUPABASE_NO_UPDATE_NOTIFIER=1 `
  $linuxCli status --output-format json
if ($LASTEXITCODE -ne 0) { throw 'Local Supabase status failed.' }
$localStack = ($localOutput -join "`n") | ConvertFrom-Json
if (([uri]$localStack.env.API_URL).Host -notin @('localhost', '127.0.0.1') -or
    ([uri]$localStack.env.DB_URL).Host -notin @('localhost', '127.0.0.1')) {
  throw 'Only the local test stack is permitted.'
}
$env:NEXT_PUBLIC_SUPABASE_URL = $localStack.env.API_URL
$env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = $localStack.env.PUBLISHABLE_KEY
$localServiceKey = $localStack.env.SECRET_KEY
if (-not $localServiceKey) { $localServiceKey = $localStack.env.SERVICE_ROLE_KEY }
if (-not $localServiceKey) { throw 'The local stack did not supply a service key.' }
$env:SUPABASE_SECRET_KEY = $localServiceKey
$env:GEMINI_API_KEY = ''
npm run supabase:migrate
if ($LASTEXITCODE -ne 0) { throw 'Local Supabase migration failed.' }
npm run test:integration -- --output "$env:TEMP\wayfarers-stage263-real-integration-full"
```

Keep `$localOutput`, `$localStack` and `$localServiceKey` in memory; do not print
or save their contents. The migration command applies pending local migrations
before testing; it does not target a hosted database.

The full suite includes these six cases and four existing integration cases.
Two existing expectations were updated: the manual schema inspection now checks
both Form foreign keys, and the second-save scenario returns to Trip preferences
before using its reset control. Application code and migrations are unchanged.

Verified on 20 December 2026: all 10 integration cases passed (27 seconds), along
with typecheck, lint and formatting checks. Post-run database counts confirmed no
test users, Forms, requests, recommendations or quota rows remained.

## Combined browser recovery (#59, step 3)

Reuse the existing browser suites for the combined scenarios, with two additional
real-stack browser cases in `tests/integration/recommendations.spec.ts`:

| Required behavior                                                                     | Evidence                                                                                    |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Opening, unchanged saves/refreshes and A → B → A                                      | `entry.spec.ts`, `handoff.spec.ts`, `saved-results.spec.ts`                                 |
| Older display while the latest request needs generation; bounded pending checks       | `generation-workflow.spec.ts`                                                               |
| Failure/quota retry, including known and unavailable reset times                      | `generation-workflow.spec.ts`                                                               |
| Returns, native two-page notifications, stale responses and limited re-reads          | `request-recovery.spec.ts`                                                                  |
| Persistent cancellation, explicit retry and late cancelled-work replies               | `recommendation-cancellation.spec.ts`                                                       |
| Missing/blocked/cleared storage, owner changes and draft/edit recovery                | `request-recovery.spec.ts`, `entry.spec.ts`, `saving.spec.ts`                               |
| Actual fourth-set eviction while away, then return/refresh with cleared local storage | New real-stack browser return case                                                          |
| Actual content reply held across newer saves/eviction, then one fresh read            | New real-stack delayed-response case                                                        |
| No duplicate provider execution/reservation/refund                                    | Coordinator HTTP integration with mocked Gemini, plus real SQL admission/finalization races |

The seven browser files above live in `tests/auth-e2e/`. They use real browser
pages and native storage events with the local Auth/SQL protocol fixture. They
are not real Supabase evidence. The two new cases use actual Supabase Auth,
HTTP routes, PostgreSQL admission/finalization and LRU eviction. The delayed-read
case holds the actual server response; it does not fabricate recommendation data.
Both assert that recovery sends no generation POST and changes no token balance.
Committed JSON supplies completed results; no Gemini call is made.

```powershell
npm run test:auth -- tests/auth-e2e/entry.spec.ts tests/auth-e2e/handoff.spec.ts tests/auth-e2e/saved-results.spec.ts tests/auth-e2e/generation-workflow.spec.ts tests/auth-e2e/request-recovery.spec.ts tests/auth-e2e/recommendation-cancellation.spec.ts tests/auth-e2e/saving.spec.ts --output "$env:TEMP\wayfarers-stage263-browser-recovery"
npm test -- tests/unit/recommendation-generation-http-integration.test.ts --maxWorkers=2
# With the local stack settings above, run the expanded real integration suite separately.
npm run test:integration -- --output "$env:TEMP\wayfarers-stage263-real-integration-full"
```

Run the Auth/browser and real integration suites sequentially because their
development servers share this checkout's `.next` directory. Real-session HTTP
traces remain disabled. Playwright output uses the temporary directories above;
some existing visual checks also write screenshots under ignored `test-results/`.

Verified on 20 December 2026 against `0dab993` plus the #59 test/docs
changes: 120 browser cases passed (3.6 minutes), 15 coordinator HTTP integration
cases passed, and all 12 real-stack cases passed (36.8 seconds), with no skips.
Typecheck, focused lint, formatting and diff checks passed. The first expanded
integration launch stopped before executing tests because Playwright requires
the Chromium channel setting at file scope; moving that test setting fixed
collection without changing assertions. Final local checks are recorded below;
hosted-runtime release checks remain outstanding.

## Final local checks (#59, step 4)

Verified on 20 December 2026 on `stage-2.6`, implementation commit
`0dab993c0338f939f5691c37a69103a06a1bc683` plus the #59 integration
tests, test configuration and documentation included here. No application or migration changes
were needed. The environment/version details are recorded above.

| Command                                                                                     | Result                                                          |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `npm test -- --maxWorkers=2`                                                                | 575 passed across 26 files                                      |
| `npm run test:auth -- --output "$env:TEMP\wayfarers-stage263-final-auth"`                   | 127 passed, no skips (3.9 minutes)                              |
| `npm run test:e2e -- --output "$env:TEMP\wayfarers-stage263-final-responsive"`              | 92 passed, 4 existing skips (3.6 minutes)                       |
| `npm run test:db`                                                                           | 237 passed, no skips                                            |
| `npm run test:db:concurrency`                                                               | 19 passed, no skips; disposable native PostgreSQL clusters      |
| `npm run test:integration -- --output "$env:TEMP\wayfarers-stage263-real-integration-full"` | 12 passed, no skips; unchanged step 3 evidence reused           |
| `npm run lint`                                                                              | Passed                                                          |
| `npm run typecheck`                                                                         | Passed                                                          |
| `git diff --check`                                                                          | Passed                                                          |
| `npm run build`                                                                             | Passed; Next.js 16.4.6 compilation, TypeScript and prerendering |

Formatting also passed with:

```powershell
npx prettier --check playwright.integration.config.ts tests/integration/manual-tools.spec.ts tests/integration/saving.spec.ts tests/integration/recommendations.spec.ts docs/setup/local-supabase.md
```

The four skips are the two desktop-only viewport/keyboard sweeps in each of the
tablet and mobile projects; those scenarios passed in the desktop project.
No final-run test failed. Nonblocking output included the parent-directory
lockfile warning, image LCP/loading advice and terminal color-variable notices.

The responsive run blanked private Supabase/Gemini settings for its process. The
build additionally blanked both public Supabase settings and disabled Next.js
telemetry. `.env.local` was not edited. No live Gemini calls, hosted database
writes, deployment or merge were performed. The build verifies local production
compilation. [Step 5's readiness record](vercel-deployment-readiness.md#current-stage-263-review-59)
lists the outstanding hosted runtime/configuration gates. This completes #59's
verification/readiness scope; production sign-off and deployment remain separate.

References: [Supabase native runtime](https://supabase.com/docs/guides/local-development/docker-and-native-runtimes),
[local stack lifecycle](https://supabase.com/docs/guides/local-development/running-multiple-local-projects).
