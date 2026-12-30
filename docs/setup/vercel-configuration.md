# Vercel configuration and release checklist

Target: **nusc-o-week / wayfarersai**, connected to **JXYU2004/Wayfarers**.
Preserve Production tracking **main**, Preview tracking other unassigned branches,
and existing project linkage. Work remains on `2.7.1-saved-places-integration`.
No push, merge, deployment, hosted migration or credential rotation is authorized
by this document. Issue #61 remains open.

The current user decision is to share the existing Production Supabase project
and Redis database with trusted Preview builds. See the
[shared-resource configuration and verification](shared-production-preview-audit.md).
This is shared live infrastructure, not isolated or read-only staging.

## Environment matrix

Set the two public Supabase settings before building: Next.js inlines them into
browser JavaScript. Other application settings are server-only. Vercel variable
changes require a new deployment. Normal `npm run dev` reads root `.env.local`,
which stays ignored; Vercel Development scope does not automatically configure it.

| Variable                               | Purpose / requirement                                            | Local Development                      | Vercel Preview                                         | Vercel Production                             |
| -------------------------------------- | ---------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------ | --------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | Required for Auth, saves and recommendations                     | Local API or dedicated dev project     | Same Production project; HTTPS                         | Production project; HTTPS                     |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Required public key starting `sb_publishable_`                   | Matching local/dev project             | Same Production publishable key                        | Matching Production project                   |
| `SUPABASE_SECRET_KEY`                  | Preferred private key; required for generation/quota/persistence | Local/dev key when testing generation  | Same existing Production secret; trusted Preview scope | Production project's secret; Sensitive        |
| `SUPABASE_SERVICE_ROLE_KEY`            | Legacy alternative, unnecessary when modern secret is set        | Legacy service-role key only if needed | Only as alternative to the modern secret               | Matching project; server-only                 |
| `GEMINI_API_KEY`                       | Required for token counting and generation                       | Development key                        | Keep existing Preview key; Secret                      | Production key; Sensitive                     |
| `GEMINI_MODEL`                         | Required bare `gemini-...` model ID                              | Confirm access for this key/project    | Keep confirmed existing Preview model                  | Confirm access for Production key             |
| `SAVE_RATE_LIMIT_STORE`                | Select memory or shared Redis                                    | `memory` for one dev process           | redis                                                  | `redis` (also the default)                    |
| `SAVE_RATE_LIMIT_MAX`                  | Optional integer 1–86400; default 10                             | Optional                               | Match Production (default 10)                          | Optional                                      |
| `SAVE_RATE_LIMIT_WINDOW_SECONDS`       | Optional integer 1–86400; default 60                             | Optional                               | Match Production (default 60)                          | Optional                                      |
| `SAVE_RATE_LIMIT_REDIS_URL`            | Custom HTTPS REST endpoint; needed only for custom pair          | Only for Redis testing                 | Same Production HTTPS REST endpoint                    | Production store                              |
| `SAVE_RATE_LIMIT_REDIS_TOKEN`          | Custom write-capable REST bearer token                           | Matching custom URL                    | Same matching Production write token; Secret           | Matching Production URL; Sensitive            |
| `KV_REST_API_URL`                      | Provider-managed alternative to custom Redis pair                | Optional                               | Not needed with the custom pair                        | Existing compatible provider endpoint         |
| `KV_REST_API_TOKEN`                    | Provider-managed write-capable REST bearer token                 | Optional                               | Not needed with the custom pair                        | Existing matching Production token; Sensitive |

`NODE_ENV` and `NEXT_RUNTIME` are framework managed. Do not use `preview` as
`NODE_ENV`: deployed Preview builds use production semantics. Local test helpers
also use `PG_BIN`, operating-system paths and Supabase CLI flags; these are not
deployed application requirements.
`WAYFARERS_AUTH_PORT` is a test-only app port override; the verification runner
chooses a free port when it is unset, without stopping an existing local service.

Only public URL/publishable settings belong in browser code. The privileged key
helper is guarded by `server-only`, trims whitespace and refuses publishable
keys. Prefer `SUPABASE_SECRET_KEY`; keep the legacy service-role alternative only
for projects that need it. A legacy anonymous JWT is not a publishable key.

## Redis compatibility and shared state

