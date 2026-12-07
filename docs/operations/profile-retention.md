# Save limits and anonymous profile retention

Issue #11 adds basic Next.js API throttling and cleanup after 90 days of inactivity.
It does not add CAPTCHA, sign-in challenges, IP/global quotas or database request counters.

## Save limit

`POST /api/trips` verifies the session and consumes one allowance before writing.
First saves and replacements share the same user counter. Database failures still
consume an attempt. Existing malformed/invalid-request checks run first. GET does
not consume save allowance. The default is 10 attempts in a fixed 60-second window
starting with that user's first attempt. Rejected requests do not extend the window.
The response is an uncached HTTP 429 with `Retry-After` in seconds and a retry message.
Answers and local drafts survive failure and refresh; only confirmed saves clear
their submitted draft revision.

| Server variable                  | Default                                    | Meaning                                   |
| -------------------------------- | ------------------------------------------ | ----------------------------------------- |
| `SAVE_RATE_LIMIT_MAX`            | `10`                                       | Attempts per user per window              |
| `SAVE_RATE_LIMIT_WINDOW_SECONDS` | `60`                                       | Window duration                           |
| `SAVE_RATE_LIMIT_STORE`          | Development: `memory`; production: `redis` | Counter storage                           |
| `SAVE_RATE_LIMIT_REDIS_URL`      | Unset                                      | HTTPS Redis REST endpoint supporting EVAL |
| `SAVE_RATE_LIMIT_REDIS_TOKEN`    | Unset                                      | Server-only REST authorization token      |
| `KV_REST_API_URL`               | Unset                                      | Vercel Upstash REST endpoint, when neither custom Redis variable is set |
| `KV_REST_API_TOKEN`             | Unset                                      | Matching server-only Vercel Upstash write token |

The Vercel Upstash integration can supply the `KV_REST_API_*` pair directly.
A custom `SAVE_RATE_LIMIT_REDIS_*` pair takes precedence. If either custom
variable is present, both must be valid; values from different pairs are never
mixed. The read-only token, TCP `REDIS_URL` and `KV_URL` are not used.

Production `main` at `9f85acb` predates the `KV_REST_API_*` fallback. Keep its
explicit `SAVE_RATE_LIMIT_REDIS_URL` / `SAVE_RATE_LIMIT_REDIS_TOKEN` pair, pointing
to the existing Upstash REST endpoint and write token, plus
`SAVE_RATE_LIMIT_STORE=redis`. Production profile saving depends on that pair.
The hosted database and existing retention schedule are preserved during cleanup.

Limits/window values must be integers from 1 to 86400. All instances must use the
same configuration and Redis namespace. Redis increments and expiry run together
in one atomic Lua script. Use a dedicated Redis deployment/database for this app
(for example, an Upstash-compatible REST endpoint). Missing configuration, Redis
errors or exhausted memory-counter capacity return a safe 503 before profile writes.
No automatic memory fallback occurs when Redis fails.

**Memory mode supports exactly one persistent application process.** Explicitly
set `SAVE_RATE_LIMIT_STORE=memory` only for that topology. Its counters reset on
restart and expire in process memory; capacity is bounded to 10000 active users.
Serverless, multiple workers, replicas and rolling deployments with overlapping
instances require the shared Redis mode. The repository does not select a hosting
provider; provision and verify the appropriate store before deployment.

This protects only the Next.js Save API. Direct Supabase Data API/RPC calls can
bypass this counter. Existing ownership/RLS and restricted write functions remain
in place; this is not sign-in or direct-Supabase abuse protection.

## Activity and expiry

The `public.form.last_active_at` column stores server-generated activity on the
current Form. Successful authenticated loads use the owner-scoped `load_my_form`
RPC, which refreshes activity and reads the profile in one transaction. Loading
leaves the answers, `created_at` and `updated_at` unchanged, preserving draft
comparison baselines. First saves and replacement Forms receive a fresh activity
timestamp by default; component saves refresh both `updated_at` and
`last_active_at` through the answer-update trigger. Failed transactions roll back
activity. Clients cannot supply or directly update activity timestamps.

