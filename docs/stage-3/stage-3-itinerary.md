# Stage 3: itinerary generation and prompting-based refinement

**Status: Stages 3.0 and 3.1 implemented; Stages 3.2–3.9 planned.** This roadmap follows
the structure of the
[Stage 2 recommendations plan](../stage-2/stage-2-recommendations.md). It defines
the implementation stages, their dependencies and completion criteria. It does not
claim that itinerary UI, database operations or generation are implemented. Stage
3.1 supplies shared contracts, documentation, a worked example and contract tests.

## Current starting point

Stage 1 supplies the saved travel profile and verified Supabase owner. Stage 2
supplies generated places, retained recommendation history, independent bookmarks,
and the existing generation, quota and recovery patterns.

The saved Stage 1 Form contains only the owner's latest answers. A retained Stage
2 recommendation retains its limited comparison snapshot (dates, destinations and
interest scores) and, after Stage 3.0's migration, a versioned `recommendation_form`
containing the complete form used for generation. Stage 3 retrieves that saved
profile for a chosen recommendation rather than using the latest Form. See
[the storage contract and reset procedure](../database/recommendation-storage.md#complete-saved-form-stage-30).

There are no active users whose historical data needs preserving. Existing
recommendation results are reset by the 3.0 migration rather than recovering or
backfilling incomplete old snapshots. Forms, bookmarks and quota balances remain.
The reset runs only when the migration is applied.

The current place card has a bookmark control. It does not yet select a place for
an itinerary. Bookmarking and itinerary selection serve different purposes and
must remain distinguishable. Pinning is deferred. Selected places are supplied to
the AI with a prompt rule to include them wherever physically feasible; omissions
are accepted when the selection cannot fit a feasible itinerary.

Stage 3 turns chosen places and travel preferences into an itinerary, then lets
the user refine that itinerary through written instructions. The existing
recommendation JSON remains a Stage 2 result; itinerary output needs its own
validated contract. The itinerary has its own page with a clearly visible chatbot
where the user can discuss the plan and request changes.

## Agreed product scope

- Each generated itinerary originates from one recommendation set: one complete generated
  collection across its categories. All user-selected places must belong to that
  same set; selections cannot combine separate recommendation generations. Keep
  one saved itinerary per user. Compare the viewed recommendation ID with the
  current itinerary's source ID: the same source offers **Update itinerary** and
  saves a new version under the same itinerary ID; a different source from History
  offers **Generate itinerary** and creates a new itinerary ID, replacing the old
  itinerary only after successful saving. With no itinerary, offer Generate.
- Same-source updates retain the conversation. Recommendation generation and
  selection edits alone do not replace the saved itinerary. Failed replacement
  preserves the previous plan and conversation; superseded itineraries are not
  retained as trip history. This supersedes the earlier one-itinerary-per-set rule.
- Save the complete form answers used for each recommendation generation with
  that recommendation set. Keep those historical answers unchanged when the
  owner's current form changes.
- Prompt the AI to include all selected places wherever physically feasible. An
  otherwise valid itinerary may omit places that cannot feasibly fit. Inclusion
  is a prompt rule, with no hard output-coverage check or automatic rejection or
  retry solely because selected places are absent. There is no separate pin control.
- AI may suggest additional places to fill gaps while prioritising selected
  places. Explain additions and feasibility limitations in the descriptive output
  where useful.
- Initial generation uses the source recommendation set's complete saved form
  answers and the places selected from that set. There is no additional-instructions
  input before generation; the Stage 1 instructions are already part of the snapshot.
- Organise days into morning, afternoon and evening blocks. Further itinerary
  detail and the exact response shape are work for Stage 3.1.
- Show the itinerary on its own page with a clear chatbot for discussion and
  refinement. A discussion reply need not change the itinerary.
- Validated, successfully saved chatbot revisions become current automatically,
  preserving previous successful versions. There is no separate approval step.
- Allow one active chatbot request at a time per itinerary.
- Changed Stage 1 preferences follow the existing form-save and new-recommendation
  flow; the user can then generate a new itinerary. Existing itineraries remain
  independent of later form saves. Synchronising newer form preferences into an
  existing itinerary is outside this scope.
- Users can discuss and change an existing itinerary through its chatbot,
  including changing trip dates, without saving a new Stage 1 form. The original
  dates provide starting context and are not an immutable restriction on chat revisions.
- Deliver and verify initial selection, generation, display and refresh before
  integrating the live chatbot workflow.
- Provide JSON export/import on the itinerary page in Stage 3.6.3. Agree a
  versioned file contract first; importing must preserve the one-saved-itinerary
  rule and must not make an AI call.

Editable selections store indexes. On each itinerary generation or same-source
update, resolve those indexes against the owned source and save independent copies
of the selected place JSON and complete original form. Each generation retains
its own input copies; recommendation eviction cannot remove them. Chatbot
work uses that itinerary's context, current revision and relevant conversation,
without automatically adopting a newer Stage 1 form. Chat changes do not rewrite
the original recommendation or itinerary input snapshots.

## Intended user workflow

1. Open one recommendation set and select places within it, across categories as
   desired; the AI is prompted to include them wherever physically feasible.
2. Choose **Generate itinerary** if none exists or the viewed source differs from
   the current itinerary's source; otherwise choose **Update itinerary**. Compare
   recommendation IDs, and do not request additional initial instructions.
3. Generate using that set's original complete form answers, validate and save the
   result with its own input snapshot, including AI suggestions where useful,
   then display it on a dedicated itinerary page. A same-source update advances
   the current itinerary's version; a different-source success replaces it with
   a new itinerary. Failure preserves the previous successful itinerary.
   No previous trip is retained after successful replacement.
4. Use the page's chatbot to ask questions, discuss the itinerary or request changes.
5. Save conversation replies and any validated resulting revision. A successfully
   saved revision automatically becomes current, preserving previous versions.
6. Refresh or return to retrieve saved selections, the current itinerary and conversation
   without repeating an AI call merely to display them.
7. Export the current itinerary as JSON, or validate and import a JSON file to
   replace the current itinerary without an AI call.

To apply changed Stage 1 preferences, follow the form → recommendations → new
itinerary flow. To adjust an existing itinerary, use its chatbot; dates may change
through that conversation without a new form save.

The exact selection controls, itinerary layout and conversation presentation are
designed in their UI stages. Product choices listed under open decisions below
must not be treated as already implemented behavior.

## Implementation roadmap

| Stage                                                                                                                     | Dependencies                                                                   | What to implement                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| [3.0: Save full form answers with each recommendation set](#stage-30-save-full-form-answers-with-each-recommendation-set) | Existing Stage 1 form and Stage 2 generation/storage interfaces.               | Save and retrieve the complete original form with each generated recommendation set; reset incomplete existing data.  |
| [3.1: Define contracts](#stage-31-define-contracts)                                                                       | 3.0's saved-profile interface and existing Stage 1/2 public interfaces.        | Selection data, generation inputs, block-based itinerary output, chatbot messages and revision identity.              |
| [3.2: Evaluate AI generation and refinement](#stage-32-evaluate-ai-generation-and-refinement)                             | 3.1; findings may require contract adjustments.                                | Initial-generation and chatbot prompts/provider; evaluate quality, latency and tokens.                                |
| [3.3: Place selection and persistence](#stage-33-place-selection-and-persistence)                                         | 3.1.                                                                           | Selection controls, a Generate button, and owner-scoped persistence of selections.                                    |
| [3.4: Itinerary and conversation storage](#stage-34-itinerary-and-conversation-storage)                                   | 3.0's saved-profile interface and 3.1; confirm output assumptions against 3.2. | Store owned copies of generation inputs, itineraries, revisions and chatbot history.                                  |
| [3.5: Initial generation backend](#stage-35-initial-generation-backend)                                                   | 3.0 profile retrieval, 3.2 initial provider, 3.3 selections and 3.4 storage.   | Generate from the source set's original form; apply the inclusion prompt, coordinate quota, validate output and save. |
| [3.6: Dedicated itinerary page and initial milestone](#stage-36-dedicated-itinerary-page-and-initial-milestone)           | 3.1 for UI/file contracts; 3.3–3.5 for the working milestone.                 | Display the saved itinerary, add JSON export/import in 3.6.3, and verify generation, replacement and refresh.          |
| [3.7: Chatbot discussion and refinement UI](#stage-37-chatbot-discussion-and-refinement-ui)                               | 3.1 and the 3.6 page; 3.8 for live wiring.                                     | Add a clear chatbot for discussion, change requests, replies and revision status.                                     |
| [3.8: Chatbot and refinement backend integration](#stage-38-chatbot-and-refinement-backend-integration)                   | 3.2 chatbot provider, 3.4 storage and 3.5 generation/accounting foundation.    | Handle discussion and validated revisions, persisting messages and applying the agreed revision policy.               |
| [3.9: Integrated verification](#stage-39-integrated-verification)                                                         | 3.0 and the connected work in 3.3–3.8.                                         | Verify the complete itinerary/chatbot journey, including persistence and recovery.                                    |

### Delivery milestones

**Milestone 1 — saved initial itinerary (through 3.6):** Select places, generate an
itinerary from that set's complete original form answers and selection under the
inclusion prompt, open its dedicated page, and refresh to retrieve the saved result. This
milestone includes the 3.0 storage prerequisite and does not require the live chatbot.

**Milestone 2 — discussion and refinement (3.7–3.9):** Use the itinerary page's
chatbot, retrieve saved conversation, and apply revisions under the agreed policy.

### Parallel work and handoffs

Stage 3.0 supplies the complete source-profile storage and retrieval interface
used by the Stage 3 contracts and generation flow. Do not substitute a newly saved
current Form for the original answers belonging to an older recommendation set.

After 3.1, the AI experiment (3.2), selection UI/storage (3.3), itinerary storage
(3.4) and UI design against agreed examples (3.6) can progress concurrently.
Communicate contract changes before dependent work assumes a final shape.

Initial backend integration (3.5) needs the initial provider and storage operations;
it does not need to wait for the final itinerary display design or completed
chatbot evaluation. Complete the first milestone in 3.6 before integrating the live
chatbot. Chatbot backend work (3.8) and its UI (3.7) can then proceed together using
the agreed message/revision contract. UI development can use examples without
waiting for its backend, so these dependencies do not form a cycle.

Selection persistence belongs to 3.3. **Stage 3.4 already includes the database
storage for itineraries, revisions and chat.** Stage 3.8 integrates that storage;
it is not a second, conditional database-design phase.

## Stage 3.0: Save full form answers with each recommendation set

**Status: Implemented.** The snapshot envelope is `{ version: 1, answers: profileSchema }`.
Use `loadRecommendationForm(id)` for owner-checked server retrieval. The
existing rename mutator updates both copies of the trip name; all other saved
answers remain immutable. See the [storage contract](../database/recommendation-storage.md#complete-saved-form-stage-30).

**Dependencies:** Existing Stage 1 form validation/save behavior and Stage 2
recommendation generation, finalization, storage and owner-scoped retrieval.

Keep the single current Stage 1 Form design. Add a versioned copy of
the complete validated form answers actually used for each successful recommendation
generation, associated with that exact recommendation set and verified owner.
Only the saved trip name may change through the recommendation rename mutator;
all other saved answers and the snapshot version remain immutable.
Include all current profile fields, particularly both additional-instruction
fields (`styleNotes` and `additionalInstructions`), trip dates, transport, budget,
travel pace, walking limits and other practical preferences.

Add a `recommendation_form` JSONB column to `public.recommendation`. Store the
snapshot version and complete form answers together in this column, using the
existing Stage 1 profile contract to validate the answers. Define the exact
versioned envelope in this stage. Preserve the existing limited comparison
snapshot columns and their meaning; the new full-profile snapshot supplements
them. A link to the replaceable current Form alone cannot preserve historical
answers. No separate form-history table is needed.

Update the trusted Stage 2 generation/finalization flow to save the exact profile
passed to the provider together with its completed recommendation in one atomic
operation. Do not re-read the latest Form after generation and attach potentially
different answers. A failed save must not leave a completed set without its full
profile or an orphaned profile presented as a successful result. Retain the
existing duplicate-work, quota, failure and ownership guarantees.

Provide owner-scoped retrieval of a chosen set's full profile for Stage 3. Initial
itinerary generation must retrieve this persisted profile, including for an older
retained set, rather than using browser-supplied answers or the latest Form.
Later form saves do not rewrite the snapshot. A recommendation display-name edit
updates only its saved `tripName` alongside the column; all other answers remain unchanged.

There are no active users, so reset existing data as needed when implementing the
new storage instead of backfilling missing answers or building legacy recovery.
Do not reconstruct omitted instructions from generated recommendation text.
Keep reset tooling and dependent-record cleanup consistent with the existing
database relationships; the reset is implementation work, not performed by this plan.

Recommendation snapshot retention follows its source set's lifecycle. Stage 3.4
must copy the generation inputs into each saved itinerary so recommendation
eviction cannot remove the itinerary's context. This stage does not introduce a
history of every form edit or a feature for synchronising current preferences
into existing itineraries.

### Implementation work and affected interfaces

1. Add a forward database migration for the JSONB column, its version/shape
   checks, and the relevant snapshot validation and immutability functions.
   Review the current trigger definitions before changing them: later migrations
   already permit recommendation display-name and managed access-time updates.
   Those operations must continue working. Renaming updates the column and saved
   `tripName` together; no other profile edits are permitted.
2. Extend the recommendation writer and generation-finalization RPC together so
   successful saves require the complete snapshot. Update the current definitions
   of `save_recommendation` and `finalize_recommendation_generation` through the
   forward migration, including their grants and all callers affected by a changed
   signature. Failed attempts still need their existing finalization path without
   creating a completed recommendation row.
3. Update
   [`generation-storage.ts`](../../src/modules/recommendations/generation-storage.ts)
   to pass the complete validated profile already supplied by
   [`prepareRecommendationGeneration.ts`](../../src/modules/recommendations/prepareRecommendationGeneration.ts).
   Preserve the profile used for that admitted attempt through the provider call
   and finalization. Stage 2's prompt, AI response schema and token calculation do
   not need to change just to retain this already available input.
4. Add a validated server retrieval operation for an exact recommendation UUID,
   deriving the owner from the session. Document missing/evicted results,
   inaccessible results, malformed snapshots and temporary read failures. Ordinary
   recommendation cards and history summaries need not receive the full profile
   in their existing public response envelopes.
5. Keep Stage 1's form UI, profile keys, save response, drafts and single-current-
   Form behavior. Reuse its validation rather than adding fields or a second save
   flow. Update Stage 2 storage documentation, affected database/unit/integration
   fixtures and reset instructions to reflect the new required saved input.

### Verification and handoff

Verify a generation with nonempty travel and practical notes, retrieve its exact
answers, save a different current Form, and retrieve the old set again. Include
display-name changes, failed writes, recommendation eviction and another owner's
read attempt. Compare the saved full profile to the admitted provider input, not
just to the limited date/country/interest snapshot. Confirm malformed or missing
full snapshots cannot produce a new completed set.

Hand off the snapshot envelope/version, validated retrieval interface, updated
writer contract and reset procedure. Record which checks use fixtures and which
use a real local database. No paid AI call is required to verify this storage change.

Verified on 31 December 2026 against the Stage 3.0 working diff based on `49e7660`:
lint/typecheck, 656 unit tests, 253 offline database tests, 21 native PostgreSQL
concurrency tests, 34 targeted browser regressions and 12 real local Supabase
recommendation integration tests passed. The database, concurrency, browser and
real integration suites were rerun after the final naming changes. Fixture checks
made no Gemini calls; the integration run applied the final migration to a fresh
named local stack, then stopped it, without changing `.env.local` or applying
hosted migrations. This is scoped verification, not a full deployment audit.

**Completion:** Each newly completed recommendation set has its exact complete
original form answers, retrievable only by its owner. Saving different current
preferences leaves an older retained set's answers intact. Matched generation,
atomic persistence, validation and reset behavior are verified, and downstream
Stage 3 work can rely on the saved-profile interface.

## Stage 3.1: Define contracts

**Status: Shared contracts implemented, including one-per-user update/replacement metadata.**
Shared Zod schemas and inferred types are in
[`src/modules/itinerary/contract.ts`](../../src/modules/itinerary/contract.ts).
The [contract decisions](itinerary-contracts.md) and
[worked itinerary](itinerary-example.json) document the request/response contracts, daily
format, null conventions, one-itinerary/reselection policy and prompt-based
inclusion rule. Enforcement of ownership, persisted versions and work coordination
belongs to later implementation stages.

**Dependencies:** Stage 3.0's complete saved-profile interface, the existing
[travel-profile contract](../stage-1/personalisation-inputs.md) and
[recommendation/bookmark interfaces](../stage-2/selection-bookmarks-history-ui.md).

Define the shared input/output shapes before parallel implementation:

- A selected place's identity and relevant place details. The AI is prompted to
  include selections wherever physically feasible; bookmarking alone does not
  select a place. Pin state is deferred.
- The source recommendation set identity associated with a selection and its
  itinerary. All user-selected places must come from that set; AI additions are
  recorded separately.
- Initial generation inputs: the source recommendation set, its complete original
  form answers from 3.0 and selected places, with no additional user instructions.
- A complete itinerary response organised by date/day, with descriptive activity
  entries grouped into morning, afternoon and evening, food, accommodations and
  additional remarks. Output place-reference mapping and an inclusion verifier
  are not required by this contract.
- Descriptive output that can explain AI additions and feasibility limitations.
- Chatbot input identifying the itinerary and base revision, together with the
  user's message; define discussion replies and replies that apply a revised
  itinerary. Validated, saved revisions automatically become current.
- The identities/versions needed to associate work and responses with the correct
  owner and inputs. Stage 2's recommendation request ID alone does not identify a
  changed Stage 3 selection or chatbot request.
- A replacement action's expected current itinerary identity/version, including
  the absence of an existing itinerary, so stale work cannot replace a newer plan.
  This amendment is required before 3.4–3.5; the existing initial action has no
  replacement guard. Provider experiment inputs/outputs need no change for this rule.
- A versioned JSON export/import envelope and import action for 3.6.3. Agree the
  included plan/context fields, validation and import replacement semantics before
  storage integration. File identities must never establish ownership.

Reuse existing place identities and public profile interfaces. Decide how repeated
occurrences of one place are handled rather than assuming names are unique. Do not
assume every existing recommendation place already contains a country field.

An itinerary's own saved inputs supply its original context. Refinement uses the
current itinerary revision and relevant conversation without automatically loading
newer Stage 1 preferences. Chatbot revisions may change dates; validate their date
and day structure without requiring equality to the original form dates. The
original snapshots remain unchanged. Applying newly saved Stage 1 preferences
uses the new-recommendation/new-itinerary flow, with no preference-sync feature.

Define how a validated, successfully saved revision automatically becomes current,
preserving previous versions without a separate user approval step. Discussion-only
messages do not change the itinerary. Keep user requirements, stored place data
and AI output distinguishable in the provider request.

### Contract deliverables

Document these interfaces before dependent UI and storage work chooses its own
field names. Use runtime schemas and inferred types for values crossing a browser,
database or provider boundary; keep provider-only instructions and server work
metadata out of presentation contracts.

| Contract          | Established shape and behavior                                                                                                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Selection         | One recommendation UUID and category/index references, including an empty saved list. The server verifies membership and requires at least one resolved place before generation.                                                      |
| Generation/Update action | One browser request carries the recommendation ID, confirmed selection version and action UUID. The backend verifies the selection version, loads current state, determines the operation, calls AI and validates/saves the result. Retries reuse the action UUID. |
| Current itinerary | Verified owner and nullable itinerary metadata: itinerary UUID, source recommendation UUID and version. A successful absent lookup returns null; lookup failures remain failures.                                                     |
| Itinerary         | Generation uses `itineraryGenerationResponseSchema`; selection-based Update uses `itinerarySelectionUpdateResponseSchema`. Both reuse `itinerarySchema` for the complete five-column plan, without a reply envelope. |
| Chat action       | Itinerary UUID, intended version, action UUID and nonblank message. AI receives the current itinerary, relevant history and new message, without form/place inputs. Token/message budgets remain Stage 3.2 work. |
| Chat result       | `itineraryChatResponseSchema` requires a reply and either a complete revised itinerary or null for discussion. One conversation belongs to each itinerary, keyed by itineraryId without a separate conversationId. |
| Browser outcomes  | Consistent completed, in-progress, invalid/stale input, insufficient allowance, unavailable content and recoverable-failure meanings. Dates and reset boundaries must not be guessed.                                                 |

Keep structural validation separate from rules requiring persisted context. For
example, a schema can validate a place reference's shape, while the server must
check its membership in the verified source set. Input source references remain
important for ownership and selection identity; the descriptive output does not
need a reference map or a selected-place coverage validator. Whether repeated
source occurrences represent one physical visit remains later work. Country
information must come from verified stored data or an explicit agreed resolution rule.

### Worked examples and decisions

Provide examples of an initial itinerary, a question with no itinerary change,
a successful activity move, and a date-changing revision. Also show accepted
feasibility-driven omissions, an infeasible request, a duplicate submission and an outdated
base revision. Each example should identify the source inputs, expected response
kind, saved revision effect and what the user sees. They define expected behavior
for 3.2's evaluation and 3.6–3.8's integration.

Stage 3.1 now requires one itinerary per user. Matching source recommendation IDs
mean Update under the existing itinerary ID; a different recommendation from
History means Generate a new itinerary ID and replace the previous itinerary on
success. `itineraryGenerationRequestSchema` covers all three operations with only
the recommendation ID, confirmed selection version and action ID. The backend
verifies that selection version, loads the current itinerary and captures/checks
its itinerary version internally. The browser does not supply the operation or
current itinerary version. Neither version is sent to AI. `currentItineraryResponseSchema` defines the owner-scoped
nullable metadata used for the button comparison. These contracts define data
shapes; one-per-user enforcement and lookup/generation operations remain 3.4–3.5 work.
There is no standalone regenerate-from-scratch action.
Selected-place inclusion is guided by prompts, subject to feasibility, rather than
a hard acceptance gate. Do not infer a historical-version restoration UI from
retaining revisions. These decisions introduce no pinning, initial extra
instructions or form sync.

**Completion:** Shared contracts and worked examples are agreed for selection,
initial generation, itinerary display and refinement. Frontend, backend and
database work can use the same meanings without choosing field shapes independently.

## Stage 3.2: Evaluate AI generation and refinement

**Dependencies:** Stage 3.1. Feed findings back into the contracts before live
application integration depends on them.

Follow Stage 2.2's standalone experiment approach. Reuse the existing server-only
Gemini configuration and provider patterns, while giving itinerary generation its
own prompt and response validation. Do not change the recommendation response
schema to represent an itinerary.

Evaluate initial generation from the source set's complete original form answers
and selected places, without additional instructions. Check those original trip
dates, preferences and Stage 1 notes, morning/afternoon/evening structure,
application of the inclusion prompt where feasible, and useful AI additions.

Evaluate subsequent chatbot discussion and written change requests, such as slowing
one day down or moving an activity. Discussion-only replies should not require a
new itinerary. Revisions must respond to the requested change while retaining the
applicable requirements. Include date-changing conversations: original dates are
starting context rather than a fixed restriction on revisions. A later Stage 1
form save must not be silently incorporated into an existing itinerary's chat.

Inspect feasibility as well as JSON shape: overloaded days, repeated visits,
unreasonable transfers and unsupported factual claims need review. Decide how to
explain a request that cannot fit every selected place or other constraints.
Prompt for selected places to be included wherever physically feasible and accept
otherwise valid plans with feasibility-driven omissions. Evaluate omissions as
quality observations; do not add a hard coverage gate or omission-only retry loop.
An explanation of a material omission is useful, but is not a separate acceptance gate.

Record request size, input/output/total tokens, latency and provider failures.
Passing an earlier itinerary or conversation may increase input usage; do not
assume refinement saves tokens. Use these observations to choose Stage 3's output
and context budgets rather than copying Stage 2's 4,096-token ceiling automatically.

### Experiment setup and cases

Prepare a standalone itinerary experiment using validated sample profiles,
recommendation sets, explicit selected occurrence references and expected
requirements. Reuse the approach documented in the
[Stage 2 runner](../stage-2/gemini-runner.md), with separate itinerary fixtures,
prompts and output validators so existing recommendation experiments keep their
meaning. Offline mode validates fixtures and contracts without contacting Gemini.

| Case                                        | What to inspect                                                                                                                                                  |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Small, feasible selection                   | Every selected place is scheduled, the original dates are followed initially, and blocks leave appropriate travel/free time.                                     |
| Gaps in the selection                       | Added suggestions are relevant to the profile and compatible with prioritising selected places.                                                                  |
| Dense or geographically dispersed selection | The prompt prioritises feasible planning; an otherwise valid plan omitting places that cannot fit is accepted. Review the reasoning without forcing extra calls. |
| Repeated names/occurrences                  | Review accidental duplicate visits and merging different places by name; source references identify inputs, without imposing output coverage.                    |
| Nonempty Stage 1 notes                      | Travel-style instructions, practical instructions, walking limits, transport and exclusions survive prompt preparation.                                          |
| Discussion and clarification                | The assistant can explain the existing plan or ask a question without generating a replacement itinerary.                                                        |
| Activity and date changes                   | The change is reflected in the returned complete itinerary, with consistent days/blocks and relevant requirements preserved.                                     |
| Several conversation turns                  | The current revision is followed; older conversation does not undo newer accepted changes or import newer Form answers.                                          |

For each live observation, record the fixture, prompt/schema versions, configured
model, context strategy, input size, latency, available usage counts and outcome.
Separate deterministic contract failures from human review of selected-place
inclusion, pacing, travel feasibility and factual claims. Successful parsing is not evidence that
opening hours, transport schedules or prices were verified.

### Provider interface and context choice

Expose reusable server-only operations for initial generation and chatbot turns,
with validated results and sanitized diagnostics. Distinguish provider failure,
invalid output, infeasibility and a valid discussion reply. Choose timeouts,
output/context limits and any retry policy from the observations; never let an
uncontrolled provider retry bypass application work identity or quota admission.

Compare context containing the saved original requirements, current itinerary and
latest message with a bounded relevant conversation window. Document which
messages are included and why. Persisting the full transcript does not imply
sending it on every turn. Hand off prompts, fixtures, recorded limitations and
separate initial/chat readiness to 3.5 and 3.8.

**Completion:** Initial generation, discussion and refinement produce validated
responses for agreed examples, with recorded quality/cost limitations and a
provider interface suitable for reuse by 3.5 and 3.8. Record initial-generation
readiness separately so 3.5 can proceed before chatbot evaluation is complete;
chatbot evaluation must be complete before live integration in 3.8.

## Stage 3.3: Place selection and persistence

**Dependencies:** Stage 3.1. This stage can proceed independently of the final AI
prompt, itinerary storage and completed itinerary UI.

Add selection controls to the recommendation experience without changing what
the existing bookmark heart means. Show the selected places clearly, explain that
the AI plans around them subject to feasibility, and provide the Generate button. There is no pin control or
additional-instructions input for initial generation.

Scope selections to their source recommendation set. Users may select across
categories within that set, but cannot combine places from separate sets. Define
how switching between sets displays and retrieves the corresponding selections.

Add owner-scoped, source-set-scoped selection save and retrieval operations.
Following #77's approved lifecycle, editable selections are deleted with their
source recommendation; Stage 3.4 separately preserves generated itinerary inputs.
Validate the source and ownership
when accepting a selection; do not trust caller-supplied owner IDs or forged place
content, and reject selected places attributed to a different set. Keep selection
changes separate from Stage 1 Form saves.

Define when selection changes are persisted and what happens on an unconfirmed
write. Refresh should restore confirmed selections; failed writes must not be shown
as successfully saved. Changing selection alone does not call Gemini.

### Selection interactions and write lifecycle

Reuse the current recommendation card's itinerary-action placeholder where
appropriate, with an accessible label and visible selected state. Provide a
summary/count of the selection and an easy way to remove a selected item. Ensure
the control remains distinct from the bookmark heart and works with keyboard,
touch and assistive technology.

Save selection changes immediately, as specified in #73. Make pending, confirmed and
failed states understandable. Generate must load a confirmed saved selection;
it must not race an unresolved add/remove write and silently use a different list.
An ambiguous response requires an authoritative read before assuming the change
failed or submitting conflicting work.

Scope browser state and requests to both owner and source set. Switching sets
must not merge selections, apply a late write/read to the new set, or erase another
set's saved selection accidentally. A confirmed selection change needs an identity
usable by 3.5 to detect edits between preparation and admission. Decide how two tabs
editing the same set reconcile; local storage is not the source of truth.

### Source checks and handoff

Server operations accept source references and verify the owned recommendation
occurrences before saving selected indexes. Use persisted source content, not a client
description, to establish the selected place. Reject foreign sets, out-of-range
indices and selections that mix generations. Apply the duplicate rule from 3.1
consistently to saving, rendering and generation.

When a source set is evicted before generation, cascade-delete its editable
selection and expose an explicit recoverable outcome under #77; do not fall
back to another recommendation set or the latest Form. The availability of the
source profile must be resolved consistently with 3.0 and 3.5.

Hand off selection read/write operations, the confirmed selection identity and
UI states for empty, pending and failed selections. Verify refresh persistence,
set switching, repeated actions, delayed responses and owner isolation without
an AI call.

**Completion:** Users can select and deselect places, retrieve their
confirmed selections after refresh, and submit the agreed generation inputs.
Another owner cannot read or change that selection.


## Stage 3.4: Itinerary and conversation storage

**Dependencies:** Stage 3.0's full-profile interface and Stage 3.1; validate storage
assumptions against Stage 3.2's output.
Design can begin while the experiment and frontend work continue.

Provide database storage and owner-scoped operations for:

- The input snapshot belonging to each generation, including same-source updates:
  a copy of the source set's complete original form answers and the actual JSON
  for every selected place, independently retained with its resulting version.
- The single source recommendation set identity. Preserve its provenance if the
  source set is evicted; itinerary retrieval must use the saved inputs and output.
  Imports update an existing itinerary and retain its source association, saved
  input snapshots and conversation; file contents do not establish source access.
- Completed itinerary output and its identity/creation metadata.
- Enforced owner-level uniqueness for the one saved itinerary, with atomic
  replacement from a different recommendation source. Remove the
  superseded itinerary's content, revisions and conversation on replacement;
  retain only operational/accounting records required by the agreed lifecycle.
  A different-source replacement gets a new itinerary ID. Revisions of the
  current itinerary remain supported. Import advances the existing itinerary's
  revision rather than replacing its identity or conversation.
- Revisions and their relationship to the itinerary and base revision.
- User chatbot messages and associated assistant replies/revision results,
  including discussion that does not change the itinerary.
- Request/work metadata required for generation coordination in 3.5 and 3.8.
- The current revision identity and prior successful versions, supporting automatic
  adoption only after a validated revision is successfully saved.

Choose the physical schema during this stage. Do not duplicate 3.3's editable
selection storage unnecessarily; distinguish that current selection from an
immutable snapshot attached to a completed itinerary.

Later form saves do not update this itinerary snapshot. Revisions can change the
working itinerary, including dates, without changing the original recorded inputs
or writing back to the Stage 1 Form or recommendation snapshot.

Enforce at most one saved itinerary per owner. A same-source update retains its
ID; a different-source success replaces it with a new ID. Commit replacement and
removal of the previous itinerary atomically. Keep its conversation scoped to its
own itinerary; do not reuse it for the replacement. Define dependent-record cleanup
with the retention rules below. Preserve the previous successful itinerary if generation or refinement fails.
Keep accepted messages and revisions consistently associated, and support loading
the saved itinerary and conversation after refresh. A Stage 2 recommendation's
eviction must not delete a saved itinerary or its recorded inputs.

Agree retention and deletion behavior explicitly. Stage 2's three-completed-set
LRU does not automatically define itinerary or conversation retention.
Keep the previous itinerary readable until replacement commits. Guard admission
and finalization against the expected current identity/version; a late generation,
reselection or chat result must not overwrite or recreate superseded content.
New recommendations alone never trigger itinerary cleanup.

### Records and storage invariants

Design the physical schema around these responsibilities, using tables or
validated JSON where appropriate. Field names and normalization belong to this
stage after the 3.1 contract and 3.2 output have been checked.

| Record responsibility | Required relationship or invariant                                                                                                                                                                        |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Itinerary             | At most one saved itinerary per verified owner, source recommendation ID, creation metadata and current revision identity. Atomic replacement rejects a stale expected-current identity/version. Same-source updates retain its ID; different-source replacements get a new ID. |
| Generation inputs     | Independent copies of the source's complete original form and every selected place's JSON, associated with that generation and its resulting version. Earlier snapshots remain unchanged.                 |
| Revision              | One owned itinerary, a base/parent revision when applicable, validated complete output, ordering metadata and the work/message that produced it. Accepted historical output is immutable.                 |
| Conversation message  | One owned itinerary, stable ordering, user/assistant role and association with the intended revision and work. Discussion replies need no generated revision.                                             |
| Work attempt          | Initial/chat action identity, admitted inputs/base revision, status and expiry/accounting references needed to follow, finalize or recover that exact attempt.                                            |

Owner checks must hold across related records, not just on the itinerary root.
Prevent attaching another owner's message, revision or snapshot to an otherwise
valid itinerary. Use owner-scoped database operations and access policies; client
supplied owner IDs never establish access.

### Transactions, retrieval and lifecycle

Define short database operations for loading context, admitting work, saving a
completed initial result, committing a chat reply/revision and observing work
status. Provider calls occur between those operations, outside their transactions.
The revision save must atomically associate its messages/result and advance the
current pointer only for the expected work and base revision. Failure rolls back
that advancement and any inconsistent partial result.

Define durable pending/failed message behavior separately from accepted replies.
Choose whether unsuccessful submissions appear in saved conversation, and how a
retry is linked to the original user action without creating a duplicate accepted
turn. Retaining previous versions does not require a version-browser or restore UI.

Provide deterministic itinerary/revision/conversation retrieval for direct page
entry and refresh, including ordering or pagination rules if history is bounded.
Keep retrieval independent of generation allowance. Distinguish a missing owned
record from temporary storage failure without exposing another owner's existence.
Deleting or evicting a recommendation must not cascade into saved itineraries.

Set retention/deletion rules for itineraries, revisions, conversation and failed
attempt metadata, including account deletion and any existing owner cleanup flow.
Hand off documented operations and transaction guarantees to 3.5/3.8. Verify
rollback, stale-base rejection, owner relationships and source-eviction survival
before relying on those operations in the UI.

**Completion:** The backend can save and retrieve owned inputs, itineraries,
revisions and conversation history with consistent associations and failure
rollback. Stage 3.8 can use these operations without inventing separate chat storage.

## Stage 3.5: Initial generation backend

**Dependencies:** Stage 3.0's full-profile retrieval, Stage 3.2's initial provider,
Stage 3.3's saved-selection operations and Stage 3.4's storage. Final UI styling
is not a prerequisite.

Coordinate the initial generation process:

1. Verify the owner and source recommendation set; retrieve that set's complete
   original form answers from 3.0 and its confirmed selections. Check that every
   selected place belongs to that same set. Do not substitute the latest Form.
2. Identify this generation request and resolve existing work for the same inputs
   and action, so duplicate clicks or callers do not create duplicate work.
3. Build and count the complete provider input using the agreed Stage 3 budgets.
4. Recheck the intended inputs when admitting work and reserving allowance; keep
   database transactions separate from the provider call.
5. Generate using the inclusion prompt and validate the agreed day/block
   structure, then persist the itinerary with its input snapshot. AI additions may
   fill gaps; feasibility-driven omission of selected places is accepted without
   a hard output-coverage check.
6. Finalise the attempt and account for known usage, preserving previous results
   when generation, validation or saving fails.

Reuse established authentication, allowance and recovery behavior where suitable.
Review recommendation-specific assumptions before reusing existing SQL functions;
an itinerary is not a recommendation row. Agree whether the two stages share an
allowance and enforce the resulting rule consistently across concurrent calls.

Expose the protected server flow to the UI with clear completed, in-progress,
insufficient-allowance and failure outcomes. Agree how input edits and cancellation
interact with active work before enabling those interactions.

### Request identity and admission

Identify work using the verified owner, source set, confirmed selection version
and initial-generation action. Repeated delivery of the same action follows its
existing attempt or saved result. Resolve the owner's current itinerary and compare
its source recommendation ID with the requested source. No current itinerary means
initial generation; a matching source means an update; a different historical source
means a new itinerary that replaces the old one only after successful saving. Recheck
the expected current itinerary/version at admission and saving so delayed work cannot
replace a newer accepted itinerary. A new action UUID does not permit a second saved itinerary.
Preserve the prior conversation until replacement succeeds, then replace it with
the new itinerary's context. A superseded source has no old itinerary to restore.
Neither a recommendation request ID nor matching place names is sufficient to
identify this Stage 3 action.

During preparation, retrieve and validate the full source snapshot and confirmed
places. Before admission, recheck that the action still targets those inputs and
the required source data remains available, and that the expected current
itinerary still matches. Recheck that identity/version when finalizing; late work
must not supersede another accepted replacement. Atomically claim work and reserve
allowance, then call the provider outside the transaction. Competing callers must
resolve the same admitted work instead of making additional provider calls.

Validate the output structure after generation. Selection inclusion belongs in
the provider prompt; do not reject, retry or mark an otherwise valid plan failed
solely because it omits selected places that cannot feasibly fit. No output
reference map or coverage validator is required. Save the completed itinerary
and its original inputs through 3.4, then finalize the attempt and settle usage
under the chosen accounting policy. Recheck work identity/expiry so a cancelled,
expired or superseded attempt cannot publish a late result.

### Server boundary and recovery

Expose a protected mutation for generation and non-generating retrieval/status
operations for follow-up. Define browser-safe request/response schemas, status
mapping, no-store behavior and sanitized failures. Reject forged source/selection
references and derive ownership from the existing authenticated session. The
provider configuration and quota calculations remain server-only.

Use the [Stage 2 protected flow](../stage-2/generation-http-api.md) as a reference,
but document Stage 3's own request scope, maximum duration, observation budget and
recovery behavior. Source-snapshot failure, stale selection, quota refusal,
counting failure, provider failure and failed persistence need distinguishable
outcomes. Do not silently substitute current preferences or automatically loop
through paid retries to recover them.

A client timeout or lost response does not prove generation failed. Re-read the
exact action/work before another attempt, and return persisted completion if it
already succeeded. Document known versus unknown usage, settlement errors and
when a retry is permitted. Hand off the browser contract, follow-up operations and
input-edit/cancellation policy to 3.6; verify duplicate admission, late completion,
invalid output and saved-result recovery with controlled provider responses.

**Completion:** Generate itinerary invokes the protected flow and either returns
the persisted itinerary, follows existing work or reports a recoverable outcome
without losing the confirmed selection or previous saved output.

## Stage 3.6: Dedicated itinerary page and initial milestone

**Dependencies:** Stage 3.1 for UI development against worked examples. Stages
3.3–3.5 supply the connected selection, storage and generation workflow.

Give the itinerary its own page. Display its days/dates and morning, afternoon and
evening activities using the agreed contract, making selected places and AI
additions distinguishable. Plan the page layout to accommodate a clear chatbot,
which becomes functional in 3.7–3.8. A visual prototype can be prepared while
backend work continues.

Connect Generate itinerary to the protected initial-generation flow and the
dedicated page. Show loading, saved output, quota guidance and recoverable failures.
Reuse the existing visual theme, responsive conventions and accessible controls.
Refreshing saved content should use retrieval rather than generation.

Retrieve the owner's current itinerary ID, source recommendation ID and version
to choose the action. A matching viewed source shows **Update itinerary**; no
itinerary or a different source from History shows **Generate itinerary**. A
different-source success opens the new itinerary and replaces the old one;
failure keeps the existing result. A replacement confirmation screen remains a
separate UI decision.

Verify the first complete journey before live chatbot integration: select and
persist places, generate an itinerary using the feasibility-aware inclusion prompt, display it
on its own page, and refresh to retrieve the same saved output without another AI
call. Include ownership, duplicate-click, quota and failure recovery checks relevant
to this journey, preserving selections and previous output when an attempt fails.

### Page entry and state model

Choose the itinerary route and navigation contract here. Carry the exact owned
itinerary/action identity from generation into navigation, and support direct URL
entry, refresh and return visits. A route parameter identifies what to retrieve;
it is not proof of ownership. Do not display a different owner's record or replace
a missing requested itinerary with an unrelated latest result.

Design empty/not-yet-generated, initial loading, in-progress work, completed,
unavailable/missing and recoverable-error states. Keep a previously saved result
readable when another authorized action is running or a status read fails.
Distinguish retrying a read from retrying generation. Follow existing work using
3.5's status contract and observation limits; mounting or refreshing a saved page
must not itself initiate a provider call.

### Rendering and first milestone evidence

Render ordered dates/days and the agreed blocks, including empty/free-time blocks
and any practical remarks supported by the contract. Make the selection and AI
suggestions understandable without promising all selected places will appear.
Keep long place names, notes and practical
constraints readable at narrow widths. Decide how the page exposes original trip
context and source-set provenance without implying that later Form changes were
applied.

Provide accessible day headings, keyboard navigation, focus handling after
generation/navigation, and announced progress/errors. Reserve an understandable
location for the chatbot; do not present an unwired composer as working chat.
UI examples may drive design before live backend integration, while the production
page loads persisted owned content.

For the milestone handoff, record a journey starting from an older retained
recommendation set after the current Form has changed. Confirm the generated
itinerary uses that set's original notes/preferences, receives the confirmed
selection in its prompt and survives refresh without generation. Include an
accepted plan with infeasible selected places omitted. Record desktop, tablet and
mobile checks, quota/failure recovery and any unresolved deployment prerequisites.
This is the first complete delivery checkpoint before live chatbot integration.

### Stage 3.6.3: JSON export and import

Add this slice after the existing 3.6.1/3.6.2 UI-only work, using the 3.1 file
contract amendment and 3.4 storage operations. It requires real saved-data
integration; preview controls alone do not complete import/export.

- Export the current saved itinerary using `itineraryFileSchema`:
  `{ formatVersion: 1, itinerary }`. This plan-only file includes no form/place
  snapshots, identities or conversation history and is separate from AI responses.
- Validate imported file version, size and contents before changing saved state.
  Show the proposed plan and make the replacement action explicit. An accepted
  import requires an existing owned itinerary/chat and updates its plan/version
  through a guarded, atomic save, retaining its context and history. A cancelled/invalid import or failed save leaves the current plan
  intact. File-supplied identities never grant ownership or source access.
- Export/import makes no AI call, does not consume generation allowance, and does
  not save a new Stage 1 form or alter recommendation sets. Refresh retrieves the
  accepted imported plan without generation. Do not silently populate missing
  context from the latest Form or assume that a file restores provider memory.
- Verify export/import round-trip, unsupported versions, malformed/oversized
  files, owner isolation, replacement races and preservation after failed saves.
  Cover desktop/mobile and keyboard-accessible file controls.

**Completion:** Milestone 1 works end to end on desktop, tablet and mobile. The
dedicated page displays the saved itinerary after refresh, with clear generation
progress/failure handling and JSON export/import. A live chatbot is not required
to complete this milestone.

## Stage 3.7: Chatbot discussion and refinement UI

**Dependencies:** Stage 3.1's message/revision contract and Stage 3.6's page. Use
worked examples for UI development; Stage 3.8 supplies live chatbot behavior.

Add a clearly visible chatbot to the dedicated itinerary page. Users can ask
questions, discuss the plan and request changes. Show submitted messages, assistant
replies and which itinerary revision is displayed. A discussion-only response
leaves the current itinerary in place.

Display validated, successfully saved revisions automatically without a separate
approval action, preserving previous successful versions. Allow one active chatbot
request per itinerary. Explain that selected places guide the AI through its
prompt and that feasibility may require omissions; the UI must not promise hard
inclusion or treat an omitted place alone as a generation failure.

Allow users to discuss and change dates through the chatbot without saving a new
Stage 1 form. Make significant itinerary changes understandable in the assistant's
reply. Later form saves do not automatically update this page's existing itinerary.

Show chatbot progress, quota guidance and recoverable failures. During a request,
keep the last successful itinerary readable and preserve the user's message for
retry if the request fails. Associate replies with the intended itinerary/revision
so delayed responses cannot replace a newer result or another owner's content.

Reuse accessible controls, responsive conventions and the existing visual theme.
Load saved conversation after refresh without repeating the provider call.

### Composer, messages and revision updates

Design the chatbot as a clear part of the itinerary page, with a visible message
history and composer on desktop and an accessible layout on smaller screens.
The itinerary and conversation must remain easy to move between. Decide focus,
scrolling and new-message announcements so an automatic itinerary update does not
discard the user's reading position or unexpectedly move keyboard focus.

Validate message text against 3.1's limits and distinguish an unsent draft, a
submitting message, server-acknowledged work, a saved reply and a failed action.
Do not show a local optimistic message as durably saved before acknowledgement.
Preserve the user's text on rejection or failure and give a clear recovery action
without duplicating a turn that may already have completed on the server.

Disable conflicting submissions while the itinerary has active chat work, including
work observed from another tab. A discussion reply appends conversation and leaves
the displayed revision unchanged. A validated saved revision updates the page
automatically, with its associated assistant explanation and revision identity.
No Apply changes confirmation is required. If earlier revisions are retained only
in storage, do not imply a restore control exists.

### Retrieval, errors and handoff

Restore saved conversation and the current revision together through 3.4's read
operations. Scope pending UI state and responses to the owner, itinerary, message
and intended base revision. Navigation, source-set changes and Auth changes must
invalidate responses that no longer belong to the displayed itinerary.

Show quota refusal, stale-base/conflicting work, infeasibility, temporary storage
failure and provider failure with the agreed recovery paths. Preserve readable
saved content; a generic error must not clear the itinerary or conversation.
Use accessible status feedback and avoid silently retrying a failed chat call.

Hand off UI examples for discussion, clarification, an activity move, a date
change, an active turn and a failed/ambiguous submission. Verify keyboard/mobile
use, refresh during work, delayed replies and owner changes against controlled
responses before connecting the live 3.8 operations.

**Completion:** Users can discuss and refine the itinerary through the chatbot,
understand whether the itinerary changed, and retrieve the saved conversation and
current revision on desktop, tablet and mobile.

## Stage 3.8: Chatbot and refinement backend integration

**Dependencies:** Stage 3.2's chatbot/refinement provider, Stage 3.4's itinerary/chat
storage and Stage 3.5's generation/accounting foundation. Integrate with the UI in 3.7.

Load the verified owner's intended current itinerary/base revision and relevant
conversation, then pair them with the new message. Do not send original form or
selected-place JSON as Chat inputs. Do not
load the latest Stage 1 Form as replacement context or synchronise chat edits back
to it. Use persisted state to establish ownership and revision identity rather
than trusting a browser-supplied
itinerary or transcript as authoritative.

Build the chatbot prompt with the current itinerary, relevant conversation and user
message. Apply the same counting, admission, duplicate-work and usage-accounting
rules as initial generation. Apply the same prompt-based inclusion rule to
refinements: prioritise selections where feasible, with no hard output-coverage gate.

Permit date changes through the conversation without requiring a new form or
equality to the original snapshot's dates. Continue to validate the revised date,
day and block structure normally and retain the unchanged original input snapshot.

Validate discussion replies and any revised itinerary through their agreed
contracts. Persist conversation messages and revisions through 3.4's operations;
a validated revision becomes current automatically only after successful saving.
A discussion-only reply saves conversation without creating an itinerary revision.
Preserve the previous successful revision on failure. Enforce one active chatbot
request per itinerary, including callers from different tabs. Handle competing or
delayed requests against their actual base revision rather than overwriting a
newer current result.

Storing conversation history does not require sending every stored message to
Gemini. Choose the provider's context window in 3.2 and count the material actually
sent. Support discussion and clarification replies without requiring an itinerary
change; define their exact response shapes in 3.1.

### Turn admission and prompt preparation

1. Validate the chat action and verify the owner's access to its itinerary and
   requested base revision. Resolve a repeated message/action to its existing work
   or saved reply before admitting another paid attempt.
2. Load the current output and relevant saved messages; do not resend the original
   form or selected-place inputs. Apply 3.2's bounded context policy. The current revision and accepted
   conversation changes, including new dates, must not be undone by blindly
   treating the original profile as newer instructions.
3. Count the full prepared provider input. In a short transaction, recheck the
   expected current revision, claim this itinerary's single active turn and
   reserve allowance. Competing tabs/callers receive an existing-work or stale-base
   outcome; a browser button being disabled is not sufficient enforcement.
4. Execute the provider call outside the transaction with the selected deadlines
   and validated response contract. Treat stored place descriptions and previous
   AI replies as context, distinguishable from the new user message and application
   rules.

### Reply validation and atomic acceptance

For a discussion/clarification reply, validate and save the associated conversation
without creating or advancing an itinerary revision. For a revision reply, validate
the complete itinerary and date/day/block consistency. Selected-place inclusion
is a prompt instruction subject to feasibility, so missing selected places alone
do not invalidate the revision. An omission-only coverage check or retry is not
part of acceptance; preserve the normal output validation and work/version checks.

Commit the accepted reply, any revision and current-revision advancement through
3.4's operations, guarded by the work identity and expected base revision. A
concurrent replacement must also invalidate late chat/reselection work rather
than allow a write to recreate the superseded itinerary. Return
the persisted result rather than an unsaved provider result. Finalize and account
for the attempt even when the provider consumed tokens but returned invalid output
or persistence failed, following the allowance policy used in 3.5.

Define expiry, cancellation if offered, and crash/timeout recovery for the active
turn. A late completion from expired or superseded work cannot update the current
itinerary or create an accepted duplicate message. Observe durable status after an
ambiguous response before retrying; releasing the active-work claim must not
permit both old and new attempts to finalize successfully.

### Integration and evidence

Expose the agreed protected chat mutation and non-generating status/conversation
reads to 3.7. Include owned itinerary, action/work, base and resulting revision
identities in validated outcomes as needed for association; do not trust client
transcripts or current-revision claims. Keep provider errors, raw prompts and
internal database details out of browser responses and logs.

Verify discussion, clarification, activity/date changes, duplicate messages,
concurrent callers, stale bases, quota refusal, invalid output and failed saves
with controlled provider responses. Separately record any authorized live quality
checks. Confirm that later Form saves leave ongoing chat context unchanged and
that refreshing a completed or active turn retrieves/follows existing work without
repeating the provider call. Hand off the final connected behavior and known
limitations for 3.9's release verification.

**Completion:** A chatbot message produces a correctly associated, validated and
persisted discussion reply or revision result, or a recoverable failure with
previous content intact. Refresh restores the conversation and current revision
without repeating the call.

## Stage 3.9: Integrated verification

**Dependencies:** Stage 3.0 and connected selection, storage, generation, display
and refinement from Stages 3.3–3.8. Review each stage's own completion criteria as
it is implemented.

Verify the complete user journey and the important boundaries:

- Complete original form persistence with recommendation sets, including both
  instruction fields, exact provider-input matching and owner-scoped retrieval.
- Generating from an older retained set after a current form change uses that
  set's original complete answers, and recommendation eviction leaves saved
  itineraries and their copied inputs intact.
- Selection persistence and separation from bookmarks and Form saving.
- One source recommendation set per itinerary, selections across its categories,
  and rejection of selections combined from separate sets.
- One saved itinerary per user: same-source updates retain the ID and advance its
  version; generating from a different historical recommendation creates a new ID
  and replaces the old itinerary only on success. Verify the button choice by source
  ID, fresh form/place copies for each generation, and preservation of the old
  itinerary when replacement fails.
  New recommendations alone do not remove it. Failed or stale replacements and
  late chat/reselection results cannot destroy or recreate superseded content.
- Initial generation without extra instructions, matched input snapshots, the
  selected-place inclusion prompt and acceptance of feasibility-driven omissions.
  AI suggestions can fill gaps in the plan.
- The dedicated itinerary page and morning/afternoon/evening structure.
- Versioned JSON export/import round-trip, validation and owner-scoped atomic
  replacement, with no AI call or generation allowance charge. Invalid/cancelled
  imports and failed saves preserve the current itinerary.
- Saved itinerary, revision and chatbot conversation retrieval after refresh.
- Discussion without itinerary changes, automatic adoption of validated saved
  revisions, preservation of previous versions, one active chatbot request per
  itinerary and rejection of outdated replies.
- Chatbot date changes without a new form save, unchanged original input snapshots,
  and independence of existing itineraries from later Stage 1 preference changes.
- Owner isolation, duplicate generation, quota refusal, expiry/failure and retry.
- Preservation of previous output and user instructions when a call fails.
- Responsive itinerary/conversation controls and clear progress/error states.

### Verification matrix

| Boundary                     | Required observations                                                                                                                                                                                              | Appropriate evidence                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Recommendation full snapshot | All profile fields survive round-trip and later Form replacement; renaming updates only both trip-name copies. Invalid/foreign snapshots are rejected.                                                             | Contract/unit checks, database rollback/ownership checks and a real local retrieval journey. |
| Selection                    | Confirmed selection survives refresh; source switching does not merge sets; pending or failed writes cannot generate from a different selection unnoticed.                                                         | Storage/API checks and browser interactions across two sets and two owners.                  |
| Initial generation           | Exact original profile, selected occurrences and inclusion instruction reach the provider; feasibility-driven omissions are accepted, malformed output fails, and duplicate delivery creates one admitted attempt. | Controlled provider/coordinator checks plus database admission/finalization concurrency.     |
| Initial page                 | Direct navigation and refresh retrieve the requested itinerary; loading, missing, quota and retry states remain distinct; older readable output is preserved.                                                      | Browser journey and desktop/tablet/mobile accessibility checks.                              |
| Itinerary replacement        | One saved itinerary per owner; same-source updates retain identity/chat; different-source success replaces both; stale or failed work preserves current content. | Owner uniqueness and atomicity checks, real database concurrency and cross-tab browser checks. |
| JSON portability             | Export/import preserves the agreed file fields, validates version/size/shape, establishes current-owner access and replaces atomically without a model call. | Contract checks, failed-save rollback and browser round-trip/invalid-file checks. |
| Chat discussion              | Questions/clarifications save messages without advancing the revision; refreshing does not repeat the call.                                                                                                        | Provider-result validation, storage associations and browser conversation reads.             |
| Chat revisions               | Activity/date changes become current after successful saving; original input snapshots and Stage 1 Form stay unchanged.                                                                                            | Contract/semantic checks, transaction checks and an end-to-end revision journey.             |
| Competing/recovered work     | Two tabs cannot admit simultaneous chat turns; stale bases, expired work and late responses cannot overwrite or duplicate accepted results.                                                                        | Real database concurrency, controlled transport failures and cross-tab browser checks.       |
| Ownership and retention      | Owners cannot access each other's records; source recommendation eviction leaves itinerary inputs, revisions and chat usable.                                                                                      | Owner-scoped database/API checks and an eviction/reload journey.                             |
| Existing workflows           | Form saves/drafts, recommendation generation/history, bookmarks, cancellation and quota settlement retain their agreed behavior.                                                                                   | Targeted regression checks and combined checkpoint runs.                                     |

### Checkpoints and reporting

Run each stage's focused verification as it lands. At the 3.6 milestone, exercise
the complete initial flow against the migrated database; at 3.9, repeat the full
flow with discussion, revisions, multi-tab recovery and independent later Form
saves. Use stable fixtures and controlled provider responses for repeatable
failure/concurrency checks. Treat human review of itinerary feasibility and live
provider behavior as separate evidence from deterministic application checks.

Use the existing repository checks as applicable: `npm run lint`,
`npm run typecheck`, `npm test`, `npm run test:db`,
`npm run test:db:concurrency`, `npm run test:e2e`, `npm run test:auth`,
`npm run test:integration` and `npm run build`. Select focused cases during
implementation and run the relevant combined suites at milestone/release
checkpoints. Real-local-Supabase suites and provider evaluations require their
documented prerequisites; record unavailable dependencies and skipped checks.

Produce a verification record covering the schema/application revision, commands,
results, fixtures, real versus simulated services, responsive/browser coverage,
known quality limits and unresolved issues. Do not mark a boundary verified based
only on a matching fixture or an earlier Stage 2 pass. Hosted migrations,
deployment configuration and deployed smoke verification need their own recorded
evidence when a release is performed.

Reuse existing authentication, quota, storage and browser verification where it
applies. Scope routine checks to the changed workflow; use the combined regression
checks at integration/release checkpoints. This documentation update adds no test
implementation or recorded passing result; the checks above are work to complete
with the corresponding implementation stages.

**Completion:** The complete selection → generation → itinerary → refinement
journey works with persisted owned data, clear failures and the agreed selection/revision
rules, while the existing Stage 1 and Stage 2 flows remain functional.

## Open decisions to settle during implementation

- **3.3.2:** Selection display/retrieval when switching recommendation sets. Every itinerary's
  user-selected places must belong to one source set.
- **3.2:** Scheduling/timezone assumptions and quality review of infeasible
  requests. The daily output shape is defined in 3.1. Inclusion is prompt-based,
  and otherwise valid plans may omit places that cannot feasibly fit.
- **3.2/3.5:** Provider/context/output budgets and whether allowance is shared
  with Stage 2; no Stage 3 numerical limits are fixed by this outline.
- **3.4:** Itinerary/revision/conversation retention and the records kept for
  unsuccessful attempts, within the agreed one-saved-itinerary-per-user rule.
- **3.4/3.6.3:** Import file-size bounds and guarded revision saving. The agreed
  version-1 file contains only the plan; import updates an existing owned
  itinerary/chat while retaining its context/history, without an AI call.
- **3.5/3.8:** Edits, concurrent actions and cancellation during generation or chat.
