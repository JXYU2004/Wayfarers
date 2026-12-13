# AI token quota table

Issue [#36](https://github.com/JXYU2004/Wayfarers/issues/36) prepares one quota row per Supabase Auth identity. This is schema setup only: it does not create rows automatically, reset balances, call Gemini or enforce limits in the application.

## Schema

| Column         | Definition                                                                       |
| -------------- | -------------------------------------------------------------------------------- |
| `user_id`      | UUID primary key referencing `auth.users(id)` with `ON DELETE CASCADE`           |
| `weekly_limit` | Positive integer, default **30,000**                                             |
| `tokens_left`  | Integer, default **30,000**, between zero and `weekly_limit`                     |
| `reset_at`     | Nullable `timestamptz`; `NULL` means the first generation period has not started |

Row-level security permits authenticated users to read only their own row. This includes anonymous Supabase Auth identities, which use the `authenticated` role. The unauthenticated `anon` role has no access. Browser inserts, updates and deletes are denied. Deleting the Auth user removes the quota row.

## Setup and later enforcement

Apply `supabase/migrations/20261209000000_ai_token_quota.sql` after the existing migrations. The migration creates an empty table, its constraints and its access policy. No additional application secrets or scheduled jobs are required.

[Stage 2.5](stage-2-recommendations.md#stage-25-build-the-generation-endpoint) will initialize quota rows, start each user's first 168-hour period when a generation is admitted, refresh expired balances on access, and implement reservations and usage settlement. That work follows Stage 2.4 recommendation storage so display reads and repeated requests for the same completed/in-progress saved change do not add a generation charge. Reservation fields or generation-linked accounting state will be designed there.

The agreed future generation ceiling is 4,096 tokens, with a reservation of the full input-token budget plus 4,096. Under the [fresh-generation decision](fresh-generation-decision.md), new calls use only the complete current form, existing prompt and response schema. Returning an eligible saved set unchanged uses no new generation allowance; a new Gemini call does. These are Stage 2.5 requirements; the current standalone provider retains its existing settings.

The implemented [Stage 2.5.1 comparator](snapshot-comparison-policy.md) is retained as legacy code and will not run in the fresh-generation path. A perfect historical match does not fulfill a new saved change with an old set. Every successful changed-profile save requires a new generation, including economic A → premium B → economic again producing C, subject to available allowance. #45 now supplies [saved-change identity and pending/completed lookup](recommendation-requests.md), without touching quota. Stage 2.5.3 will reserve/settle each new call, including C while A remains retained. Unchanged saves, dashboard opening/refresh and duplicate callers do not themselves add another call/reservation. The planned dashboard displays the newest created completed set without a generation charge; an outstanding change still needs its own result. Atomic generation claims and quota enforcement remain Stage 2.5.3 work. The standalone provider retains an 8,192-token ceiling and usage diagnostics without reservations or settlement.

Stage 2.4's limit of three completed recommendation sets per user is a separate LRU storage policy. Evicting a set never restores tokens, and cleanup must preserve accounting needed by active requests. Stage 2.6's local dirty flag is only a browser hint; it cannot bypass backend comparison or quota enforcement. See the roadmap's smaller steps under [Stage 2.5](stage-2-recommendations.md#stage-25-build-the-generation-endpoint) and [Stage 2.6](stage-2-recommendations.md#stage-26-connect-the-automatic-experience). The dashboard currently reads saved preferences and displays sample places.

## Focused verification

```sh
npm run test:db:quota
```

The local PostgreSQL/WASM checks cover defaults and inactive initial state, constraints, owner-only reads, denied browser writes and account-deletion cleanup. They do not call Gemini or modify a hosted database.
