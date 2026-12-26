# Stage 2: place discovery and AI plan

Open `/recommendations` directly while running the app, or use **Explore places** in the survey navigation. Ordinary `/` entry now checks the existing verified identity and newest-completed metadata, redirecting owners with retained results to `/recommendations`. The survey's submission flow is unchanged. Dashboard branding, **Trip preferences** and recovery links open `/?edit=preferences`, bypassing the entry redirect. See [the Vercel readiness audit](../setup/vercel-deployment-readiness.md) for deployment status and release steps.

Issue #50 implements this returning-user routing. Visitors with no session and verified owners without retained completed sets keep the survey. Failed identity/metadata checks offer retry rather than proving empty history; lost identities retain explicit recovery and their drafts. Entry inspection creates no Auth identity, loads no recommendation content, generates nothing and does not touch LRU or quota. After navigation, Issue #54 loads the newest saved collection for display through the existing access-touching content endpoint.

## Current behaviour

- Eight categories from the owner's newest-created retained completed collection, with descriptions, tags and personalised reasons. Empty categories are supported. The [quota implementation](token-allowance.md) supports Stage 2.5.3's server coordinator; the dashboard invokes it through the protected API for verified saved changes.
- Three favourite categories appear first and open; remaining categories keep their default order and start closed. Each section can be toggled independently.
- The sticky desktop sidebar becomes a horizontally scrollable category bar on tablet/mobile. Navigation opens the destination section before scrolling, focuses its toggle and highlights the active category. Document scrolling updates the highlight.
- Each section has a separate single-row card rail with native touch/trackpad scrolling, keyboard Left/Right support, a thin scrollbar and Previous/Next controls that disable at the boundaries.
- Place images use eight bundled, category-themed SVG illustrations. They are explicitly labelled illustrative previews, not photographs of the named places. Missing images fall back to a neutral illustrated panel. No remote image or image-generation service is used.
- Styles reuse Stage 1's DM Sans, warm neutrals, sage accents, Lucide icons and branding. A CSS Module isolates new styles from the survey. Reduced-motion preferences are respected.

## Favourite categories and destination integration

After hydration, `RecommendationExperience` retrieves the verified owner's saved profile through `GET /api/trips` and validates it with `savedProfileSchema`. `preferencesFromSavedProfile` in `src/lib/recommendations/preferences.ts` maps those answers into dashboard preferences. Browser drafts do not override the saved profile.

The adapter reads `profile.topInterests`, **not** numerical interest scores. Stage 1 appends stars to this array in selection order; it does not implement a separate ranking control. Stage 2 preserves that array order. `stageOneCategoryMap` in `categories.ts` explicitly translates Stage 1 identities to Stage 2 identities, including `photography` → `sightseeing`. No Stage 1 field, type, name or persisted value is changed.

When no saved profile is available, `unavailablePreferences` supplies no starred interests or destinations, so categories use their default order and start closed. The UI explains missing profiles or read failures. Retained content remains readable independently of the current Form. Saved destinations appear in the trip summary when available.

Stage 1 clears its submitted draft revision after a confirmed database save. The saved-profile endpoint is described in [the integration guide](../database/form-integration.md). The dashboard retrieves saved preferences and generates only for a verified generation-required request.

The collection notice shows the saved trip name and creation time. No static places replace missing or failed reads. See [saved-results UI](saved-results-ui.md) for the mapping and distinct empty/error states.

## Saved-content connection

`RecommendationExperience` validates `GET /api/recommendations/latest/content` and adapts its saved response into the dashboard. Current saved-change status comes separately from metadata-only `GET /api/recommendations/resolve`, preserving #52's owner/request safeguards without loading an unrelated result. Stage 2.4's storage, Stage 2.5.2's reads and Stage 2.5.3's coordinator remain unchanged. Issue #53 exposes generation through the protected HTTP API; Issue #55 connects its [automatic browser workflow](automatic-generation-ui.md), with bounded status observation and explicit retries. The context selector remains legacy code.

The public frontend contracts live in `src/types/recommendations.ts`. The pure `recommendationsFromResult` adapter maps all eight AI category IDs to existing frontend IDs and adds personalised reasons. Generated occurrence keys identify view items only. The AI schema and database identities are unchanged.

## AI integration roadmap

