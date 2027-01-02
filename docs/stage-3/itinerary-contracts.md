# Stage 3.1: itinerary contracts and decisions

The shared runtime schemas and inferred TypeScript types are in
[`src/modules/itinerary/contract.ts`](../../src/modules/itinerary/contract.ts).
They define the agreed data shapes. UI, database operations, provider calls and
generation/refinement coordination remain in their later roadmap stages.

## Contracts and direction

| Item | Schema                           | Contents                                                                                                                                                    | Direction          |
| ---- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| 1    | `itinerarySelectionSchema`       | One `recommendationId` and nonempty `selectedPlaces`, each containing `category` and zero-based `index`.                                                    | Frontend → backend |
| 2    | `itineraryActionRequestSchema`   | `initial`: recommendation ID, confirmed selection version and action ID. `reselection`: itinerary ID, `versionNumber`, new selection version and action ID. | Frontend → backend |
| 3    | `itineraryGenerationInputSchema` | The source set's versioned `recommendationForm` and verified selected places, each pairing its reference with the existing place JSON.                      | Backend → AI       |
| 4    | `itinerarySchema`                | Ordered days with date, activities, food, accommodations and additional remarks.                                                                            | AI → backend       |
| 5    | `itineraryChatRequestSchema`     | Itinerary ID, `versionNumber`, action ID and nonblank message.                                                                                              | Frontend → backend |
| 6    | `itineraryFollowUpInputSchema`   | Separate `chat` and `reselection` variants, with nullable saved context and an explicit conversation array.                                                 | Backend → AI       |
| 7    | `itineraryChatResponseSchema`    | Required `reply` and either a complete `itinerary` or `null` for discussion only.                                                                           | AI → backend       |
| 8    | `itineraryOutcomeSchema`         | Confirmed selection, completed/pending action, invalid input, stale version, exhausted allowance, unavailable content or retryable/nonretryable failure.    | Backend → frontend |

The source recommendation ID is supplied once in a selection. Category/index
references locate entries inside its category arrays; they are not separate place
primary keys. The backend must verify ownership and source membership before
loading or accepting the actual place details. Frontend requests do not accept an
owner ID or authoritative form/place JSON.

Stage 1's form validation and Stage 2's place/reference schemas are reused. There
is no copied form definition or change to the existing recommendation contracts.

## Generation, reselection and versions

- A selection must contain at least one place. An empty local UI selection can
  exist while editing; it cannot be submitted through the selection contract.
- Keep at most one saved itinerary per verified user. This policy was clarified
  on 2 January 2027 and supersedes the earlier one-itinerary-per-recommendation-set
  wording. Previous itineraries are replaced, not retained as a trip history.
- Reselecting places from the current itinerary's source recommendation set
  updates that same itinerary through a new saved version, retaining its
  conversation. There is no standalone regenerate-from-scratch action.
- Generating from a different recommendation set creates a fresh itinerary with
  its own identity, original input snapshot and conversation. Replace the prior
  itinerary only after the new result is validated and successfully saved.
  Generating recommendations or editing selections alone does not replace it.
  Failed replacement preserves the previous itinerary and conversation.
- Returning to a previously used source after its itinerary was replaced starts
  a new replacement; it does not restore an older saved itinerary.
- `versionNumber` and `selectionVersion` are positive integers. `versionNumber`
  identifies the itinerary version the user is working from; `selectionVersion`
  identifies the confirmed selection being applied.
- `actionId` is a UUID reused for delivery retries of one logical action. A
  different UUID does not grant permission to create a second initial itinerary.
- Initial generation uses the complete original form saved with the source set.
  Follow-up work uses the itinerary's saved context, preserving its original inputs
  rather than adopting the owner's latest Form.
- The schema validates these fields' structure. Deduplication, one-itinerary
  enforcement, matching persisted versions and atomic saving belong to 3.3–3.8.
  A discussion reply does not advance the version; a successfully saved revision does.

The existing AI input/output schemas remain suitable for the provider experiments.
The current browser `initial` action does not yet identify the itinerary being
replaced. Before storage/backend integration, extend the action contract with an
explicit expected-current identity/version (including the no-current case) and
define matching stale/unavailable outcomes. Admission and finalization must reject
outdated replacements or writes to a superseded itinerary. UUID validation or a
unique-owner constraint alone does not prevent a late result replacing newer work.
This documentation amendment does not implement that runtime contract or database
enforcement; the follow-through belongs to the 3.1 contract amendment and 3.4–3.5.

## JSON portability contract: planned amendment

Implement itinerary-page export/import in Stage 3.6.3, with a versioned JSON file
contract agreed before its storage/UI integration. Define whether the file carries
only the current plan or also original requirements and selected-place context
needed for later chat; do not silently promise restoration of conversation.
Keep the file envelope separate from the provider's `itinerarySchema`.

Imported file contents, owner IDs and source references do not establish access.
An accepted import belongs to the verified current user and replaces that user's
one saved itinerary through a validated, atomic operation. Invalid files or failed
saves preserve the current itinerary. Export/import itself makes no model call
and does not change the Stage 1 form or recommendation sets. The versioned file
schema and import browser action are not implemented by the current contracts.

## Itinerary format

The [hand-authored example](itinerary-example.json) is validated by the contract tests.
Each day has exactly the five agreed display columns:

