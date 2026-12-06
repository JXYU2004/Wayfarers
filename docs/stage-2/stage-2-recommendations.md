# Stage 2: place discovery and AI plan

Open `/recommendations` directly while running the app, or use **Explore places** in the homepage navigation. The existing Stage 1 route at `/` and its submission flow are unchanged. The Wayfarers brand and desktop **Trip preferences** link return to that survey. No automatic redirect has been added. See [the Vercel readiness audit](../setup/vercel-deployment-readiness.md) for deployment status and release steps.

## Current behaviour

- Eight categories, with five static Japan examples each.
- Three favourite categories appear first and open; remaining categories keep their default order and start closed. Each section can be toggled independently.
- The sticky desktop sidebar becomes a horizontally scrollable category bar on tablet/mobile. Navigation opens the destination section before scrolling, focuses its toggle and highlights the active category. Document scrolling updates the highlight.
- Each section has a separate single-row card rail with native touch/trackpad scrolling, keyboard Left/Right support, a thin scrollbar and Previous/Next controls that disable at the boundaries.
- Place images use eight bundled, category-themed SVG illustrations. They are explicitly labelled illustrative previews, not photographs of the named places. Missing images fall back to a neutral illustrated panel. No remote images, data retrieval or image-generation service is used.
- Styles reuse Stage 1's DM Sans, warm neutrals, sage accents, Lucide icons and branding. A CSS Module isolates new styles from the survey. Reduced-motion preferences are respected.

## Favourite categories and destination integration

`src/lib/recommendations/preferences.ts` is the exact read-only integration point. After hydration, `RecommendationExperience` calls `readRecommendationPreferences(window.localStorage)`. This reads the existing `wayfarers:travel-profile:v1` draft and validates its shape using `persistedDraftSchema` from the public `@/modules/travel-profile/contract` entry point. Category mapping also imports the Stage 1 `InterestKey` type from that contract, so both imports follow the current modular architecture.

The adapter reads `profile.topInterests`, **not** numerical interest scores. Stage 1 appends stars to this array in selection order; it does not implement a separate ranking control. Stage 2 preserves that array order. `stageOneCategoryMap` in `categories.ts` explicitly translates Stage 1 identities to Stage 2 identities, including `photography` → `sightseeing`. No Stage 1 field, type, name or persisted value is changed.

When three distinct valid stars are unavailable, `samplePreferences` supplies `food`, `nature`, `culture`. This configuration is isolated from both recommendation data and presentation. The UI explains when these sample interests are used. Valid draft destinations are shown as a trip summary even if stars are incomplete.

Stage 1 clears its submitted draft revision after a confirmed database save. An owner-scoped saved-profile read endpoint now exists at `GET /api/trips` (see [the integration guide](../database/form-integration.md)), but the Stage 2 adapter still reads only the browser draft. Consequently Stage 2 falls back to sample preferences when no valid draft is available, including after a successful save or in a different browser. The current dashboard does not read from Supabase. Future integration should use the saved profile to provide `RecommendationPreferences` at the adapter/experience boundary.

All 40 recommendations remain Japan examples regardless of the user's actual destination. The visible sample-collection note makes this distinction explicit.

## Future backend connection

`src/app/recommendations/page.tsx` currently passes `mockRecommendations` into `RecommendationExperience`. Replace that import/source with a validated future backend response matching `PlaceRecommendation[]`; continue passing data through the same `recommendations` prop. No backend, model provider or fetching library is coupled to the cards or category components.

The public frontend contracts live in `src/types/recommendations.ts`. Keep the eight stable category IDs and stable place IDs. Optional future fields can be added to the place interface and displayed in `PlaceCard` without changing category ordering or rail behaviour. Replace the sample-collection notice and illustrative image caption when real personalised content/photos are introduced. No future fields, API routes, database models, migrations or LLM calls are implemented here.

## Stage 2.1: AI integration experiment

Planning decisions recorded on 6 December 2026. This section describes intended work; the application still uses the static recommendations described above.

### Goal and scope

Stage 2 gives travellers personalised **recommendation inspiration**: places to consider and reasons they might enjoy them. It does not yet create a scheduled itinerary, routes or bookings. Suggestions should still refer to real places within the requested destinations; the experiment must evaluate accuracy as well as presentation.

Stage 2.1 comes first: build a standalone AI integration to see how the model uses traveller data and whether it returns useful, consistently structured recommendations. Start with sample profiles and inspect the responses before wiring generation into the dashboard and database.

### Agreed input

Each request contains:

