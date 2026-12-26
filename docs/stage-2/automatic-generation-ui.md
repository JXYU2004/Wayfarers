# Automatic recommendation workflow (Issue #55)

The active `/recommendations` page now connects #53's protected generation API to #54's newest-saved-result display. A confirmed save already navigates here through #51. Opening the page checks current-request metadata around profile/content retrieval, with separate handling for each read's failure; browser drafts and cached dirty state never decide whether to generate.

## Decisions and actions

| Authoritative current status                     | Active-page behaviour                                                                                           |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Ready                                            | Display saved results without another generation POST or reservation.                                           |
| Generation required, with verified saved profile | Automatically call input-free `POST /api/recommendations/generate` once for this active request.                |
| In progress                                      | Observe that request/work through metadata GETs; never poll or repeat generation POSTs.                         |
| Cancelled                                        | Reuse the failure/retry screen; only explicit Retry can restart this request.                                   |
| Missing profile                                  | Offer Trip preferences; keep eligible retained results readable.                                                |
| Read/Auth/storage failure                        | Explain the failure and offer read/session recovery; failure is not proof of absence or permission to generate. |

`generation-workflow.ts` orchestrates the existing APIs and `RecommendationRequestSession`. It shares an in-flight POST across effect restarts for an owner/request, and remembers automatic attempts for the provider's lifetime across route navigation. This avoids an automatic failure/retry loop in that workflow. Correct admission, duplicate claims, quota, provider execution, persistence and settlement remain entirely in the existing backend.

Pending observation waits two seconds between completed metadata reads, with at most 15 observations and a 60-second overall deadline. Reads never overlap. A terminal outcome, read failure, changed work, invalidated existing session ticket or unmount stops observation. At the limit, the page truthfully says work is still pending and offers **Check recommendation status**. There is no background polling or timer-based generation retry.

## Saved content and completion

Previously loaded newest-created cards stay visible during generation, pending work, failure and insufficient allowance, with a notice that they precede the latest saved changes. A first generation without retained results shows its loading state without sample cards. Valid completed-empty responses stay completed.

If tab A discovers saved Form B, its preferences update from B's Form. A's earlier recommendation cards may remain visible while B is generated or after B fails; the notice explains that those cards do not include the latest changes. This does not restore A's Form or undo B's successful save. Once B's result is ready, the page reselects the newest-created retained collection through the existing content API.

Every outcome uses #52's existing owner/request guards. Fresh metadata confirms the current request after a POST or observation; only a verified current completion clears dirty. Old cards, a POST payload or matching historical inputs cannot do so. A → B → A follows the backend's three request identities. Cross-tab notifications reuse existing owner and observation checks. Once a save, identity change or notification invalidates an outstanding read, its older response cannot overwrite the current state.

After completion, refresh the existing newest-result content endpoint, then check current owner/request metadata before accepting its display. The returned generation payload is never assumed to be the newest-created retained set. Initial ready reads and unchanged profile/status retries avoid redundant content loads; discovering a new completion refreshes content once. A failed refresh keeps available older cards with an explicit content-read retry.

## Failure, quota and retry

- Generation/counting failure preserves the saved profile, submitted-draft cleanup, saved-name confirmation and retained results. **Retry generating recommendations** re-reads the profile/current metadata before using the same protected endpoint; it never saves the profile again.
- Ambiguous transport, timeout, malformed response and temporary API failures are reclassified through metadata. Ready recovers saved content; in-progress follows existing work. Otherwise the page offers a status check before another explicit generation attempt. A response failure does not prove server work failed.
- Read/profile/status retries cannot initiate generation. A newly observed in-progress status may be followed; a newly observed generation-required status offers a separate explicit generation retry.
- Insufficient allowance displays the endpoint's real reset timestamp in local readable form. A null reset timestamp is explicitly unavailable. No date is guessed, allowance reduced, admission bypassed or generation automatically retried at reset.
- Lost authentication hides previous-owner content and retains existing Trip preferences/session recovery. It never creates a replacement identity automatically.

`client-api.ts` keeps each read/status request at 20 seconds. Generation uses #53's exported 195-second client timeout, allowing margin over the route's declared 180-second host budget. Leaving the page stops observation and outcome application; it cannot undo admitted server work. An already issued POST remains a shared promise until response/timeout so effect restarts cannot send a duplicate while it is outstanding.

## Returning to the page (Issue #56)

Visible-tab, window-focus and restored `pageshow` returns call the shared `RecommendationRequestSession.reconcile()` operation. Route/effect reactivation also rechecks existing server data. Return events are combined over 150 ms; an event during a read invalidates its observation and queues one follow-up after that read finishes. The in-memory `refreshReason` distinguishes return checks from confirmed saves and identity changes; the persisted request cache and HTTP contracts are unchanged.