A profile is eligible when its last activity is **at least 90 days ago**, using
server time. Existing Forms without activity history use their creation time.
Anonymous accounts without a Form use Auth creation time: loading an empty profile
does not extend their lifetime or create a Form. Saving or loading an existing
Form restarts the 90-day inactivity period.

The follow-up migration `20261205010000_form_activity.sql` copies timestamps from
the former private activity table, falls back to Form creation time, and removes
the old table and its recording trigger/function in one transaction. Backfilling
does not change saved answers or their `updated_at` baseline. Former activity for
accounts without Forms is deliberately discarded in favor of the account-age
rule. Migration does not reset retention to deployment time; old data can be
immediately eligible, so review the preview before enabling deletion.

Only anonymous identities qualify. Permanent users and their profiles remain.
The job also protects any current Form or owned legacy archive younger than 90
days. Owned legacy copies are removed only with their eligible expired anonymous
identity. Unowned archived rows use their own creation time and the same 90-day
threshold, are never reassigned and do not cause account deletion. Duplicate owned
profiles remain the migration responsibility of #9.

## Cleanup and scheduling

Apply migrations in order through `20261205010000_form_activity.sql`. The existing
load RPC and scheduled cleanup interface stay compatible; an already installed
cleanup schedule does not need to be recreated. Run these as the database administrator, never through browser or
ordinary API credentials:

```sql
-- Default: preview, no deletion.
select wayfarers_private.cleanup_anonymous_profiles();
-- A smaller preview, then an explicit bounded deletion.
select wayfarers_private.cleanup_anonymous_profiles(true, 10);
select wayfarers_private.cleanup_anonymous_profiles(false, 100);
```

Batch sizes are 1–1000. The bound covers candidate identities plus unowned archive
rows; foreign-key cascades also remove each expired identity's dependent records.
Busy owners are skipped. The job rechecks eligibility under the same owner lock as
loads/saves, then locks the Auth row to prevent a concurrent conversion to a
permanent account. Deleting Auth users cascades Forms, their detail rows
and owned legacy records in the same database transaction. Shared Location lookup
entries are retained. Errors roll the batch back; reruns are safe.

Each run returns and logs aggregate counts (`examined_users`, `eligible_users`,
`expired_profiles`, `deleted_users`, `unowned_profiles`) and `dry_run`; no answers,
tokens or profile identifiers are logged. `unowned_profiles` counts eligible rows
in preview and deleted rows during execution. A preview is a snapshot, not a
promise that the next run will delete the same rows.

After reviewing a preview on the target database, run
[`supabase/retention-schedule.sql`](../../supabase/retention-schedule.sql) to install a
daily 03:17 UTC Supabase Cron job with a 100-candidate batch. This setup is separate
from migrations so local databases do not need pg_cron and deployment does not
silently enable deletion. Supabase Cron must be enabled/available. Re-running the
named schedule updates it. Monitor PostgreSQL retention logs and
`cron.job_run_details` for outcomes/errors; adjust frequency/batch size if a backlog
consistently fills batches. Disable with:

```sql
select cron.unschedule('wayfarers-profile-retention');
```

The cleanup function is unavailable to `anon`, `authenticated` and `service_role`.
Only the administrator/cron role executes cleanup. Existing owner-only RLS and
restricted write functions protect Forms, including their activity timestamps. No new privileged credential is needed in ordinary Next.js requests.

Live release prerequisites: provision the counter for the actual topology, apply
the migration, verify saves/loads and cross-instance limiting, inspect a cleanup
preview, enable the scheduler, and verify its first run against disposable data.
Repository tests do not apply hosted migrations, provision Redis or install cron.

Your profile is saved in this browser. Clearing site data may delete your saved profile.
Anonymous profiles may also be deleted after 90 days without a successful load or save.
