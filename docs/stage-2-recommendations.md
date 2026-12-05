# Stage 2: place discovery UI

Open `/recommendations` directly while running the app, or use **Explore places** in the homepage navigation. The existing Stage 1 route at `/` and its submission flow are unchanged. The Wayfarers brand and desktop **Trip preferences** link return to that survey. No automatic redirect has been added. See [the Vercel readiness audit](vercel-deployment-readiness.md) for deployment status and release steps.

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

Stage 1 deletes its draft after a confirmed database save. There is currently no public saved-profile read endpoint or cross-stage state handoff. Consequently Stage 2 falls back to sample preferences after a successful save, when opened in a different browser or when storage is unavailable/invalid. This milestone deliberately does not change that lifecycle or read from Supabase. When a shared profile source becomes available, replace the adapter/experience boundary to provide `RecommendationPreferences` directly.

All 40 recommendations remain Japan examples regardless of the user's actual destination. The visible sample-collection note makes this distinction explicit.

## Future backend connection

`src/app/recommendations/page.tsx` currently passes `mockRecommendations` into `RecommendationExperience`. Replace that import/source with a validated future backend response matching `PlaceRecommendation[]`; continue passing data through the same `recommendations` prop. No backend, model provider or fetching library is coupled to the cards or category components.

The public frontend contracts live in `src/types/recommendations.ts`. Keep the eight stable category IDs and stable place IDs. Optional future fields can be added to the place interface and displayed in `PlaceCard` without changing category ordering or rail behaviour. Replace the sample-collection notice and illustrative image caption when real personalised content/photos are introduced. No future fields, API routes, database models, migrations or LLM calls are implemented here.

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
- `docs/stage-2-recommendations.md` — integration notes and file inventory.

The original Stage 2 implementation modified `README.md` to describe both milestones and link to this guide. The deployment readiness follow-up updates Stage 2's Stage 1 imports to the public module contract, adds the homepage **Explore places** navigation link and its responsive styles, and extends browser coverage for navigation and direct refresh. API routes, database files and dependency manifests remain unchanged.

## Verification

Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:e2e` and `npm run build`. The browser suite checks the dashboard in desktop, tablet and mobile Chromium alongside the existing Stage 1 regression tests. An additional viewport sweep checks 320, 768, 1024 and 1440 px. Browser screenshots are saved under ignored `test-results/`.

The existing Stage 1 browser suite expects Supabase to be unconfigured for its real failure-path test; its confirmed-save test uses a mocked response. No live database writes are needed.