Return checks reuse the profile, current-request metadata and newest-content APIs. Same-owner cards and preferences remain visible during checking and temporary failures; lost or changed identities retain explicit recovery. A return can start generation for a newly verified saved request, but cannot automatically retry a failed/quota-blocked request already known to this workflow or restart a paused observer. The existing workflow now lives with the session provider, retaining shared POSTs, attempt history and the original per-work observation budget across navigation. Explicit status checks and generation retries keep their existing meanings. Save blocking and cancellation are described below.

"Newly verified" means new to this tab's workflow. If another tab already failed B, this tab can still discover B as generation-required and attempt it. That is the existing behavior: attempt history is local to the workflow, and the backend does not expose a separate failed-request classification. Multiple tabs may send generation POSTs, but the existing database admission check reuses work already in progress instead of starting overlapping Gemini attempts for that request. A failed attempt can be retried; there is no permanent cross-tab retry prohibition.

## Notifications between tabs (Issue #57)

`cross-tab.ts` defines the browser-only notification contract and send/listen helpers. The session sends `saved` after a confirmed profile save and `completed` once per result accepted by the workflow. The dedicated `wayfarers:recommendation-change:v1` key carries version, sender UUID, sender-local sequence, event kind and owner UUID. After the backend confirms cancellation, the session sends a `cancelled` notification with additional `requestId` and `workId` fields so other tabs can recheck the backend and stop following that attempt without interrupting a newer retry. Ordinary request-cache reads/writes and received hints never publish notifications. The initiating tab still updates directly; native storage events notify other documents sharing the same origin and browser storage.

The provider subscribes once and removes its listener on cleanup. Matching-owner and unknown-owner hints call #56's `session.reconcile()`; a hint never establishes identity, supplies content or clears dirty. Self, duplicate, out-of-order, malformed and foreign-owner messages are ignored. Sequence numbers order one sender's notifications only, not server requests. Request-cache removal, notification-key removal and storage clearing also request reconciliation; draft keys are ignored. Auth SDK identity hints remain separate.

The existing 150 ms grouping, stale-observation guards, shared POSTs, attempt history and pending-check limits apply to these rechecks. Storage failures cannot undo a save/completion; #56's return checks remain the fallback when notifications are missed or unavailable. Survey drafts and explicit preferences editing are untouched. Notifications do not cross browser profiles, different browsers or devices; this adds no server subscription or polling. Retrieval consistency checks below also apply when a recheck was triggered by a notification.

## Retrieval consistency (2.6.3.1)

The existing loader reads current-request status before fetching the requested Form/content, then checks status again before applying those responses. Profile/status-only retries still avoid content/LRU reads. A changed request or an initially failed status lookup discards the batch and permits one automatic re-read; another inconsistency offers explicit read recovery. The allowance belongs to that effect execution and is shared by loading and completion recovery; re-reading does not reset it. The newly verified request status is retained even if that re-read fails. These checks reuse existing endpoints and do not depend on receiving a tab notification.

Completion refreshes capture their request/result before fetching newest content. If fresh status shows that completion was superseded, they use the same single re-read allowance and existing return-recheck behavior: fetch all data, keep current content visible and follow the newer saved request. That request can start generation under the existing workflow's shared-work and retry guards. There is no separate `refresh` read mode or new SQL/HTTP contract for this recovery. The displayed newest collection may still differ from the current request's result. No save blocking, cancellation or new generation policy is introduced by this change.

Owner/session checks run before fetching and again after asynchronous reads: a newer refresh or identity change can invalidate an operation while it waits. The initial check avoids unnecessary requests; the later checks prevent outdated responses from updating the page. The final backend status read additionally detects a saved-request change even when no local notification arrived.

Controlled browser cases cover saves during retrieval without notifications, exhaustion of the re-read allowance, superseded completion refreshes (including a newer request needing generation) and old refresh responses arriving after a newer accepted read.

## Save blocking and cancellation database support (2.6.3.2)

[`20261218000000_recommendation_save_blocking.sql`](../../supabase/migrations/20261218000000_recommendation_save_blocking.sql) updates the existing `request_for_saved_answers()` helper. Issue #59 first recovers expired attempts for that owner. While any unexpired request for the owner is `in-progress`, it rejects full saves, component updates and unchanged saves before the unchanged-answer check. Saving and generation use the existing per-user Form lock, so their checks cannot race. A refused save rolls back the entire replacement/update, including relational rows and the current request pointer.

`saveTripProfile()` already preserves the database error as its cause. `submitTravelProfile()` maps the dedicated `WF001` refusal to the existing `SubmissionResult` union's new `generation-in-progress` variant. `POST /api/trips` returns uncached HTTP 409 with `code: "GENERATION_IN_PROGRESS"` and a readable message. The existing Form error handling keeps the draft, saved Form and page in place; no successful-save notification or navigation follows. Blocking starts after generation admission marks work `in-progress`, not during input-token counting. Completion, recorded failure or cancellation clears the block.