The implementation sends an HTTPS POST with `Authorization: Bearer ...` and a
JSON command array. One atomic Redis `EVAL` performs `INCR`, first-increment
`PEXPIRE` and `PTTL`. A compatible Upstash/Vercel provider REST endpoint and
write-capable token support this protocol. See [REST authentication](https://upstash.com/docs/redis/features/restapi)
and [atomic Lua over REST](https://upstash.com/blog/lua-scripting-on-upstash-redis-atomic-operations-over-http).

Existing `KV_REST_API_URL` / `KV_REST_API_TOKEN` are accepted directly; do not
duplicate them into custom variables. A nonempty custom setting selects the
custom pair. An incomplete custom pair fails closed instead of borrowing a token
from another store; a complete custom pair takes precedence.

The application never uses `KV_REST_API_READ_ONLY_TOKEN` or native `REDIS_URL`.
Read-only credentials cannot execute these writes. Redis rejection, network
failure, invalid responses and missing configuration produce save HTTP 503.
Production rejects memory mode; defaults remain 10 attempts per owner per 60
seconds. No automatic fallback can bypass a failed shared limiter.

The user has chosen to reuse Production's existing Supabase and Redis resources
for Preview instead of creating separate services. The Redis key contains only
the user ID, so the same user's allowance is shared across both environments.
Keep limit/window settings identical and restrict live credentials to trusted
Preview builds; see the [shared-resource audit](shared-production-preview-audit.md).

## Authenticated hosted status — 28 December 2026

Authenticated Vercel and Supabase CLI access is verified. The local Vercel project
link points to `nusc-o-week / wayfarersai`; Production still tracks `main`.
Six existing environment entries were extended to default Preview scope using
target-only updates. All existing values, Production targets, Secret protections
and Gemini entries were preserved. No duplicate entries, rotations or policy
changes were required.

All eight required variables are configured in both targets. The custom Redis
pair is used; optional limiter settings are unset in both environments, giving
matching defaults of 10 saves per owner per 60 seconds. Default Preview scope
covers all future Preview builds, so each must be trusted with live credentials.
See the [exact configuration and evidence](shared-production-preview-audit.md).

Existing Ready deployment identities are verified:
Production `main@bd252eb5564f28a563e8592b349cb55f436ee74b`;
feature Preview `853c46b1ad77ed477e711c341deece4e3af5ac34`.
Neither contains the uncommitted remediation or receives a later environment
snapshot automatically. The hosted model Config is `gemini-3.5-flash-lite`;
the existing Production and Preview API keys were not retrieved or changed.
Live model access and Redis connectivity remain unverified.

Hosted PostgreSQL 17.12 has all 20 expected migration versions/names. Read-only
comparison matched the required 41 functions (including definitions and grants),
11 tables/RLS, 83 columns, 11 policies and 66 constraints. The old global startup
cleanup RPC is absent. Public Auth settings returned HTTP 200, accepted the modern
publishable key, and confirmed anonymous sign-ins enabled with signup allowed.
No migration is indicated; no hosted SQL writes were performed. Auth session,
PostgREST and complete feature checks still require the approved deployment.

## Runtime and database release gates

- Framework: Next.js. Root: `./`. Build: `npm run build`. Use framework-default
  output settings, the npm lockfile and normal dependency installation.
- Node: **24.x**, aligned in `package.json`, `.nvmrc` and Node type definitions.
  The global Vercel setting and existing deployments report 26.x. Package engines override it for future builds; verify the effective 24.x runtime after approval. No global setting was changed.
  [Vercel supports Node 24](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions).
- API routes use Node.js. Generation declares 180 seconds; counting and generation
  each allow 60 seconds and browser transport allows 195 seconds. Verify deployed
  effective limits and any intermediary timeout.
- Startup never abandons generation. Optional country seeding reports a fixed
  error on failure and cannot prevent startup; migrations seed the catalogue.

The repository now has **20 ordered migrations** through
`20261226000000_recommendation_generation_expiry.sql`, including saved-place
occurrences on `20261223010000`. No historical migration was edited during this
remediation. No new migration was needed after fetching the existing expiry fix.

Each admitted work UUID has a database-controlled **240-second deadline**.
Recovery is owner-scoped under the existing Form-owner advisory lock and occurs
during resolution, saving, admission, cancellation and finalization. Healthy
attempts stay protected. A retry gets a new UUID and one new reservation. Late
or cancelled work cannot save output, settle replacement work or earn a refund.
Expired work keeps its full reservation because consumption is unknown. The
separate refund operation keeps its existing no-replay policy. This bounded
180-second route needs no heartbeat or instance-startup sweep.

Inspect the existing shared Supabase project privately, using read-only SQL:

```sql
select version, name from supabase_migrations.schema_migrations order by version;

select p.proname, pg_get_function_identity_arguments(p.oid) as arguments,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as user_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_execute
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in (
  'resolve_my_recommendation', 'admit_recommendation_generation',
  'finalize_recommendation_generation', 'cancel_recommendation_generation',
  'refund_recommendation_tokens', 'clear_interrupted_recommendation_work'
);
```

Compare actual function bodies with repository SQL using `pg_get_functiondef`
privately. Migration history alone does not establish final definitions: see the
[historical in-place edit warning](../database/recommendation-storage.md#verification).
Check anonymous sign-ins, owner RLS, bookmark/history functions and trusted RPC
grants. Do not paste raw hosted function definitions or credential-bearing logs
into chat.

The existing expiry migration targets the **first Stage 2 release** and omits
legacy-attempt backfill. If any request already has a non-null `work_id` before
that migration, stop for a reviewed upgrade plan; do not force the paired-expiry
constraint or rewrite history. Inspect the installed shared schema without
changing it; missing/incompatible definitions are blockers requiring separate
review and explicit migration approval. No migration is authorized by this audit,
and no build or verification script applies hosted migrations.

Retention scheduling remains a separate reviewed Supabase administrator action
in `supabase/retention-schedule.sql`.

## Verification and deployment handoff

`npm run verify:deployment` runs unit, offline database, native concurrency,
authenticated browser fixtures, responsive desktop/tablet/mobile, TypeScript,
ESLint and production-build checks. Select checks with, for example,
`npm run verify:deployment -- unit types lint`. The runner injects blank service
credentials and public endpoints; it does not edit `.env.local`. Native
concurrency needs `PG_BIN` pointing to disposable-test PostgreSQL binaries.

Real local Supabase, live Gemini, hosted Redis and hosted RLS checks are separate
from fixture evidence. The local Supabase helper writes `.env.local`; do not run
it automatically while preserving that file. A local build does not establish
hosted integration readiness.

The existing schema comparison and Preview scope configuration are complete. Any later Preview test uses live data
and quotas. Obtain explicit authorization before deployment, pushing or applying
migrations. See the [approval and live-check handoff](shared-production-preview-audit.md#exact-remaining-steps).
Production stays on `main`; pushing, merging, deploying and closing Issue #61
each require explicit authorization. Keep the serving Production deployment
unchanged until release checks and approvals are complete.

## Local verification for this remediation

Refreshed on 28 December after hosted configuration: unit tests, the full
configured offline database suite, TypeScript, ESLint and the production build
all pass with hosted credentials blanked. Native concurrency and both browser
suites below passed earlier against the same application changes. The later
edits update documentation and exclude ignored local Vercel artifacts from lint.

Verified on Windows with Node.js 24.17.0 and Next.js 16.4.6, based on branch tip
`853c46b` plus the uncommitted remediation changes. All hosted credentials were
blanked for verification processes. Native tests used temporary PostgreSQL 18.7
tools and disposable clusters, with no globally installed database service.

| Check                                                        | Result                                                                 |
| ------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Full unit suite                                              | 635 passed across 29 files                                             |
| Full configured offline database suite                       | 250 passed; no failures                                                 |
| Native PostgreSQL concurrency suite                          | 21 passed; no skips                                                    |
| Authenticated generation/cancellation/recovery browser suite | 127 passed; no skips                                                   |
| Responsive desktop/tablet/mobile browser suite               | 134 passed; four existing desktop-only sweeps skipped on tablet/mobile |
| TypeScript                                                   | Passed                                                                 |
| ESLint                                                       | Passed                                                                 |
| Production build                                             | Passed; all application/API routes compiled                            |

The first authenticated suite launch was blocked by an existing listener on port 3001. The test configuration now supports an isolated app port; the runner chooses
an available one and the full suite passes without stopping the existing service.
Initial unit failures reflected exact response assertions before their new safe
error codes were included; final assertions verify those codes and pass. Initial
sandbox worker restrictions were resolved by running authorized checks outside
the sandbox, with the same blank service configuration.

Hosted schema/RLS and public Auth settings are now verified as described above. Real browser Auth/PostgREST integration, Redis and live Gemini remain unverified. No privileged key validation request, migration, commit, push or deployment was performed by the agent.
