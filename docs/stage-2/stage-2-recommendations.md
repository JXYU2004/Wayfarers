# Stage 2: place discovery and AI plan

Open `/recommendations` directly while running the app, or use **Explore places** in the homepage navigation. The existing Stage 1 route at `/` and its submission flow are unchanged. The Wayfarers brand and desktop **Trip preferences** link return to that survey. No automatic redirect has been added. See [the Vercel readiness audit](../setup/vercel-deployment-readiness.md) for deployment status and release steps.

## Current behaviour

- Eight categories, with five static Japan examples each. The [quota table](token-allowance.md) prepares storage for the token enforcement planned in Stage 2.5.
- Three favourite categories appear first and open; remaining categories keep their default order and start closed. Each section can be toggled independently.
- The sticky desktop sidebar becomes a horizontally scrollable category bar on tablet/mobile. Navigation opens the destination section before scrolling, focuses its toggle and highlights the active category. Document scrolling updates the highlight.
- Each section has a separate single-row card rail with native touch/trackpad scrolling, keyboard Left/Right support, a thin scrollbar and Previous/Next controls that disable at the boundaries.
- Place images use eight bundled, category-themed SVG illustrations. They are explicitly labelled illustrative previews, not photographs of the named places. Missing images fall back to a neutral illustrated panel. No remote images, data retrieval or image-generation service is used.
- Styles reuse Stage 1's DM Sans, warm neutrals, sage accents, Lucide icons and branding. A CSS Module isolates new styles from the survey. Reduced-motion preferences are respected.

## Favourite categories and destination integration

After hydration, `RecommendationExperience` retrieves the verified owner's saved profile through `GET /api/trips` and validates it with `savedProfileSchema`. `preferencesFromSavedProfile` in `src/lib/recommendations/preferences.ts` maps those answers into dashboard preferences. Browser drafts do not override the saved profile.

The adapter reads `profile.topInterests`, **not** numerical interest scores. Stage 1 appends stars to this array in selection order; it does not implement a separate ranking control. Stage 2 preserves that array order. `stageOneCategoryMap` in `categories.ts` explicitly translates Stage 1 identities to Stage 2 identities, including `photography` → `sightseeing`. No Stage 1 field, type, name or persisted value is changed.

When no saved profile is available, `samplePreferences` supplies `food`, `nature`, `culture`. This configuration is isolated from both recommendation data and presentation. The UI explains when sample interests are used. Saved destinations appear in the trip summary.

Stage 1 clears its submitted draft revision after a confirmed database save. The saved-profile endpoint is described in [the integration guide](../database/form-integration.md). The dashboard retrieves saved preferences but does not generate recommendations.

All 40 recommendations remain Japan examples regardless of the user's actual destination. The visible sample-collection note identifies them.

## Future backend connection

`src/app/recommendations/page.tsx` passes `mockRecommendations` into `RecommendationExperience`. Stages 2.4–2.6 will add owner-scoped recommendation storage, a protected generation endpoint and the automatic save-to-recommendations journey. Keep model calls separate from the presentation components.

The public frontend contracts live in `src/types/recommendations.ts`. Keep the eight category IDs and existing cards stable when mapping future generated results into `PlaceRecommendation[]`. Replace the sample notice when real results are available. Issue #36 adds only the quota table; enforcement and application integration belong to the later stages below.

## AI integration roadmap

Planning decisions recorded on 6 December 2026, with Stage 2.2 implementation notes updated on 7 December 2026. The six implementation parts correspond directly to Stages 2.1–2.6 below. The Stage 2.1 contract and four experiment profiles are implemented in #28–29. Stage 2.2 has a standalone Gemini provider and terminal runner; see the [runner guide](gemini-runner.md), [original live evaluation](gemini-evaluation.md) and [optimisation evaluation](gemini-optimisation-evaluation.md). Issue #36 is limited to quota table setup; token enforcement belongs to Stage 2.5. The planning update on 9 December 2026 records three-set LRU retention, the country/date/preferences comparison snapshot and frontend dirty-state handling, with smaller implementation steps under Stages 2.4–2.6. These remain planned behavior. The full storage-backed endpoint and automatic experience in the roadmap remain future work.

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

