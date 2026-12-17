# Automatic recommendation workflow (Issue #55)

The active `/recommendations` page now connects #53's protected generation API to #54's newest-saved-result display. A confirmed save already navigates here through #51. Opening the page reads the current profile, current request metadata and newest retained content independently; browser drafts and cached dirty state never decide whether to generate.

## Decisions and actions

| Authoritative current status                     | Active-page behaviour                                                                                           |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Ready                                            | Display saved results without another generation POST or reservation.                                           |
| Generation required, with verified saved profile | Automatically call input-free `POST /api/recommendations/generate` once for this active request.                |
| In progress                                      | Observe that request/work through metadata GETs; never poll or repeat generation POSTs.                         |
| Missing profile                                  | Offer Trip preferences; keep eligible retained results readable.                                                |
| Read/Auth/storage failure                        | Explain the failure and offer read/session recovery; failure is not proof of absence or permission to generate. |

`generation-workflow.ts` orchestrates the existing APIs and `RecommendationRequestSession`. It shares an in-flight POST across effect restarts for an owner/request, and remembers automatic attempts during the mounted visit. This avoids an automatic failure/retry loop. Correct admission, duplicate claims, quota, provider execution, persistence and settlement remain entirely in the existing backend.

Pending observation waits two seconds between completed metadata reads, with at most 15 observations and a 60-second overall deadline. Reads never overlap. A terminal outcome, read failure, changed work, invalidated existing session ticket or unmount stops observation. At the limit, the page truthfully says work is still pending and offers **Check recommendation status**. There is no background polling or timer-based generation retry.

## Saved content and completion

Previously loaded newest-created cards stay visible during generation, pending work, failure and insufficient allowance, with a notice that they precede the latest saved changes. A first generation without retained results shows its loading state without sample cards. Valid completed-empty responses stay completed.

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

Return checks reuse the profile, current-request metadata and newest-content APIs. Same-owner cards and preferences remain visible during checking and temporary failures; lost or changed identities retain explicit recovery. A return can start generation for a newly verified saved request, but cannot automatically retry the same failed/quota-blocked attempt or restart a paused observer. The existing workflow now lives with the session provider, retaining shared POSTs, attempt history and the original per-work observation budget across navigation. Explicit status checks and generation retries keep their existing meanings. Eviction recovery remains #58.

## Notifications between tabs (Issue #57)

`cross-tab.ts` defines the browser-only notification contract and send/listen helpers. The session sends `saved` after a confirmed profile save and `completed` once per result accepted by the workflow. The dedicated `wayfarers:recommendation-change:v1` key carries only version, sender UUID, sender-local sequence, event kind and owner UUID. Ordinary request-cache reads/writes and received hints never publish notifications. The initiating tab still updates directly; native storage events notify other documents sharing the same origin and browser storage.

The provider subscribes once and removes its listener on cleanup. Matching-owner and unknown-owner hints call #56's `session.reconcile()`; a hint never establishes identity, supplies content or clears dirty. Self, duplicate, out-of-order, malformed and foreign-owner messages are ignored. Sequence numbers order one sender's notifications only, not server requests. Request-cache removal, notification-key removal and storage clearing also request reconciliation; draft keys are ignored. Auth SDK identity hints remain separate.

The existing 150 ms grouping, stale-observation guards, shared POSTs, attempt history and pending-check limits apply to these rechecks. Storage failures cannot undo a save/completion; #56's return checks remain the fallback when notifications are missed or unavailable. Survey drafts and explicit preferences editing are untouched. Notifications do not cross browser profiles, different browsers or devices; this adds no server subscription or polling. #58 can use the same reconciliation operation for eviction recovery.

## Scope, deployment and verification

No new endpoint, SQL/RPC/table, provider, prompt, quota/refund policy, history/bookmark UI or regeneration of completed requests is added. Stage 2.6.3 eviction recovery remains separate. Deployment still requires the existing migration chain, private generation configuration, compatible function/proxy duration and backend single-instance startup assumptions described in [generation HTTP API](generation-http-api.md).

Workflow unit tests cover decisions, duplicate-effect execution, bounded observations, failures, nullable quota, transport reclassification and existing session invalidation. Controlled auth/browser tests cover first save through real content, old-result visibility, pending-to-ready, 202 following, pending limits, quota, explicit retries without saves, invalid/ambiguous replies, empty completion, session loss and unmount. Existing handoff/recovery tests retain A → B → A and draft/storage/owner safeguards. Responsive tests cover quota guidance alongside all existing category/rail/keyboard interactions. Generation responses are controlled locally; provider/coordinator integration remains mocked in the existing backend suite. No paid Gemini calls or production database writes are required.
