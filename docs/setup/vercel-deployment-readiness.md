# Stage 2 Vercel deployment readiness audit

## Current environment remediation (#61)

Use the [current environment matrix and release checklist](vercel-configuration.md)
for `nusc-o-week / wayfarersai` and Production `main`. The current plan shares
Production resources with trusted Preview builds; the
[shared-resource audit](shared-production-preview-audit.md) records scope edits,
live-data effects and the lack of environment isolation.
The current code accepts the existing provider Redis REST pair, refuses memory
limiting in production, preserves safe Gemini failure classifications and targets
Node.js 24. The expiry implementation below was fetched from the existing branch;
no historical migration was changed. Authenticated configuration on 28 December
extended six existing variables to Preview while preserving Production targets
and all values. Hosted read-only inspection matched all 20 migrations and required
function/RLS metadata; public Auth settings confirmed anonymous sign-ins enabled.
No migration is indicated. Actual deployed feature and Gemini/Redis checks remain
release gates; Issue #61 is not closed. See the linked current configuration for
verified deployment identities and the remaining approval steps. The sections
below retain their dated historical findings.

## Generation expiry implementation (#59, 26 December 2026)

The current application no longer runs generation cleanup on instance startup.
`20261226000000_recommendation_generation_expiry.sql` adds a 240-second database
attempt deadline and owner-scoped recovery in existing status/save/generation
operations. Stage 2 has not been deployed; the old startup RPC is removed without
legacy-attempt backfill. Healthy overlapping
instances can finish their own work; abandoned attempts become recoverable after
expiry. The accepted no-replay refund policy remains unchanged.