| Step  | Goal                                          | Dependencies                                                                                                                                |
| ----- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 2.4.1 | Generation identity and immutable snapshots   | 2.1 output contract, existing Auth ownership and agreed snapshot shape; confirm the result shape against 2.2 before finalising storage.     |
| 2.4.2 | Access timestamps and three-set LRU retention | 2.4.1 records and owner-scoped load/save operations.                                                                                        |
| 2.5.1 | Snapshot normalization and comparison         | The 2.4.1 snapshot contract and agreed comparison rules; approximate reuse also requires agreed formulas, thresholds and acceptance policy. |
| 2.5.2 | Resolve saved results and existing work       | 2.4.1, 2.4.2, 2.5.1 and existing authenticated saved-profile retrieval.                                                                     |
| 2.5.3 | Generate, persist and account for tokens      | 2.2 provider, 2.4.2 storage/LRU, 2.5.2 resolution and the quota table from #36.                                                             |
| 2.6.1 | Save/navigation and input-scoped dirty state  | 2.3 saved-profile integration, the 2.5.1 input-identity contract and the 2.5.2 response contract.                                           |
| 2.6.2 | Automatic resolution, loading and display     | 2.6.1 and completed 2.5.3, including token enforcement and duplicate-generation protection.                                                 |
| 2.6.3 | Refresh, multiple tabs and eviction recovery  | 2.6.1, 2.6.2 and 2.4.2 access/eviction behavior.                                                                                            |

Comparator work in 2.5.1 can proceed alongside 2.4 storage once the snapshot contract is settled. Frontend state/navigation work in 2.6.1 can be prepared alongside 2.5.3 once its input and response contracts are agreed. Automatic generation requests must remain disabled until 2.5.3 is complete. Each substep below states its detailed dependencies and completion criteria.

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

| Snapshot content         | Intended comparison                                                                                                                       |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Country                  | Must match; if multiple countries are supported, define whether this means the same country set.                                          |
| Trip start and end dates | Must meet a configurable date-overlap threshold. This includes the dates, not only the computed number of trip days.                      |
| Preferences              | Must meet a configurable preference-similarity threshold. The exact preference fields, scoring rules and weights still need to be agreed. |

This comparison snapshot is different from the full 24-field `TravelProfile` currently supplied to Gemini. Do not assume they are identical or silently remove fields from the existing prompt input. Before implementing reuse, identify any recommendation-relevant inputs omitted from the snapshot and decide how to account for them in the reuse decision. Record snapshot/schema compatibility so older records are not silently interpreted using a different field definition. The names of stored fields can follow the agreed Stage 2.4 schema.

