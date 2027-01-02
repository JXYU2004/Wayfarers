# Wayfarers documentation

Guides are grouped by topic. Start with the [project README](../README.md) to run the app, or the [file guide](architecture/file-guide.md) to understand the codebase.

## Architecture

| Guide                                    | Covers                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| [File guide](architecture/file-guide.md) | Module responsibilities, application data flow, important files and where to make changes. |

## Stage 1: traveller profiles

| Guide                                                       | Covers                                                                          |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [Personalisation inputs](stage-1/personalisation-inputs.md) | All 24 profile keys, field meanings, validation, defaults and storage mappings. |
| [Anonymous authentication](stage-1/anonymous-auth.md)       | Profile ownership, anonymous sessions, saving and retrieval.                    |
| [Draft recovery](stage-1/draft-recovery.md)                 | Browser drafts, saved-profile conflicts, legacy migration and recovery.         |

The [complete profile request example](stage-1/personalisation-example.json) accompanies the input reference and is checked by the validation tests.

## Stage 2: place discovery and AI

| Guide                                                                      | Covers                                                                                                                                                                                            |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Place discovery and AI plan](stage-2/stage-2-recommendations.md)          | Stage 2.1–2.6 roadmap; storage, backend generation/token accounting, automatic browser flow, return/cross-tab checks and retrieval consistency are implemented; historical context is legacy.     |
| [Automatic recommendation workflow](stage-2/automatic-generation-ui.md)    | Browser generation/display decisions, retry guards, return/cross-tab checks and retrieval consistency, save blocking and cancellation database support; cancellation workflow/UI remains planned. |
| [Fresh-generation decision](stage-2/fresh-generation-decision.md)          | Current-form-only generation direction; retained legacy comparator, historical preparation and unchanged database snapshot insertion.                                                             |
| [Recommendation requests](stage-2/recommendation-requests.md)              | Implemented #45 Form request pointer, atomic change tracking, current-request API, version compatibility and trusted lifecycle contract.                                                          |
| [Snapshot comparison policy](stage-2/snapshot-comparison-policy.md)        | Legacy Stage 2.5.1 context selector, scoring formulas, calibration cases and offline tests; retained unchanged for future improvements.                                                           |
| [Gemini terminal runner](stage-2/gemini-runner.md)                         | Standalone Stage 2.2 generation, offline validation, diagnostics and request limits.                                                                                                              |
| [AI token quota table](stage-2/token-allowance.md)                         | Quota schema, defaults, permissions and implemented Stage 2.5.3 reservation/refund behavior.                                                                                                      |
| [Original Gemini evaluation](stage-2/gemini-evaluation.md)                 | Four owner-reported live experiments and their quality limitations.                                                                                                                               |
| [Token optimisation evaluation](stage-2/gemini-optimisation-evaluation.md) | Separately recorded A + B experiment, verification and Stage 2.2 completion review.                                                                                                               |

