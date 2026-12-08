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

Apply `supabase/migrations/20261208000000_ai_token_quota.sql` after the existing migrations. The migration creates an empty table, its constraints and its access policy. No additional application secrets or scheduled jobs are required.

[Stage 2.5](stage-2-recommendations.md#stage-25-build-the-generation-endpoint) will initialize quota rows, start each user's first 168-hour period when a generation is admitted, refresh expired balances on access, and implement reservations and usage settlement. That work follows Stage 2.4 recommendation storage so saved results and matching in-progress generations can be reused without another charge. Reservation fields or generation-linked accounting state will be designed there.

The agreed future generation ceiling is 4,096 tokens, with a reservation of the full input-token budget plus 4,096. These are Stage 2.5 requirements; the current standalone provider retains its existing settings. Stage 2.6 will connect the automatic save-to-recommendations flow. The dashboard currently reads saved preferences and displays sample places.

## Focused verification

```sh
npm run test:db:quota
```

The local PostgreSQL/WASM checks cover defaults and inactive initial state, constraints, owner-only reads, denied browser writes and account-deletion cleanup. They do not call Gemini or modify a hosted database.
