# Shared Production resources for Preview

Verified on 28 December 2026 for **nusc-o-week / wayfarersai** and
**JXYU2004/Wayfarers**. Preview now reuses the existing Production Supabase project
and Redis database. No additional infrastructure was created.

This configuration supports trusted, schema-compatible team builds. Preview uses
live Production data and shared rate counters; it provides no environment isolation.

## Git, project and deployment identity

- Working branch: `2.7.1-saved-places-integration`.
- HEAD: `853c46b1ad77ed477e711c341deece4e3af5ac34`; synchronized with its fetched upstream.
- Existing uncommitted remediation and other work are preserved. No commit or push
  was made. No branch/worktree was created, reset or switched.
- Authenticated Vercel access and the local project link are verified.
- Production remains on `main`. Framework is Next.js; root/build/install/output
  overrides remain at their framework defaults.
- Existing Production deployment `dpl_3fwqJuDAG7GXUoFHzB2bnPUMj9ki` is Ready,
  from `main` commit `bd252eb5564f28a563e8592b349cb55f436ee74b`.
- Existing feature Preview `dpl_8MAdwob3qJqwKSr58sBhFArDSp6L` is Ready,
  from feature commit `853c46b1ad77ed477e711c341deece4e3af5ac34`.
- Neither deployment contains the uncommitted remediation. Existing deployments
  keep their original environment configuration.

## Exact effective environment configuration

| Variable | Production | Preview |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Existing hosted URL | Same existing entry; Preview target added |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Existing modern public key | Same existing entry; Preview target added |
| `SUPABASE_SECRET_KEY` | Existing Sensitive/Secret | Same existing entry; Preview target added |
| `GEMINI_API_KEY` | Existing Sensitive/Secret preserved | Existing separate Preview entry preserved |
| `GEMINI_MODEL` | Existing `gemini-3.5-flash-lite` | Existing shared model entry preserved |
| `SAVE_RATE_LIMIT_STORE` | Verified `redis` | Same existing entry; Preview target added |
| `SAVE_RATE_LIMIT_REDIS_URL` | Existing Secret REST endpoint | Same existing entry; Preview target added |
| `SAVE_RATE_LIMIT_REDIS_TOKEN` | Existing Sensitive/Secret token | Same existing entry; Preview target added |
| `SAVE_RATE_LIMIT_MAX` | Unset; default `10` | Unset; default `10` |
| `SAVE_RATE_LIMIT_WINDOW_SECONDS` | Unset; default `60` | Unset; default `60` |

Six existing entries received target-only updates that supplied no values.
Server secrets were neither decrypted nor copied. Non-secret Config settings,
including the public Supabase pair, were read privately for validation.
Verification compared all 15 entries before and after:
IDs, opaque stored values, types, visibility, branch scopes and existing Production
targets were unchanged. No entries were created. Existing Gemini entries and
project settings were preserved. The team's existing policy allowed sharing;
no secret policy was weakened and no credentials were rotated.

These are the **default Preview scopes**, without a branch override. All future
Preview deployments can receive these live credentials under Vercel's normal
deployment/secret rules. Every such build must be trusted with Production access.
Do not treat Preview access protection as database privilege isolation.

`SUPABASE_SERVICE_ROLE_KEY` is unnecessary with the modern secret.
Production's existing `KV_REST_API_URL`, `KV_REST_API_TOKEN`,
`KV_REST_API_READ_ONLY_TOKEN`, `KV_URL` and `REDIS_URL` were preserved.
No Preview aliases were added: the complete custom Redis pair takes precedence.
The application does not use read-only tokens or native Redis connection URLs.

`NODE_ENV` and `NEXT_RUNTIME` are framework-managed. Preview uses production
runtime semantics, including the Redis requirement. Public Supabase settings
are inlined by Next.js during the build.

## Hosted Supabase verification

Authenticated CLI access is verified for the existing **Wayfarers** project,
reference `sxuntktatnbruanxukvo`, region `ap-southeast-1`, status
`ACTIVE_HEALTHY`, PostgreSQL 17.12.

Read-only queries explicitly reported `transaction_read_only=on`. The hosted
migration version/name history exactly matches all **20 repository migrations**
through `20261226000000_recommendation_generation_expiry.sql`.

The required catalogue metadata matches a fresh local application of that chain:

| Compared metadata | Matching objects |
| --- | --- |
| Required public/private functions | 41 |
| Application tables, RLS and role grants | 11 |
| Columns, types, defaults and nullability | 83 |
| RLS policies, roles and expressions | 11 |
| Primary/foreign/unique/check constraints | 66 |
| Application triggers | 6 |
| Indexes | 20 |
| Public/private schema permission sets | 2 |

Function comparison includes argument names, return types, security-definer
settings, search path, volatility, owner, executable-body fingerprints and
anon/authenticated/service-role grants. Function bodies and user records were not
printed. PostgreSQL 18's extra catalogue entries for NOT NULL were normalized
against PostgreSQL 17; nullability was compared independently for every column.