Start with the [AI integration roadmap](stage-2/stage-2-recommendations.md#ai-integration-roadmap). The [implemented Stage 2.1 contract](stage-2/stage-2-recommendations.md#using-the-implemented-contract-28) provides the fixed prompt, request preparation, response schema and worked example. [Four experiment profiles](stage-2/stage-2-recommendations.md#experiment-profiles-29) cover contrasting preferences and destinations; Stage 2.2's standalone integration and evaluation are complete. Stage 2.5.1's historical selector and #46's historical preparation are retained as legacy code. Stage 2.5.2 also exposes [newest-completed metadata/content reads](database/recommendation-storage.md#newest-completed-read-api-stage-252-44), saved-change resolution and request-checked Form loading; it does not generate results or connect the sample dashboard.

The [save/dashboard rules](stage-2/stage-2-recommendations.md#agreed-save-and-dashboard-behavior-planned) cover automatic recommendations-page entry for returning owners with completed sets, newest-created completed display, unchanged-save retrieval and a new generation for every saved change, including returning to a historical configuration. Stage 2.6.1–2.6.2 implement entry, saved-change navigation, generation and display; #56/#57 and 2.6.3.1 add return/cross-tab checks and retrieval consistency. Stage 2.5.2 supplies authenticated existence/latest-result lookup and resolution. New generation uses only the complete current form; snapshot insertion stays unchanged for future improvements. Stage 2.6.3.2 adds save blocking and cancellation database support; cancellation workflow/UI and final integrated verification remain pending.

The [implemented #45 tracking](stage-2/recommendation-requests.md) compares against existing `Form.json`, preserves a current request pointer across unchanged Form replacement and adds one small request/status table. It avoids duplicate full-JSON baseline storage and legacy recommendation backfill; an existing Stage 1 profile gets its initial request once when resolution needs it. The current-request endpoint resolves status/results without making a model call.

## Stage 3: itinerary and refinement

| Guide                                                               | Covers                                                                                                                                                                      |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Itinerary roadmap](stage-3/stage-3-itinerary.md)                   | Stage 3 implementation stages, dependencies and completion criteria.                                                                                                        |
| [Itinerary contracts and decisions](stage-3/itinerary-contracts.md) | The eight contract boundaries, null conventions, itinerary format, reselection policy and prompt-based selected-place inclusion with feasibility-driven omissions accepted. |

The [itinerary page UI](stage-3/itinerary-page-ui.md) documents the sample-only
`/itinerary/preview` route, component inputs, responsive layout and #79 verification.
The [itinerary UI states](stage-3/itinerary-ui-states.md) cover the controlled
`/itinerary/preview/states` examples, callbacks and remaining live integration work.
The [initial itinerary experiment](stage-3/initial-itinerary-experiment.md) describes
the offline runner, baseline prompt/provider and recorded authorised live baseline.
The [initial prompt review](stage-3/initial-itinerary-prompt-review.md) preserves v1
and documents the v2 candidate, four offline cases and its first live comparison.
The [v3 timing and evening review](stage-3/initial-itinerary-v3-review.md) describes
the candidate, preserved v1/v2 evidence, offline checks and its first live comparison.
The [v4 practical-commitments review](stage-3/initial-itinerary-v4-review.md) covers
explicit access reminders, long lunches, breaks and airport buffers, with prior
versions/results preserved, offline checks and the first authorised live comparison.
The [v5 evening and break review](stage-3/initial-itinerary-v5-review.md) covers
specific optional evening destinations and one daily break reminder while retaining
v4's practical details, with prior evidence preserved and offline checks completed.
Its first authorised Kyoto result and v1–v5 comparison are recorded in that guide.
The [v5 representative acceptance review](stage-3/initial-itinerary-v5-acceptance-review.md)
adds the three remaining live cases, measured usage and the #67 criteria review
with v5 accepted by the user. Its known limitations are recorded in the
[initial-itinerary follow-up register](stage-3/initial-itinerary-follow-up-work.md).
The [follow-up itinerary experiment](stage-3/follow-up-itinerary-experiment.md)
provides minimal offline examples and an authorised, in-memory terminal chat for
discussion, clarification and itinerary revisions.
The [reselection experiment](stage-3/reselection-itinerary-experiment.md) extends
that provider with structured same-source place updates, three offline samples
and preservation of the previous successful plan on failure.
Its [live acceptance review](stage-3/reselection-itinerary-acceptance-review.md)
records the three authorised responses, session-state preservation, offline
failure replays and the user’s acceptance of #69 with documented limitations.
The [reselection follow-up register](stage-3/reselection-itinerary-follow-up-work.md)
records stronger routing samples, timing/access qualification and reply accuracy
work, with context strategy and application integration kept in later stages.

## Database

Read these guides in order when following the Form persistence implementation.

| Guide                                                   | Covers                                                                  |
| ------------------------------------------------------- | ----------------------------------------------------------------------- |
| [Form schema](database/form-schema.md)                  | Tables, relationships, ownership, field mappings and migration rollout. |
| [Full Form saves](database/form-factories.md)           | SQL factories, atomic profile replacement and the save contract.        |
| [Application integration](database/form-integration.md) | Application-to-database mapping, verification and security checks.      |
| [Selective Form updates](database/form-components.md)   | Individual field updates, relational synchronisation and timestamps.    |

[Country catalogue and trip names](database/countries.md) documents the country migration, required trip name and optional startup seeding.

[Recommendation storage](database/recommendation-storage.md) documents the implemented Stage 2.4 snapshots, owner-scoped save/load operations, three-set LRU retention and independent bookmarks, including migration deployment limitations.

## Setup and deployment

| Guide                                                          | Covers                                                                                                                |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| [Local Supabase](setup/local-supabase.md)                      | Local services, integration testing and stopping/resuming the stack.                                                  |
| [Hosted Supabase](setup/hosted-supabase.md)                    | Hosted project setup, migrations, credentials and deployment configuration.                                           |
| [Gemini API](setup/gemini-api.md)                              | Private local configuration, API key protection and hosting configuration guidance.                                   |
| [Vercel readiness audit](setup/vercel-deployment-readiness.md) | Recorded Stage 2 deployment checks and release steps; a historical audit rather than a fresh deployment verification. |

## Operations

| Guide                                                                | Covers                                                                             |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [Save limits and profile retention](operations/profile-retention.md) | Rate limiting, activity tracking, anonymous-profile expiry and cleanup scheduling. |
