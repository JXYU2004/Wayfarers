# Wayfarers file guide

Wayfarers runs as one Next.js application. Its travel-profile module contains the onboarding form, shared data rules, backend submission logic and database access. These files divide responsibilities within the application; they are not separate deployed servers.

## How the main files work together

```mermaid
flowchart TD
    Page["app/page.tsx: home page"] --> UI["ui/Onboarding.tsx: browser form"]
    UI -->|"GET saved profile / POST answers"| Route["app/api/trips/route.ts: HTTP endpoint"]
    Route --> Server["server.ts: profile service"]
    Server --> Storage["storage.ts: database repository"]
    Storage --> DB[(Supabase PostgreSQL)]
    UI -.-> Contract["contract.ts: shared public exports"]
    Server -.-> Contract
    Contract --> Types["types.ts: TypeScript definitions"]
    Contract --> Validation["validation.ts: runtime schemas"]
```

For a completed submission, the browser sends `{ profile }` plus session cookies. The endpoint reads the JSON, the service validates the resulting data, and the repository saves it. The saved profile reference travels back through the service and endpoint to the browser, which checks it before showing success.

## Main responsibilities

Paths in this section are relative to `src/modules/travel-profile/`, unless they begin with `src/`.

| File                                                                    | Role                                  | What it does                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [ui/Onboarding.tsx](../../src/modules/travel-profile/ui/Onboarding.tsx) | Browser onboarding controller         | Owns answers, steps, validation, local drafts and request states. Records the session check on opening and retrieves the saved Form for an existing identity. Offers an explicit resume/load choice when local and saved answers both exist. Creates an identity on Save only after recorded absence or explicit recovery. |
| [src/app/api/trips/route.ts](../../src/app/api/trips/route.ts)          | HTTP endpoint                         | Handles GET and POST at `/api/trips` through the public server interface. Shares origin checks and no-store responses; POST also checks content type, JSON syntax and payload size. Maps service results to safe HTTP responses.                                                                                           |
| [server.ts](../../src/modules/travel-profile/server.ts)                 | Backend profile service               | Exposes `loadTravelProfile()`, `submitTravelProfile(body: unknown)` and `isDatabaseConfigured`. Independently verifies cookie authentication for each operation, validates submissions and coordinates owner-scoped storage. Returns typed results without HTTP objects or private database errors.                        |
| [storage.ts](../../src/modules/travel-profile/storage.ts)               | Database repository                   | Uses the request-scoped authenticated client to read the owner's Form or save through `insert_or_update_form`. Validates ownership and maps `user_id`, Form timestamps and `form.json` into the shared saved-profile response. SQL owns decomposition and atomic replacement. Stays server-only.                           |
| [drafts.ts](../../src/modules/travel-profile/drafts.ts)                 | Private browser draft helper          | Validates v2 snapshots and legacy imports, selects owner-matching drafts, compares saved baselines and stores immutable revision keys so late Save responses preserve newer edits. Shared by loading, choices, Save and Reset.                                                                                             |
| [contract.ts](../../src/modules/travel-profile/contract.ts)             | Shared public interface               | Re-exports the profile types and validation schemas that other parts of the app may import. Keeps callers independent of the module's internal file layout. The rules themselves live in `types.ts` and `validation.ts`.                                                                                                   |
| [types.ts](../../src/modules/travel-profile/types.ts)                   | TypeScript data definitions           | Defines `TravelProfile`, `InterestKey`, `FieldErrors`, `StepProps` and `SavedProfile`. Uses string literal unions, such as `"solo" \| "friends" \| "family" \| "partner" \| "other"`, to restrict values during development and type checking. These are union types, not TypeScript `enum` declarations.                  |
| [validation.ts](../../src/modules/travel-profile/validation.ts)         | Runtime validation and parsing        | Defines Zod schemas that check actual data in the browser and backend. Enforces allowed categorical values, required fields, dates, score ranges, three unique favourites and other rules. Schema parsing can also trim text and produce validated data. `validationErrors` turns schema issues into field messages.       |
| [travel-options.ts](../../src/modules/travel-profile/travel-options.ts) | Defaults, display choices and helpers | Defines `defaultProfile`, selectable labels, interest descriptions, personality presets and step labels. Also provides `optionLabel`, `tripDuration` and `formatDate`.                                                                                                                                                     |
| [ui/index.ts](../../src/modules/travel-profile/ui/index.ts)             | Public UI entry point                 | Exports `Onboarding` for the home page to import.                                                                                                                                                                                                                                                                          |

### Types, validation and JSON parsing