Planning began on 6 December 2026. Stages 2.1–2.3 are implemented: the AI contract and four experiment profiles, the standalone Gemini provider/terminal runner and saved-profile dashboard preferences. See the [runner guide](gemini-runner.md), [original live evaluation](gemini-evaluation.md) and [optimisation evaluation](gemini-optimisation-evaluation.md) for the completed experiment and its quality limitations. Stage 2.4's storage/LRU operations and Stage 2.5.1's [context comparison](snapshot-comparison-policy.md) are also implemented. Stage 2.5.2 supplies newest-completed reads (#44), saved-change/work resolution (#45) and server-only historical-context preparation and handoff (#46). Under the [fresh-generation decision](fresh-generation-decision.md), the comparator and historical preparation remain as legacy code; new AI calls will use only the complete current form. Request-checked Form loading and database snapshot insertion remain in use for the planned generation path. Issue #36 supplies only the quota schema. Backend generation and token enforcement (2.5.3) are implemented; Stages 2.6.1–2.6.2 connect automatic save-to-results generation and display; Stage 2.6.3 recovery remains planned. Repository completion does not establish that migrations have been applied to an existing database.

Stage 2 gives travellers personalised **recommendation inspiration**: places to consider and reasons they might enjoy them. It does not yet create a scheduled itinerary, routes or bookings. Suggestions should still refer to real places within the requested destinations; the experiment must evaluate accuracy as well as presentation.

| Stage                                                                                       | Work and intended result                                                                                  | Dependencies                                                                                 |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [2.1: Define the AI contract](#stage-21-define-the-ai-contract)                             | Fixed prompt, all 24 input fields, eight-category output schema, sample profiles and an example response. | None.                                                                                        |
| [2.2: Build the standalone AI experiment](#stage-22-build-the-standalone-ai-experiment)     | A terminal runner calls the selected LLM with sample profiles and displays or saves validated JSON.       | Stage 2.1; experiment results may lead to contract revisions.                                |
| [2.3: Connect Stage 2 to the saved profile](#stage-23-connect-stage-2-to-the-saved-profile) | Saved destinations and starred interests drive dashboard preferences.                                     | Independent of the AI stages; reuses existing saved-profile retrieval.                       |
| [2.4: Add recommendation storage](#stage-24-add-recommendation-storage)                     | Owner-scoped snapshots, access timestamps and LRU retention of three completed sets.                      | Stage 2.1 defines the shape; finalise storage after Stage 2.2 confirms suitable output.      |
| [2.5: Build the generation endpoint](#stage-25-build-the-generation-endpoint)               | Compare snapshots, resolve/reuse results and generate with context and token enforcement.                 | Stages 2.2 and 2.4; frontend work in Stage 2.3 is not required.                              |
| [2.6: Connect the automatic experience](#stage-26-connect-the-automatic-experience)         | Automatic save-to-results flow with input-scoped dirty state, reuse and recovery.                         | Stages 2.3 and 2.5, with duplicate-generation protection before enabling automatic requests. |

These stages do not all need to run sequentially. Stage 2.3 can proceed alongside Stages 2.1–2.2, and storage design can begin once the contract is defined. The immediate AI experiment spans Stages 2.1 and 2.2; review its results before connecting live generation to the application.

### Numbered substeps and dependencies

| Step  | Goal                                          | Dependencies                                                                                                                            |
| ----- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 2.4.1 | Generation identity and immutable snapshots   | 2.1 output contract, existing Auth ownership and agreed snapshot shape; confirm the result shape against 2.2 before finalising storage. |
| 2.4.2 | Access timestamps and three-set LRU retention | 2.4.1 records and owner-scoped load/save operations.                                                                                    |
| 2.5.1 | Snapshot comparison for context selection     | Legacy implementation over the 2.4.1 version-1 snapshot; retained unchanged and not required by fresh generation.                       |
| 2.5.2 | Resolve saved results and existing work       | 2.4.1, 2.4.2, 2.5.1 and existing authenticated saved-profile retrieval.                                                                 |
| 2.5.3 | Generate, persist and account for tokens      | 2.2 provider, 2.4.2 storage/LRU, 2.5.2 resolution and the quota table from #36.                                                         |
| 2.6.1 | Save/navigation and input-scoped dirty state  | 2.3 saved-profile integration, #45's current-request identity/response contract and the protected generation path in 2.5.3.             |
| 2.6.2 | Automatic resolution, loading and display     | 2.6.1 and completed 2.5.3, including token enforcement and duplicate-generation protection.                                             |
| 2.6.3 | Refresh, multiple tabs and eviction recovery  | 2.6.1, 2.6.2 and 2.4.2 access/eviction behavior.                                                                                        |

The 2.4 storage is available for backend integration; the 2.5.1 comparator is retained as legacy code and is not a dependency of fresh generation. Frontend state/navigation work in 2.6.1 can be prepared alongside 2.5.3 once its input and response contracts are agreed. Automatic generation requests must remain disabled until 2.5.3 is complete. Each substep below states its detailed dependencies and completion criteria.

### Agreed save and dashboard behavior (planned)

Issue #50 implements ordinary entry/edit navigation. Issue #51 adds confirmed-save navigation, server request resolution and separate owner-scoped recommendation state. Issue #54 renders saved results independently of current request metadata. Issue #55 connects automatic generation, bounded observation, quota guidance and explicit retry. Stage 2.6.3 cross-tab/eviction recovery remains separate.

- Opening the app at its default entry automatically takes a verified owner with retained completed recommendations to `/recommendations`. They do not need to open the survey or click **Explore places** first. Stage 2.5.2 supplies the owner-scoped existence/latest-result lookup; Stage 2.6 uses it for navigation. Users without a verified completed result keep the existing survey entry, and opening must not create an anonymous identity. Authentication/storage failures retain explicit retry/recovery behavior rather than being treated as confirmed absence.
- Explicit **Trip preferences** navigation opens `/?edit=preferences` for returning users. This edit intent bypasses the ordinary-entry redirect while retaining identity checks, saved-profile restoration, draft choices and session recovery. Dashboard branding and recovery links use the same URL.
- Opening or refreshing the dashboard displays the authenticated owner's most recently created retained completed generation. Select by `created_at` descending, with a deterministic UUID tie-breaker. `last_accessed_at` controls LRU retention only; viewing an older set does not make it the newest created set. Read the chosen set through the access-touching owner load operation.
- Saving identical normalized profile answers does not create a new generation request. If those saved answers are already resolved, retrieve the existing completed result without another Gemini call or reservation. If their generation is pending or failed, keep the unresolved state and follow or retry that same saved-change request.
- Every successful save that changes normalized profile answers relative to the immediately preceding saved answers creates a new generation request, even if the answers equal an older historical configuration. Compare the complete profile, including budget, exclusions and companions; changes to save timestamps alone do not count. Unsaved edits do not create requests.
- Economic budget → save Set A; premium budget → save Set B; economic budget again → generate Set C. Set A must not fulfill the third request merely because its input values match. An unchanged save after C completes retrieves C. New calls remain subject to quota and failure handling.
- A changed-profile request uses only the complete current form for fresh generation. Historical-context selection/preparation stays as legacy code; completed saves still populate the existing snapshot fields for future improvements.
- The dirty flag records whether the current saved-change request has a completed result. Displaying the newest older generation while a changed request is pending or has failed does not clear dirty. Return display identity separately from current request status so the dashboard can show existing recommendations and explain that updated recommendations are still pending or unavailable.

Request identity distinguishes separate saved changes, including A → B → A, while grouping retries, unchanged saves and simultaneous callers for the same change. The implemented [#45 tracking](recommendation-requests.md) compares incoming normalized answers with existing `Form.json` under the owner lock before a full save deletes/replaces that Form. The current request ID is Form metadata carried forward on unchanged replacement; a changed save creates a new ID. One small `recommendation_request` table tracks owner, status and work/result associations without duplicating full survey JSON. No separate JSON-baseline table is added. Issue #55 implements the active-page flow; broader Stage 2.6.3 recovery remains planned.

Unchanged-save retrieval is one behavior spanning two stages: Stage 2.6 maintains the local dirty flag using the server-recognized current/completed request identities and requests existing recommendations when the saved change is already resolved; Stage 2.5.2 determines actual saved changes against `Form.json`, verifies request state and returns the retained result. Stage 2.5.2 does not implement the local-storage flag or navigation, and the browser flag alone does not establish that answers were unchanged or a result is still retained. For example, an unchanged-looking economic form in one tab may overwrite a premium profile saved by another tab; the server must recognize that as a new change.

## Stage 2.1: Define the AI contract

**Dependencies:** None.

Draft the fixed prompt, define the input/output contract and create a Zod schema, sample traveller profiles and an example response. Zod validates actual response structure and value types; it does not verify place accuracy. No live LLM call is needed to complete this stage.

### Using the implemented contract (#28)

The public [`request.ts`](../../src/modules/recommendations/request.ts) entry point exposes `prepareRecommendationRequest(profile)`. Pass the already validated `savedProfile.answers` returned by `loadTravelProfile()`; it serializes `{ profile }` into `input` and returns the fixed `instructions` separately. Profile retrieval already validates the stored JSON, so this helper does not validate it again. For sample files, validate the parsed request once with the existing public `submissionSchema` before passing its `profile` to the helper.

The fixed instructions live in [`prompt.ts`](../../src/modules/recommendations/prompt.ts). The public [`contract.ts`](../../src/modules/recommendations/contract.ts) exposes `recommendationResponseSchema` and its inferred `RecommendationResponse` type. After parsing response JSON, pass the resulting value to `recommendationResponseSchema.parse(...)` or `.safeParse(...)`. All eight categories and all four place fields are required; unknown fields and blank text are rejected. Validation checks structure, not factual accuracy, duplicates or how well a reason matches the profile.

Use the existing [complete sample request](../stage-1/personalisation-example.json) with the [hand-authored response example](recommendation-example.json). This response illustrates one place per category for that profile; it is not model output or a verified collection. The prompt requests one short sentence per description (at most 20 words) and personalised reason (at most 25 words), with the reason linking specific preferences to the place rather than repeating the description. These are generation instructions; the structural schema does not enforce sentence or word counts. **Provisional policy:** category arrays and tag arrays may be empty, counts are unrestricted and tags have no fixed vocabulary. The prompt prefers confident, suitable suggestions over filling a quota. The experiment will inform final coverage and length policies.

Places may repeat across categories, but each place must appear only once across the traveller's three starred categories from `topInterests` (`photography` maps to `attractions_and_sightseeing`). Repetition between a starred and an unstarred category, or between unstarred categories, is allowed. Each category lists a place only once. In the example, Nijo Castle appears in starred culture and unstarred sightseeing; the three starred categories (food, culture and hidden gems) share no places. This is a prompt rule for evaluation during Stage 2.2; the structural schema does not know the traveller's stars.

Run the concise local checks without credentials, a database or model calls:

```sh
npm test -- tests/unit/recommendation-contract.test.ts
```

These checks validate all four complete profile requests, preserve their input data and verify that they use the same fixed instructions. They also cover acceptance of the response example and rejection of missing response fields and incorrect types. Existing profile-validation tests cover malformed requests. The live terminal runner belongs to Stage 2.2.

### Experiment profiles (#29)

Use these four hand-authored requests with the same fixed prompt. Each file contains all 24 fields in the existing `{ "profile": ... }` envelope; validate it with `submissionSchema` before preparing the request. The baseline stays in its existing Stage 1 file.

| Profile                                                            | Key differences                                                                                                                                                                                                                  | Inspect during the live experiment                                                                                                                                                             |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Baseline: Japan + Italy](../stage-1/personalisation-example.json) | Balanced pace; moderate walking; food, culture and hidden gems starred; vegetarian preference.                                                                                                                                   | Look for suitable suggestions across both destinations and reasons linked to those priorities; dietary suitability must not be presented as verified.                                          |
| [Adventure: Kyoto + Osaka](profiles/japan-adventure.json)          | Japan destination and the same dates; packed pace, extensive walking and high nature/adventure scores. Stars are adventure, nature and food; food scores 4 while unstarred photography scores 8.                                 | Compare places and reasons with the relaxed Japan profile: expect more active outdoor choices while retaining the independently starred food preference and excluding theme parks.             |
| [Relaxed: Kyoto](profiles/kyoto-relaxed.json)                      | Two partners; minimal walking, easy activities, late starts and short travel tolerance; culture, relaxation and food starred. Explicitly welcomes Kyoto revisits; excludes strenuous hikes, steep stairs and long walking tours. | Look for gentle Kyoto options with short walking stretches and breaks. Prior visits should not automatically exclude familiar places; the suggestion should explain suitability for a revisit. |
| [Singapore](profiles/singapore.json)                               | Retains the baseline's scores, stars, dates and travel style; changes destinations, trip endpoints and prior-visit context.                                                                                                      | Suggestions should move to Singapore and retain the same food/culture/local-experience preferences, with no Kyoto, Osaka or other Japan recommendations.                                       |

The sample requests now include `tripName` and catalogue-country destinations to match the current Stage 1 contract. Japan profiles retain their city context in trip endpoints and notes. Previously recorded token measurements describe the earlier request contract and are not measurements of these updated inputs.

The existing [worked response](recommendation-example.json) illustrates the baseline only. Local checks validate input and response structure; they do not establish that an AI responds differently or that suggested places are real and suitable. During Stage 2.2, also inspect repeated places across the three starred categories, the allowed overlap involving unstarred categories, and the prompt's one-sentence descriptions (20 words maximum) and reasons (25 words maximum). Keep the provisional count, empty-category and tag policies described above until experiment results support a change.

### Agreed input

Each request contains:

1. One fixed instruction prompt defining the task, the eight categories and the output requirements.
2. One JSON object containing **all 24 top-level Stage 1 profile fields**, preserving their existing names and value shapes.

Keep the instruction prompt separate from the profile data. Use the existing [`TravelProfile` field inventory](../stage-1/personalisation-inputs.md) and [complete sample request](../stage-1/personalisation-example.json); the latter wraps the profile object in `{ "profile": ... }`. The eight interest scores live inside `interests`, so 24 top-level fields include more than 24 individual answers. Preserve both those scores and the separately selected `topInterests`.

Input selection and optimisation are deferred. Stage 2.1 starts with the complete profile rather than deciding which fields to remove. Authentication IDs, database metadata and browser draft state are not part of the 24 profile fields.

### Eight fixed output categories

Every response contains all eight categories, each holding an array of recommended places. The proposed AI JSON keys below match the structure discussed; the existing dashboard uses shorter IDs. Adapt between them when connecting the output to the frontend rather than renaming existing profile or dashboard IDs.

| Category                          | Proposed AI JSON key                | Existing dashboard ID |
| --------------------------------- | ----------------------------------- | --------------------- |
| Nature and Scenery                | `nature_and_scenery`                | `nature`              |
| Food and Drinks                   | `food_and_drinks`                   | `food`                |
| Culture and Heritage              | `culture_and_heritage`              | `culture`             |
| Attractions and Sightseeing       | `attractions_and_sightseeing`       | `sightseeing`         |
| Adventure and Activities          | `adventure_and_activities`          | `adventure`           |
| Shopping and Entertainment        | `shopping_and_entertainment`        | `shopping`            |
| Relaxation and Leisure            | `relaxation_and_leisure`            | `relaxation`          |
| Hidden Gems and Local Experiences | `hidden_gems_and_local_experiences` | `hiddenGems`          |

Suggested category boundaries: nature focuses on surroundings, while adventure focuses on active experiences; culture focuses on cultural or historical significance, while sightseeing covers general landmarks and visitor attractions. Shopping and entertainment covers browsing and lively experiences, while relaxation covers slower, restful experiences. Places can belong to multiple categories when relevant, including hidden gems. Keep places distinct across the three starred categories; overlap involving unstarred categories is allowed.

### Proposed JSON structure

Return one JSON object without surrounding commentary. Each place contains:

| Field                 | Type             | Purpose                                                                             |
| --------------------- | ---------------- | ----------------------------------------------------------------------------------- |
| `place_name`          | String           | Identifies the place; clearer than the ambiguous `Location`.                        |
| `tags`                | Array of strings | Recognisable interests, settings or experiences, such as `Historical` or `Scenery`. |
| `description`         | String           | Describes the place and what makes it interesting.                                  |
| `personalised_reason` | String           | Connects the suggestion to this traveller's profile. **Included in Stage 2.1.**     |

The following is a structural example, not a generated recommendation. Empty arrays keep the example short; the final recommendation count and empty-category policy remain open.

```json
{
  "categories": {
    "nature_and_scenery": [],
    "food_and_drinks": [],
    "culture_and_heritage": [
      {
        "place_name": "Osaka Castle",
        "tags": ["Historical", "Scenery"],
        "description": "A short description of the place.",
        "personalised_reason": "A short explanation connecting this place to the traveller's profile."
      }
    ],
    "attractions_and_sightseeing": [],
    "adventure_and_activities": [],
    "shopping_and_entertainment": [],
    "relaxation_and_leisure": [],
    "hidden_gems_and_local_experiences": []
  }
}
```

The AI response is a separate contract from the existing frontend `PlaceRecommendation[]`. Later integration must flatten category arrays, map category IDs and `place_name` to `name`, assign stable application place IDs, and support displaying `personalised_reason`. The current frontend type does not yet include that field.

**Completion:** An example response passes the Zod schema, invalid examples are rejected, and the prompt and sample profiles are ready for the experiment.

## Stage 2.2: Build the standalone AI experiment

**Dependencies:** Stage 2.1. Revise the contract if the experiment reveals a problem.

The initial provider is Gemini Developer API through `@google/genai`. Credentials and the model ID are configured only through server-side environment variables; see the [configuration guide](../setup/gemini-api.md). The owner reported four successful trials with `gemini-3.5-flash-lite`. Those successes do not establish available free-tier quota, pricing, billing status or future model access for another project.

The **terminal runner**, `scripts/ai-test.ts`, validates one or all four allowlisted fictional fixtures. `npm run --silent ai:test -- --all` performs offline validation; adding `--live` explicitly loads local configuration and calls Gemini sequentially. `src/modules/recommendations/server.ts` combines the profile with the fixed prompt, requests JSON, checks completion and validates the response with the existing Zod schema. Results go to stdout and sanitised usage/timing diagnostics to stderr. There are no automatic retries, repairs or continuations; the batch stops on failure.

Keep generation logic reusable so the runner and the Stage 2.5 endpoint can share it. The experiment should run without the survey, dashboard or recommendation database storage.

### Experiment and evaluation

- Create the fixed prompt, package sample profiles, call the selected provider and inspect the returned JSON.
- Check JSON parsing and validate the response shape with Zod; prompt instructions alone do not enforce a contract.
- Compare contrasting profiles for the same destination to see whether places and personalised reasons meaningfully change.
- Test different destinations, multiple destinations, exclusions and contrasting interest scores/starred interests. Check for out-of-destination places, repeated places within a category or across the three starred categories, unsupported claims and recommendations that conflict with the profile. Allow overlap between starred and unstarred categories and between unstarred categories.
- Observe request time, provider errors and rate limits before deciding how generation should behave in the application.

Two places per category (16 total) was suggested as an initial test setting, but has not been agreed. Other open decisions include equal versus profile-weighted category coverage, when fewer results are acceptable, tag vocabulary and exact text lengths. Input optimisation will follow observations from the experiment.

**Completion:** A repeatable terminal command produces validated recommendations for sample profiles, with observations about quality, response time and failures.

## Stage 2.3: Connect Stage 2 to the saved profile

**Dependencies:** None of the AI stages. The existing profile retrieval is already available, so this stage can run alongside Stages 2.1–2.2.

Replace the legacy v1 browser-draft dependency in `src/lib/recommendations/preferences.ts` and `RecommendationExperience` with saved-profile retrieval. Reuse the public travel-profile interfaces: `loadTravelProfile()` on the server or `GET /api/trips` from the browser. Derive destinations and category ordering from saved answers, preserving the existing interest-to-category mapping.

Handle a missing saved profile, an unavailable database and session/retrieval failures explicitly. Recommendations can remain clearly labelled samples during this stage; saved profile preferences do not make the sample places AI-generated or destination-specific.

**Completion:** The dashboard reflects saved destinations and starred interests, including after Stage 1 clears its submitted draft.

## Stage 2.4: Add recommendation storage

**Dependencies:** Stage 2.1 defines the output shape. Finalise storage with the agreed comparison snapshot below and the completed Stage 2.2 experiment. This stage supplies storage and access operations; Stage 2.5 decides when to reuse results or call Gemini.

### 2.4.1: Generation identity and immutable input snapshots

**Dependencies:** Stage 2.1 output contract, existing Supabase Auth ownership and an agreed comparison-snapshot shape. Confirm the stored result shape against the Stage 2.2 experiment before finalising the schema. Similarity formulas and thresholds are not prerequisites for storing snapshots.

Store generations and their places with owner-scoped access. Give each generation a stable ID and associate it with the authenticated user, independently of the replaceable current Form row. Preserve an immutable creation timestamp and the input snapshot associated with its output.

The agreed comparison snapshot contains:

| Snapshot content         | Intended comparison                                                                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Country                  | Stage 2.5.1 requires the same canonical country-name set, ignoring order.                                                                            |
| Trip start and end dates | Stage 2.5.1 uses inclusive UTC duration and midpoint proximity, with hard eligibility limits and a date component contributing 40% of the raw score. |
| Eight interest scores    | Stage 2.5.1 rejects any per-interest difference above 5; equally weighted score similarity contributes 60% of the raw score.                         |

This comparison snapshot is different from the full 24-field `TravelProfile` currently supplied to Gemini. The legacy Stage 2.5.1 selector uses it only to select historical context, including when compared values match perfectly; fresh generation will skip selection but continue populating the snapshot columns. A new saved change always needs a new generation request, including a return to historical input values. #45 implements identity and prompt/response compatibility for current-work lookup; atomic generation admission and quota protection remain Stage 2.5.3 work. The complete current profile must still be sent to Gemini.

**Implemented storage contract:** Snapshot version 1 stores catalogue-country destinations, departure/return dates and all eight interest scores as columns, with the trip name alongside them. The [acceptance audit](../database/recommendation-storage.md#final-stage-24-acceptance-audit) records verification of stable global UUIDs, immutable provenance, owner isolation and the four Stage 2.2 output fixtures. The [implemented comparison policy](snapshot-comparison-policy.md) defines context selection over that snapshot; the complete Gemini request is unchanged.

The agreed two-table scope also includes owner-scoped bookmark storage: `save_my_place(text, jsonb)` copies a validated place under `auth.uid()`, `delete_my_saved_place(uuid)` deletes only an owned copy, and SELECT RLS supports listing. These database operations preserve bookmarks after recommendation eviction. Bookmark UI/API integration remains separate work.

**Completion:** The owner can retrieve a generation with its stable ID, immutable creation time, output and agreed input snapshot. Replacing the current Form does not destroy or change that generation's provenance.

### 2.4.2: Keep three completed sets using LRU

**Dependencies:** Stage 2.4.1 generation records, owner-scoped load/save operations and completed-generation state. LRU can be implemented and tested with stored fixtures; it does not require the Stage 2.5 endpoint or live Gemini calls.

The [database implementation](../database/recommendation-storage.md) uses stable recommendation UUIDs, a separate owner index, versioned immutable snapshots, owner-serialized eviction and an access-touching owner load. Its trusted-only writer atomically saves completed content with LRU eviction. Stage 2.4 retains the recommendation/bookmark table pair; #45 separately adds request lifecycle metadata. Bookmarks remain independent of eviction. Stage 2.5.2 now wraps newest-result reads, current-request resolution and historical-context preparation. Generation admission and quota handling remain Stage 2.5.3 work. The original storage migration was edited in place; read/request changes use forward migrations. These implementation statements do not establish deployment to an existing database.

Retain at most **three completed recommendation sets per Auth user**. This is a storage-retention rule, not a limit of three Gemini calls. In-progress work and the accounting needed to settle it must not be evicted as completed recommendation sets.

- Keep a separate mutable access timestamp, such as `last_accessed_at`, alongside the immutable `created_at`. Use database time for both; never use the changing access timestamp as the generation's identity.
- Loading a generation for display updates its access timestamp. Inspecting snapshots and retrieving a set only as prompt context do not update recency; context retrieval must not use the access-touching load RPC.
- Save a successful new result and remove the least recently accessed completed set in one owner-serialized transaction. Use a deterministic tie-breaker, such as creation time and generation ID, when access timestamps are equal.
- A failed generation leaves the existing completed sets intact. Delete an evicted set's dependent place records according to the schema, while preserving any lifecycle/accounting records still required by Stage 2.5.
- Eviction never restores spent tokens. Token consumption and retention of recommendation payloads have separate lifetimes.

**Completion:** Successful inserts leave no more than three completed sets per owner, loading updates LRU order, failures preserve existing sets and concurrent writes cannot bypass the cap. Keep database checks focused on ownership, snapshot immutability, access updates, fourth-set eviction and failure/concurrency behavior.

## Stage 2.5: Build the generation endpoint

**Dependencies:** Stages 2.2 and 2.4, plus the quota table from [issue #36](https://github.com/JXYU2004/Wayfarers/issues/36). Issue #36 remains limited to table setup. Complete all three parts below before Stage 2.6 enables automatic requests. Stage 2.3's frontend changes are not required to test this backend.

**Current status:** Stage 2.5.1 is implemented and tested offline. Stage 2.5.2 implements newest-completed reads (#44), saved-change tracking and current-request resolution (#45), and historical-context preparation and handoff (#46). The comparator and historical preparation remain legacy code; fresh generation reuses request-checked Form loading without historical context. Server-only generation and accounting are implemented. Stages 2.6.1–2.6.2 now connect navigation, real saved results and automatic generation.

Keep generation separate from `POST /api/trips`: an AI failure must not undo a successful profile save. Reuse the public travel-profile server interface instead of importing its private storage implementation.

### 2.5.1: Define and test snapshot comparison

**Status:** Implemented over Stage 2.4.1's version-1 snapshot and retained as legacy code. [`selectRecommendationContext(form, candidates, minimumSimilarity = 0.5)`](../../src/modules/recommendations/comparison.ts) returns the best historical generation ID or null. The caller supplies a `TravelProfile` and owner-filtered snapshots; the comparator performs no database access, writes or Gemini calls.

The [comparison policy](snapshot-comparison-policy.md) is the reference for formulas and calibration examples. The implementation requires identical country-name sets, supported snapshot versions, valid dates/scores, no interest difference above 5, midpoint distance at most 30 days and a duration difference within the policy's limit. Eligible candidates receive a combined date/interest score with weights of 40%/60%. The final similarity must meet the configurable minimum (default 0.5); highest unrounded score wins, with ascending UUID breaking ties.

This replaces the earlier separate date-overlap/preference-threshold proposal. It selects context for a new call, even for a perfect snapshot match. It does not authorize unchanged historical-result reuse, fingerprint a full request or identify in-progress work. Trip name, starred-interest order and profile fields outside the snapshot do not affect the score. Historical snapshots stay immutable and context selection does not touch LRU recency.

**Verification:** `npm test -- tests/unit/recommendation-comparison.test.ts` covers 79 cases: calibration examples, hard limits, score boundaries, country-set ordering, invalid/unsupported snapshots, UTC dates, deterministic selection and unchanged inputs. The comparator is called by #46’s server-only context loader. Both are retained as legacy code and will not be connected to the current fresh-generation path; the scoring rules above document their unchanged behavior.

### 2.5.2: Resolve existing results and work for the authenticated owner

**Dependencies:** Stages 2.4.1, 2.4.2 and 2.5.1, plus the existing authenticated saved-profile retrieval interface. This part needs stored-result lookup, access tracking and comparison; live generation and token reservations are connected in Stage 2.5.3.

**Status:** Backend implementation complete. #44 supplies newest-completed metadata/content reads; see the [read contract](../database/recommendation-storage.md#newest-completed-read-api-stage-252-44). #45 adds the Form request pointer, atomic full/selective-save tracking and `POST /api/recommendations/resolve` with missing-profile, generation-required, in-progress and ready outcomes; see the [request contract](recommendation-requests.md). #46 adds request-checked Form retrieval, historical-context selection/reconstruction, a validated server-only handoff and a final request freshness check. Stage 2.5.3 now records pending/completed work; #45 verifies those states with fixtures.

Create the authenticated resolution path. Verify the user and retrieve their saved profile through the public travel-profile server interface. For dashboard opening, select the owner's retained completed generation with the greatest `created_at` (deterministic UUID tie-breaker) and load it for display, regardless of which retained set was last accessed. Return no completed set explicitly when none exists; a saved profile without a result can proceed to initial generation. Resolve any current saved-change request separately: displaying an older completed set does not fulfill a pending changed-profile request.

Supply an owner-scoped existence/latest-result lookup for Stage 2.6's default app-entry decision. A verified owner with a retained completed set should enter the recommendations page automatically. The lookup itself performs no navigation, creates no Auth identity and does not touch access timestamps until a result is loaded for display. Preserve the distinction between no retained result and a failed lookup.

For the retained legacy historical path, inspect only that owner's retained snapshots and pass the saved answers directly to `selectRecommendationContext`; do not insert a preliminary recommendation row. Reconstruct a selected historical `{ categories: { ... } }` response in PostgreSQL using a context-only read that does not touch recency. The current fresh-generation path skips these steps and loads only the current Form matched to its request ID.

The implemented #45 design uses a forward migration and public server/read contracts:

- Compare the complete normalized incoming Stage 1 survey answers with the current `Form.json` under the existing owner lock, before full replacement. Cover selective JSON updates too. Ignore metadata and JSON object-key order; preserve meaningful field/array values. Save and tracking changes share one transaction, so failed saves do not advance request identity.
- Store the current request ID as Form metadata, separate from its survey JSON. Preserve that ID when a full save replaces the Form with unchanged answers. A first new profile save or an actual changed save creates a new owner-scoped request ID, including A → B → A requesting C. The replaceable Form ID and profile-value equality across historical saves do not identify requests.
- Add one small `recommendation_request` table containing request ID, owner, status, optional work/result IDs and required lifecycle/compatibility metadata. It stores no duplicate complete survey JSON merely for comparison. Do not add a `recommendation_profile_state` table or another full-JSON baseline store. Request records survive Form replacement and completed-payload eviction; Auth deletion cleans them up. Enforce same-owner associations and treat an evicted/missing result as unavailable rather than ready.
- Expose authenticated current-request resolution: a completed retained result for this request, matching work in progress, or generation required, with missing-profile/authentication/storage outcomes kept distinct. The newest result shown through #44 remains separate from whether the current request is fulfilled. A local-storage dirty flag is the Stage 2.6 browser hint; the server comparison and request identity remain authoritative.
- No legacy Stage 2 recommendation backfill or historical association reconstruction is required: production is still at Stage 1. An existing Stage 1 Form without a request ID receives one once, atomically, when initial recommendation resolution needs it. Subsequent resolutions reuse that ID; initial request setup does not itself call Gemini or reserve tokens. No migration needs to duplicate every existing profile's JSON into another table.
- Define the trusted lifecycle/work/result association contract and prompt/response compatibility rules for Stage 2.5.3. Verify completed/pending lookup using persisted fixtures; browser callers cannot declare requests pending/completed or attach result IDs. Live generation claims, reservations, provider calls, settlement and interruption recovery remain Stage 2.5.3 work. A read-only lookup alone does not prevent concurrent duplicate calls.

The Form request pointer and request table are implemented. Existing profile validation, ownership, save rate limits, response compatibility and draft-recovery behavior are preserved. The [request guide](recommendation-requests.md) records the exact versioned resolution/lifecycle interface and focused checks. No model calls, token accounting, historical context handoff or browser dirty-state changes are part of #45.

Distinguish these outcomes in the backend contract:

| Outcome                                                               | Action                                                                                                                        | New Gemini generation charge?                                   |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Dashboard opens and retained completed sets exist                     | Return the most recently created completed set for display and report current saved-change status separately.                 | No for display; an unresolved change may still need generation. |
| The same saved-change request already has a retained completed result | Return that result and update its access timestamp. An older request with identical values cannot fulfill a new saved change. | No.                                                             |
| Generation for the same saved-change request is already in progress   | Return its identity/status so the caller can reuse or wait for the same work.                                                 | No additional reservation.                                      |
| The saved-change request needs generation                             | Use the complete current form for fresh generation in 2.5.3; do not select historical context.                                | Yes.                                                            |

An exhausted allowance must not prevent reading an eligible saved result. Legacy snapshot inspection and context-only reconstruction are not LRU touches; use `load_my_recommendation` only for a result being returned for display. Handle a record evicted between inspection and retrieval by resolving again rather than trusting a stale generation ID. Distinguish unauthenticated callers, verified users without a saved profile and temporary authentication/storage failures; an unavailable lookup must not be treated as a confirmed cache miss.

Return enough information to associate the decision with the **current saved-change request identity** and the selected result/work identity. Keep the displayed newest generation and current request's completed result distinct: displaying an older result does not fulfill a new changed-profile request. The legacy historical context ID also remains separate. Do not rewrite a historical snapshot to represent the current input.

**Completion:** The endpoint distinguishes newest-completed display, completed/pending work for the same saved change and generation-required outcomes without calling Gemini or reserving tokens. #45 checks cover direct comparison with existing `Form.json`, pointer preservation across unchanged full replacements, selective updates, failed-save rollback, A → B → A, stale-tab/concurrent saves, one-time initial request assignment, same-owner lifecycle associations and missing/evicted results. Retained #46 checks cover deterministic context selection, reconstruction without access touches, matched profile/request handoff during concurrent saves, null-context versus failure handling, and preservation of existing browser outcomes without exposing internal prompt material. The complete path also verifies newest creation versus latest access, missing profiles versus failures and display-only access touches. Keep the UI unchanged during this backend work.

The same backend lookup must let Stage 2.6 distinguish returning owners with completed recommendations from verified owners without them. Local dirty-state management, default-entry routing and unchanged-save navigation are Stage 2.6 work; this step supplies their authenticated data and result resolution.

#### #46 preparation and handoff contract

**Legacy contract:** The historical-context coordinator, loader, comparator and reconstruction RPC below remain implemented and unchanged for future improvements. Fresh generation will not call them or consume this context-bearing handoff. Request-checked Form loading (`loadTravelProfileForPreparation(requestId)`) remains reusable independently, and profile/request consistency and atomic admission checks still apply. See the [fresh-generation decision](fresh-generation-decision.md).

The legacy #46 coordinator reuses #45's current-request resolution; #44's newest-result display lookup remains independent. Only a current generation-required request enters legacy historical context preparation; ready, in-progress, missing-profile and failure outcomes continue through their existing paths. The browser-facing `POST /api/recommendations/resolve` response schemas remain unchanged. The complete current survey and historical prompt material stay in a separate server-only preparation result retained for future improvements.

For generation-required work, the internal handoff contains:

| Field                  | Meaning                                                                                                     |
| ---------------------- | ----------------------------------------------------------------------------------------------------------- |
| `kind`                 | `generation-required`; historical context never makes this request ready.                                   |
| `requestId`            | The verified owner's current saved-change request ID.                                                       |
| `profile`              | The complete validated current Stage 1 survey answers paired with that request ID.                          |
| `context`              | Required field: null when no candidate qualifies, otherwise the selected historical context object.         |
| `context.generationId` | The selected retained historical generation's ID, separate from the current request or displayed result ID. |
| `context.snapshot`     | That generation's immutable versioned country/date/eight-interest comparison snapshot.                      |
| `context.response`     | Its PostgreSQL-reconstructed eight-category response, validated through the shared response schema.         |

This object is assembled in memory from existing data. It is not another database copy of the survey or a new browser response payload. Extend public server interfaces where needed to obtain a consistent profile/request pair; do not import private travel-profile storage. The existing pure comparator and its ranking remain unchanged.

Obtain or verify the authoritative Form JSON and request pointer as a matched pair, using short owner-serialized reads or an explicit request-ID recheck. If another save changes the pointer while profile/context preparation is in progress, discard the stale preparation and re-resolve, or return an explicit retryable failure. Never label a newer profile with an older request ID or relabel old context selection for a new request without recomputing. Cover this save-during-preparation case in tests. Stage 2.5.3 must independently recheck the current request and generation versions again when atomically admitting work, because a save can also occur after preparation returns. No transaction stays open across application preparation or Gemini calls.

Context inspection/reconstruction does not touch LRU recency. If selection is evicted before its payload can be fetched, re-resolve available candidates and allow null context when none qualifies; a database failure remains a failure. Verify the internal contract and existing HTTP outcomes separately so full profile/context data cannot leak into the browser contract by accident.

**Implementation:** `prepareHistoricalContext()` coordinates current-request resolution, request-checked Form loading, historical-context selection/retrieval and final freshness verification. `loadHistoricalContext()` compares the owner’s 0–3 retained snapshots and retrieves the selected response through `read_my_recommendation_context`. Eviction triggers reselection, with at most three attempts. The final handoff is validated through `preparedRecommendationSchema`.

**Retry outcomes:** `request-changed` discards preparation when the current saved-change request changes; `context-changed` reports repeated eviction during legacy context retrieval. These outcomes stop preparation. Stage 2.5.3 must handle request changes, but will not invoke the legacy coordinator or handle context eviction.

**Verification:** Unit tests cover selection, handoff validation, existing HTTP outcomes, eviction and simulated saves during preparation. Database tests verify ownership, Form-loader behaviour, unchanged LRU timestamps and exact reconstruction of all four evaluated sample responses. Existing #44/#45 PostgreSQL concurrency tests pass; concurrent PostgreSQL integration of the complete #46 preparation flow has not been tested.

### 2.5.3: Generate, account for tokens and persist safely

**Dependencies:** The reusable Gemini provider from Stage 2.2, storage/LRU operations from Stage 2.4.2, current-request identity/lifecycle lookup from #45, request-checked Form loading added in #46 and the quota table from issue #36. Historical-context preparation is not a dependency. Complete atomic admission and quota claims, together with the settlement safeguards below, before connecting concurrent live generation.

**Status:** Backend implemented. `prepareRecommendationGeneration()` first returns any completed result or in-progress work for the current saved change. Otherwise, it loads the matching Form, counts input tokens, and deducts input + 4,096 tokens before calling Gemini. Validated results are saved with their input snapshot and the three-set LRU limit. The request is marked completed or failed; TypeScript then calculates unused tokens and calls the separate refund function. Unknown usage keeps the full reservation charged.

`generation-storage.ts` calls the trusted SQL functions over existing tables. Reservation amounts and original quota periods stay in backend memory. Issue #59 replaces startup cleanup with owner-scoped recovery of attempts whose 240-second database deadline has expired; interrupted reservations are retained. Connecting the frontend to this backend flow belongs to Stage 2.6. See [quota operations](token-allowance.md#stage-253-implementation).

**Current generation decision:** Use only the complete current form for AI generation. Historical-context generation requirements and dependencies in this roadmap are retained as legacy design; the comparator and database snapshot-field insertion remain unchanged for future improvements. See the [fresh-generation decision](fresh-generation-decision.md).

Complete the endpoint by connecting resolution to the reusable Gemini provider, Zod validation, Stage 2.4 storage/LRU operations and quota enforcement.

1. Resolve completed/pending work for the same saved-change request before considering a new reservation. Matching historical profile values do not fulfill a distinct saved change; economic A → premium B → economic again must generate C.
2. Load the complete current form matched to the resolved request ID and build the request using the existing prompt and response schema. Do not supply historical recommendations or comparison snapshots. Revalidate the new output normally.
3. Establish a reliable full input-token budget, including the complete current form, system instructions and response-schema overhead. Counting failure prevents generation.
4. In one database transaction, verify that the prepared request ID still matches the owner's current Form pointer and the generation versions are still compatible, then recheck for completed/in-progress work for that same request. Discard and re-resolve stale preparation before any new call or reservation. Claim a new generation and reserve its token budget only if still needed. Competing callers and retries for that change must reuse the winner's work. Separate saved changes remain distinct even when their profile values match. Do not hold a database transaction open during Gemini calls.
5. Call Gemini with `maxOutputTokens: 4096`. Validate and persist the completed result with its own current-input snapshot, then enforce the three-completed-set LRU cap through Stage 2.4's atomic save operation. A failed attempt must not evict a previous successful set.
6. Await usage settlement, returning only unused reserved tokens. Account for known provider consumption even when validation or storage fails; evicting stored results never refunds that consumption.

Use **30,000 total tokens per user per seven-day period**. Start the first period on the first admitted generation; later periods stay anchored to that 168-hour schedule. Refresh expired balances on access, without a scheduled job, and do not accumulate unused tokens.

Reserve **the reliable full input-token budget plus 4,096 generated tokens** for each new call. Larger current inputs require larger reservations. Users must afford the full reservation. Do not automatically reduce the generation ceiling to fit a smaller balance. Verify that the selected model's ceiling covers thinking tokens where applicable.

Admission must atomically claim work and reserve tokens for the generation. Finalization checks the matching in-progress work ID; repeated finalization returns `already-finalized`, so only the winning finalization proceeds to a separate refund attempt. Refunds apply only to the original quota period while it remains active.

**Accepted settlement tradeoff:** Stage 2.5 uses the simpler application safeguards above and disables automatic refund retries. Reservation details stay in backend memory, with no durable refund record. The refund RPC itself is not idempotent: directly repeating it can credit tokens again while the balance remains within the weekly limit. Finalization and refund are separate transactions. A refund that does not commit can leave unused tokens charged; a lost response leaves its outcome uncertain and must not be replayed. This tradeoff is sufficient for the current stage; database-enforced refund idempotency is not a Stage 2.5 completion requirement. See the [quota tradeoff and possible improvement](token-allowance.md#accepted-refund-tradeoff-and-possible-improvement).

**Possible future improvement:** Persist refund state for each generation attempt and atomically record that state with the balance credit. Checking the work ID and original quota period would let duplicate refund calls return without another credit and allow safe retries after a lost response. This improvement is not implemented.

Missing usage metadata and interrupted requests must not automatically receive a refund; handle uncertain consumption conservatively while ensuring abandoned work cannot permanently block the user. LRU cleanup must not remove state still needed to settle active work. Only trusted server code may change balances or report usage.

Return clear ready/reused, in-progress, missing-profile, allowance-exhausted and temporary-failure outcomes. Allowance errors include the next reset time. If quota storage is unavailable or a reservation cannot be committed, do not start generation. There is no separate manual generation button introduced by this stage; direct authenticated requests/integration tests can exercise it before 2.6.

**Completion:** The backend returns saved results or safely generates, validates, saves and accounts for a new result. Keep verification focused on no-charge display/retrieval, A → B → A generating C from the current form only, profile/request consistency, complete input reservation sizes, concurrent duplicates of the same saved change, failure settlement, period rollover, snapshot-field insertion and preservation of retained sets on failure.

## Stage 2.6: Connect the automatic experience

**Dependencies:** Stage 2.3, Stage 2.5's current-request resolution and fresh generation, and Stage 2.4 storage/LRU behavior. Saved-change tracking, quota enforcement and duplicate-generation protection must be in place before enabling automatic requests. Legacy historical comparison/preparation is not required. The following work belongs primarily in `RecommendationExperience`; `RecommendationDashboard` remains responsible for presenting results and category interactions.

### 2.6.1: Save/navigation and input-scoped dirty state

**Issue #52 implemented:** Recommendation lookup failures no longer affect the confirmed profile-save result. Retry reads the existing saved profile and resolves again without another save. `RecommendationRequestProvider` holds a per-browser in-memory session across navigation; browser persistence remains an optional cache. Corrupt, missing or unavailable storage cannot establish completion or start work.

Outstanding observations are scoped to the verified owner and an internal invalidation epoch. Confirmed saves and identity changes supersede old observations; lost sessions remove the old owner's active state while keeping explicit profile recovery available. After POST resolution, `GET /api/recommendations/resolve` reuses the existing non-touching metadata resolver to prove the current owner/request before committing state. A newer request's server classification takes precedence over an older completed response, even if the browser previously cached a clean result. These local epochs never substitute for server-issued request IDs. In-progress and future generation-failed/allowance-exhausted outcomes stay unresolved; completion needs matching current owner/request/result proof. Generation HTTP integration, detailed quota UI, full storage-event synchronisation and eviction recovery remain out of scope. Browser coverage is in `request-recovery.spec.ts`; state/fencing coverage is in `recommendation-request-session.test.ts`.

**Issue #51 implemented:** After response validation and owner verification, the save flow retains its submitted-revision cleanup, marks recommendation state as needing server classification and navigates to `/recommendations`. A shared UI-only notice preserves the confirmed trip name across that navigation. Failed or unconfirmed saves retain the form and recoverable draft.

Issue #51 originally loaded the verified profile and called `POST /api/recommendations/resolve` to classify the current request. Issue #54 now reads current metadata with `GET /api/recommendations/resolve` and independently loads the newest saved content, avoiding an unrelated current result's LRU touch. It accepts server-issued request/result IDs, never derives them from timestamps, Form IDs, draft revisions or profile comparisons, and exposes checking, ready, generation-required, in-progress, missing-profile and retry states. #50's entry metadata probe remains non-touching.

`wayfarers:recommendation-request:v1:<owner UUID>` stores only version, owner, classification, current request ID, last completed request ID and resolved generation ID. A confirmed save/lookup starts as `checking`, with unknown dirty state until the server classifies it. Ready means clean; generation-required and in-progress mean dirty, even if an earlier result or the same previously completed ID remains recorded. An unchanged save follows its existing classification; A → B → A follows the three server request IDs. Unsaved edits only affect the existing survey draft. No profile JSON baseline, schema change, generation endpoint, polling, provider call or cross-tab recovery is added. Local persistence is best effort; server resolution remains authoritative. Focused coverage lives in `tests/auth-e2e/handoff.spec.ts` and `tests/unit/recommendation-request-state.test.ts`. Issue #52 extends this baseline with the safeguards described above.

**Issue #50 implemented:** The existing survey-opening flow reuses `inspectAnonymousSession()` and `getVerifiedOwnerId()`, then calls `GET /api/recommendations/latest` only for a verified owner on ordinary entry. Valid non-null metadata triggers `router.replace("/recommendations")`; confirmed null metadata or an absent session keeps the survey. Explicit `/?edit=preferences` skips only the metadata/redirect decision. Pending or failed entry checks do not enable editing or automatically retry; the existing retry button reruns inspection, and lost identities keep their explicit recovery path. The abortable metadata fetch has a 20-second timeout and validates the existing shared summary contract. No new auth/query implementation, RPC, database migration, content read or generation call is added. `tests/auth-e2e/entry.spec.ts` checks routing, all preferences links, drafts, failure/retry and forbidden side effects with the local protocol fixture. The remaining save/dirty-state work below is outside #50; Issues #51 and #52 remain separate.

**Dependencies:** Stage 2.3 saved-profile integration, #45's implemented request-identity/resolution-response contract and Stage 2.5.3's protected live generation. Stage 2.5.1 remains legacy context-selection code and is not required by this flow. Dirty-state/navigation work can be prepared alongside Stage 2.5.3, but automatic generation requests must remain disabled until Stage 2.5.3 is complete.

On ordinary app entry, inspect the verified owner's retained-completed-result state through the Stage 2.5.2 backend. If a completed set exists, automatically navigate to `/recommendations` and display the newest created completed set. If none exists, retain the existing survey entry. Session inspection must not create an Auth identity, and lookup failures must remain explicit failures rather than silently proving that no recommendations exist. Keep explicit **Trip preferences** editing reachable without triggering the default-entry redirect; the exact route/edit-intent mechanism is an implementation decision.

After Stage 1 saves successfully, navigate to the recommendations page and resolve recommendations behind the scenes. A separate **Discover Places** click is unnecessary. **Save & Discover Places** remains a suggested label, not an implemented requirement.

Use a browser dirty flag to mean **the current saved-change request has not completed**. Keep this state separate from existing unsaved-draft state. The server tracks the saved change so retries and duplicate callers follow the same work, while a later return to historical input values still generates a new set.

This stage owns local dirty state and navigation. Stage 2.5.2 determines actual saved changes by comparing with existing `Form.json` and supplies the current request identity/status. Use that server identity to reconcile the browser flag after saving; an edit flag alone cannot establish that persisted answers changed. For a resolved unchanged save, request the existing result through Stage 2.5.2, which verifies ownership, request association and retention.

- Set dirty after a successful save changes the complete normalized profile answers relative to the immediately preceding saved answers. This includes budget changes and A → B → A. An unsaved edit alone does not request generation. An unchanged save preserves the current clean or unresolved state and follows the existing request; completed/pending work does not incur a duplicate call/reservation, while a failed attempt remains subject to the normal retry and quota rules.
- Store the verified owner, current/completed request identities and resolved generation identity alongside the flag, or derive dirty from those request identities. No additional complete survey JSON baseline is required for recommendation change detection. Existing survey drafts keep their separate recovery behavior. Save timestamps and replacement Form IDs do not identify changed inputs.
- Clear dirty only after the server returns a completed result for the **current saved-change request**. Repeated delivery of that same completed result is allowed. Displaying the newest generation from an older request or finding matching historical input values must not clear dirty. Never rewrite historical snapshots.
- Failures, quota errors and in-progress responses do not mark the current request resolved. An unchanged save after a failed attempt remains unresolved and follows the retry path for that request. An older response must not clear a newer revision's dirty state.
- Scope local-storage records to the verified Auth owner. Identity changes must not carry another user's state into the current session.

**Completion:** Returning owners with retained completed recommendations automatically enter the recommendations page, explicit profile editing stays reachable, and users without completed sets retain the survey entry. Successful changed saves lead into a new recommendation request, including a return to historical input values. Unchanged saves and unsaved drafts do not force new generations, and only a completed response for the current saved-change request can clear dirty state.

### 2.6.2: Connect resolution, loading and display

**Issue #53 implemented:** Input-free `POST /api/recommendations/generate` wraps the existing Stage 2.5.3 coordinator, with verified owner/current-request metadata before and after scoped work. Its validated browser contract covers ready/reused, in-progress, missing-profile, quota, generation/counting failure and request-changed outcomes, preserving existing Auth/origin/storage errors and no-store responses. Admission, provider execution, persistence and settlement remain in the existing backend. The Node.js route declares a 180-second duration and exports a separate 195-second future client budget through its browser contract. See the [generation HTTP API](generation-http-api.md) for exact statuses, nullable quota reset behavior, verification, deployment assumptions and single-instance/refund constraints. No dashboard generation call is enabled.

**Issue #54 implemented:** Opening/refresh loads the newest-created retained collection with deterministic UUID ties through the existing owner-scoped content read. All eight categories, place order, repeated names, tags and personalised reasons are preserved. Missing/empty collections and failed reads are distinct. Current-request metadata remains separate, and retained content remains available without a Form or usable generation allowance. See [saved-results UI](saved-results-ui.md) for implementation and tests.

**Issue #55 implemented:** Verified saved profiles with generation-required metadata start the protected generation POST automatically. Existing work is followed with non-overlapping metadata reads, bounded by 15 observations and 60 seconds. Old cards stay visible through generation, failure and quota refusal; only verified current completion clears dirty. Failures offer explicit generation retry without another profile save, while read/status retries stay non-generating. Ambiguous replies are reclassified before another attempt. Quota guidance preserves nullable reset times. Completion refreshes the existing newest-content read; unchanged ready paths avoid duplicate loads. See [automatic workflow](automatic-generation-ui.md) for budgets, decisions, tests and deployment prerequisites. Stage 2.6.3 recovery is separate.

**Dependencies:** Stages 2.6.1 and 2.5.3. The complete protected endpoint, including duplicate-generation handling and token enforcement, must be available before the page automatically requests generation.

On opening or refresh, display the owner's most recently created retained completed generation, ordered by `created_at` descending with a deterministic UUID tie-breaker. An older set's recent access does not move it ahead of a newer created set. Loading the chosen set updates its access timestamp. A clean visit with an existing set does not start a new generation.

Resolve the current saved-change request separately. If it is unresolved, retain the newest completed set as the existing display while following pending work or requesting generation for that change. Explain that the displayed set precedes the current change; it must not clear dirty or replace the new generation requirement. If no completed set exists, show loading for initial generation when a saved profile is available. A dirty flag may help schedule/refetch this work, but the backend verifies the request and result state.

Handle ready/reused results, in-progress work, missing profiles, exhausted allowance and failures explicitly. Follow the same in-progress generation instead of creating another. Show the next reset time when allowance is insufficient, while keeping accessible saved results readable. Preserve the saved profile on failure and offer a retry through the same protected endpoint.

Display actual results across the eight categories, including personalised reasons. Map the validated response into the existing dashboard contract and replace the sample-collection notice. Fetching saved results updates access order through Stage 2.4's load operation. The three-set backend retention policy does not by itself require a new history-browser UI.

**Completion:** Opening shows the newest created completed set; the save-to-recommendations journey handles unchanged saves, changed saves, pending work, new generation, success and retry. Older displayed recommendations never fulfill a new saved-change request. Viewing a saved set updates LRU order without consuming another generation allowance.

### 2.6.3: Refresh, multiple tabs and eviction recovery

**Issue #56 implemented:** Returning through focus/visibility, restored history or route reactivation rechecks the existing profile, current request and newest saved content. The shared session operation combines return events and queues a follow-up when an update arrives during a read. Same-owner results remain readable during checking/failure, and the provider retains generation attempts, outstanding POSTs and pending-check budgets across navigation. See [return behaviour](automatic-generation-ui.md#returning-to-the-page-issue-56). Eviction recovery (#58) and final verification (#59) remain separate.

**Issue #57 implemented:** Confirmed saves and accepted work completions notify other tabs through a dedicated storage key. The provider validates/deduplicates hints through the shared browser helper and calls #56's reconciliation operation; ordinary cache writes do not echo. Removal/clear events recheck server state, and unavailable notifications fall back to return checks. Identity, draft, attempt and quota safeguards remain unchanged. See [cross-tab notifications](automatic-generation-ui.md#notifications-between-tabs-issue-57).

**2.6.3.1 implemented:** The existing loader reads current-request status before retrieving the Form/content and verifies it again before updating the page. A changed or initially unverified request allows one automatic re-read, then explicit read recovery. Completion refreshes use the same allowance and existing return-recheck behavior if their request/result is superseded, including following or generating for a newly discovered saved request. The latest saved Form supplies preferences while older recommendation cards may remain visible with a notice; an older displayed result cannot fulfill the newer request. Existing owner/session checks, independent display identity and retry safeguards remain in use, with no new SQL or HTTP contract in this retrieval patch. See [retrieval consistency](automatic-generation-ui.md#retrieval-consistency-2631) and [return behavior](automatic-generation-ui.md#returning-to-the-page-issue-56) for the existing per-workflow retry rules.

**2.6.3.2 implemented:** The latest save-blocking migration blocks full/component/unchanged Form saves while any owner request is in progress, under the existing Form lock. The save API returns HTTP 409 and preserves the draft and previously saved data. A service-role-only cancellation function marks an exact owner/request/work attempt `cancelled` without refunding its reservation; existing finalization rejects late results. See [save blocking and cancellation database support](automatic-generation-ui.md#save-blocking-and-cancellation-database-support-2632).

**2.6.3.3 implemented:** The protected cancellation POST verifies the owner and targets an exact request/work ID. The dashboard offers cancellation, including after pending checks pause, with explicit confirmation that the full reservation is retained. Confirmed cancellation updates this tab and notifies others to recheck, preserving the Form and older results and showing the existing failure/retry screen. The latest existing migration now exposes persistent `cancelled` status: refreshes, missing local storage and other browsers respect it on their next backend read. Only explicit Retry targeting that cancelled request/work, or a changed save creating a new request, permits generation again. Unchanged saves and counting/quota refusals preserve cancellation; genuine failures keep their existing retry behavior. Late cancelled-work responses cannot save/evict results, refund tokens or replace newer attempts. Unconfirmed cancellation keeps status recovery available. No new table or migration file is added; older migrations stay unchanged. See [cancellation workflow](automatic-generation-ui.md#cancellation-workflow-and-ui-2633). Final integrated verification remains separate.

**Issue #59 verified locally:** The combined recovery/browser, real Supabase, native concurrency, unit, static and production-build checks passed; commands, counts, skips and environment are recorded in the [local verification report](../setup/local-supabase.md#final-local-checks-59-step-4). The [readiness review](../setup/vercel-deployment-readiness.md#current-stage-263-review-59) records the historical unverified hosted settings and startup compatibility gate. Issue #59 now fixes startup compatibility using [generation expiry](../database/recommendation-storage.md#generation-expiry-59); hosted release checks are tracked separately in #62. Deployment, hosted migrations and deployed smoke verification remain separate authorization steps.

**Dependencies:** Stages 2.6.1 and 2.6.2, together with the Stage 2.4.2 access/eviction behavior. Exercise the integrated endpoint and browser state so cross-tab updates, late responses and evicted results can be recovered safely.

Treat local storage as a browser optimization. A clean flag cannot prove a result still exists: another device/request may have changed the saved profile or evicted the referenced set. On refresh/return, load the owner's newest created retained completed set and verify the current saved-change status with the backend. Do not blindly generate again or treat matching historical values as completion of a new change. Displaying an older set does not resolve an outstanding change.

Handle unavailable/cleared local storage by falling back to authenticated server resolution, including server-recognized saved-change identity; losing local state does not itself create a new saved change. Coordinate other-tab updates with storage events or equivalent state synchronization; update the initiating tab's state directly as well. Tie every response to its owner and saved-change identity, so late requests, newer saves and account changes cannot overwrite current results or clear the wrong dirty flag. A stale/evicted reference triggers owner-scoped re-resolution; returning a displayable older set must preserve any outstanding changed-profile request and normal quota checks.

**Completion:** Refreshes and return visits display the newest created completed set, eviction and missing local state recover predictably, and stale responses cannot fulfill a newer saved change. Keep browser checks focused on automatic app entry for owners with completed sets, survey entry without completed sets, explicit edit navigation without redirect loops, newest creation versus latest access, unchanged saves/refreshes, A → B → A generating C, older display while dirty, quota/failure retry, cross-tab/late-response behavior and evicted-result recovery.

Before release, verify the combined journey with contrasting profiles, owner isolation, same-request reuse versus fresh generation, profile/request consistency, snapshot-field insertion, LRU eviction and token accounting, then deploy and verify on Vercel.

## Future considerations

- **Save/unsave places UI:** Stage 2.4 supplies persistent saved-place copies and owner-scoped save/delete database functions. Add bookmark controls and their application wiring separately. Keep them separate from profile saving and Stage 1's starred interests.
- **History and explicit regeneration:** Three completed sets per user with LRU eviction is agreed in Stage 2.4. Whether travellers can browse retained sets or explicitly request a fresh set remains a later product decision; do not add those controls implicitly.
- **Optimising input/output:** Use experiment results to refine the prompt, field selection, recommendation count, tag vocabulary and text lengths. Begin with all 24 input fields as agreed.

## File inventory

New files:

- `src/app/recommendations/page.tsx` — route and page metadata; recommendation data boundary.
- `src/types/recommendations.ts` — frontend data contracts.
- `src/lib/recommendations/categories.ts` — eight categories, Stage 1 mapping and pure ordering function.
- `src/lib/recommendations/preferences.ts` — saved-profile adapter and neutral unavailable preferences.
- `src/lib/recommendations/results.ts` — validated saved-response adapter and stable occurrence keys.
- `src/lib/recommendations/mock-places.ts` — legacy sample data, unused by the production dashboard.
- `src/components/recommendations/RecommendationExperience.tsx` — independent content/profile/request reads and existing session guards.
- `src/components/recommendations/RecommendationDashboard.tsx` — layout, navigation, scroll tracking and expansion state.
- `src/components/recommendations/RecommendationSection.tsx` — section toggle and independent card rail controls.
- `src/components/recommendations/PlaceCard.tsx` — place content and image fallback.
- `src/components/recommendations/recommendations.module.css` — responsive, scoped styles.
- `public/images/recommendations/{nature,food,culture,sightseeing,adventure,shopping,relaxation,hiddenGems}.svg` — eight original local placeholders.
- `tests/unit/recommendations.test.ts` — preference validation, mapping, order and data identity checks.
- `tests/e2e/recommendations.spec.ts` — browser interactions, responsive layouts, draft preservation and fallbacks.
- `docs/stage-2/stage-2-recommendations.md` — integration notes and file inventory.

The original Stage 2 implementation modified `README.md` to describe both milestones and link to this guide. The deployment readiness follow-up updates Stage 2's Stage 1 imports to the public module contract, adds the homepage **Explore places** navigation link and its responsive styles, and extends browser coverage for navigation and direct refresh. API routes, database files and dependency manifests remain unchanged.

## Verification

Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:e2e` and `npm run build`. The browser suite checks the dashboard in desktop, tablet and mobile Chromium alongside the existing Stage 1 regression tests. An additional viewport sweep checks 320, 768, 1024 and 1440 px. Browser screenshots are saved under ignored `test-results/`.

The existing Stage 1 browser suite expects Supabase to be unconfigured for its real failure-path test; its confirmed-save test uses a mocked response. No live database writes are needed.