The same migration adds service-role-only `cancel_recommendation_generation(p_user_id, p_request_id, p_work_id)`. The authenticated server wrapper supplies the verified owner. Under the same Form lock, SQL marks only the matching in-progress attempt `cancelled` and returns true; missing, foreign, completed, repeated or outdated attempts return false. It retains the full token reservation and existing completed results. The existing finalization guard rejects a late result before saving or refunding it. Cancellation does not guarantee that Gemini itself stops.

The latest migration also exposes `cancelled` with its request/work IDs through resolution and blocks automatic admission for that state. Explicit Retry supplies those IDs; SQL checks them against the owner's current request under the Form lock before reserving tokens and assigning new work. Counting or quota refusal leaves cancellation intact. Concurrent retries reuse the admitted winner. Older migrations remain unchanged; no new table or migration file is added.

Database tests cover blocked full/component/unchanged saves, complete rollback, other-owner saves, cancellation without refunds, stale work IDs, late finalization and sequential A → B → A generation. Disposable PostgreSQL connections verify admission-versus-save and cancellation-versus-save/finalization ordering. Server/route tests verify the dedicated refusal, and controlled browser coverage verifies draft retention and saving after the block clears.

## Cancellation workflow and UI (2.6.3.3)

The status card offers an underlined **Cancel generation** action beside **See trip preferences**. Cancellation remains available for known pending work after automatic checks pause or fail. For an initial outstanding generation POST, clicking Cancel first reads current status to obtain its work ID; if work has not been admitted yet, cancellation is not reported as successful. The confirmation dialog explains that the full token reservation will not be refunded. **Keep generating** or Escape dismisses it without a request; confirming sends the exact request/work IDs to the [protected cancellation API](generation-http-api.md#cancellation-2633). Repeated clicks are disabled while awaiting its response.

Only confirmed cancellation changes local state and sends a `cancelled` cross-tab hint with owner/request/work IDs. Other tabs verify backend status through the existing reconciliation path before retiring work; hints do not authorize cancellation or establish server state. The initiating tab shows the existing generation-failure message and original Trip preferences/retry controls, keeping older recommendation cards and the saved Form. Generation retry remains explicit and may consume a new reservation. Unconfirmed, failed or ambiguous cancellation retains status recovery; completed or newer work is not reported as cancelled.

Cancellation is stored in the backend, so refreshes, missing browser storage, newly opened tabs and separate browsers respect it on their next read. Return checks and notifications cannot automatically restart it. Unchanged saves preserve the cancelled request; changed saved answers create a new request. Generation-version changes and expiry recovery do not clear cancellation. Genuine failures keep #55's existing behavior: a fresh workflow may automatically generate when the backend returns `generation-required`.

**Late Gemini result after cancellation:** Gemini may continue processing. The work is already `cancelled`, so existing SQL finalization returns `already-finalized`: no recommendation is saved, no retained result is evicted and no tokens are refunded. Browser attempt checks discard delayed replies. A detached POST's cleanup removes only its own promise, so it cannot delete a newer retry's shared POST. A newer work ID remains independently cancellable.

If the cancellation response is lost, the next status check can confirm `cancelled` and retire the old waiting POST without starting generation or publishing another notification. A retry still counting input tokens may coexist briefly with that previous cancelled status; reconciliation preserves the shared explicit retry POST until admission or refusal is known.

Focused database/backend/workflow tests cover ownership, exact retry targets, quota refusal, unchanged/changed saves, expiry recovery and delayed replies. Controlled browser coverage checks confirmation before updates, cross-tab recovery, preserved older results, explicit retry while the cancelled POST is outstanding, reloads and a separate browser context without shared storage or notifications. These fixtures make no paid Gemini calls.

## Scope, deployment and verification

Stages 2.6.3.2–2.6.3.3 supply save blocking, cancellation database support and the protected cancellation workflow/UI above. Final integrated verification remains separate work. Deployment still requires the existing migration chain, private generation configuration, compatible function/proxy duration and the attempt-expiry policy described in [generation HTTP API](generation-http-api.md). Hosted checks are tracked in #62.

Workflow unit tests cover decisions, duplicate-effect execution, bounded observations, failures, nullable quota, transport reclassification and existing session invalidation. Controlled auth/browser tests cover first save through real content, old-result visibility, pending-to-ready, 202 following, pending limits, quota, explicit retries without saves, invalid/ambiguous replies, empty completion, session loss and unmount. Existing handoff/recovery tests retain A → B → A and draft/storage/owner safeguards. Responsive tests cover quota guidance alongside all existing category/rail/keyboard interactions. Generation responses are controlled locally; provider/coordinator integration remains mocked in the existing backend suite. No paid Gemini calls or production database writes are required.
