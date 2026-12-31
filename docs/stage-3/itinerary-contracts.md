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
- Use one itinerary per recommendation set. Reselection updates that itinerary
  through a new saved version; there is no standalone regenerate-from-scratch action.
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

| Case                                 | Result and effect required of later integration                                                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Initial generation                   | Validate item 3, generate item 4, save the first version and return `completed`.                                                           |
| Question without a change            | Return `{ reply, itinerary: null }`; save the reply without a new itinerary version.                                                       |
| Move an activity                     | Return a reply and complete revised itinerary, then save the next version of the same itinerary.                                           |
| Change dates                         | Accept valid new dates/day ordering; preserve the original saved form.                                                                     |
| Reselect places                      | Submit `reselection` with the current `versionNumber` and new selection version; retain the previous successful plan if the update fails.  |
| Duplicate delivery                   | Reuse the same action's work/result. UUID validation alone does not enforce idempotence.                                                   |
| Outdated version                     | Return `stale-version`; do not overwrite a newer accepted plan.                                                                            |
| Infeasible or invalid generated plan | Preserve previous saved content and return an appropriate safe failure or discussion response; quality checks belong to later integration. |

## Selected-place inclusion: clarification pending

During discussion, selection was described as a pool of suggestions for AI to
choose from. The current [roadmap](stage-3-itinerary.md) instead explicitly requires
every selected place and output coverage checks using stable references. At the
user's request, those roadmap requirements are left unchanged pending clarification.

This implementation follows the agreed text-based output: it adds no output
reference map or verifier that requires every selected place to appear. Such a
checker could reject omissions but could not guarantee that repeated AI calls
would produce a feasible plan; it would need defined failure/infeasibility behavior.
Do not claim the roadmap's coverage requirement is fulfilled by these contracts.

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
No paid AI calls were made. This does not close the pending coverage-policy question.
