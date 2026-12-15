# Protected recommendation generation API (Issue #53)

`POST /api/recommendations/generate` exposes the existing Stage 2.5.3
`prepareRecommendationGeneration()` coordinator through a Node.js Route Handler.
It is independent of profile saving. Issue #54 displays saved results, while
Issue #55 connects the [automatic browser workflow](automatic-generation-ui.md).

## Input and ownership

Send an authenticated same-origin POST with no input. Like `POST /resolve`, this
route ignores the request body and query parameters. Submitted owner IDs, profile
answers, request/work/result IDs, versions, statuses, token counts and refund
instructions never control work. It does not create an Auth identity.

The existing `findCurrentRecommendationState()` helper verifies the session and
obtains current owner/request metadata before the coordinator runs. A missing
profile returns immediately. The coordinator independently resolves and admits
work through its existing request-checked Form and atomic quota/claim interfaces.
It still uses only the complete current Form, without legacy historical context.

After a scoped coordinator outcome, the route obtains fresh owned metadata through
the same helper. It accepts ready content only when owner, current request and
generation ID match; in-progress replies also require the matching work ID.
Generation/counting/quota failures are associated only with the same verified
request while it remains generation-required. Changed scope or superseded work
returns `request-changed`, without publishing the old result or assigning its
failure to the newer request. A now-missing profile returns missing-profile.

These checks are observations, not a transaction held across model execution.
Consumers must retain #52's owner/request session verification. This endpoint does
not add cross-tab synchronization or replace those browser safeguards.

## Browser response contract

The browser-safe Zod schemas and inferred types live in
`src/modules/recommendations/generation-http-contract.ts`. Every response has
`Cache-Control: no-store`. Outcomes are normalized explicitly; internal coordinator
objects are not forwarded directly.

In the table, `scope` means the two top-level fields `ownerId` and `requestId`, both
verified UUIDs. `recommendation` uses the existing completed-result schema:
`{ id, createdAt, tripName, response }`, including the validated eight-category AI
response. Fresh and reused completions both use `kind: "ready"`.

| HTTP | JSON body                                            | Meaning                                                                        |
| ---- | ---------------------------------------------------- | ------------------------------------------------------------------------------ |
| 200  | `{ kind: "ready", ...scope, recommendation }`        | Matching current completion; generation may have been reused.                  |
| 202  | `{ kind: "in-progress", ...scope, workId }`          | Existing matching work; observe status instead of starting another attempt.    |
| 200  | `{ kind: "missing-profile", ownerId }`               | Verified owner has no current Form; no new generation starts.                  |
| 429  | `{ kind: "allowance-exhausted", ...scope, resetAt }` | Admission refused; `resetAt` is an ISO timestamp with offset or null.          |
| 502  | `{ kind: "generation-failed", ...scope }`            | No accepted result for this attempt; existing completed sets remain intact.    |
| 503  | `{ kind: "token-count-failed", ...scope }`           | Counting/configuration failed before admission; no provider generation starts. |
| 409  | `{ kind: "request-changed" }`                        | Re-resolve current owned metadata before deciding what to do next.             |

`request-changed` also covers coordinator status/result/work that no longer matches
the final proof, including a generation-required reply after a competing attempt
changed state. It has no owner/request IDs because the previous scope is no longer
sufficient to associate that reply. The route does not retry generation itself.

Origin, authentication, configuration and storage errors retain the existing
recommendation APIs' `{ code, message }` format, without owner/request fields:

| HTTP | Code                          | Meaning                                                       |
| ---- | ----------------------------- | ------------------------------------------------------------- |
| 401  | `AUTH_REQUIRED`               | Missing/lost verified session.                                |
| 403  | `ORIGIN_REJECTED`             | Invalid or cross-origin Origin header.                        |
| 503  | `DATABASE_NOT_CONFIGURED`     | Required configuration is unavailable.                        |
| 503  | `AUTH_UNAVAILABLE`            | Temporary Auth verification failure.                          |
| 502  | `RECOMMENDATIONS_UNAVAILABLE` | Storage, malformed backend output or an unexpected exception. |