See [generation expiry](../database/recommendation-storage.md#generation-expiry-59)
for first-release migration ordering, concurrency and accounting behavior.
The [#59 verification record](local-supabase.md#issue-59-expiry-verification--26-december-2026)
covers unit/offline/native/browser-fixture and build checks. The later
[#62 real local Supabase run](local-supabase.md#issue-62-real-supabase-integration--26-december-2026)
passed all 15 integration cases on commit `da7e414`, including expiry recovery,
ownership and bookmarks/history, against all 20 candidate migrations. This is
local evidence only. Hosted project settings, migration definitions/application,
Auth/RLS, shared rate limiting, effective execution limits, deployment identity
and smoke checks remain unverified release gates in
[#62](https://github.com/JXYU2004/Wayfarers/issues/62). No hosted changes or live
Gemini calls were made. The former single-instance limitation below is preserved
as historical evidence; it describes the pre-expiry implementation.

## Consolidated Stage 2 regression checks (#62, item 2)

Verified on 26 December 2026 on `stage-2-AI-integration`, commit
`da7e4144524479058ab8f2ceb0e9acaa1c029e93`. This merged candidate contains
the expiry fix and Stage 2.7.1 bookmarks/history integration.
**Result: item 2's consolidated-branch regression checks passed.** No application,
SQL migration, test, package manifest or lockfile changes were needed.

Environment: Windows PowerShell, Node.js 24.15.0, npm 11.14.1, Next.js 16.4.6,
Playwright 1.65.1 and Chromium 159.0.8154.6 (revision 1255), using the committed
lockfile dependencies. Native concurrency used PostgreSQL 18.6 from
`C:\Program Files\PostgreSQL\18\bin` through process-scoped `PG_BIN`.

| Command                                                                                    | Result                                             |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| `npm test -- --maxWorkers=2`                                                               | 617 passed across 28 files; no skips; 8.04 seconds |
| `npm run test:db`                                                                          | 250 passed; no skips; 167.6 seconds                |
| `npm run test:db:concurrency`                                                              | 21 passed; no skips; 43.9 seconds                  |
| `npm run test:auth -- --output "$env:TEMP\wayfarers-issue62-regression-auth-da7e414"`      | 127 passed; no skips; 4.4 minutes                  |
| `npm run test:e2e -- --output "$env:TEMP\wayfarers-issue62-regression-responsive-da7e414"` | 134 passed; four existing skips; 4.9 minutes       |
| `npm run lint`                                                                             | Passed                                             |
| `npm run typecheck`                                                                        | Passed                                             |
| `npm run build`                                                                            | Passed compilation, TypeScript and prerendering    |
| `npx --no-install prettier --check docs/setup/vercel-deployment-readiness.md`              | Passed                                             |
| `git diff --check`                                                                         | Passed                                             |

The four skips are the existing desktop-only keyboard/viewport sweeps in
`tests/e2e/onboarding.spec.ts` and `tests/e2e/recommendations.spec.ts`, skipped
on tablet and mobile. Both checks passed in the desktop project. No test failed,
and no assertions, retries or skip rules were changed.

The Auth/browser suite uses its isolated Auth/SQL protocol fixture; the responsive
suite uses controlled HTTP responses across Chromium desktop/tablet/mobile
viewports. Offline database tests use PGlite, while concurrency tests use actual
disposable PostgreSQL clusters. The separate
[#62 real local Supabase run](local-supabase.md#issue-62-real-supabase-integration--26-december-2026)
already passed all 15 cases on this same commit; those results were not replaced
or rerun by the fixture-based regression suites.

Gemini/private Supabase keys were blanked for the test processes. Responsive
checks and the build also blanked both public Supabase settings; browser/build
processes used `NEXT_TELEMETRY_DISABLED=1`. Hash checks confirmed `.env.local`
was unchanged. Browser suites and the build ran sequentially because they share
Next.js output files, and their servers stopped after completion. No live Gemini
calls or hosted writes occurred. Nonblocking notices were the existing parent
lockfile, terminal color and illustrative-image LCP warnings.

## Current Stage 2.6.3 review (#59)

Reviewed on 20 December 2026 on `stage-2.6`, implementation commit
`0dab993c0338f939f5691c37a69103a06a1bc683` plus the #59 tests, configuration and docs included here.
Status: **LOCAL PASS WITH LIMITATIONS; HOSTED RELEASE BLOCKED** pending the
confirmations below. The 5 December audit is preserved as history; its sample UI,
configuration, branch and release instructions do not describe the current app.

Exact commands, versions and results are in the
[local verification record](local-supabase.md#final-local-checks-59-step-4):
575 unit, 127 Auth/API browser, 92 responsive browser, 237 offline database,
19 native concurrency and 12 real-Supabase cases passed. Four existing
desktop-only sweeps were skipped on tablet/mobile. Static checks and the local
production build passed. Browser protocol fixtures, mocked Gemini and actual
Supabase evidence are distinguished in that record; no live model call was made.

| Requirement          | Verified locally                                                                                                                                                                                                   | Remaining hosted release gate                                                                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source/build/runtime | Next.js 16.4.6 builds with Node.js 24.15.0; the generation route uses `nodejs`.                                                                                                                                    | Confirm intended Vercel project, release branch, exact deployed commit, Node runtime and environment scopes. No deployment identity was verified.                                                                                        |
| Migration chain      | All 18 repository migrations through `20261218000000`; cancellation-aware functions/constraints/grants checked.                                                                                                    | Verify the intended database has the final definitions as well as migration history. The latest migration was edited in place, so its recorded version alone does not prove its final body was applied. No hosted migration was applied. |
| Ownership/Auth       | Real local Auth, owner isolation/RLS and denied browser access to trusted RPCs passed. Anonymous sign-ins are enabled locally.                                                                                     | Verify anonymous Auth, correct project configuration, RLS and service-only RPC grants in the hosted database; local evidence does not establish hosted policy state.                                                                     |
| Public settings      | Presence-only inspection found a loopback Supabase URL and publishable key.                                                                                                                                        | Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for the intended hosted project before building.                                                                                                               |
| Private settings     | Gemini key/model are present locally, without validating values or calling the provider. The local env file has no private Supabase key; integration runs supplied the local stack's key only to the test process. | Verify private `SUPABASE_SECRET_KEY` or legacy `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY` and `GEMINI_MODEL` in the correct hosted scopes. Presence is not proof of valid credentials/model access.                                   |
| Save limiter         | Development defaults to memory. Redis URL/token are absent locally.                                                                                                                                                | Confirm `SAVE_RATE_LIMIT_STORE` and its configuration. Production defaults to Redis, requiring `SAVE_RATE_LIMIT_REDIS_URL` and `SAVE_RATE_LIMIT_REDIS_TOKEN`; explicit memory mode requires the agreed single persistent process.        |
| Duration/proxy       | Code declares a 180-second route, 195-second browser deadline and separate 60-second count/generate deadlines.                                                                                                     | Verify the deployed function accepts 180 seconds and intermediaries permit the 195-second response budget. Code declarations and local builds do not verify those deployed limits.                                                       |
| Startup topology     | Existing startup cleanup marks all in-progress requests failed without refunds.                                                                                                                                    | Confirm the previous process stops before a replacement starts and no other instance has active work. Normal autoscaling does not establish this guarantee; see below.                                                                   |
| Refund handling      | Only winning finalization attempts the separate refund; ambiguous refunds are not retried.                                                                                                                         | Preserve this accepted no-replay policy. Unknown/interrupted usage and cancellation retain their charge; the refund RPC is not independently idempotent.                                                                                 |
| Deployment/smoke     | Local production compilation passed with external configuration blanked for that process.                                                                                                                          | Actual preview/production deployment and a non-paid smoke check with deployment ID/source commit remain outstanding and require separate authorization.                                                                                  |

### Startup compatibility gate

[`src/instrumentation.ts`](../../src/instrumentation.ts) invokes cleanup whenever
a Node.js server instance starts. The existing SQL updates **all** in-progress
requests, without identifying which process owns them. If instance A is generating
and instance B starts, B can mark A's live work failed; A's eventual finalization
then cannot save that result. The reservation stays charged.

[Next.js documents `register()`](https://nextjs.org/docs/app/guides/instrumentation)
as running once **per server instance** before it accepts traffic, not once per deployment. Vercel Functions
[scale with demand](https://vercel.com/docs/functions/limitations), and
[Fluid compute](https://vercel.com/docs/fluid-compute) does not promise a single
persistent application process. A single region does not establish that process
guarantee. Until compatible hosting is demonstrated, automatic generation on
that topology remains a release blocker requiring a separately scoped decision.
No startup, quota or refund redesign is included in this review.

Vercel's current [duration documentation](https://vercel.com/docs/functions/configuring-functions/duration)
supports the App Router `maxDuration` export and describes Fluid limits above
180 seconds. That establishes platform capability, not this project's effective
settings or an external proxy's idle timeout.

The accepted accounting behavior remains as documented in
[the refund tradeoff](../stage-2/token-allowance.md#accepted-refund-tradeoff-and-possible-improvement):
finalization and refund are separate transactions; lost refund acknowledgements
must not be replayed, and unused allowance can remain charged after a crash or
failed refund. No reconciliation job or durable refund marker is assumed.

### Access and release status

This checkout has no `.vercel/project.json`, no Vercel CLI on PATH, no
`VERCEL_TOKEN` in the loaded local configuration and no available authenticated
Vercel connector. Hosted settings, database contents, effective function duration
and deployment commit were therefore not inspected. Only configuration presence
and the loopback/non-loopback classification were reported; no secret values were
printed or changed.

The verification and readiness record completes #59's scope with these explicit
release gates. Production sign-off and deployment remain separate. No branch/PR creation, push, merge,
deployment, hosted test write or hosted migration was performed. An authorized
project member must resolve the topology gate and verify the remaining hosted
configuration before a separately authorized deployment/smoke check is accepted.

## Historical audit — 5 December 2026

Audit date: 5 December 2026 (Asia/Singapore). Target: <https://wayfarersai.vercel.app/>. This is a point-in-time audit; inspect the latest deployment before releasing.

## A. Repository status

- Local root: `C:\Users\yujix\Wayfarers`.
- Fetch and push remote: `https://github.com/JXYU2004/Wayfarers.git`.
- Starting branch: `codex/stage-2-recommendations`, clean and identical to `origin/codex/stage-2-recommendations` at `52d967e3c739663edef6d05c3587ef3dd8b36dd9`.
- Fetched remote references before comparing branches. GitHub identifies `feature/stage-1-final` as the default branch.
- Stage 2 was already pushed and has since been merged through [pull request #19](https://github.com/JXYU2004/Wayfarers/pull/19). The fetched default-branch tip is `020d25d`, which includes both Stage 2 and the Stage 1 modular refactor.
- Created local branch `codex/stage-2-vercel-readiness` from `origin/feature/stage-1-final` to audit the combined application. No branch was merged and no existing work was discarded. The fixes in this audit are uncommitted and unpushed.

## B. Stage 2 route and navigation

The actual route is `/recommendations`, defined by `src/app/recommendations/page.tsx`.

It uses static data passed to a client presentation component. It needs no Stage 1 completion, login, AI service, recommendation endpoint, Supabase records or environment variables. Missing or inaccessible browser drafts use the existing isolated sample-preferences configuration. No authentication or authorisation check was removed or weakened.

The original homepage had no link to this route. The readiness change adds **Explore places** beside **How it works**, with a second navigation row on narrow screens. It does not change survey state, validation, submission, saving, session handling or the existing dialog. Direct route access remains supported.

All eight categories and 40 mock places remain unchanged. Three explicit starred categories appear first and initially expanded; remaining categories start collapsed. Navigation, active-section tracking, independent horizontal rails, arrows, keyboard controls and responsive layouts retain their existing implementation. See [the Stage 2 guide](../stage-2/stage-2-recommendations.md) for preference fallback and image details.

## C. Build blocker and local fix

The merged default branch had two stale imports after the Stage 1 files moved:

| Consumer                                 | Stale import       | Correct public entry point          |
| ---------------------------------------- | ------------------ | ----------------------------------- |
| `src/lib/recommendations/preferences.ts` | `@/lib/validation` | `@/modules/travel-profile/contract` |
| `src/lib/recommendations/categories.ts`  | `@/types/travel`   | `@/modules/travel-profile/contract` |

An unmodified production build of that merged code failed with `Module not found: Can't resolve '@/lib/validation'`. The two imports now use the public contract and comply with the repository's module-boundary lint rule. No compatibility shim, duplicate schema, dependency, API route or database change was needed.

The fixed local code builds successfully and emits `/recommendations` as a static route. The homepage and existing `/api/trips` route retain their dynamic behaviour. Readiness checks are recorded below.

### Production build

`npm run build` passes after the fix. The original merged revision failed before the fix.

### Lint

`npm run lint` passes, including the public travel-profile import boundary.

### TypeScript

`npm run typecheck` passes.

### Unit tests

`npm test` passes: 55 tests across four files, including preference mapping and existing profile/API checks.

### Production browser tests

The built application is served with `npm run start -- --hostname 127.0.0.1 --port 3000`. `npm run test:e2e` reuses this server, so the browser checks exercise production output rather than a development compilation. Result: **29 passed, four intentionally skipped duplicate viewport sweeps**, across desktop, tablet and mobile Chromium. Coverage includes the new homepage link, direct route reload, all category interactions, independent scrolling, responsive widths, image/storage fallbacks and existing Stage 1 flows. No browser test failed.

### Configuration and assets

- Next.js App Router, standard `next build`/`next start` scripts, strict TypeScript and the existing npm lockfile are suitable for a Next.js deployment.
- Dependencies were already installed; no installation or lockfile change was necessary. Verification uses local Node.js `24.17.0`, which satisfies the existing engines range. Vercel's actual runtime selection still needs dashboard/build-log verification; the engines range also permits newer supported majors.
- No `vercel.json`, `vercel.toml`, local `.vercel/project.json`, proxy or middleware override was found. No custom configuration is needed to expose the route through the Next.js preset. Vercel supports standard Next.js applications without custom deployment configuration. [Vercel Next.js documentation](https://vercel.com/docs/frameworks/full-stack/nextjs)
- Use the repository root as Root Directory, Next.js as Framework Preset, the lockfile-driven npm install, `npm run build` as Build Command, and the default framework Output Directory. Do not configure an `out` export: the homepage and existing profile API need server support.
- Fonts, the scenic photograph and the eight category illustrations are local assets with root-relative paths. Stage 2 needs no external image-host configuration or image API.
- No environment variable was introduced or changed. Stage 1 already references server-only `SUPABASE_URL` and either `SUPABASE_SECRET_KEY` or the legacy `SUPABASE_SERVICE_ROLE_KEY`. Preserve existing values and scopes privately. Missing database configuration does not block the UI, but Stage 1 cannot save profiles in that state.

## D. Live deployment and Vercel connection

Direct public HTTP checks returned:

| URL                                              | Result during this audit            |
| ------------------------------------------------ | ----------------------------------- |
| `https://wayfarersai.vercel.app/`                | HTTP 200, existing Stage 1 homepage |
| `https://wayfarersai.vercel.app/recommendations` | HTTP 404                            |

GitHub's status for canonical-repository commit `020d25d` reports a failed **Vercel** deployment and links to [deployment 7wx7zT8s5ZizNsVqVkAm5DS1kCBP in nusc-o-week/wayfarersai](https://vercel.com/nusc-o-week/wayfarersai/7wx7zT8s5ZizNsVqVkAm5DS1kCBP).

This is evidence that the named Vercel project is receiving deployment activity for the canonical repository. It does not prove the exact production branch, current production commit or domain assignment. The live 404 is consistent with the latest build failing and an earlier Stage 1 build still being served; that explanation is an inference. The local stale-import failure was reproduced, but the private Vercel build logs could not be read to establish whether they contain additional errors.

The available Vercel connector is disabled by the workspace administrator, and the deployment-detail browser URL redirects to Vercel sign-in. Consequently the following require an authorised project member to inspect manually:

1. Open the existing **nusc-o-week / wayfarersai** project, not a new project with a similar name.
2. Under **Settings → Git**, check **Connected Git Repository** is `JXYU2004/Wayfarers`.
3. Under **Settings → Environments → Production → Branch Tracking**, check the intended production branch. The expected team release branch for this audit is `feature/stage-1-final`, the current GitHub default. Do not assume the original Stage 2 feature branch is the production branch. [Vercel production-branch documentation](https://vercel.com/docs/git#production-branch)
4. Inspect build settings, Node.js selection, existing environment-variable scopes, and the production deployment's source commit. Vercel documents its supported Node.js majors and the precedence of the package engines field. [Node.js version documentation](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions)
5. Under **Settings → Domains**, confirm this project serves `wayfarersai.vercel.app`, and inspect the failed deployment's Build Logs.

No project setting, environment value, Git integration, production alias or deployment was changed during this audit.

## E. Exact release steps, requiring approval

1. Review the readiness diff and its checks. With explicit approval, commit and push `codex/stage-2-vercel-readiness` as its own branch; do not push to the default branch directly.
2. Create a pull request targeting `feature/stage-1-final`. Confirm the preview deployment uses the new fix commit and reaches **Ready**. Test `/` → **Explore places**, open `/recommendations` directly, and refresh it on the preview URL.
3. Have an authorised project member verify the Vercel settings in section D. If they already match, keep the Git integration and production branch unchanged.
4. With team approval, merge the reviewed fix into the actual configured production branch. Vercel normally creates a production deployment when that branch changes. If automatic deployment is unavailable, use the project's Deployments page to create a deployment from the **new fixed commit**, or redeploy that revision. Rebuilding the old `020d25d` commit repeats the import failure. [Vercel Git deployment documentation](https://vercel.com/docs/git)
5. Wait for the fixed production deployment to reach **Ready** and confirm it is assigned to `wayfarersai.vercel.app`. Then open <https://wayfarersai.vercel.app/>, select **Explore places**, and verify <https://wayfarersai.vercel.app/recommendations> also survives a direct refresh.

### If the project still points at an old repository

Do not reconnect on the basis of the project name alone. The canonical repository already has a Vercel status associated with this project, so first resolve any discrepancy between that evidence and the dashboard.

If the dashboard does confirm an old `wayfarersai` Git repository, ask for approval before changing the integration. Record the existing project's domains, framework/root/build settings, production branch, deployment protection and environment-variable **names and scopes**. Preserve values privately in the existing project; do not paste them into chat, source files, issues or logs. Keep the existing project and production domain. An authorised owner can use **Settings → Git → Connected Git Repository** to disconnect the old repository and connect `JXYU2004/Wayfarers`, then recheck the recorded settings and deploy the fixed revision. Do not delete or recreate the project, clear its variables, or remove the old GitHub repository. Vercel documents the disconnect control under project Git settings. [Vercel Git settings](https://vercel.com/docs/project-configuration/git-settings)

This conditional integration change was not performed. Committing, pushing, creating a PR, merging, redeploying and changing settings remain separate approval steps under this task's checkpoint.

## Files changed by this readiness follow-up

- `src/lib/recommendations/preferences.ts`: fix the schema import.
- `src/lib/recommendations/categories.ts`: fix the interest type import.
- `src/modules/travel-profile/ui/Onboarding.tsx`: add the Stage 2 navigation link without changing the form workflow.
- `src/app/globals.css`: scope styles to the new header actions and make navigation fit narrow screens.
- `tests/e2e/recommendations.spec.ts`: verify homepage navigation, direct reload and returning to Stage 1.
- `docs/stage-2/stage-2-recommendations.md`: update the navigation and public-contract integration notes.
- `docs/setup/vercel-deployment-readiness.md`: this report and the release instructions.