1. One fixed instruction prompt defining the task, the eight categories and the output requirements.
2. One JSON object containing **all 23 top-level Stage 1 profile fields**, preserving their existing names and value shapes.

Keep the instruction prompt separate from the profile data. Use the existing [`TravelProfile` field inventory](../stage-1/personalisation-inputs.md) and [complete sample request](../stage-1/personalisation-example.json); the latter wraps the profile object in `{ "profile": ... }`. The eight interest scores live inside `interests`, so 23 top-level fields include more than 23 individual answers. Preserve both those scores and the separately selected `topInterests`.

Input selection and optimisation are deferred. Stage 2.1 starts with the complete profile rather than deciding which fields to remove. Authentication IDs, database metadata and browser draft state are not part of the 23 profile fields.

### Eight fixed output categories

Every response contains all eight categories, each holding an array of recommended places. The proposed AI JSON keys below match the structure discussed; the existing dashboard uses shorter IDs. Adapt between them when connecting the output to the frontend rather than renaming existing profile or dashboard IDs.

| Category | Proposed AI JSON key | Existing dashboard ID |
| --- | --- | --- |
| Nature and Scenery | `nature_and_scenery` | `nature` |
| Food and Drinks | `food_and_drinks` | `food` |
| Culture and Heritage | `culture_and_heritage` | `culture` |
| Attractions and Sightseeing | `attractions_and_sightseeing` | `sightseeing` |
| Adventure and Activities | `adventure_and_activities` | `adventure` |
| Shopping and Entertainment | `shopping_and_entertainment` | `shopping` |
| Relaxation and Leisure | `relaxation_and_leisure` | `relaxation` |
| Hidden Gems and Local Experiences | `hidden_gems_and_local_experiences` | `hiddenGems` |

Suggested category boundaries: nature focuses on surroundings, while adventure focuses on active experiences; culture focuses on cultural or historical significance, while sightseeing covers general landmarks and visitor attractions. Shopping and entertainment covers browsing and lively experiences, while relaxation covers slower, restful experiences. Hidden gems can overlap with other categories: assign each place one primary category and use tags for its other qualities to avoid repeated places.

### Proposed JSON structure

Return one JSON object without surrounding commentary. Each place contains:

| Field | Type | Purpose |
| --- | --- | --- |
| `place_name` | String | Identifies the place; clearer than the ambiguous `Location`. |
| `tags` | Array of strings | Recognisable interests, settings or experiences, such as `Historical` or `Scenery`. |
| `description` | String | Describes the place and what makes it interesting. |
| `personalised_reason` | String | Connects the suggestion to this traveller's profile. **Included in Stage 2.1.** |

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

### Experiment and evaluation

- Create the fixed prompt, package sample profiles, call the selected provider and inspect the returned JSON.
- Check JSON parsing and validate the response shape with Zod; prompt instructions alone do not enforce a contract.
- Compare contrasting profiles for the same destination to see whether places and personalised reasons meaningfully change.
- Test different destinations, multiple destinations, exclusions and contrasting interest scores/starred interests. Check for out-of-destination places, duplicates, unsupported claims and recommendations that conflict with the profile.
- Observe request time, provider errors and rate limits before deciding how generation should behave in the application.

Two places per category (16 total) was suggested as an initial test setting, but has not been agreed. Other open decisions include equal versus profile-weighted category coverage, when fewer results are acceptable, tag vocabulary and exact text lengths. Input optimisation will follow observations from the experiment.

### Intended full Stage 2 flow after the experiment

The intended experience is to save Stage 1 successfully, navigate to the recommendations page and automatically generate recommendations behind the scenes. A separate **Discover Places** click is unnecessary in this flow. **Save & Discover Places** was suggested as a clearer button label; it is not implemented.

The page should show that the profile was saved and recommendations are loading. If generation fails, preserve the saved profile and offer a generation retry. After successful generation, show the recommendations across the eight categories. Store and retrieve previous generations so refreshes and return visits do not automatically trigger a new request. Keep saved-place favourites separate from generation records so they survive later regeneration; these are distinct from Stage 1's starred interest categories.

Before the experiment, evaluate an initial provider and model (including Gemini API's free tier), obtain credentials and configure server-side environment variables. Provider selection remains open; the trial results can inform the longer-term choice. Later work covers a backend generation endpoint using the saved profile, Zod validation, review of the shared Supabase schema, storage/retrieval, frontend loading/success/error states, persistent favourites, duplicate-request handling and Vercel verification. These are planned follow-ups, not capabilities added by this document.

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