These responsibilities apply at different points:

- **`types.ts` checks application code:** TypeScript can flag an assignment such as `companions: "invalid"` while developing. Its types do not check incoming network data at runtime.
- **`validation.ts` checks actual values:** Zod rejects unsupported values received from a browser, restored draft or API caller. `safeParse` returns either validated data or validation issues.
- **`contract.ts` exposes the shared definitions:** Browser and server callers import the public types and schemas through this file. It does not define an additional set of rules.
- **`route.ts` reads JSON syntax:** `JSON.parse` converts the request text into a value. A syntactically valid JSON object can still fail the schemas in `validation.ts`.

For example, `departureDate: "2027-04-03"` is a TypeScript string, but runtime validation additionally checks the `YYYY-MM-DD` format and calendar date. Likewise, `topInterests` is typed as an array of allowed interest keys, while submission validation requires exactly three distinct keys.

The draft schema permits incomplete answers so work can be restored. The step and full submission schemas enforce the requirements for continuing and saving.

## Pages and form sections

| File                                                                                        | Purpose                                                                                                                                                  |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [src/app/page.tsx](../../src/app/page.tsx)                                                  | Server-rendered home page. Checks database configuration and passes the resulting boolean to `Onboarding`.                                               |
| [src/app/layout.tsx](../../src/app/layout.tsx)                                              | Root HTML layout, page metadata, local font imports and global stylesheet import.                                                                        |
| [src/app/globals.css](../../src/app/globals.css)                                            | Application appearance: scenic background, form layout, controls, responsive sizing and visual states.                                                   |
| [src/app/icon.svg](../../src/app/icon.svg)                                                  | Application icon.                                                                                                                                        |
| [ui/TripDetails.tsx](../../src/modules/travel-profile/ui/TripDetails.tsx)                   | Collects a required trip name, catalogue countries, dates, travellers, companions, trip endpoints and transport. Displays calculated trip duration.      |
| [ui/TravelInterests.tsx](../../src/modules/travel-profile/ui/TravelInterests.tsx)           | Displays interest sliders, applies personality presets and manages the three starred favourites. Favourites are selected independently of slider scores. |
| [ui/TravelStyle.tsx](../../src/modules/travel-profile/ui/TravelStyle.tsx)                   | Collects pace, adventure level, tourist preference, schedule, free time and style notes.                                                                 |
| [ui/PracticalPreferences.tsx](../../src/modules/travel-profile/ui/PracticalPreferences.tsx) | Collects budget, accommodation, travel time, walking preferences, previous visits, activities to avoid and extra instructions.                           |
| [ui/ProfileSummary.tsx](../../src/modules/travel-profile/ui/ProfileSummary.tsx)             | Displays answers for review and lets the user return to a section to edit it.                                                                            |
| [ui/ProgressIndicator.tsx](../../src/modules/travel-profile/ui/ProgressIndicator.tsx)       | Displays survey progress and provides step navigation.                                                                                                   |

The step components receive `profile`, `update` and `errors` through `StepProps`. They report answer changes to `Onboarding`, which owns the full survey state.

## Recommendation foundations

The dashboard still displays static sample places and loads only saved preferences through `GET /api/trips`. Newest-completed recommendation read endpoints are available separately; the dashboard does not call them yet.