| Column               | Shape and rationale                                                                                                                    |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `date`               | ISO date, with days distinct and in chronological order.                                                                               |
| `activities`         | `morning`, `afternoon` and `evening` arrays of descriptive text. This reconciles the roadmap's time blocks with a five-column display. |
| `food`               | `breakfast`, `lunch` and `dinner` each hold one descriptive string or `null`; `others` is an array.                                    |
| `accommodations`     | An array of descriptive text entries.                                                                                                  |
| `additional_remarks` | Practical points such as opening hours, tickets, parking and booking requirements.                                                     |

Each activity/food/accommodation entry combines its name and description in text;
it does not require separate name/description objects. Remarks hold practical
planning information. Empty collections use `[]`, and absent meals use `null`.
Original trip-date matching and feasibility require the saved inputs and are not
proved by parsing a standalone output. Chat revisions can change dates.

## Optional context and chat

Initial-generation and follow-up AI inputs are separate contracts because their
requirements differ. Common nested schemas are shared.

In a follow-up, `recommendationForm`, `selectedPlaces` and `itinerary` are explicit
`null` when not supplied. `conversation` is an ordered array of `{ role, text }`
messages, with role `user` or `assistant`; use `[]` when no previous messages are
supplied. Previous conversation excludes the separate new `message`.

A `chat` input requires a new message. A `reselection` input requires nonempty
updated places and uses `message: null`. Missing fields are rejected: nullable
values are explicit rather than silently defaulted. `selectedPlaces: null` means
no replacement supplied; `selectedPlaces: []` means no selected places and is invalid.

Nullable context is not proof that Gemini remembers earlier calls. Stage 3.2 must
choose and verify the conversation mechanism, which messages to supply and the
context/token budget; 3.8 retrieves stored context and applies that policy. Full
transcript storage does not imply resending the full transcript.

Chat messages are trimmed and must be nonblank. No fixed character cap is copied
from Stage 1's `styleNotes` or `additionalInstructions`. The decision was to set
token-based limits through 3.2's evaluation instead. Prompts are also 3.2 work.

## Browser responses and worked cases

The `kind` field distinguishes outcomes. Successful owned responses identify the
verified owner; action responses identify the action. Failure owner/action IDs
are `null` if not established. Error text must be safe for the browser.

`saved` returns the confirmed selection/version. `completed` requires at least a
reply or itinerary; initial generation may have `reply: null`, while discussion
has `itinerary: null`. Completed content must already be saved. `in-progress`
returns the action to follow and nullable itinerary/version metadata.
`invalid-input` has nullable field errors; `allowance-exhausted` has a timestamp or
`resetAt: null`; `failed` explicitly states whether retry is supported.

| Case                                | Result and effect required of later integration                                                                                           |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Initial generation                  | Validate item 3, generate item 4, save the first version and return `completed`.                                                          |
| Question without a change           | Return `{ reply, itinerary: null }`; save the reply without a new itinerary version.                                                      |
| Move an activity                    | Return a reply and complete revised itinerary, then save the next version of the same itinerary.                                          |
| Change dates                        | Accept valid new dates/day ordering; preserve the original saved form.                                                                    |
| Reselect places                     | Submit `reselection` with the current `versionNumber` and new selection version; retain the previous successful plan if the update fails. |
| Generate from another source set    | Validate and save a fresh itinerary, replacing the user's previous itinerary and its conversation only on success; retain no separate old trip. |
| Return to a superseded source set   | Generate a fresh replacement using that set's original form; do not restore its old itinerary. |
| Duplicate delivery                  | Reuse the same action's work/result. UUID validation alone does not enforce idempotence.                                                  |
| Outdated version                    | Return `stale-version`; do not overwrite a newer accepted plan.                                                                           |
| Selected places cannot feasibly fit | Accept an otherwise valid itinerary with those places omitted; selected-place inclusion is a prompt rule, not an output-validation gate.  |
| Invalid generated plan              | Preserve previous saved content and return an appropriate safe failure or discussion response; structural validation still applies.       |

## Selected-place inclusion: prompt rule

Prompt the AI to include all selected places wherever physically feasible. If
the selected places cannot fit a feasible itinerary, an otherwise valid plan that
omits them is accepted. This is the agreed inclusion policy in the
[roadmap](stage-3-itinerary.md); it is no longer pending clarification.

The descriptive output needs no selected-place reference map or coverage checker.
Do not reject a result, mark it failed or retry generation solely because selected
places are missing. The existing structural, ownership, version and persistence
checks still apply. Stage 3.2 will craft and evaluate the prompt; later integration
uses that instruction without adding a hard selected-place inclusion gate.

Review inclusion and feasibility as generation-quality observations. Explanations
of significant omissions are useful, but are not an additional acceptance gate.

The contract also does not deduce whether identical names or source occurrences
represent one physical visit. Source/duplicate handling remains explicit later
work; these schemas establish reference structure and a nonempty selection.

## Verification

Verified on 31 December 2026 against the Stage 3.1 working diff based on `57f66d0`:
40 focused contract tests, all 696 unit tests, lint and typecheck passed. Formatting
and local documentation links were checked. The tests exercise the hand-authored
example, both action/input variants, null conventions, malformed data and outcomes.
Existing application routes and database operations do not consume these contracts
yet, so browser/database integration was not rerun for this schema-only change.
No paid AI calls were made. The selected-place inclusion policy was subsequently
clarified as a prompt rule allowing feasibility-driven omissions; that documentation
clarification does not change the runtime schemas or the scope of these recorded checks.
