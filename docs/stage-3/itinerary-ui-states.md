# Stage 3.6.2: itinerary UI states (#80)

Open `/itinerary/preview/states` to choose controlled sample page states. The
original approved `/itinerary/preview` remains available. Both routes are sample
previews, excluded from indexing, and separate from any future saved-data route.

## Component handoff

[`ItineraryPage`](../../src/components/itinerary/ItineraryPage.tsx) accepts a
`state: ItineraryPageState`, a display `title` and a `destination` label. It renders
the existing [`ItineraryView`](../../src/components/itinerary/ItineraryView.tsx),
with the approved day layout, navigation and nonfunctional future chat panel.
It can also accept `preview` and `previewControls` for sample presentations.

| State `kind`  | Other inputs                                                                          | Presentation                                                                                  |
| ------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `empty`       | None                                                                                  | No itinerary yet; a create action.                                                            |
| `loading`     | `itinerary: Itinerary \| null`                                                        | Loading or refreshing message; decorative placeholders only when there is no current content. |
| `generating`  | `itinerary: Itinerary \| null`                                                        | Initial generation or update in progress; no fabricated percentage or completion timer.       |
| `completed`   | `itinerary: Itinerary`                                                                | Completed content and a ready message; no claim that the sample was saved.                    |
| `unavailable` | `itinerary: Itinerary \| null`                                                        | Requested content unavailable; retrieval retry.                                               |
| `error`       | `operation: "retrieval" \| "generation"`, `retryable`, `itinerary: Itinerary \| null` | Operation-specific error and retry; no retry control when `retryable` is false.               |
| `quota`       | `resetAt: string \| null`, `itinerary: Itinerary \| null`                             | Allowance refusal; explicit UTC reset time when supplied, honest unknown-time text otherwise. |

`Itinerary` and quota `resetAt` reuse the existing
[Stage 3.1 types](../../src/modules/itinerary/contract.ts). Inputs must already be
validated. An empty page uses `kind: "empty"`; it does not invent an invalid
`{ days: [] }` itinerary. Page states describe presentation and are not a second
backend response contract.

The caller supplies the last displayed itinerary in any pending or failure state
that should preserve it. That content remains readable and navigable, without a
blocking overlay, disabled day links or `aria-busy` on the existing plan. The
component does not cache, clear or replace content, or decide state transitions.

`ItineraryView` now accepts nullable content plus optional `children`,
`previewControls` and `previewMessage` slots. Its original complete-data defaults
are unchanged. Use `ItineraryPage` for the empty and pending page presentations.

## Callbacks

Supply callbacks from a client controller. They receive no fabricated IDs or
request payloads and perform no work inside the presentation component.

| Callback            | Control                 | Intended future operation                                        |
| ------------------- | ----------------------- | ---------------------------------------------------------------- |
| `onGenerate`        | Create itinerary        | Request initial generation from a confirmed selection.           |
| `onRetryRetrieval`  | Retry loading itinerary | Retrieve the requested content again.                            |
| `onRetryGeneration` | Retry generation        | Retry the same generation action through the future coordinator. |

Omitted callbacks leave their controls disabled with an explanation that the
action is not connected. Progress, quota refusal and nonretryable errors offer no
generation/retry action. The explicit Back to Discover link remains available.
The UI does not expose a regenerate-from-scratch action for completed itineraries.

The [sample controller](../../src/app/itinerary/preview/states/ItineraryStatesPreview.tsx)
only records callback selections in a polite status message. It leaves the
selected sample and its content unchanged. Users choose another sample explicitly;
there are no timers, network requests, background polling or storage writes.

## Review fixtures

All [sample states](../../src/app/itinerary/preview/states/samples.ts) live under the
preview route. The original [example](itinerary-example.json) and the extended
14-day stress fixture are parsed with `itinerarySchema`. No fixture becomes a
fallback for missing or unavailable saved data.

The picker contains completed, empty, initial loading, refreshing with content,
initial generation, updating with content, unavailable with/without content,
retrieval errors with/without content, generation errors with/without content,
quota refusal with a reset time/current content, quota refusal without a reset
time/content, a nonretryable error and long content. The extended sample covers
multiple activities, other food stops, multiple stays/remarks, a long heading,
unbroken text and a horizontally scrolling mobile day list.

## Accessibility and verification

Progress and completion use polite status semantics. Errors, unavailable content
and quota refusal use alerts. Messages are atomic; controls stay outside those
announcements. Only the initial decorative placeholders are marked busy. No
animation is required, including when reduced motion is requested.

UTC formatting preserves calendar dates. Date-range spacing is normalized across
Node and browser locale implementations so the client preview hydrates cleanly;
the browser suite also fails on console errors and uncaught page errors.

The labelled native state picker keeps focus when the sample changes. Demo
actions keep focus and announce the callback selection, including repeated
activations. The existing skip link and day anchors remain available; empty pages
provide an overview anchor to their focusable state panel. Native focus outlines,
44px action targets and responsive wrapping follow the existing theme.

`tests/e2e/itinerary-states.spec.ts` covers the state catalogue, callback meanings,
content preservation, accessible announcements, keyboard/focus behaviour,
provider/API request absence, long content and 320–1440px layouts. Run it together
with `tests/e2e/itinerary-preview.spec.ts` to cover the original approved page,
using the blank service environment used by `verify:deployment`.

Verified on the #80 working diff based on `b8692ed`:

- All 696 unit tests passed. Final types, lint, formatting, documentation links,
  diff checks and the production build passed.
- Both focused itinerary browser suites passed 20 tests across desktop, tablet
  and mobile. Four duplicate width-sweep cases are intentionally skipped; the
  desktop cases explicitly exercise their complete width lists.
- All 16 examples, retained content, keyboard activation/focus, sticky-header
  clearance, announcement semantics, long content and callback feedback passed.
  No provider/API requests, console errors or uncaught errors were observed.

This is targeted UI verification. Full stage/merge regression and saved owned-data
integration remain separate, as required by the repository testing policy.

## Remaining integration

This completes presentation work only. Full Stage 3.6 still needs Stage 3.5
integration: retrieve saved owned data, map real outcomes to page state, retain
the last accepted itinerary, connect retrieval/generation callbacks, preserve
action/version identity on retries, and verify display and refresh after actual
successful persistence. Authentication, ownership, quota enforcement, polling,
AI, persistence and chatbot conversations are outside this change.
