# Saved-change recommendation requests (#45)

Stage 2.5.2 now tracks saved profile changes and resolves their completed or
pending recommendation work. Apply the forward migration
[`20261209030000_recommendation_requests.sql`](../../supabase/migrations/20261209030000_recommendation_requests.sql)
after the existing storage/read migrations. It is not applied to hosted databases
by running the app or tests.

## Save behavior and storage

`Form.recommendation_request_id` is metadata separate from `Form.json`. One small
`recommendation_request` table stores `id`, `user_id`, `status`, optional `work_id`
and `result_id`, `prompt_version`, `response_version` and `created_at`. There is no
additional survey JSON copy or baseline table. Auth deletion removes requests;
Form replacement and completed-payload eviction preserve them.

The full-save factory compares normalized canonical saved answers with the previous
Form JSON under the existing Form owner lock. The forward integration fix
[`20261214000000_saved_form_request_identity.sql`](../../supabase/migrations/20261214000000_saved_form_request_identity.sql)
performs this comparison after the factory resolves any trip-name collision. A first
new profile or actual changed answers creates a request. Unchanged saves carry
the existing pointer into the replacement Form. A before-JSON-update trigger
applies the same rule to selective updates. Any later validation or relational
failure rolls back Form changes and request creation together. Tracking requires
READ COMMITTED isolation.

Comparison projects the existing 24 survey keys, uses JSONB equality to ignore
object-key order, and trims the text/destination fields trimmed by Stage 1.
Array order remains meaningful. Save timestamps, replaceable Form IDs and caller
metadata never establish request identity. The public profile save response,
validation, rate limits and draft-recovery contract are unchanged.

Economic A → premium B → economic again creates three request IDs; the third
needs C. Matching historical answer values cannot fulfill a distinct saved change.
This also handles a stale economic tab saving after another tab saved premium.

Production starts this feature from Stage 1, so no historical recommendation
association backfill is included. An existing Form without a pointer receives one
once under the Form owner lock when resolution first needs it. This metadata-only
update preserves survey JSON and saved-answer timestamps. Resolution creates no
Auth identity or quota row and starts no model call.

## Resolution contract

`POST /api/recommendations/resolve` takes no input fields. It derives the owner
from verified session claims and passes server-owned generation versions to SQL.
Submitted owner IDs, answers, statuses and result IDs have no effect. Origin
checks and safe errors match the newest-result read APIs; every response has
`Cache-Control: no-store`.

| HTTP 200 body                                  | Meaning                                                                    |
| ---------------------------------------------- | -------------------------------------------------------------------------- |
| `{ kind: "missing-profile" }`                  | Verified owner has no Form; no request is created.                         |
| `{ kind: "generation-required", requestId }`   | New, failed, incompatible or missing/evicted-result work needs generation. |
| `{ kind: "in-progress", requestId, workId }`   | Compatible work is already associated with this request.                   |
| `{ kind: "cancelled", requestId, workId }`     | User cancellation persists until explicit Retry or a changed profile save. |
| `{ kind: "ready", requestId, recommendation }` | This request has a compatible retained result, loaded for display.         |

The ready recommendation uses #44's `{ id, createdAt, tripName, response }`
contract, including the validated eight-category response. Its display load
updates only that result's LRU timestamp. The RPC locks the Form owner before
the recommendation owner and checks the payload still exists. Failures are not
reported as missing profiles or generation-required: missing sessions return
401, configuration/temporary Auth failures return 503, and failed/invalid storage
responses return 502.

The public server-only functions in [`resolve.ts`](../../src/modules/recommendations/resolve.ts)
are `resolveRecommendation()` for display resolution and
`findCurrentRecommendationRequest()` for status without a display touch. Both may
assign the initial request pointer. The browser-safe schemas and current
generation versions are in [`resolution-contract.ts`](../../src/modules/recommendations/resolution-contract.ts).
Prompt and response versions are currently 1; bump them when a change invalidates
existing work. Compatibility changes do not rewrite request IDs or completed
recommendation snapshots.

#44 remains the independent newest-created display lookup. Showing an older set
does not complete the current request. Stage 2.6.1 adds browser navigation and
dirty flags; only the current request's completion may clear its dirty flag.

## Browser owner/request verification (Issue #52)

`GET /api/recommendations/resolve` returns `{ ownerId, resolution }`, using the
same status variants as POST but omitting `recommendation.response` for ready
results. It reuses `findCurrentRecommendationState()` and the existing resolver
RPC with `p_load_content: false`. It verifies session claims, rejects foreign-owner
RPC envelopes, applies the same origin/error rules, and returns `Cache-Control:
no-store`. It accepts no owner/request overrides. Like the existing status helper,
it may assign an initial request pointer, but does not touch LRU, reserve tokens,
create an Auth identity or start generation. POST's response contract is unchanged.

