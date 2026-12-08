# Seven-day AI token allowance

Issue [#36](https://github.com/JXYU2004/Wayfarers/issues/36) adds a 30,000-token allowance per Supabase Auth identity. Input, generated output and thinking tokens count toward the allowance. The first admitted request starts a 168-hour cycle; later resets stay on that schedule. Unused tokens do not accumulate. Expired balances refresh on access, without cron.

## Setup

1. Apply `supabase/migrations/20261208000000_ai_token_quota.sql` after the existing migrations.
2. Configure the existing public Supabase URL and publishable key, plus server-only `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`) for the same project. Quota mutations are executable only by `service_role`; normal profile saving continues to use the user-scoped client.
3. Configure server-only `GEMINI_API_KEY` and `GEMINI_MODEL`. For Vercel, set the secrets in the appropriate deployment environment and deploy again. Local secrets belong in ignored `.env.local`.
4. Save a trip profile, open `/recommendations` and choose **Generate recommendations**. Opening or refreshing the page does not start generation. Generated places are held in page state; recommendation persistence remains separate work.

## Request and accounting

`POST /api/recommendations` accepts only same-origin requests and loads the verified user's saved profile. It ignores client-supplied answers or user IDs. `GET /api/recommendations` returns the caller's effective balance and next reset date without starting a cycle.

The provider sends a complete `generateContentRequest` to Gemini's REST `countTokens` endpoint, including system instructions, profile JSON and the response schema. This envelope is documented in the [counting reference](https://aistudio.google.com/api-reference/tokens/count-tokens); the installed SDK's Developer API counting interface cannot carry generation configuration. Counting failure blocks generation. The count and generation use the same model, input and schema. The budget assumes the provider honors its full-request token count and the configured output limit; model/request changes require checking that contract again.

The system instruction also includes `role: "user"`, matching the SDK's string-to-Content conversion. A count-only check of the existing baseline returned 739 input tokens, matching the previous generation's reported input usage. That check stopped before generation.

Reserve the input count plus the 4,096-token generation ceiling before calling Gemini. For 739 input tokens, that is 4,835 reserved; actual usage of 1,524 releases 3,311. Reservations grow with larger inputs. A user must afford the full reservation, even if some balance will probably be returned afterward. The output ceiling is not reduced to fit a smaller remaining balance.

One `ai_token_quota` row holds the balance and active request ID, reserved amount and lease expiry. PostgreSQL locks that row while checking, refreshing and reserving. Only one reservation per user can be active; unrelated users proceed independently. A reset retires the old period's reservation, even if its provider call is still finishing. No database transaction is held during the Gemini call.

Settlement is awaited even when the response fails JSON/schema validation. The request ID prevents repeated refunds. A late response cannot refund a newer period or a different request. A missing usage count conservatively charges the full reservation. If a server disappears before settlement, the 120-second lease stops blocking new requests on the next access, without refunding unknown consumption. No cleanup job is necessary. If settlement fails, the reservation remains conservatively charged. Provider usage above the reservation is rejected as a budget-contract violation rather than creating a refund.

The database grants browser users access only to their own public balance fields. It denies quota mutations and hides active request details. Account deletion cascades to the quota row. Anonymous users can obtain another allowance by establishing another Auth identity; a per-person abuse policy is outside this feature.

## Focused checks

```sh
npm run test:db:quota
npx vitest run tests/unit/recommendation-provider.test.ts tests/unit/recommendation-generation.test.ts
npm run typecheck
npm run lint
npx playwright test tests/e2e/generation.spec.ts --project=desktop
```

These checks use local PostgreSQL/WASM and mocked Gemini responses. They do not use the local API key, call Gemini or modify hosted databases. The database checks exercise serialized competing calls; they are not a benchmark of separate PostgreSQL connections.
