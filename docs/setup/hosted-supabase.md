# Stage 1 hosted database setup

Stage 1 already includes the Supabase migrations and application integration.
This guide connects the app to a hosted Supabase project. The migration steps
assume a **new, empty project**.

## Verified Wayfarers project — issue #24

Hosted setup was completed and checked on **7 December 2026**:

| Setting | Verified value |
| --- | --- |
| Organization / project | Wayfarers / Wayfarers |
| Dashboard | [Wayfarers Supabase project](https://supabase.com/dashboard/project/sxuntktatnbruanxukvo) |
| Project reference | `sxuntktatnbruanxukvo` |
| API URL | `https://sxuntktatnbruanxukvo.supabase.co` |
| Plan / region | Free / Singapore (`ap-southeast-1`) |
| Database | PostgreSQL 17; the eight core migrations plus the recommendation migration below |
| Authentication | Anonymous sign-ins enabled; owner sessions required for private data |
| Retention | `wayfarers-profile-retention`, daily at 03:17 UTC (11:17 Singapore), batch 100 |

The project was empty before the core migrations. All eight public application tables now have
RLS enabled, no `anon` SELECT grant, and no direct authenticated write grants.
The private helper and legacy schemas are inaccessible through the Data API.
The administrator retention preview found zero eligible records. A temporary
Cron job successfully executed the dry-run helper and removed itself; the daily
job remains active with the repository's existing 90-day retention policy.
The daily command was also executed manually after test cleanup and returned
zero eligible/deleted records.

The ignored `.env.local` uses this project's URL and publishable key with the
local memory limiter. Existing Gemini settings were preserved. No database
password, access token, secret key or service-role key belongs in Git.

Real hosted checks passed through Next.js and Supabase Auth/PostgREST: first
save, replacement with the same owner UUID, reload, relational row counts,
two-owner isolation, forged ownership, denied direct mutations/private helpers,
and denied missing/invalid credentials. The browser survey separately passed
save, edit, save again and restoration after refresh. The three synthetic accounts
and their owned records were removed after verification; shared Location values
remain, as required by the existing retention policy.

Repository lint, TypeScript checks, all 170 unit tests and the production build
passed with the hosted configuration. No application implementation was changed.

That initial issue #24 verification covered the hosted database and the local
application. The subsequent Vercel connection is recorded below. A valid signed
JWT was not held until expiry during the initial run.

## Verified Vercel connection — 7 December 2026

The existing [wayfarersai application](https://wayfarersai.vercel.app/) now uses
the hosted Supabase project above and the free **wayfarers-save-limiter** Upstash
Redis database in Singapore (`sin1`). The database is connected to the existing
`nusc-o-week/wayfarersai` project for Production and Preview; no replacement
Vercel or Supabase project was created.

| Setting | Verified value |
| --- | --- |
| Production deployment | [EFjxZzjh36g9w5AMbpin5hs4amzv](https://vercel.com/nusc-o-week/wayfarersai/EFjxZzjh36g9w5AMbpin5hs4amzv), Ready |
| Application revision | `a6eecba90d1249d3030d0517589e1104d13f694c` on `stage-2.1-2.2-AI-research` |
| Release method | Explicitly approved preview promotion, rebuilt with Production variables |
| Production branch tracking | Still `feature/stage-1-final`; no Git merge was performed |
| Supabase configuration | Public URL and publishable key in Production and Preview; no privileged application key |
| Save limiter | `SAVE_RATE_LIMIT_STORE=redis`; integration-managed Secret `KV_REST_API_URL` / `KV_REST_API_TOKEN` pair |
| Gemini configuration | `GEMINI_API_KEY` as a Secret in each environment; `GEMINI_MODEL` configured for both |
| Function execution | Fluid Compute enabled; recommendation route declares a 90-second maximum |

The deployed browser saved a fictional Singapore profile, generated live
recommendations, restored the saved profile, changed its budget to Premium,
saved again, and restored that change after a full reload under the same owner
UUID. Recommendations also survived refresh. Hosted storage confirmed exactly
two generation attempts for the two distinct inputs, with no additional attempt
from the reloads.

The public production origin separately passed the hosted verifier: save, edit,
reload, exact relational mappings, two-owner isolation, forged ownership,
denied direct writes/private helpers and denied missing/invalid credentials.
Eleven concurrent saves for a fresh synthetic owner yielded ten successful saves
and one HTTP 429. Real Gemini generation, overlapping-request protection,
persistent cache reuse and recommendation isolation passed on that origin.

All four synthetic accounts (one browser account and three operational-test
accounts) were removed using exact UUID/marker guards. Their Forms, generations
and attempt records cascaded; the existing unrelated profile was preserved.
Temporary credential-import files were removed, and the original ignored
`.env.local` was preserved. Reports remain under ignored `test-results/`.

Lint, typecheck, 187 unit tests and the production build passed for this revision.
No schema migration or package dependency was added by the Vercel connection.
Future pushes to the tracked production branch still trigger production builds;
research-branch pushes create previews and need the chosen release process.
Anonymous sessions belong to their browser origin, so localhost and deployed
URLs do not automatically share saved profiles. Existing browser drafts were
preserved for the traveller to review and save.

## Does a laptop need to run 24/7?

**No, once both the app and its services are hosted.** Supabase runs the database
and authentication on its servers. Deploying the Next.js app to a provider such
as Vercel lets visitors use it while your laptop is switched off. A hosted Redis
service supplies the shared save limiter for serverless deployments. The cleanup
schedule described below also runs on Supabase, independently of your laptop.

If you only run `npm run dev` on your laptop, that local copy of the website is
available only while the laptop and development server are running. The hosted
database still exists when you stop the local app. Hosting the database alone
does not host the website.

Supabase Free projects may pause after a seven-day period of low activity. This
is a hosting-plan limitation, not a requirement to keep your laptop on. See
[Supabase project pausing](https://supabase.com/docs/guides/platform/free-project-pausing).

## 1. Create a Supabase project

Open the [Supabase dashboard](https://supabase.com/dashboard), create a project,
choose a suitable region and save its database password privately.

## 2. Enable anonymous sign-ins

In the project's Authentication settings, enable **Anonymous Sign-Ins**. Stage 1
uses these sessions to associate each saved form with its owner without asking
for an email address or password.

See [Supabase anonymous sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous).

## 3. Apply the repository migrations

From the `Wayfarers` directory, run these commands with the verified CLI version:

```sh
npx supabase@3.5.0 login
npx supabase@3.5.0 link YOUR_PROJECT_REF
npx supabase@3.5.0 db push --remote --dry-run
```

Replace `YOUR_PROJECT_REF` with the reference in your dashboard URL:
`https://supabase.com/dashboard/project/YOUR_PROJECT_REF`. Enter the database
password if prompted.

Check that the preview targets the intended project and lists these nine
migrations in order:

1. `20261201000000_create_trip_profiles.sql`
2. `20261203000000_own_trip_profiles.sql`
3. `20261203010000_single_owned_profile.sql`
4. `20261204000000_form_schema.sql`
5. `20261204010000_form_factories.sql`
6. `20261204020000_form_components.sql`
7. `20261205000000_profile_retention.sql`
8. `20261205010000_form_activity.sql`
9. `20261207000000_recommendation_generations.sql`

The ninth migration adds the [live recommendation lifecycle](../stage-2/live-recommendations.md)
without modifying or deleting existing Form records. The initial issue #24 checks
above covered the eight core migrations; recommendation verification is separate.

Apply them, then check the hosted migration history:

```sh
npx supabase@3.5.0 db push --remote
npx supabase@3.5.0 migration list --remote
```

Use the files in `supabase/migrations/`; the SQL under `supabase/reference/` is
historical reference material. The CLI tracks applied migrations, so future
pushes apply pending migrations rather than rerunning the whole history.

If the hosted project already contains Wayfarers data, follow the
[existing-database rollout](../database/form-schema.md#verification-and-rollout) before
applying the cutover: stop writes, back up and dry-run on a disposable copy.

See the [Supabase CLI reference](https://supabase.com/docs/reference/cli/supabase-db-push).
These commands use the current CLI's explicit `--remote` target.

## 4. Connect the app

Use the project's **Connect** dialog to obtain its URL and publishable key. The
key must begin with `sb_publishable_` for this application's configuration check.
See [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys).

Add these settings to `.env.local` in the repository root, preserving existing
settings such as the Gemini experiment configuration:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_YOUR_KEY
SAVE_RATE_LIMIT_STORE=memory
```

`.env.local` is already ignored by Git. Ordinary application saves use the
publishable key with the user's session; they do not need a secret or service-role
key. Memory mode here is for a single local development process.

## 5. Test locally against the hosted database

Start or restart the app after setting the variables:

```sh
npm run dev
```

Open `http://localhost:3000`, complete the survey with fictional answers and save.
Check `public.form` in Supabase's Table Editor. Edit an answer, save again and
refresh the page to confirm the updated answers load. There should be one current
Form per owner, with the same Supabase user UUID across saves.

Check that a separate private browser session does not load the first session's
answers. Before a public release, also verify owner isolation through the Data
API using two real users, including denied cross-owner reads and direct mutations;
see the [hosted security verification](../database/form-integration.md#security-sanity-check).
The automated localhost integration suite rejects hosted project URLs and is not
a hosted verification command.

### Repeat the hosted verification

With the intended hosted URL and publishable key in `.env.local`, run the local
application in one terminal:

```sh
npm run dev -- --hostname 127.0.0.1 --port 3214
```

In another terminal, explicitly confirm the target project reference:

```sh
npm run supabase:verify:hosted -- --project-ref sxuntktatnbruanxukvo --app-url http://127.0.0.1:3214
```

The command refuses a mismatched hosted URL and uses only the publishable key
and two new anonymous-user sessions. It exercises the real local Next.js API and
hosted Data API without a privileged application key. It writes a non-secret
report under ignored `test-results/hosted-supabase/`, including the unique marker
and synthetic account UUIDs. It does not delete accounts: after inspecting the
report and matching each Form's `styleNotes` marker, an administrator can remove
only those synthetic users from Authentication → Users. Their owned Forms and
children cascade; shared Location values remain. Do not run the localhost suite
against the hosted project or remove its localhost-only cleanup guard.

To include a real Gemini generation for a synthetic Singapore profile, append
`--recommendations` to that verification command. This makes a real model request.
It also checks overlapping requests, persistent cache reuse and generation owner
isolation. The ordinary command does not call Gemini. Remove only the synthetic
accounts identified by that run's report after verification.

## 6. Configure the deployed app

Deploy the Next.js application to your hosting provider. Add both
`NEXT_PUBLIC_SUPABASE_*` variables to the intended deployment environment before
building, then rebuild and redeploy. A local `.env.local` file does not configure
the hosted application.

For Vercel or another serverless host, provision a hosted Redis REST service
supporting `EVAL`, such as an Upstash-compatible endpoint, and set:

```dotenv
SAVE_RATE_LIMIT_STORE=redis
SAVE_RATE_LIMIT_REDIS_URL=https://YOUR_REDIS_REST_ENDPOINT
SAVE_RATE_LIMIT_REDIS_TOKEN=YOUR_REDIS_REST_TOKEN
```

Keep the Redis token server-only. Production defaults to Redis; without a working
shared limiter, saves return HTTP 503. Explicit memory mode supports only one
persistent application process, not serverless instances or multiple replicas.

The Vercel Upstash integration can instead supply its Secret
`KV_REST_API_URL` / `KV_REST_API_TOKEN` pair to Production and Preview. Keep
`SAVE_RATE_LIMIT_STORE=redis` and leave both custom Redis variables unset when
using that pair. A partial custom pair fails closed. Configure `GEMINI_API_KEY`
as a Secret and `GEMINI_MODEL` for each environment that serves live AI.

After redeploying, repeat the save, edit, reload and owner-isolation checks at the
deployed URL. See [save limiter configuration](../operations/profile-retention.md#save-limit).

The hosted verifier keeps its localhost guard by default. To test only the
verified Wayfarers deployed origins, explicitly opt in:

```sh
npm run supabase:verify:hosted -- --project-ref sxuntktatnbruanxukvo --app-url https://wayfarersai.vercel.app --deployed --save-limits --recommendations
```

This creates three synthetic accounts, makes eleven concurrent saves under a
dedicated owner to check the default Redis limit, and makes a real Gemini request.
The same origin/cookie checks exercise the deployed server. Review the ignored
report and remove only that run's marked accounts afterward. It never accepts an
arbitrary deployment host or a privileged application key.

## 7. Enable the existing retention policy

In Supabase's SQL Editor, run this administrator-only preview:

```sql
select wayfarers_private.cleanup_anonymous_profiles();
```

The default call previews eligibility without deleting data. After reviewing the
result, run [supabase/retention-schedule.sql](../../supabase/retention-schedule.sql)
to enable the existing daily cleanup. Supabase Cron must be available/enabled.
The job runs at 03:17 UTC with a batch of 100 candidates and removes eligible
anonymous accounts and their dependent profiles after 90 days of inactivity.
Verify its first run and monitor subsequent job results.

This schedule runs inside Supabase and does not require your laptop or the
Next.js server to stay running. See the full
[retention policy and scheduling instructions](../operations/profile-retention.md#cleanup-and-scheduling).