| File | Purpose |
| --- | --- |
| [comparison.ts](../../src/modules/recommendations/comparison.ts) | Legacy `selectRecommendationContext(form, candidates, minimumSimilarity = 0.5)`. Selects one historical context ID or null without fetching data, checking ownership, touching LRU recency or calling Gemini; unchanged for future improvements. |
| [prepare.ts](../../src/modules/recommendations/prepare.ts) | Legacy #46 coordinator `prepareHistoricalContext()`: resolves the request, loads the matching Form, selects/retrieves context and rechecks freshness. The fresh coordinator will not call it. |
| [context.ts](../../src/modules/recommendations/context.ts) | Legacy historical snapshot retrieval, comparison and context-only reconstruction through RPC, without touching LRU recency. |
| [preparation-contract.ts](../../src/modules/recommendations/preparation-contract.ts) | Validated server-only legacy historical-context handoff; not the browser resolution contract or the fresh generation input. |
| [request.ts](../../src/modules/recommendations/request.ts) | Serializes the complete validated `TravelProfile` and returns the fixed instructions. New generation will use this current-form-only request. |
| [server.ts](../../src/modules/recommendations/server.ts) | Reusable server-only Gemini provider for the standalone runner. Validates output and reports safe usage diagnostics; currently uses a 4,096-token output ceiling. Does not resolve saved results, enforce token allowance or persist recommendations. |
| [prepareRecommendationGeneration.ts](../../src/modules/recommendations/prepareRecommendationGeneration.ts) | Coordinates request checks, Form loading, token counting/deduction, Gemini generation, saving and refunds. |
| [generation-storage.ts](../../src/modules/recommendations/generation-storage.ts) | Calls SQL functions for token deductions/refunds, saving results, updating request status and startup cleanup. |
| [generation-contract.ts](../../src/modules/recommendations/generation-contract.ts) | Defines the schemas and types used to validate generation SQL responses. |
| [contract.ts](../../src/modules/recommendations/contract.ts) | Eight-category Zod response schema and inferred response type. |
| [read.ts](../../src/modules/recommendations/read.ts) | Server-only latest-result metadata/content reads for Route Handlers. Separately, `loadRecommendationForm(id)` retrieves the form saved with a chosen recommendation. Each path verifies the session, ownership and returned data; the form read does not touch LRU recency. |
| [read-contract.ts](../../src/modules/recommendations/read-contract.ts) | Summary/content schemas and read result types. `recommendationFormSchema` reuses Stage 1 validation for the saved form; `recommendationRetrievedFormSchema` pairs it with its recommendation ID. Existing browser response formats remain unchanged. |
| [resolve.ts](../../src/modules/recommendations/resolve.ts) | Public server-only current-request status/display resolution. Verifies session ownership, uses fixed server generation versions and validates the request disposition. |
| [resolution-contract.ts](../../src/modules/recommendations/resolution-contract.ts) | Browser-safe missing-profile, generation-required, in-progress and ready schemas, plus prompt/response compatibility versions. |
| [prompt.ts](../../src/modules/recommendations/prompt.ts) | Fixed generation instructions shared by the runner's requests. |
| [recommendation-comparison.test.ts](../../tests/unit/recommendation-comparison.test.ts) | Offline calibration, boundary, invalid-input, tie-breaking and immutability checks for context selection. |

`GET /api/recommendations/latest` probes metadata without touching access time. `GET /api/recommendations/latest/content` selects and loads the newest completed set for display, touching only that set. Their Route Handlers share origin checking and response handling in `src/app/api/recommendations/read-response.ts`. Both use the authenticated public server interface and return uncached responses.

`POST /api/recommendations/resolve` separately resolves the current saved change; it takes no submitted identity/lifecycle fields and does not call Gemini. Its Route Handler shares the read endpoints' origin checks and safe error responses.

