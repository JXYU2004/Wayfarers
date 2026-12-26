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

[Stage 2.5.3](#stage-253-implementation) initializes quota rows, starts each user's first 168-hour period when generation is admitted, refreshes expired balances at admission, and implements reservations and usage settlement. Display reads and repeated requests for the same completed/in-progress saved change do not add a generation charge. Reservation amounts and periods stay in backend memory.

The generation ceiling is 4,096 tokens, with a reservation of the full counted input plus 4,096. Under the [fresh-generation decision](fresh-generation-decision.md), new calls use only the complete current form, existing prompt and response schema. Returning an eligible saved set unchanged uses no new generation allowance; a new Gemini call does. The standalone experiment provider uses the same ceiling but does not invoke quota operations.

The implemented [Stage 2.5.1 comparator](snapshot-comparison-policy.md) is retained as legacy code and does not run in the fresh-generation path. A perfect historical match does not fulfill a new saved change with an old set. Every successful changed-profile save requires a new generation, including economic A → premium B → economic again producing C, subject to available allowance. #45 supplies [saved-change identity and pending/completed lookup](recommendation-requests.md), without touching quota. Stage 2.5.3 reserves/settles each admitted call, including C while A remains retained. Unchanged canonical saved answers, dashboard opening/refresh and duplicate callers do not themselves add another call/reservation. The planned dashboard displays the newest created completed set without a generation charge; an outstanding change still needs its own result. See the [merged storage limitations](../database/recommendation-storage.md#generation-and-merged-migration-chain) for pending trip-name collisions.

Stage 2.4's limit of three completed recommendation sets per user is a separate LRU storage policy. Evicting a set never restores tokens, and cleanup must preserve accounting needed by active requests. Stage 2.6's local dirty flag is only a browser hint; it cannot bypass backend comparison or quota enforcement. See the roadmap's smaller steps under [Stage 2.5](stage-2-recommendations.md#stage-25-build-the-generation-endpoint) and [Stage 2.6](stage-2-recommendations.md#stage-26-connect-the-automatic-experience). The dashboard currently reads saved preferences and displays sample places.

## Stage 2.5.3 implementation

The Stage 2.5 requirements above are now implemented in the server-only generation coordinator. Apply [`20261213000000_recommendation_generation.sql`](../../supabase/migrations/20261213000000_recommendation_generation.sql) and configure the existing private `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`). The migration adds functions only, with no new tables or columns:

- `admit_recommendation_generation`: atomically recheck the current request/version, reuse existing work or deduct input tokens + 4,096 and mark in-progress. Start/reset the anchored 168-hour allowance here; insufficient allowance creates no claim.
- `finalize_recommendation_generation`: atomically save through existing storage/LRU, link the result and update status. The matching in-progress work ID permits only the winning finalization to proceed to a separate refund attempt; repeats return `already-finalized`. Unknown usage receives no refund.
- `refund_recommendation_tokens`: adds the refund calculated in TypeScript to the original quota period, only while that period is active. If the full refund would exceed the weekly limit, the balance stays unchanged. The RPC does not identify the generation attempt or record whether its refund was processed, so it is not independently idempotent.
- `clear_interrupted_recommendation_work`: removed by #59; Stage 2 has not been deployed, so no old startup callers need compatibility support. Instance startup no longer changes generation state. [Per-attempt expiry](../database/recommendation-storage.md#generation-expiry-59) recovers abandoned work inside existing owner-scoped operations without refunds.

Reservation amount and period remain in backend memory. The existing 60-second provider timeout follows normal failure finalization. Issue #59 adds a 240-second persisted attempt expiry; it requires no worker or periodic job. Frontend wiring belongs to Stage 2.6. `resetAt` is null only when no period has started and the requested reservation exceeds a full allowance.

## Accepted refund tradeoff and possible improvement

**Manual cancellation (2.6.3.3):** Confirmed cancellation keeps the full reservation,
even if Gemini later reports known usage. Its work is already `cancelled`, so the
existing finalization guard returns `already-finalized` before the coordinator's
refund step. Retrying is a new attempt with its own reservation. See the
[cancellation API](generation-http-api.md#cancellation-2633).

The current stage accepts application safeguards instead of durable refund tracking. Only the winning finalization attempts a refund, and the backend explicitly disables automatic retries for that refund RPC. No refund ledger or processed-refund marker is stored. These safeguards prevent duplicate finalizations from issuing another refund through the coordinator; they do not make a directly repeated refund RPC safe.

For example, after reserving 5,000 tokens from a 30,000-token allowance, refunding 2,000 unused tokens raises the balance from 25,000 to 27,000. Repeating that same RPC can raise it to 29,000. Both credits fit within the weekly limit, so the balance cap does not detect the duplicate. Only trusted server code can call the RPC.

Finalization and refund are separate transactions. If the refund does not commit, unused tokens can remain charged. If its response is lost, the backend cannot determine whether it committed and must not replay it. Missing usage metadata and interrupted work also keep the full reservation charged. This simpler, conservative approach is sufficient for Stage 2.5; durable refund idempotency remains a possible future improvement.

A future implementation could store a processed-refund marker tied to the generation's work ID and original quota period, potentially on an existing lifecycle record rather than in a separate transaction ledger. Checking and recording that marker in the same transaction as the balance credit would make repeated calls harmless and allow safe retries after ambiguous responses. The design must distinguish successive work IDs when a request is retried. No such tracking is currently implemented.

## Focused verification

```sh
npm run test:db:quota
node --test tests/database/recommendation-generation.test.mjs
node --test tests/database/recommendation-generation-concurrency.test.mjs
```

The local PostgreSQL/WASM checks cover defaults and inactive initial state, constraints, owner-only reads, denied browser writes and account-deletion cleanup. They do not call Gemini or modify a hosted database.
