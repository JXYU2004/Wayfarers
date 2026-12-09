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

Planning decisions recorded on 6 December 2026, with Stage 2.2 implementation notes updated on 7 December 2026. The six implementation parts correspond directly to Stages 2.1–2.6 below. The Stage 2.1 contract and four experiment profiles are implemented in #28–29. Stage 2.2 has a standalone Gemini provider and terminal runner; see the [runner guide](gemini-runner.md), [original live evaluation](gemini-evaluation.md) and [optimisation evaluation](gemini-optimisation-evaluation.md). Issue #36 is limited to quota table setup; token enforcement belongs to Stage 2.5. The full storage-backed endpoint and automatic experience in the roadmap remain future work.

Stage 2 gives travellers personalised **recommendation inspiration**: places to consider and reasons they might enjoy them. It does not yet create a scheduled itinerary, routes or bookings. Suggestions should still refer to real places within the requested destinations; the experiment must evaluate accuracy as well as presentation.

| Stage                                                                                       | Work and intended result                                                                                  | Dependencies                                                                                 |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [2.1: Define the AI contract](#stage-21-define-the-ai-contract)                             | Fixed prompt, all 24 input fields, eight-category output schema, sample profiles and an example response. | None.                                                                                        |
| [2.2: Build the standalone AI experiment](#stage-22-build-the-standalone-ai-experiment)     | A terminal runner calls the selected LLM with sample profiles and displays or saves validated JSON.       | Stage 2.1; experiment results may lead to contract revisions.                                |
| [2.3: Connect Stage 2 to the saved profile](#stage-23-connect-stage-2-to-the-saved-profile) | Saved destinations and starred interests drive dashboard preferences.                                     | Independent of the AI stages; reuses existing saved-profile retrieval.                       |
| [2.4: Add recommendation storage](#stage-24-add-recommendation-storage)                     | Owner-scoped persistence and retrieval of recommendations and the profile input used.                     | Stage 2.1 defines the shape; finalise storage after Stage 2.2 confirms suitable output.      |
| [2.5: Build the generation endpoint](#stage-25-build-the-generation-endpoint)               | Retrieve the saved profile, generate, validate and store recommendations.                                 | Stages 2.2 and 2.4; frontend work in Stage 2.3 is not required.                              |
| [2.6: Connect the automatic experience](#stage-26-connect-the-automatic-experience)         | Successful profile saving leads to loading or generating recommendations on the recommendations page.     | Stages 2.3 and 2.5, with duplicate-generation protection before enabling automatic requests. |

These stages do not all need to run sequentially. Stage 2.3 can proceed alongside Stages 2.1–2.2, and storage design can begin once the contract is defined. The immediate AI experiment spans Stages 2.1 and 2.2; review its results before connecting live generation to the application.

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

**Dependencies:** Stage 2.1 defines the data shape. Storage design can begin then; finalise it after Stage 2.2 confirms the output is suitable.

Review the shared Supabase schema before adding migrations. Store recommendation generations and places with owner-scoped access, the profile input used and retrieval of previously saved results. Give generations their own IDs: Stage 1's full save deletes and replaces the current Form, so recommendation ownership and lifetime must not depend solely on that replaceable Form row. Keep returned results associated with the input snapshot used to generate them.

The [storage schema](../database/recommendation-storage.md) now adds two tables: `recommendation` holds the trip name, dates, destinations, eight interest scores and eight category JSON arrays; `saved_places` holds an independent place JSON copy with its owner and catalogue country. Recommendations use `(user_id, id)` primary keys with numeric slots 1–3, enforcing at most three sets per user. Saved places use generated UUID primary keys with a `(user_id, country)` index. The comparison snapshot stays on the recommendation row and intentionally omits other Stage 1 fields. It is not a complete AI-request snapshot or sufficient on its own for exact-result reuse. Owner reads are enabled; protected writers and application retrieval remain follow-up work. No generation endpoint or bookmark UI is added.

**Completion:** Recommendations survive refreshes, can be retrieved only by their owner and retain their association with the correct profile input.

## Stage 2.5: Build the generation endpoint

**Dependencies:** Stages 2.2 and 2.4, plus the quota table from [issue #36](https://github.com/JXYU2004/Wayfarers/issues/36). Issue #36 is limited to table setup; token enforcement belongs to this stage. Stage 2.3's frontend changes are not required because the endpoint can reuse existing profile retrieval.

Create a backend generation endpoint that retrieves the authenticated user's saved profile, calls the reusable generation logic, validates the output with Zod and stores the recommendations. Reuse the public travel-profile server interface instead of importing its private storage implementation. Return clear success, missing-profile and failure responses.

Keep generation separate from `POST /api/trips`: an AI failure must not undo a successful profile save. Add generation-specific request limits and duplicate-request protection before the Stage 2.6 automatic flow is enabled. Loading saved results should not itself start a new generation.

Implement the endpoint in this order:

1. Verify the authenticated user and retrieve their saved profile input.
2. Look for that owner's saved recommendations or in-progress generation for the same input. Return saved results or reuse existing work without reserving or charging another generation allowance. An exhausted allowance must not prevent reading saved recommendations.
3. If a new generation is needed, prepare the complete Gemini request and establish its full input-token budget, including system instructions and response-schema overhead. Counting failure must prevent generation.
4. In one database transaction, recheck for matching work, claim the new generation and reserve its token budget. This second check prevents simultaneous requests from each reserving tokens and generating the same input. Do not hold the transaction open during Gemini calls.
5. Generate with `maxOutputTokens: 4096`, validate with Zod and persist the results with their owner and input snapshot.
6. Await usage settlement for that generation, returning only unused reserved tokens. Account for known provider consumption even when output validation or recommendation storage fails.

Use a default allowance of **30,000 total tokens per user per seven-day period**. Start the first period on the first admitted generation; subsequent periods stay anchored to that 168-hour schedule. Refresh expired allowances on access, without a scheduled reset job, and do not accumulate unused tokens.

Reserve **the reliable full input-token budget plus 4,096 generated tokens** for each new generation, approximately 5,000 for the existing sample profiles. Larger inputs require larger reservations. Users must afford the complete reservation; do not automatically lower the generation ceiling to fit a smaller remaining balance. Verify that the selected model's output ceiling covers thinking tokens where applicable.

Reservation and settlement must be atomic and idempotent. Tie them to the generation and its original quota period so duplicate completions or late responses cannot create refunds in another period. Missing usage metadata or interrupted requests must not automatically receive a refund; handle uncertain consumption conservatively and ensure abandoned work does not permanently block the user. Only trusted server code may change quota balances or report provider usage.

Return distinct allowance-exhausted responses with the next reset time, alongside missing-profile, in-progress and temporary-failure responses. If the quota database is unavailable or the reservation cannot be committed, do not start generation. Stage 2.6 should consume this protected endpoint as part of the automatic save-to-recommendations journey; this stage does not introduce a separate manual generation button.

Keep verification focused on saved-result reuse without charges, concurrent requests for the same input, insufficient allowance, usage settlement on failures and period rollover.

**Completion:** An authenticated request reuses existing results/work or generates, validates and saves recommendations within the token allowance. Failures leave the saved profile intact, overlapping requests for the same input do not create duplicate generations or reservations, and saved results remain readable after the allowance is exhausted. Enforcement and duplicate-generation protection are complete before Stage 2.6 enables automatic requests.

## Stage 2.6: Connect the automatic experience

**Dependencies:** Stages 2.3 and 2.5, including storage from Stage 2.4. Duplicate-generation protection must be in place before automatic requests are enabled.

The intended experience is to save Stage 1 successfully, navigate to the recommendations page and automatically generate recommendations behind the scenes. A separate **Discover Places** click is unnecessary in this flow. **Save & Discover Places** was suggested as a clearer button label; it is not implemented.

On opening, retrieve existing results for the saved profile input or request generation when needed. The page should show that the profile was saved and recommendations are loading. If generation fails, preserve the saved profile and offer a generation retry. After successful generation, show the recommendations across the eight categories, including personalised reasons. Map the AI response to the existing dashboard contract and replace the sample-collection notice for generated results. Refreshes and return visits should retrieve existing results rather than automatically start a new generation.

**Completion:** The complete save-to-recommendations journey works, with loading, success and retry states, personalised reasons and persistent results.

Verify each stage as it is implemented. Before release, test contrasting profiles and destinations, response validation, owner isolation, generation failures, duplicate requests, post-save navigation and refresh behaviour, then deploy and verify on Vercel.

## Future considerations

- **Save/unsave places:** Add bookmark controls and persistent place favourites separately from the six stages. Keep these separate from profile saving and Stage 1's starred interests, and preserve them across later generations.
- **Generations:** Decide when travellers can request a new set, whether they can browse older sets and how profile changes affect which results are shown. Stage 2.4 supplies basic generation records; a full history/regeneration experience remains a later decision.
- **Duplicate generation:** Account for refreshes, retries and multiple tabs. Although listed here as a design consideration, baseline protection is required in Stage 2.5 before enabling the Stage 2.6 automatic flow.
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