The [implemented #45 tracking](../stage-2/recommendation-requests.md) compares incoming normalized answers against existing `Form.json` under the owner lock before full replacement, and covers selective updates. A Form metadata pointer carries the current request ID across unchanged replacements; one small request table holds owner/status/work/result metadata without duplicating full survey JSON. Existing Stage 1 profiles get their initial request ID once when resolution needs it. The [Stage 2.5 backend](../stage-2/stage-2-recommendations.md#stage-25-build-the-generation-endpoint) now implements fresh generation, atomic admission and token accounting. Reuse the public `loadTravelProfileForPreparation(requestId)` from `travel-profile/server.ts` for request-checked current Form loading. Historical preparation/comparison remains legacy code; the fresh path will not call it, but will still populate database snapshot fields. Stage 2.6 owns automatic navigation and local dirty state. See the [fresh-generation decision](../stage-2/fresh-generation-decision.md).

## Reusable controls

These files live in `src/components/ui/` and provide controls used by the travel-profile screens.

| File                                                     | Purpose                                                                               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| [FormInput.tsx](../../src/components/ui/FormInput.tsx)   | Shared form input and field wrappers for labels, required markers and error messages. |
| [SelectCard.tsx](../../src/components/ui/SelectCard.tsx) | Selectable cards and choice groups.                                                   |
| [Slider.tsx](../../src/components/ui/Slider.tsx)         | Interest score slider and favourite star control.                                     |
| [Icon.tsx](../../src/components/ui/Icon.tsx)             | Shared icons and the brand mark.                                                      |

## Database and reference documents

The [Form schema guide](../database/form-schema.md) describes the issue #12 cutover, its
Supabase-owner/current-form diagram and complete field mappings. The #14 application now uses that schema through the restricted factory.
The new migration, `supabase/migrations/20261204000000_form_schema.sql`, must be
deployed with those follow-ups in a coordinated write-maintenance window.
`supabase/reference/stage-1-database.original.sql` preserves the original proposal;
`tests/database/form-schema.test.mjs` verifies the cutover with `npm run test:db`.

The [Form factory guide](../database/form-factories.md) covers the issue #13 migration,
`supabase/migrations/20261204010000_form_factories.sql`. It adds the restricted
`wayfarers_private.insert_form_helper` and public `insert_or_update_form` RPC,
without table or trigger changes. `tests/database/form-factories.test.mjs` checks
the writer with `npm run test:db`; `tests/database/form-concurrency.test.mjs` checks
separate connections with `npm run test:db:concurrency`. Shared fixtures and the
disposable local PostgreSQL runner live in `tests/database/support/`. The [integration guide](../database/form-integration.md) documents the unchanged API response and the two security checks.

| File                                                                                                                             | Purpose                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [supabase/migrations/20261201000000_create_trip_profiles.sql](../../supabase/migrations/20261201000000_create_trip_profiles.sql) | Defines the `trip_profiles` table, database constraints and access restrictions. Applied to Supabase separately from running the application.                                                      |
| [.env.example](../../.env.example)                                                                                               | Lists the public project URL and publishable key needed to configure browser and authenticated server clients. Never expose privileged keys. Local values belong in the ignored `.env.local` file. |
| [docs/stage-1/personalisation-inputs.md](../stage-1/personalisation-inputs.md)                                                   | Field reference covering meanings, defaults, allowed values, validation and database column mappings.                                                                                              |
| [docs/stage-1/personalisation-example.json](../stage-1/personalisation-example.json)                                             | Complete questionnaire request; authentication comes from session cookies.                                                                                                                         |
| [README.md](../../README.md)                                                                                                     | Setup instructions, architecture overview, API responses and project checks.                                                                                                                       |
| [public/images/alpine-lake.jpg](../../public/images/alpine-lake.jpg)                                                             | Locally served scenic background image.                                                                                                                                                            |

The [localhost guide](../setup/local-supabase.md) covers the real Supabase test stack.
`supabase/config.toml` enables anonymous Auth and local stack mode;
`supabase/supabase.lock` pins service artifacts. `scripts/supabase-local.ps1` handles
Windows/Ubuntu WSL start, status, local migration and stop commands. `playwright.integration.config.ts`
and `tests/integration/saving.spec.ts` verify the full browser-to-database path with
real local services through `npm run test:integration`.
`tests/integration/support/test-data.ts` performs localhost-only scoped setup/cleanup,
including failed scenarios, while preserving existing users and manual saves. Credentials/runtime files
remain ignored; the test does not change UI or drafts.

The [component update guide](../database/form-components.md) describes the additive
`supabase/migrations/20261204020000_form_components.sql`: an authenticated
`update_form_component` RPC, private validation/mapping helper and Form timestamp
trigger. `tests/database/form-components.test.mjs` verifies all questionnaire
paths against full-save mappings; the concurrency suite checks component/full-save
locking. `tests/integration/components.spec.ts` checks selective updates against
real local Supabase Auth/PostgREST. `tests/manual-testing/update-form-component.sql` previews a local update
in a transaction that rolls back by default. The questionnaire Save remains unchanged.

## Tests and project configuration

`tests/manual-testing/` contains SQL files for pgAdmin inspection of saved Forms,
the Country catalogue and schema relationships, plus
a session-local helper for deleting a selected localhost account (automatically
selected when only one exists). These files are not migrations or
application RPCs. See its README for loading/calling the helpers.

| File                                                                                               | Purpose                                                                                                                                          |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| [tests/fixtures.ts](../../tests/fixtures.ts)                                                       | Shared valid profile data and identifiers for tests.                                                                                             |
| [tests/unit/travel-profile/validation.test.ts](../../tests/unit/travel-profile/validation.test.ts) | Checks schemas, defaults, the example request and date helpers.                                                                                  |
| [tests/unit/travel-profile/server.test.ts](../../tests/unit/travel-profile/server.test.ts)         | Checks authentication gating, whole-questionnaire RPC arguments, returned ownership, response mapping and retries with a mocked Supabase client. |
| [tests/unit/api.test.ts](../../tests/unit/api.test.ts)                                             | Checks HTTP request handling and how service results become API responses.                                                                       |
| [tests/e2e/onboarding.spec.ts](../../tests/e2e/onboarding.spec.ts)                                 | Exercises the complete form in a browser, including navigation, drafts, review, submission and responsive layout.                                |
| [tests/server-only.ts](../../tests/server-only.ts)                                                 | Test substitute for the `server-only` marker, allowing server modules to run in unit tests.                                                      |
| [package.json](../../package.json)                                                                 | Project scripts, dependencies and supported Node.js versions.                                                                                    |
| [package-lock.json](../../package-lock.json)                                                       | Records resolved dependency versions for repeatable npm installs.                                                                                |
| [tsconfig.json](../../tsconfig.json)                                                               | TypeScript compiler settings and the `@/` import alias.                                                                                          |
| [next.config.ts](../../next.config.ts)                                                             | Next.js application configuration.                                                                                                               |
| [eslint.config.mjs](../../eslint.config.mjs)                                                       | Code checks, including module boundaries that require outside callers to use public entry points.                                                |
| [postcss.config.mjs](../../postcss.config.mjs)                                                     | PostCSS setup for Tailwind CSS.                                                                                                                  |
| [vitest.config.ts](../../vitest.config.ts)                                                         | Unit test setup, import aliases and the `server-only` test substitute.                                                                           |
| [playwright.config.ts](../../playwright.config.ts)                                                 | Browser test setup and development server configuration.                                                                                         |
| [.prettierrc.json](../../.prettierrc.json) and [.prettierignore](../../.prettierignore)            | Formatting preferences and files excluded from formatting.                                                                                       |
| [.gitignore](../../.gitignore)                                                                     | Files excluded from version control, including local secrets and generated output.                                                               |
| [AGENTS.md](../../AGENTS.md)                                                                       | Repository instructions for coding agents.                                                                                                       |

## Where to make common changes

| Intended change                                | Files to review                                                                                                                                                       |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Change a starting answer or a preset           | `travel-options.ts`                                                                                                                                                   |
| Change a label or explanation                  | The relevant step component and/or `travel-options.ts`                                                                                                                |
| Change an allowed categorical value            | `types.ts`, `validation.ts`, `travel-options.ts` and any matching database constraint in a migration                                                                  |
| Add a saved profile field                      | `types.ts`, `validation.ts`, `travel-options.ts`, the relevant form section, `ProfileSummary.tsx`, `storage.ts`, a database migration and the field reference/example |
| Change required fields or cross-field rules    | `validation.ts`                                                                                                                                                       |
| Change draft saving or step navigation         | `ui/Onboarding.tsx`                                                                                                                                                   |
| Change HTTP request rules or response statuses | `src/app/api/trips/route.ts`                                                                                                                                          |
| Change the backend submission workflow         | `server.ts`                                                                                                                                                           |
| Change database queries or column mapping      | `storage.ts`; use a migration if the table structure must also change                                                                                                 |

Update the relevant tests when changing these behaviours. Code outside the module should use its public `contract`, `ui` and `server` entry points; internal implementation files remain private.

## Anonymous authentication infrastructure

Shared cookie/session clients live under `src/lib/supabase`; `src/proxy.ts` refreshes sessions. Profile rules and database queries stay inside the travel-profile module. The ownership migration adds verified users and owner-only RLS without claiming legacy records. See [anonymous authentication setup](../stage-1/anonymous-auth.md) for deployment and verification, including the separate protocol-fixture browser suite and SQL ownership checks.

The Form migration and factories retain one current Form per Supabase user. Save returns HTTP 200 with id=user_id, the replacement Form timestamps and answers=Form.json. The BIGINT form_id stays internal. UI and draft code are unchanged by #14; Reset answers changes only local answers until another save succeeds.

Issue #8 inspects and records anonymous authentication state on page opening,
including for visitors with a local draft who have never saved. Issue #10 adds
verified-owner drafts and baseline/revision handling in the same private helper. Opening creates
no identity. Save creates one only after recorded absence, rechecking under the
existing helper's cross-tab lock, and otherwise uses existing credentials. With
an available session, `Onboarding.tsx` offers an explicit choice when unfinished
local answers and a saved Form both exist. It preserves the draft until selection;
without unfinished local answers, the saved Form opens in editable review.
`GET /api/trips` calls public `loadTravelProfile()` and private
`readTripProfile()`; storage validates `form.json` and metadata using the existing
Save response schema. The owner-scoped `load_my_form` RPC records activity in the
same transaction without updating Form timestamps. Auth verification, RPC ownership
checks and existing owner-only RLS preserve read isolation. Failed opening/retrieval supports retry without resetting local answers.

See [draft recovery](../stage-1/draft-recovery.md) for the v2 format, safe v1 migration,
owner verification, stale-version warning and revision-scoped Save cleanup.

The country catalogue and required Trip name are described in [countries and trip names](../database/countries.md). `src/instrumentation.ts` runs the optional privileged catalogue initializer at server startup; ordinary questionnaire writers only reference Country.