The old `public.clear_interrupted_recommendation_work()` is absent.
Owner-scoped expiry, resolution, saving, cancellation, finalization, quota,
bookmark/history and retention function definitions match the repository.
**No migration is indicated by this comparison.** No hosted migration, schema
change, cleanup or data-writing RPC was executed.

A separate read-only `GET /auth/v1/settings` returned HTTP 200 with the existing
modern publishable key. Anonymous sign-ins are enabled and signup is not disabled.
This confirms public-key acceptance and the hosted Auth setting; creating an
actual browser session and exercising PostgREST remain deployment smoke checks.

The static country catalogue has 249 rows. The existing
`wayfarers-profile-retention` cron job is active at `17 3 * * *` and its command
matches the repository's bounded cleanup call. Only schedule metadata was read;
cleanup was not executed or rescheduled.

## Shared-resource risks

| Risk | Practical effect |
| --- | --- |
| Live database writes | Preview signup, Form saves, generation, bookmarks/removals, quota and activity/LRU updates use Production data. Startup may call the idempotent country seeder. |
| Privileged Preview code | The server secret bypasses RLS. Any Preview build receiving it must be trusted with Production privileges. Owner checks protect ordinary routes, not malicious server code with that secret. |
| Shared per-user limits | Redis key `wayfarers:save:<userId>` has no environment prefix. The same user's saves across both environments share 10 attempts per 60 seconds. |
| Shared capacity and costs | Supabase, Redis and any reused Gemini project quotas/capacity are shared. Different anonymous users generally have different counters, but use the same infrastructure. |
| Shared schema | A schema change made for Preview also changes Production. Preview code must remain compatible with the installed definitions. |

RLS enforces owner isolation, not environment isolation. Different browser origins
normally create separate anonymous identities, but reusing an identity can modify
that user's live records, retained history, bookmarks and allowance. Removing only
the server secret would not make ordinary authenticated writes read-only.

The current 240-second work expiry and owner locks support compatible overlapping
instances without a global startup sweep. They do not isolate environments.
Independent Redis counters would require a reviewed application change; sharing
one database alone does not create separate namespaces.

## Runtime and verification limits

Project settings and both existing deployments report **Node 26.x**. The local
remediation pins **24.x** in package engines, .nvmrc and Node types. Vercel supports
the package engines override for future builds. The global project setting was
not changed; verify the actual runtime after an approved Preview deployment.

The route declares a 180-second maximum, but existing deployment metadata did not
expose an effective function limit. Verify that limit on the approved deployment.

Local tests and fixture browsers are separate from hosted integration evidence.
Gemini model access, Redis connectivity/EVAL/429 behavior and complete deployed
feature flows remain unverified. No application secret was retrieved to run
standalone provider probes. The shared Preview scopes only take effect in a new
deployment; no deployment was triggered during configuration.

| Application area | Evidence available | Remaining deployed check |
| --- | --- | --- |
| Frontend, responsive layout and error UI | Local build and fixture browser checks pass | Load the approved Vercel revision on desktop/mobile |
| Anonymous authentication | Hosted public key accepted; anonymous sign-ins enabled | Create dedicated test sessions through Vercel |
| Profiles and saving | Hosted schema/RLS/RPC definitions match; local database/browser checks pass | Save and reload identifiable test Forms |
| Generation, counting and quota | Hosted definitions match; local success/failure/accounting checks pass | Actual Gemini request and persisted result |
| Resolution, cancellation and recovery | Hosted expiry definitions match; local concurrency/browser checks pass | Actual deployed cancellation, retry and recovery |
| Bookmarks and history | Hosted definitions match; local occurrence/history/owner checks pass | Save/remove/select test records through Vercel |
| Redis limiter | Matching scopes/policy; local protocol/error checks pass | Actual shared Redis EVAL, limit and failure responses |
| Owner isolation | Hosted policies/grants match; local adversarial checks pass | Two real test owners cannot access each other's records |

## Exact remaining steps

1. Review the uncommitted remediation and local verification record in
   [the release checklist](vercel-configuration.md).
2. Approve a local commit on the existing feature branch. The resulting exact
   commit can then be presented for separate Preview deployment approval.
3. Explicitly approve the feature-branch push/Preview deployment. A push can
   automatically trigger Vercel; neither action has been taken.
4. After that approval, deploy only Preview, verify its source SHA, Node runtime,
   effective function duration and the new environment snapshot.
5. Exercise actual Vercel frontend, anonymous Auth, Form creation/saving,
   generation/counting, resolution, cancellation/expiry recovery, bookmarks,
   history, Redis rejection/error handling and two-owner isolation. Use dedicated
   identifiable test identities and records. Remove only records created by these
   tests after ownership verification.
6. Report live Gemini/Redis outcomes and any deployment errors. Obtain separate
   approval before Production settings, deployment or any later migration.
   Keep Issue #61 open until the complete hosted feature checks pass.

**No manual credential entry is currently required.** No migration is currently
needed. Deployment approval and the remaining live checks are the release gates.

References: [Vercel environment applicability](https://vercel.com/docs/environment-variables),
[Node package overrides](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions),
[Supabase key privileges](https://supabase.com/docs/guides/getting-started/api-keys).