All error messages are the existing safe public messages. No credentials, complete
Form/prompt/preparation inputs, reservation details or raw SDK/storage exceptions
are returned or logged by the adapter. A null reset boundary is preserved; it is
not replaced with a guessed reset date. Only POST starts this flow; GET returns 405.

## Reuse and settlement

The adapter awaits the existing coordinator once. Ready/in-progress requests reuse
their current work without counting, reserving or generating again. Competing
generation-required callers rely on existing atomic SQL admission, not a new
process-local lock. Counting/admission/quota failures prevent provider execution.
Persistence, snapshot preservation and three-set LRU retention remain unchanged.

Normal coordinator finalization and known-usage settlement complete before the
route returns. The existing [refund tradeoff](token-allowance.md#accepted-refund-tradeoff-and-possible-improvement)
still applies: finalization and refunds are separate, refund responses must not be
replayed, and unknown consumption stays charged. For example, a storage/refund
failure may be reported after a result was saved; re-resolve status before another
attempt. A transport timeout is not proof that server work failed.

The existing `GET /api/recommendations/latest`, `GET /latest/content`, and
GET/POST `/resolve` contracts are unchanged. Reads remain independent of allowance;
newest-created display remains separate from this request's completion. Entry
inspection remains non-generating; the active dashboard may call generation after
verifying a saved profile and authoritative generation-required request.

## Duration and deployment prerequisites

The route declares `runtime = "nodejs"` and a literal `maxDuration = 180` seconds.
Input counting and provider generation each have an existing 60-second deadline;
the remaining budget allows Auth, SQL, finalization, settlement and proof reads.
The browser contract exports `recommendationGenerationRequestTimeoutMs = 195_000`
for generation callers, allowing transport margin beyond the host budget.
Issue #55 uses this budget separately from its 20-second read/status timeouts.
The route itself adds no polling, artificial progress stream or background job.

`maxDuration` is a deployment request, not a self-hosted timer or a guarantee of
completion. Vercel supports this named export for App Router functions and enforces
its configured duration; limits depend on the project's runtime/configuration.
Verify the deployed function accepts at least 180 seconds, and that any proxy and
future client allow the response budget, before enabling automatic generation.
See [Vercel's function duration documentation](https://vercel.com/docs/functions/configuring-functions/duration).
No private Vercel setting or deployment was inspected or changed by this issue.

Existing prerequisites also remain: apply the existing migration chain, configure
the existing public Supabase settings and private generation credentials, and
honor the backend's single-instance startup cleanup assumption. This route does
not make multi-instance startup cleanup safe. Host termination or process loss
can leave a charged interrupted attempt for the existing startup recovery path;
the adapter adds no retry/refund/background mechanism. No new tables, RPCs,
environment variables or quota policy are introduced.

## Verification

```sh
node node_modules/vitest/vitest.mjs run tests/unit/recommendation-generation-api.test.ts tests/unit/recommendation-generation-http-integration.test.ts
node node_modules/@playwright/test/cli.js test --config playwright.auth.config.ts tests/auth-e2e/generation-api.spec.ts
```

Route tests cover every HTTP outcome, forged/malformed input, changed scope/work,
invalid metadata/content and safe exceptions. The integration tests exercise the
real coordinator/provider/storage wrappers with fixture Auth/SQL transport and
mocked Gemini, including competing callers and one settlement. They do not replace
the existing native PostgreSQL concurrency checks.

The actual HTTP tests use the local signed-JWT fixture for absent/cross-origin
sessions, missing profiles, repeated ready/pending work, counting failure and 405.
The auth Playwright server explicitly blanks external provider/private storage
credentials, so the fixture suite cannot make live generation calls. The local
fixture supports the existing request-checked Form loader; no production backend
contract is added for testing.
