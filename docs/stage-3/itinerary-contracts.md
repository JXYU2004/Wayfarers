# Stage 3.1: itinerary contracts and decisions

The shared runtime schemas and inferred TypeScript types are in
[`src/modules/itinerary/contract.ts`](../../src/modules/itinerary/contract.ts).
They define the agreed data shapes. UI, database operations, provider calls and
generation/refinement coordination remain in their later roadmap stages.

The one-itinerary-per-user policy below supersedes the original one-per-set rule.
The action and current-itinerary response schemas define the updated shapes.
Database enforcement, the lookup operation and button/backend wiring remain later-stage work.

## Contracts and direction

| Item | Schema                           | Contents                                                                                                                                                 | Direction          |
| ---- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| 1    | `itinerarySelectionSchema`       | One `recommendationId` and `selectedPlaces`, each containing `category` and zero-based `index`. An empty selection is valid.                             | Frontend → backend |
| 2    | `itineraryGenerationRequestSchema` | Recommendation ID, confirmed selection version and action ID for generation or update. The backend verifies the expected selection and chooses the operation from saved state. | Frontend → backend |
| 3    | `itineraryGenerationInputSchema` | The source set's versioned `recommendationForm` and an array of complete selected-place JSON objects, without reference/place wrappers. | Backend → AI |
| 4    | `itinerarySchema` | Shared complete itinerary content: ordered days and the five columns. Reused by AI responses, saved content and files. | Shared shape |
| 4a | `itineraryGenerationResponseSchema` | Complete itinerary for initial/replacement generation; reuses `itinerarySchema` without a reply envelope. | AI → backend |
| 4b | `itinerarySelectionUpdateResponseSchema` | Complete revised itinerary for selection-based Update; reuses `itinerarySchema` without a reply envelope. | AI → backend |
| 5    | `itineraryChatRequestSchema`     | Itinerary ID, `itineraryVersion`, action ID and nonblank message.                                                                                           | Frontend → backend |
| 6a   | `itineraryChatInputSchema` | Current itinerary, conversation history and new message; no original form or selected-place inputs. | Backend → AI |
| 6b   | `itinerarySelectionUpdateInputSchema` | Current itinerary/history, nonempty new selections from the same recommendation and `message: null`; no original form. | Backend → AI |
| 7    | `itineraryChatResponseSchema` | Chat only: required `reply` and either a complete revised `itinerary` or `null` for discussion only. | AI → backend |
| 8    | `itineraryOutcomeSchema`         | Confirmed selection, completed/pending action, invalid input, stale version, exhausted allowance, unavailable content or retryable/nonretryable failure. | Backend → frontend |
| 9    | `currentItineraryResponseSchema` | Verified owner and either `itinerary: null` or its ID, source recommendation ID and current version. Used for the Generate/Update comparison.            | Backend → frontend |
| 10 | `itineraryFileSchema` | `formatVersion: 1` and the complete itinerary. Plan content only, using the same shape for export and import. | App ↔ JSON file |

The source recommendation ID is supplied once in a selection. Category/index
references locate entries inside its category arrays; they are not separate place
primary keys. The backend must verify ownership and source membership before
loading or accepting the actual place details. Frontend requests do not accept an
owner ID or authoritative form/place JSON.

Once resolved, `selectedPlaces` contains the complete place JSON objects directly:
`place_name`, `tags`, `description` and `personalised_reason`. Category/index
references remain in editable selection data. Stage 3.4 must save copies of this
resolved JSON and the original form with each generated itinerary/version so
recommendation eviction cannot remove the itinerary's inputs.

Stage 1's form validation and Stage 2's place/reference schemas are reused. There
is no copied form definition or change to the existing recommendation contracts.

The four user actions are selection, generation, update and chat. Generation and
Update share one browser request containing `recommendationId`, `selectionVersion`
and `actionId`. The selection version is the browser's last confirmed saved list.
The backend loads the saved selection and current itinerary; Generation also
loads the source form. It builds the appropriate AI input, validates and saves the result, then returns it. Chat
still identifies its itinerary/version. Conversation history comes from the backend.

## Generation, reselection and versions

