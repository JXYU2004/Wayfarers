# Stage 1 hosted database setup

Stage 1 already includes the Supabase migrations and application integration.
This guide connects the app to a hosted Supabase project. The migration steps
assume a **new, empty project**.

For the existing Wayfarers Production/Preview project, use the
[current verified status](shared-production-preview-audit.md) instead. Its complete
20-migration schema already matches the repository, anonymous sign-ins are
enabled, and the existing retention schedule is active. No migration or new
project is currently needed; deployment remains subject to explicit approval.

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

From the `Wayfarers` directory, run:

```sh
npx supabase@latest login
npx supabase@latest link YOUR_PROJECT_REF
npx supabase@latest db push --remote --dry-run
```

Replace `YOUR_PROJECT_REF` with the reference in your dashboard URL:
`https://supabase.com/dashboard/project/YOUR_PROJECT_REF`. Enter the database
password if prompted.

Check that the dry run targets the intended project and includes every pending
file in `supabase/migrations/`, in filename order. The current chain contains
20 migrations through `20261226000000_recommendation_generation_expiry.sql`,
including saved-place persistence. Review the first-release expiry preconditions
and hosted schema checks in the [Vercel configuration guide](vercel-configuration.md#runtime-and-database-release-gates)
before applying anything. The original eight Stage 1 migrations alone do not
support the current application.

Apply them, then check the hosted migration history:

```sh
npx supabase@latest db push --remote
npx supabase@latest migration list --remote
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

Create `.env.local` in the repository root:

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
shared limiter, saves return HTTP 503. Production rejects explicit memory mode.
Local development memory counters are not shared across instances. The existing
provider-managed `KV_REST_API_URL` / `KV_REST_API_TOKEN` pair is also supported
directly; see the [environment matrix and mapping](vercel-configuration.md).

After redeploying, repeat the save, edit, reload and owner-isolation checks at the
deployed URL. See [save limiter configuration](../operations/profile-retention.md#save-limit).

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
