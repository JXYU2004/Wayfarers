# Stage 3.6.3: file controls, navigation and chat layout (#84)

This implements the UI portion of [#84](https://github.com/JXYU2004/Wayfarers/issues/84)
and the approved shared page arrows and collapsible itinerary chat layout on
`stage-3.6-UI-only`, based on `0ea3ea1`. The approved cream/forest/sage theme,
typography and itinerary content are retained.

## Routes and page arrows

`/itinerary/preview/files` demonstrates all file states with explicit selectors,
including controls inside the modal dialog. There are no timers or real file
operations. Selected files supply their name only; no contents are read.
`/itinerary/preview` and `/itinerary/preview/states` retain the #79/#80 samples.
Unwired file actions there are disabled with an explanation.

`/itinerary` is an unavailable landing page, not a saved-itinerary reader. It
retrieves nothing and never substitutes sample content for the user's data.
`JourneyNavigation` uses fixed destinations in this order:
`/?edit=preferences` → `/recommendations` → `/itinerary`. The first back arrow
and last forward arrow are disabled. Links have destination labels, 44px targets,
focus outlines and disabled prefetching. The preferences URL bypasses the existing
entry redirect. The links do not submit preferences or explicitly request
generation; existing draft recovery remains in place. Opening recommendations
still runs that page's existing owner/request checks and automatic-generation
policy. The arrows add no new generation behaviour. Recommendations also keep
their arrows while loading or unavailable.

## Controlled file component

`ItineraryFileControls` accepts display states and callbacks. This is not a new
file-format contract: no version number, size limit or conversation-restoration
policy is invented. Supplied preview data uses the existing `Itinerary` type.

| Input                          | Values and behaviour                                                                                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exportState`                  | `available`, `unavailable` with reason, `exporting`, `error`. Progress/unavailable controls are disabled; failure offers retry.                            |
| `importState`                  | `closed`, `choose`, `checking`, `invalid`, `unsupported`, `oversized`, `preview`, `saving`, `save-error`, `success`. Filename is supplied after selection. |
| Preview/saving/save-error data | `filename`, `itinerary`, `title`, `destination`. Every itinerary field is shown through the shared `ItineraryDays` renderer.                               |
| `demonstration`                | Labels progress/success as samples, without claiming a real download or saved replacement.                                                                 |
| `previewControls`              | Optional explicit state-selection controls inside the dialog, used only by previews.                                                                       |

| Callback                     | Meaning                                                                                                          |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `onOpenImport`               | Request the chooser/review UI.                                                                                   |
| `onSelectFile(file)`         | Forward the `File` without reading it. Reset the native input so the same file can be chosen again.              |
| `onExport` / `onRetryExport` | Request export or retry; this component serialises/downloads nothing.                                            |
| `onConfirmReplace`           | Explicitly accept the displayed replacement preview.                                                             |
| `onRetryReplacement`         | Retry a supplied recoverable replacement failure.                                                                |
| `onCancelImport`             | Close/cancel the review. Closing after submission does not promise to cancel an already-submitted backend write. |

Omitted callbacks disable the corresponding controls. The parent owns all results
and transitions. The component never caches, clears or replaces the displayed
plan. Cancellation, file errors and save failures preserve it. Sample success
also preserves it and explicitly says nothing was saved.

The `.json,application/json` input filter is visibly described as a selection
hint, not validation. Replacement requires a preview and a separate **Replace
current itinerary** action explaining that only one saved itinerary is kept.
Saving disables duplicate confirmation. No live operation is connected by default.

## Chat and responsive layout

The bottom-right button toggles a nonmodal itinerary panel using `aria-expanded`
and `aria-controls`. Opening focuses its heading; narrower screens scroll it into
view. The close button, toggle and Escape inside chat collapse it and restore
focus to the launcher. The plan remains accessible; chat does not trap focus.

On desktop, chat occupies a separate 310px column. `ItineraryDays` uses container
queries to reflow into grouped cards, also supporting the import dialog. Closing
chat restores the full-width plan. Tablet/phone layouts stack chat above the plan.
A reserved narrow-screen bottom dock keeps the toggle outside the scrollable
itinerary viewport. The composer remains a visual placeholder, without a textbox,
send action, simulated conversation or provider connection.

## Accessibility and verification

The native import dialog provides modal focus containment and Escape handling.
Closing restores the Import JSON trigger. Errors use alerts; progress and success
use polite status announcements. Long filenames/content wrap; the dialog scrolls
to keep its actions reachable. UTC calendar labels are preserved.

`itinerary-files.spec.ts` covers callback meanings/state transitions, same-file
reselection, explicit confirmation, retries, current-content preservation, dialog
focus and long content. File-reading APIs are guarded and requests/downloads
observed, so accidentally processing a file or invoking a provider fails the test.
`journey-navigation.spec.ts` checks fixed destinations, boundaries, draft recovery,
loading navigation and responsive targets. Original itinerary regression tests
are updated for the approved chat interaction. Layout checks span 320–1920px.

Verified on the #84 working diff based on `0ea3ea1`:

- All **880 unit tests in 40 files**, typecheck and lint passed through
  `npm run verify:deployment -- unit types lint`. Types/lint also passed after
  the final responsive focus assertion was added.
- All **201 selected browser cases** are accounted for: **185 passed**, with
  **16 intentional duplicate viewport skips**, across desktop, tablet and mobile.
  The explicit width sweeps run on desktop and include phone/tablet sizes.
  Completed results were retained when the remaining 81 cases were scheduled
  with two workers; no already-completed case was repeated in that continuation.
- After the final CSS scroll offset, the chat focus/layout case passed again at
  all six widths, including an assertion that the heading stays below the sticky
  mobile header. Other successful results were reused where unaffected.
- The production build passed. A further 21 production-preview geometry checks
  verified that page arrows do not overlap branding on all three pages at seven
  widths. File/chat preview capture produced no console errors or business requests.
- Formatting and diff checks passed. Logs and source/test/config fingerprints are
  saved under ignored `test-results/84-*` artifacts.

An existing server occupied port 3000. Browser/build verification used isolated
copies of the exact 120 application source files, without copying credentials;
all source bytes were checked against the working tree. The copies use the
existing dependencies through a junction, with only a local compiler-root override
to resolve it. Repository build/test configuration is unchanged. Browser checks
ran on port 3100; the local review preview runs on port 3101 with services disabled.

Database, native database concurrency, authenticated-protocol browser and local
Supabase integration suites were not repeated: this work changes UI/navigation,
not authentication, ownership, SQL, API contracts, locking or dependencies. This
is UI regression verification, not a full stage/merge regression pass. No live
Gemini request, push or deployment was performed.

## Remaining integration

Functional import/export still needs the agreed JSON contract, validated file
processing/serialization, downloads, ownership checks and atomic replacement of
the single saved itinerary. Saved-data retrieval and real chat remain separate
work. The file/chat controls do not coordinate quota, write to a database or invoke
Gemini; the existing recommendation-page workflow remains unchanged.