**Implemented storage contract:** Snapshot version 1 stores the previously agreed catalogue-country destinations, departure/return dates and all eight interest scores as columns, with the trip name alongside them. The [acceptance audit](../database/recommendation-storage.md#final-stage-24-acceptance-audit) records verification of stable global UUIDs, immutable provenance, owner isolation and the four Stage 2.2 output fixtures. Additional comparison fields and reuse policy remain decisions for Stage 2.5; the complete Gemini request is unchanged.

The agreed two-table scope also includes owner-scoped bookmark storage: `save_my_place(text, jsonb)` copies a validated place under `auth.uid()`, `delete_my_saved_place(uuid)` deletes only an owned copy, and SELECT RLS supports listing. These database operations preserve bookmarks after recommendation eviction. Bookmark UI/API integration remains separate work.

**Completion:** The owner can retrieve a generation with its stable ID, immutable creation time, output and agreed input snapshot. Replacing the current Form does not destroy or change that generation's provenance.

### 2.4.2: Keep three completed sets using LRU

**Dependencies:** Stage 2.4.1 generation records, owner-scoped load/save operations and completed-generation state. LRU can be implemented and tested with stored fixtures; it does not require the Stage 2.5 endpoint or live Gemini calls.

The [database implementation](../database/recommendation-storage.md) now uses stable UUIDs as sole primary keys with a separate recommendation owner index, versioned comparison snapshots, immutable creation/content fields, owner-serialized insert/eviction triggers and `load_my_recommendation(uuid)` for an access-touching owner load. The trusted-server-only `save_recommendation(uuid, jsonb, jsonb)` validates and saves a completed response atomically with LRU eviction; direct table writes and browser access to this writer remain denied. It retains the existing two-table design; `saved_places` is independent of cache eviction. Plain snapshot inspection and context-only reads do not refresh recency. The storage acceptance audit is complete; generation endpoint integration, quota/lifecycle handling and comparison policy remain Stage 2.5 work. The latest migration is edited in place and has not been reapplied to existing databases.

Retain at most **three completed recommendation sets per Auth user**. This is a storage-retention rule, not a limit of three Gemini calls. In-progress work and the accounting needed to settle it must not be evicted as completed recommendation sets.

- Keep a separate mutable access timestamp, such as `last_accessed_at`, alongside the immutable `created_at`. Use database time for both; never use the changing access timestamp as the generation's identity.
- Loading a generation for the owner updates its access timestamp. Inspecting all three snapshots for comparison must not mark all three sets as recently viewed. If using a set only as prompt context should also count as an access, decide that explicitly.
- Save a successful new result and remove the least recently accessed completed set in one owner-serialized transaction. Use a deterministic tie-breaker, such as creation time and generation ID, when access timestamps are equal.
- A failed generation leaves the existing completed sets intact. Delete an evicted set's dependent place records according to the schema, while preserving any lifecycle/accounting records still required by Stage 2.5.
- Eviction never restores spent tokens. Token consumption and retention of recommendation payloads have separate lifetimes.

**Completion:** Successful inserts leave no more than three completed sets per owner, loading updates LRU order, failures preserve existing sets and concurrent writes cannot bypass the cap. Keep database checks focused on ownership, snapshot immutability, access updates, fourth-set eviction and failure/concurrency behavior.

## Stage 2.5: Build the generation endpoint

**Dependencies:** Stages 2.2 and 2.4, plus the quota table from [issue #36](https://github.com/JXYU2004/Wayfarers/issues/36). Issue #36 remains limited to table setup. Complete all three parts below before Stage 2.6 enables automatic requests. Stage 2.3's frontend changes are not required to test this backend.

Keep generation separate from `POST /api/trips`: an AI failure must not undo a successful profile save. Reuse the public travel-profile server interface instead of importing its private storage implementation.

### 2.5.1: Define and test snapshot comparison

**Dependencies:** The agreed Stage 2.4.1 snapshot contract and the comparison-policy decisions listed below. Comparator work can proceed in parallel with the database implementation once that contract is settled. Approximate reuse stays disabled until its formulas, thresholds and acceptance policy are agreed.

Build a deterministic comparator over the agreed country/date/preferences snapshot. Normalize equivalent representations before comparing or fingerprinting them. Exact request identities used for duplicate protection must remain distinct from fuzzy similarity: similar inputs are not automatically the same generation request.

A snapshot is a near-match candidate only when all conditions pass independently:

```text
country matches
AND date_overlap >= date_threshold
AND preference_similarity >= preference_threshold
```

A high preference score cannot compensate for a country mismatch or insufficient date overlap. If several candidates qualify, choose one deterministically using the agreed ranking and tie-break rules.

Resolve these policy decisions before enabling approximate reuse:

| Decision                                           | Status / proposed approach                                                                                                                                                                                                    |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Meaning of country match for multiple destinations | Country match is required. Matching the same normalized country set is recommended; confirm this interpretation.                                                                                                              |
| Date-overlap formula                               | Not agreed. Shared days divided by days covered by either trip is a proposed formula. Define date boundaries consistently. Comparing only trip lengths would be a different policy.                                           |
| Preference fields, similarity formula and weights  | Not agreed. Compare values rather than shared field names. Categorical values and numerical scores need appropriate comparisons.                                                                                              |
| Numeric overlap thresholds                         | Not agreed. Keep date and preference thresholds explicit/configurable; do not invent percentages during implementation.                                                                                                       |
| Hard requirements within preferences               | Define exclusions/accessibility requirements that veto reuse rather than being averaged away by an overall similarity score.                                                                                                  |
| Inputs omitted from the comparison snapshot        | Decide whether they are irrelevant to reuse or need additional compatibility checks. A reduced snapshot cannot justify ignoring other inputs that change recommendation suitability.                                          |
| Returning a near-match unchanged                   | Not agreed. The safe initial proposal is direct reuse for equivalent inputs, with near matches used as prompt context. Unchanged approximate reuse needs an explicit acceptance policy, including valid personalised reasons. |
| Snapshot, prompt and response-schema compatibility | Record enough version/provenance information to decide whether an older result remains eligible. Define which changes invalidate reuse.                                                                                       |

Do not call Gemini just to calculate overlap. Keep saved snapshots immutable even when their results are accepted for different current inputs.

**Completion:** Comparison reports exact/equivalent matches, eligible near-match candidates and misses predictably. Focus checks on country mismatch, each threshold boundary, preference vetoes, normalization and deterministic selection. Exact reuse can be implemented while approximate-reuse policy is still disabled pending the decisions above.

### 2.5.2: Resolve existing results and work for the authenticated owner

**Dependencies:** Stages 2.4.1, 2.4.2 and 2.5.1, plus the existing authenticated saved-profile retrieval interface. This part needs stored-result lookup, access tracking and comparison; live generation and token reservations are connected in Stage 2.5.3.

Create the authenticated resolution path. Verify the user, retrieve their saved profile, derive the agreed snapshot and inspect only that owner's retained generations. Reuse existing work for the same effective request rather than launching a second generation.

Distinguish these outcomes in the backend contract:

| Outcome                                                          | Action                                                                        | New Gemini generation charge? |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------- |
| An eligible saved result can be returned unchanged               | Return the result and update its access timestamp.                            | No.                           |
| Generation for the same effective request is already in progress | Return its identity/status so the caller can reuse or wait for the same work. | No additional reservation.    |
| A near match is suitable only as prompt context                  | Pass the selected older snapshot/result to the generation path in 2.5.3.      | Yes, if a new call is made.   |
| No usable result exists                                          | Use fresh generation in 2.5.3.                                                | Yes.                          |

An exhausted allowance must not prevent reading an eligible saved result. Snapshot inspection is not an LRU touch; touch only the chosen set according to the Stage 2.4 access policy. Handle a record evicted between inspection and retrieval by resolving again rather than trusting a stale generation ID.

Return enough information to associate the decision with the **current request's input identity** and the selected generation ID. If approximate direct reuse is enabled later, the accepted current input can differ from the generation's immutable original snapshot; the frontend must still be able to acknowledge the current input correctly.

**Completion:** The endpoint can resolve owner-scoped saved results and in-progress work without another Gemini call or reservation. It can identify when fresh or context-assisted generation is needed. Keep the UI unchanged during this backend work.

### 2.5.3: Generate, account for tokens and persist safely

**Dependencies:** The reusable Gemini provider from Stage 2.2, storage/LRU operations from Stage 2.4.2, resolution from Stage 2.5.2 and the quota table from issue #36. Agree the generation lifecycle, request identity and quota-claim contract before connecting concurrent requests.

Complete the endpoint by connecting resolution to the reusable Gemini provider, Zod validation, Stage 2.4 storage/LRU operations and quota enforcement.

1. Resolve existing results/work before considering a new reservation.
2. Build the complete request. For context-assisted generation, include the current requirements and only the useful older result/snapshot and changes. Older generated text is reference data; it must not override current requirements. Revalidate the new output normally.
3. Establish a reliable full input-token budget, including system instructions, response-schema overhead and any previous-result context. Counting failure prevents generation. Context may increase input tokens; do not assume it saves tokens without measuring.
4. In one database transaction, recheck for newly available eligible results and matching in-progress work, then claim a new generation and reserve its token budget only if still needed. Competing callers must reuse the winner's work, rather than create duplicate calls or reservations. Do not hold a database transaction open during Gemini calls.
5. Call Gemini with `maxOutputTokens: 4096`. Validate and persist the completed result with its own current-input snapshot, then enforce the three-completed-set LRU cap through Stage 2.4's atomic save operation. A failed attempt must not evict a previous successful set.
6. Await usage settlement, returning only unused reserved tokens. Account for known provider consumption even when validation or storage fails; evicting stored results never refunds that consumption.

Use **30,000 total tokens per user per seven-day period**. Start the first period on the first admitted generation; later periods stay anchored to that 168-hour schedule. Refresh expired balances on access, without a scheduled job, and do not accumulate unused tokens.

Reserve **the reliable full input-token budget plus 4,096 generated tokens** for each new call. Existing simple requests were roughly 5,000 tokens reserved; added context and larger inputs require larger reservations. Users must afford the full reservation. Do not automatically reduce the generation ceiling to fit a smaller balance. Verify that the selected model's ceiling covers thinking tokens where applicable.

Reservation and settlement must be atomic and idempotent, tied to the generation and original quota period. Duplicate completions or late responses cannot create refunds in another period. Missing usage metadata and interrupted requests must not automatically receive a refund; handle uncertain consumption conservatively while ensuring abandoned work cannot permanently block the user. LRU cleanup must not remove state still needed to settle active work. Only trusted server code may change balances or report usage.

Return clear ready/reused, in-progress, missing-profile, allowance-exhausted and temporary-failure outcomes. Allowance errors include the next reset time. If quota storage is unavailable or a reservation cannot be committed, do not start generation. There is no separate manual generation button introduced by this stage; direct authenticated requests/integration tests can exercise it before 2.6.

**Completion:** The backend returns saved results or safely generates, validates, saves and accounts for a new result. Keep verification focused on no-charge reuse, fresh/context-assisted reservation sizes, concurrent duplicate requests, failure settlement, period rollover and preservation of retained sets on failure.

## Stage 2.6: Connect the automatic experience

**Dependencies:** Stage 2.3 and all of Stage 2.5, including Stage 2.4 storage/LRU behavior. Backend comparison, quota enforcement and duplicate-generation protection must be in place before enabling automatic requests. The following work belongs primarily in `RecommendationExperience`; `RecommendationDashboard` remains responsible for presenting results and category interactions.

### 2.6.1: Save/navigation and input-scoped dirty state

**Dependencies:** Stage 2.3 saved-profile integration, the normalized input-identity contract from Stage 2.5.1 and the resolution-response contract from Stage 2.5.2. Dirty-state/navigation work can be prepared alongside Stage 2.5.3, but automatic generation requests must remain disabled until Stage 2.5.3 is complete.

After Stage 1 saves successfully, navigate to the recommendations page and resolve recommendations behind the scenes. A separate **Discover Places** click is unnecessary. **Save & Discover Places** remains a suggested label, not an implemented requirement.

Use a browser dirty flag to mean **the current saved input has not yet been resolved to suitable recommendations**, rather than an instruction to call Gemini unconditionally. Keep this state separate from existing unsaved-draft state.

- Set dirty after a successful save changes the normalized inputs relevant to the agreed reuse policy. An unsaved edit alone does not request generation, and an unchanged save does not automatically require a new call.
- Store the owner identity, effective input fingerprint/revision and last resolved generation identity alongside the flag, or derive the flag from current versus acknowledged input identities. Do not assume the comparator snapshot contains all 24 profile fields.
- Clear dirty only after the server resolves the **current** input to ready recommendations, whether generated or validly reused. A reused generation may have an older original snapshot; acknowledge the current input without rewriting that snapshot.
- Failures, quota errors and in-progress responses do not mark the current input resolved. An older response must not clear a newer revision's dirty state.
- Scope local-storage records to the verified Auth owner. Identity changes must not carry another user's state into the current session.

**Completion:** Successful saves lead into recommendation resolution with the correct owner/input state. Unchanged saves and unsaved drafts do not force new generations, and only a response for the current input can clear dirty state.

### 2.6.2: Connect resolution, loading and display

**Dependencies:** Stages 2.6.1 and 2.5.3. The complete protected endpoint, including duplicate-generation handling and token enforcement, must be available before the page automatically requests generation.

On opening, ask the backend to resolve suitable saved results or request generation when needed. A dirty flag may help schedule/refetch this work, but the backend makes the final reuse/generation decision. The page should show that the profile was saved and recommendations are loading.

Handle ready/reused results, in-progress work, missing profiles, exhausted allowance and failures explicitly. Follow the same in-progress generation instead of creating another. Show the next reset time when allowance is insufficient, while keeping accessible saved results readable. Preserve the saved profile on failure and offer a retry through the same protected endpoint.

Display actual results across the eight categories, including personalised reasons. Map the validated response into the existing dashboard contract and replace the sample-collection notice. Fetching saved results updates access order through Stage 2.4's load operation. The three-set backend retention policy does not by itself require a new history-browser UI.

**Completion:** The save-to-recommendations journey handles loading, reuse, new generation, success and retry. Viewing a saved set updates LRU order without consuming another generation allowance.

### 2.6.3: Refresh, multiple tabs and eviction recovery

**Dependencies:** Stages 2.6.1 and 2.6.2, together with the Stage 2.4.2 access/eviction behavior. Exercise the integrated endpoint and browser state so cross-tab updates, late responses and evicted results can be recovered safely.

Treat local storage as a browser optimization. A clean flag cannot prove a result still exists: another device/request may have changed the saved profile or evicted the referenced set. On refresh/return, verify the saved input and result with the backend; reuse valid retained results instead of blindly generating again.

Handle unavailable/cleared local storage by falling back to authenticated server resolution. Coordinate other-tab updates with storage events or equivalent state synchronization; update the initiating tab's state directly as well. Tie every response to its owner and input identity, so late requests, newer saves and account changes cannot overwrite current results or clear the wrong dirty flag. A stale/evicted generation reference should cause resolution of the current input, subject to normal backend reuse and quota rules.

**Completion:** Refreshes and return visits reuse valid server results, eviction and missing local state recover predictably, and stale responses cannot overwrite a newer profile's recommendations. Keep browser checks focused on unchanged refresh, changed saved input, quota/failure retry, cross-tab/late-response behavior and evicted-result recovery.

Before release, verify the combined journey with contrasting profiles, owner isolation, comparison boundaries, reuse versus context-assisted generation, LRU eviction and token accounting, then deploy and verify on Vercel.

## Future considerations

- **Save/unsave places UI:** Stage 2.4 supplies persistent saved-place copies and owner-scoped save/delete database functions. Add bookmark controls and their application wiring separately. Keep them separate from profile saving and Stage 1's starred interests.
- **History and explicit regeneration:** Three completed sets per user with LRU eviction is agreed in Stage 2.4. Whether travellers can browse retained sets or explicitly request a fresh set remains a later product decision; do not add those controls implicitly.
- **Optimising input/output:** Use experiment results to refine the prompt, field selection, recommendation count, tag vocabulary and text lengths. Begin with all 24 input fields as agreed.

## File inventory

New files:

- `src/app/recommendations/page.tsx` — route and page metadata; recommendation data boundary.
- `src/types/recommendations.ts` — frontend data contracts.
- `src/lib/recommendations/categories.ts` — eight categories, Stage 1 mapping and pure ordering function.
- `src/lib/recommendations/preferences.ts` — read-only draft adapter and isolated sample preferences.
- `src/lib/recommendations/mock-places.ts` — all 40 sample places.
- `src/components/recommendations/RecommendationExperience.tsx` — hydration and preferences boundary.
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