- Selection data may be empty under `itinerarySelectionSchema`. Generation/Update
  requests identify the recommendation and expected selection version; the backend
  verifies that the saved selection matches and is nonempty. The resolved AI input
  still requires at least one place under `itineraryGenerationInputSchema`.
  Stage 3.3.1 will save individual set-membership changes through
  `selectionChangeRequestSchema` and explicitly clears through `{ kind: "clear" }`.
  `savedSelectionSchema` permits a confirmed empty list after clearing.
- Keep one saved itinerary per user. With no itinerary, offer **Generate itinerary**.
  Compare the viewed recommendation ID with the current itinerary's source ID:
  a match offers **Update itinerary**, retaining the itinerary ID and saving a new
  version; a different recommendation from History offers **Generate itinerary**,
  creating a new itinerary ID and replacing the previous itinerary after success.
  A failed generation preserves the existing itinerary. Replacement confirmation
  is a separate UI decision, not a requirement established here.
- The backend determines the operation from saved state: no itinerary means initial
  generation; a matching source means an update; a different source means replacement.
  The browser supplies the confirmed selection version, but no operation kind or
  current itinerary ID/version. A completed replacement returns the new itinerary ID.
  Parsing the request alone does not enforce ownership or one itinerary per user.
- `currentItineraryResponseSchema` supplies the source ID for the button comparison.
  Its `itinerary` field is explicitly `null` only when a successful owner-scoped
  lookup finds no itinerary. A failed lookup is an error, not an empty result.
- Same-source updates retain the itinerary conversation. Recommendation generation
  or selection edits alone do not replace it. Superseded itineraries are not kept
  as trip history; returning to their source generates a fresh replacement.
- `itineraryVersion` and `selectionVersion` are positive integers. `itineraryVersion`
  identifies the itinerary version the user is working from; `selectionVersion`
  increases whenever the saved selection changes. The backend captures selection
  and itinerary versions during its DB reads and rechecks them before saving.
  Generation/Update includes the browser's expected `selectionVersion`; the backend
  compares it before admission and rejects a stale list before starting a new AI call.
  Its itinerary version remains internal; Chat submits its intended itinerary version.
  These counters do not describe the data format and are not sent to AI.
- `actionId` is a UUID reused for delivery retries of one logical action. A
  different UUID does not grant permission to retain a second itinerary for the user.
- On generation or a same-source update, resolve the saved selection's indexes
  against the owned recommendation and copy every selected place's actual JSON,
  together with that source's complete original form, into the generation inputs.
  These copies remain usable after recommendation eviction. Each generation has
  its own copies; updates do not rewrite earlier input snapshots. Chat uses the
  saved context belonging to its itinerary, rather than the owner's latest Form
  or another itinerary's conversation. Saved form/place copies remain in storage;
  they are not resent as Chat inputs. Selection-based Update sends only its new
  selected-place JSON alongside the current itinerary/history.
- The schema validates these fields' structure. Deduplication, one-itinerary
  enforcement, matching persisted versions and atomic saving belong to 3.3–3.8.
  A discussion reply does not advance the version; a successfully saved revision does.

Generation/Update first verifies the browser's expected selection version against
the owned DB selection. It captures the current itinerary internally. Admission
and finalization must reject changes to that state;
UUID validation and owner uniqueness alone do not enforce this. Implementing the
DB-read, AI-call, save-and-return flow remains Stage 3.4–3.5 work.

## JSON portability contract

`itineraryFileSchema` defines the same JSON envelope for export and import:
`{ formatVersion: 1, itinerary }`. The itinerary reuses `itinerarySchema` unchanged;
missing/unsupported format versions, extra fields and invalid plans are rejected.
The file format version is separate from selection and itinerary content versions.

Version 1 carries the plan only. It contains no owner/source IDs, original form,
selected-place snapshots or conversation history. Import requires an existing owned
itinerary/chat, updates its plan and advances its itinerary version while retaining
its stored context and conversation. It does not create a new chat from the file.
Keep this file envelope separate from AI requests and
responses. The generated itinerary's DB snapshots remain a separate storage requirement.

Imported file contents, owner IDs and source references do not establish access.
An accepted import updates the verified user's existing itinerary through a
validated, atomic operation. Invalid files or failed
saves preserve the current itinerary. Export/import itself makes no model call
and does not change the Stage 1 form or recommendation sets. Stage 3.6.3 still
implements file size checks, download/upload controls and confirmation. Stage 3.4
supplies the guarded save; this schema alone implements neither an import endpoint
nor database persistence. Import preserves the existing source association.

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

## Chat and selection-based Update AI inputs