The browser validates a POST result, then obtains this fresh owner/current-request
proof before committing recommendation state. A newer current request keeps its
own server classification; an older completed POST result cannot clear it. Owner
changes or lost sessions invalidate outstanding observations and remove the previous
owner's active state. Auth SDK events are invalidation hints, never proof of ownership.

`RecommendationRequestSession` owns the active state in memory across route changes.
Local storage retains the existing six status/identity fields as a best-effort cache;
cached completion is never accepted without server verification. Memory is updated
before persistence, so blocked writes cannot turn a confirmed profile save into a
save failure or lose the current visit's state. Malformed/missing records cause server
resolution, not generation. Lookup failures remain unresolved and expose retry.
Internal observation/save epochs discard stale responses; they are not server request
IDs and do not compare or duplicate survey JSON.

The future generation integration can capture a current request scope and apply
in-progress, generation-failed or allowance-exhausted outcomes without clearing dirty
state. Completion additionally requires matching current owner/request/result proof.
This state contract has unit coverage; no generation HTTP adapter or detailed quota
UI is exposed here. Full storage-event synchronisation and eviction recovery remain
Stage 2.6.3.

## Legacy #46 generation preparation

#46 implemented a separate server-only handoff for generation-required work while
preserving the existing HTTP response schemas above. It carries `kind`, the current
`requestId`, its complete validated `profile`, and required `context`: null or an
object with `generationId`, the immutable versioned `snapshot`, and the validated
historical `response`. This is an in-memory preparation object, not another
persisted survey copy or a browser payload. Ready/in-progress paths keep their
existing behavior and do not need context selection.

This historical handoff is retained as legacy code under the
[fresh-generation decision](fresh-generation-decision.md). The fresh coordinator
will skip `prepareHistoricalContext()` and `loadHistoricalContext()`, but reuse
`loadTravelProfileForPreparation(requestId)` independently to load the matching
current Form. #44/#45 reads and resolution remain active building blocks.

The profile and request ID must be obtained or verified together. A save during
preparation requires re-resolution or an explicit retryable failure; it must not
mix a newer profile with an older request ID. Stage 2.5.3 rechecks the current
pointer and generation versions at atomic admission, even after a valid handoff.
See the [legacy handoff contract](stage-2-recommendations.md#46-preparation-and-handoff-contract)
for fields, owner/eviction behavior and tests. This preparation was implemented
separately from #45; the consistency checks still apply to fresh generation.

## Trusted lifecycle interface

Authenticated owners may SELECT their request rows; ordinary roles cannot insert,
update or delete requests or directly change the Form pointer. Only the trusted
`service_role` has UPDATE permission on the five lifecycle columns: `status`,
`work_id`, `result_id`, `prompt_version` and `response_version`.

The transition guard permits:

- Generation-required/failed → in-progress with a new work UUID, for the current
  Form request only. A completed request can restart after payload eviction or
  an incompatible version change. An existing in-progress attempt cannot be replaced.
- In-progress → completed, failed or cancelled for the same work UUID and versions. A result
  must belong to the request's owner, have been created at or after the request began,
  and cannot also be linked to another request. Work UUIDs are unique too.
- Identical repeated updates, and result unlinking on eviction. Identity, owner
  and creation time stay immutable. Late completion of an older request belongs
  to that request and never changes the current Form pointer.

Stage 2.6.3 extends the latest save-blocking migration with durable cancellation.
Resolution returns `cancelled` before checking generation versions. Admission
requires an explicit retry targeting that cancelled work ID, verifies the current
Form request and assigns new work only after quota permits it. Unchanged saves and
startup cleanup preserve cancellation. Genuine failed work still resolves as
`generation-required`; its existing retry policy is unchanged.

These grants record already admitted work; they do not claim generation or reserve
tokens. Stage 2.5.3 must recheck/claim work and reserve tokens atomically, using the
Form-owner then recommendation-owner lock order before persistence/settlement.
The request's current work pointer is not a token ledger; accounting/attempt
history and interrupted-work recovery remain Stage 2.5.3 responsibilities. This
issue makes no Gemini calls and performs no quota mutations. #46's historical
prompt-context selection/handoff remains implemented as legacy code.

## Verification

```sh
npm test -- tests/unit/recommendation-resolution.test.ts tests/unit/recommendation-read.test.ts
npm test -- tests/unit/recommendation-request-state.test.ts tests/unit/recommendation-request-session.test.ts
npm run test:auth -- tests/auth-e2e/handoff.spec.ts tests/auth-e2e/request-recovery.spec.ts
node --test --experimental-test-isolation=none tests/database/recommendation-request.test.mjs
node --test tests/database/recommendation-request-concurrency.test.mjs
```

The database checks are included in `npm run test:db`; the disposable native
PostgreSQL check is included in `npm run test:db:concurrency` (set `PG_BIN` when
needed). They exercise normalized/unchanged full and selective saves, rollback,
A → B → A, one-time initialization, pending/ready and late completion, owner
isolation, compatibility, eviction, and simultaneous initialization/stale-tab saves.