Initial-generation and follow-up AI inputs are separate contracts because their
requirements differ. Common nested schemas are shared.

Only Generation receives `recommendationForm` and its selected places. Chat sends
the complete current itinerary, conversation history and new user message; it
does not accept form/place fields, even as null. Selection-based Update sends the
complete current itinerary/history and nonempty new resolved selected places from
the same recommendation, without the original form.
The current itinerary cannot be missing or null in either follow-up input.
Chat's response can still use `itinerary: null` to mean no revision was made.
`conversation` is an ordered array of `{ role, text }`
messages, with role `user` or `assistant`; use `[]` when no previous messages are
supplied. Previous conversation excludes the separate new `message`.
There is one conversation per itinerary, identified by `itineraryId`, with no
separate `conversationId`. Backend history retrieval verifies itinerary ownership.
The unexported `conversationSchema` defines this history once for
`itineraryChatInputSchema` and `itinerarySelectionUpdateInputSchema`. Both reuse
the private `followUpContext` fields. Generating a replacement from a different recommendation uses
the fresh generation input, without the previous itinerary's conversation.

A `chat` input requires a new message. A `reselection` input uses `message: null`;
its selected places cannot be missing, null or empty. The contracts are strict:
the removed form/place fields are rejected rather than silently ignored.

Calls remain stateless: Stage 3.2 chooses the relevant history and token budget;
3.8 retrieves the current owned itinerary/history. Storing a full transcript does
not require sending every stored turn. The existing Stage 3.2 v1 Chat prompt still
describes the previous form/place context and needs a separate prompt alignment;
these contract changes do not rewrite that versioned prompt or its recorded results.

Chat messages are trimmed and must be nonblank. No fixed character cap is copied
from Stage 1's `styleNotes` or `additionalInstructions`. The decision was to set
token-based limits through 3.2's evaluation instead. Prompts are also 3.2 work.

Generation uses `itineraryGenerationResponseSchema`; selection-based Update uses
`itinerarySelectionUpdateResponseSchema`. Both are aliases of `itinerarySchema`:
a complete itinerary with no reply envelope and no duplicated validation. Chat alone uses
`itineraryChatResponseSchema`: a required reply with either a complete revised
itinerary or `itinerary: null` for discussion. The existing initial-generation
provider validates with `itineraryGenerationResponseSchema`; the Chat provider validates
with `itineraryChatResponseSchema`. A later selection-based Update provider must
use `itinerarySelectionUpdateResponseSchema` as its output validator.

## Browser responses and worked cases

The `kind` field distinguishes outcomes. Successful owned responses identify the
verified owner; action responses identify the action. Failure owner/action IDs
are `null` if not established. Error text must be safe for the browser.

`saved` returns the confirmed selection/version. `completed` requires at least a
reply or itinerary; Generation/Update must include an itinerary and may have `reply: null`, while discussion
has `itinerary: null`. Completed content must already be saved. `in-progress`
returns the action to follow and nullable itinerary/version metadata.
`invalid-input` has nullable field errors; `allowance-exhausted` has a timestamp or
`resetAt: null`; `failed` explicitly states whether retry is supported.

| Case                                | Result and effect required of later integration                                                                                                                                                          |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial generation                  | With no saved itinerary, validate item 3, generate item 4, save copied inputs and the first version, then return `completed`.                                                                            |
| Question without a change           | Return `{ reply, itinerary: null }`; save the reply without a new itinerary version.                                                                                                                     |
| Move an activity                    | Return a reply and complete revised itinerary, then save the next version of the same itinerary.                                                                                                         |
| Change dates                        | Accept valid new dates/day ordering; preserve the original saved form.                                                                                                                                   |
| Reselect places                     | Send recommendation ID, confirmed selection version and action ID. The backend verifies that selection and updates the same-source itinerary. Preserve the plan if updating fails. |
| Generate from History               | Send recommendation ID, confirmed selection version and action ID. The backend verifies that selection and generates a different-source replacement, saving it only on success. |
| Return to a superseded source set | Generate a fresh replacement using that set's original form; do not restore its old itinerary or conversation. |
| Duplicate delivery                  | Reuse the same action's work/result. UUID validation alone does not enforce idempotence.                                                                                                                 |
| Outdated version                    | Return `stale-version`; do not overwrite a newer accepted plan.                                                                                                                                          |
| Selected places cannot feasibly fit | Accept an otherwise valid itinerary with those places omitted; selected-place inclusion is a prompt rule, not an output-validation gate.                                                                 |
| Invalid generated plan              | Preserve previous saved content and return an appropriate safe failure or discussion response; structural validation still applies.                                                                      |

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
work. Selection schemas establish reference structure and permit an empty list;
generation-input schemas require at least one resolved place.

## Verification

Selection-version request amendment, 2 January 2027: checked on
`stage-3-itinerary`, based on `c9145fb`. The shared browser Generation/Update
request now requires a positive integer `selectionVersion`; missing, null,
nonpositive, fractional and string versions are rejected. Version-value
comparison against the DB remains required backend implementation work.

The focused contract file passed 68 tests, all unit tests passed 908 tests across
40 files, typecheck passed and lint passed with the same four existing hook
warnings. The smaller total compared with the earlier working-tree run excludes
the uncommitted #73 selection implementation, which is safely stashed on
`stage-3.3`. Switching branches left stale generated Next.js route types pointing
at that stashed route; regenerating `.next` type caches resolved the typecheck
without changing application code. Browser/build/DB suites were not repeated for
this unused-request-schema amendment. Version counters stay out of AI inputs and
responses; the backend checks the submitted selection version and captures the
current itinerary version for its database concurrency checks.

Latest contract amendment, 2 January 2027: checked the uncommitted Stage 3.1
contract/consumer/test changes on `stage-3.3`, based on `0ea3ea1`.
The unit totals include the pending #73 selection work in that tested working
tree; its implementation is kept in separate changes.

| Check | Result |
| --- | --- |
| Itinerary unit suites (`npm test -- tests/unit/itinerary`) | 259 passed across 11 files. |
| All unit tests (`npm test`) | 915 passed across 41 files. |
| `npm run typecheck` | Passed. |
| `npm run lint` | Passed with zero errors and four existing warnings in the modernization hook. |
| `npm run test:e2e -- tests/e2e/itinerary-preview.spec.ts tests/e2e/itinerary-states.spec.ts` | 20 passed; four intentional duplicate responsive checks skipped across tablet/mobile. |
| `npm run verify:deployment -- build` (external credentials disabled) | Passed. |

Coverage now includes plain copied place JSON, rejection of the former
reference/place wrapper, Generation/Update responses requiring a full itinerary,
Chat replies with or without a revision, required current itineraries, rejection
of removed form/place fields in follow-up inputs, and plan-only version-1 JSON
file round-trips/rejection of unsupported or malformed files.

The first itinerary run exposed four historical request-size assertions that
incorrectly compared today's plain-place payload with archived wrapper-based
measurements. Those checks now reconstruct the recorded shape only for comparing
the original measurements; current provider validation still rejects that shape.
Recorded prompts, diagnostics and live results were not rewritten.

The browser assertions passed on desktop, tablet and mobile. Windows dev-server
teardown stalled after the cases completed; stopping only that run's Next.js
process tree let Playwright exit successfully. No application or browser-test
behavior was changed to work around teardown.

These are contract/provider-adapter and existing UI-preview checks, not proof of
live Gemini behavior or completed upload/persistence integration. The v1 Chat
prompt still needs the separate input-policy alignment noted above. No paid AI
calls or hosted database changes were made. SQL behavior and locking did not
change in this amendment, so database/concurrency/local-Supabase suites were not
rerun. Earlier verification records below predate these contract changes.

The one-itinerary-per-user contract update on 2 January 2027 passed 55 contract
tests, all 723 unit tests, lint and typecheck. The existing itinerary JSON example
still passes unchanged. Generation-action and current-itinerary lookup schemas
have no runtime consumers yet; this update does not implement their database,
provider or browser operations.

Verified on 31 December 2026 against the Stage 3.1 working diff based on `57f66d0`:
40 focused contract tests, all 696 unit tests, lint and typecheck passed. Formatting
and local documentation links were checked. The tests exercise the hand-authored
example, both action/input variants, null conventions, malformed data and outcomes.
Existing application routes and database operations do not consume these contracts
yet, so browser/database integration was not rerun for this schema-only change.
No paid AI calls were made. The selected-place inclusion policy was subsequently
clarified as a prompt rule allowing feasibility-driven omissions; that documentation
clarification does not change the runtime schemas or the scope of these recorded checks.
