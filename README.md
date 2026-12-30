# WAYFARERS

A calm, minimal travel personalisation interface. **Stage 1** provides a four-step survey, editable review and travel-profile storage owned by anonymous Supabase Auth sessions. **Stage 2** displays the owner's newest saved recommendations and personalised reasons, automatically generates for verified saved changes, and follows pending work with quota/failure guidance. A standalone Gemini runner, recommendation database operations and a protected generation HTTP endpoint are implemented; historical-context selection/preparation is retained as legacy code. Itinerary generation, maps, account sign-in screens and booking services remain outside the current experience.

## Run locally

Use **Node.js 24 LTS** (recommended) or Node.js 22.12+ LTS, with npm. The project’s engine range also accepts Node.js 26+. This covers the requirements of Next.js, the Supabase SDK and the test runner.

```sh
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Fonts are served locally; the running interface does not need third-party font or image requests.

Open [the Stage 2 dashboard](http://localhost:3000/recommendations) to explore eight categories from your newest-created retained collection, including descriptions, tags and personalised reasons. The dashboard reads saved content through `GET /api/recommendations/latest/content` and loads saved destinations and starred interests through `GET /api/trips`. Retained collections remain readable without a current Form or generation allowance. Missing results, valid empty collections, profile failures and content/session failures have explicit states; failures offer read retries. Unfinished browser drafts do not control this page. See [the saved-results guide](docs/stage-2/saved-results-ui.md) for data mapping, request-status separation and verification.

The [Stage 2.1–2.6 AI integration roadmap](docs/stage-2/stage-2-recommendations.md#ai-integration-roadmap) separates implemented foundations from the remaining application flow. Stages 2.1–2.3 supply the fixed prompt/full 24-field input, response schema, [four experiment profiles](docs/stage-2/stage-2-recommendations.md#experiment-profiles-29), completed standalone Gemini experiment and saved-profile dashboard preferences. Stage 2.4 supplies owner-scoped recommendation storage, three-set LRU retention and bookmark database operations; completion does not establish deployment to an existing database. Stage 2.5.1's [context selector](docs/stage-2/snapshot-comparison-policy.md) and Stage 2.5.2's historical-context handoff (#46) are implemented and retained as legacy code. Stage 2.5.2 also supplies the active [newest-completed read APIs](docs/database/recommendation-storage.md#newest-completed-read-api-stage-252-44), [saved-change request resolution](docs/stage-2/recommendation-requests.md) and request-checked Form loading. Backend generation and token accounting (2.5.3) are implemented; Stages 2.6.1–2.6.2 connect save-to-results generation and display; #56/#57 and 2.6.3.1 add return/cross-tab checks and retrieval consistency. Stage 2.6.3.2 adds save blocking; 2.6.3.3 adds cancellation with backend state preserved across refreshes and browsers, cross-tab notifications and explicit retry. The historical Stage 2.6 [local integrated verification](docs/setup/local-supabase.md#final-local-checks-59-step-4) passed; [hosted release gates](docs/setup/vercel-deployment-readiness.md#current-stage-263-review-59) remain outstanding. The [fresh-generation decision](docs/stage-2/fresh-generation-decision.md) uses only the complete current form for new AI calls and preserves database snapshot insertion.

Issue #50 implements ordinary app entry: verified owners with retained completed recommendations go to `/recommendations`; visitors without a session and owners without completed sets keep the survey. **Trip preferences**, dashboard branding and recovery links use `/?edit=preferences` to bypass the redirect and preserve editing/draft recovery. Entry inspection uses the existing metadata API without creating an identity, generating recommendations, consuming tokens or touching LRU timestamps. Failed checks offer retry or existing session recovery.

Issue #51 takes confirmed profile saves directly to recommendations, preserves the confirmed-name notification, and resolves the current server request. Owner-scoped recommendation status/IDs are persisted separately from unsaved survey drafts, without copying profile answers. Ready results resolve the current request; generation-required and in-progress results remain unresolved. Failed or unconfirmed saves stay on the survey with their drafts. Issue #54 displays saved generated cards while checking current request metadata separately; displaying older results cannot resolve a newer saved change. Issue #55 connects automatic generation, bounded pending observation and explicit quota/failure retries. See the [active workflow guide](docs/stage-2/automatic-generation-ui.md).

The implemented #45 tracking compares saved changes against existing `Form.json` within the save transaction, carries the current request ID as Form metadata and adds one small request/status table. It requires no duplicate complete-JSON baseline table or legacy Stage 2 recommendation backfill. Existing Stage 1 profiles receive an initial request ID once when recommendation resolution needs it. `POST /api/recommendations/resolve` returns missing-profile, generation-required, in-progress, cancelled or ready, without calling Gemini; Stage 2.6.1 uses this classification for browser request state. See [saved-change tracking](docs/database/recommendation-storage.md#saved-change-tracking-stage-252-45).

Issue #52 keeps confirmed saves successful through recommendation lookup or browser-storage failures. A shared in-memory request session survives navigation, scopes active state to the verified owner, and rejects superseded replies. Completion is accepted only after rechecking the server's current owner/request metadata; a cached clean record or an older completed result is insufficient. Lookup retry uses the existing saved profile without another save. Return checks (#56), storage-event synchronisation (#57) and retrieval consistency (2.6.3.1) extend this shared session; 2.6.3.2 adds save blocking, while 2.6.3.3 adds the cancellation workflow/UI and persistent cancelled state. See the [retrieval consistency guide](docs/stage-2/automatic-generation-ui.md#retrieval-consistency-2631).

Issue #53 exposes the existing generation coordinator through `POST /api/recommendations/generate`. Ordinary generation takes no input; explicit Retry for cancelled work supplies its request/work target. It validates current owner/request scope, preserves reuse/admission/settlement safeguards, returns explicit generation/quota/failure outcomes and declares a separate long-request budget. Issue #55 calls it only for verified unresolved saved changes or explicit generation retry, retaining older results and separate read/status retries. See the [HTTP contract and deployment prerequisites](docs/stage-2/generation-http-api.md).

Issue #59 replaces blanket generation startup cleanup with database expiry. Each admitted attempt has a 240-second deadline; status, save and generation operations recover only the verified owner's expired work. Existing provider timeouts remain unchanged. Expiry retains the reservation and does not automatically call Gemini. Stage 2 has not been deployed, so the migration removes the old startup RPC without legacy-attempt backfill or a compatibility fallback. See [generation expiry](docs/database/recommendation-storage.md#generation-expiry-59). Hosted release checks belong to [#62](https://github.com/JXYU2004/Wayfarers/issues/62).

## Scenic interface

The app uses the existing, locally stored `public/images/alpine-lake.jpg` as its scenic background. The requested `public/images/wayfarers-background.jpg` was not present; the existing photograph was selected as the alternative. It is not a copy of the missing village/valley reference.

The background covers the viewport without stretching and uses a separate, lightly blurred layer plus a neutral overlay. The centred form panel stays sharp, with a nearly opaque off-white surface, moderate corners and a restrained shadow. Unsupported backdrop blur falls back to an opaque surface. The page scrolls normally without parallax or additional animation. The simple inputs, four steps and submission contract are preserved. Change the image URL and crop in `.scenic-background::before` in `src/app/globals.css` if replacing the photograph later.

The entire form works without Supabase. In that case, a notice on the review screen explains that database saving is unavailable. Submitting a valid profile returns HTTP 503 and explains that **nothing has been saved to a database**. It never displays a simulated success screen. Your draft stays available in the current browser when storage is available.

## Test real Supabase on localhost

On this Windows workspace with Ubuntu WSL installed:

```sh
npm run supabase:start
```

This starts real local Auth, PostgREST and migrated PostgreSQL services. The
integration suite checks saving, retrieval, ownership and recommendation recovery.
It uses Supabase's experimental native Linux runtime inside WSL; no Docker or cloud
project is required. The helper
writes public connection values to ignored `.env.local`. Before running
`npm run test:integration`, follow the [process-only local service-key setup](docs/setup/local-supabase.md#recommendation-integration-coverage-59-item-2).
The full suite needs that key for trusted test arrangement; it is not written to
the environment file. For manual testing, run `npm run dev` after startup.
See [local setup and lifecycle](docs/setup/local-supabase.md).

## Connect hosted Supabase

For Vercel, use the [environment matrix and deployment checklist](docs/setup/vercel-configuration.md).
Production remains on `main`. Preview is planned to share the existing backends;
see the [shared-resource audit and scope steps](docs/setup/shared-production-preview-audit.md)
for its Production data and rate-limit effects.

The [Form schema](docs/database/form-schema.md), [SQL factories](docs/database/form-factories.md), and
[application integration](docs/database/form-integration.md) ship together. The application now
calls `insert_or_update_form`; older applications using `save_my_trip_profile` are
incompatible with the cutover. Existing deployments need a coordinated write-maintenance
window, a backup and a successful dry run before applying these changes.

1. Create a Supabase project and enable **Anonymous Sign-Ins** in Authentication settings.
2. Apply unapplied migrations in filename order through `20261226000000_recommendation_generation_expiry.sql`.
   For an existing deployment, follow the [cutover instructions](docs/database/form-schema.md#verification-and-rollout).
   The [recommendation storage guide](docs/database/recommendation-storage.md#verification) also records an in-place migration edit: normal migration reruns do not update a database that applied an earlier version of that file.
3. Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_SUPABASE_URL` and
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` using the project's publishable key
   (`sb_publishable_…`). Set them before building and in the running environment.
4. Deploy this application, then verify first/repeated saves before reopening writes.
   The response `profile.id` is the Supabase user UUID. Each save replaces that user's
   Form and returns its timestamps and JSON answers. Check two-owner isolation through
   both the application and Supabase Data API with authenticated user tokens.

Run `npm run test:db` for schema/factory checks and `npm run test:db:concurrency`
for separate connections against a disposable local PostgreSQL cluster. See the
[authentication guide](docs/stage-1/anonymous-auth.md) for session behavior and the
[integration verification](docs/database/form-integration.md) for the two security checks.
Migrations and hosted settings are not applied automatically.

The [AI quota table](docs/stage-2/token-allowance.md) prepares a 30,000-token default
allowance per Auth identity. This migration adds only the schema and access permissions;
Stage 2.5.3's server coordinator adds initialization and enforcement. Table setup
requires no additional secrets; generation operations require a private Supabase
key and Gemini configuration. The dashboard calls the protected generation endpoint
for verified saved changes and explicit retries. See the [hosted readiness record](docs/setup/vercel-deployment-readiness.md#current-stage-263-review-59)
before release; hosted configuration and deployment verification are tracked in #62.

## Experience

- **The trip:** up to ten destination chips, native date pickers, calculated days/nights, traveller counter, companions, trip endpoints and transport. Enter, comma, the add button or leaving the destination field adds its contents. Return must be after departure; solo trips require one traveller.
- **Your interests:** eight keyboard-accessible 0–10 sliders with screen-reader descriptions, three favourite interests and five editable personality presets. Selecting a preset fills scores and favourites; both remain independently editable.
- **Travel style:** pace, adventure, tourist preference, daily schedule, free time and optional notes.
- **Practical preferences:** budget, accommodation, daily travel time, walking, prior visits, exclusions and additional instructions.
- **Review:** all answers, all eight interest scores and the three favourites; each section can be edited and returned directly to review.
- **Submit:** server validation, loading state, disabled controls, clear retryable failures and a success screen only after confirmed database storage.

Drafts remain in browser `localStorage`. The shared [draft recovery helper](docs/stage-1/draft-recovery.md) stores v2 answers, survey step, verified owner, canonical saved baseline and a unique revision. V1 drafts are validated and offered for explicit migration; legacy UUIDs never establish ownership. Opening inspects the session without creating a user. Save establishes an identity only after recorded absence, verifies ownership, and submits the answers. Drafts survive refreshes in the same browser; storage failures preserve current-visit answers in memory. A confirmed Save clears only its submitted draft revision. **Reset answers** changes the current local draft until another Save succeeds. Session loss preserves answers and requires explicit acknowledgement before saving under a new identity. Anonymous profiles do not automatically appear on another device. Notes are plain application data; only enter information you want included in the profile.

## Structure and important files

Browse the [documentation index](docs/README.md) for guides grouped by topic. See the [file guide](docs/architecture/file-guide.md) for each file's purpose, the browser-to-database flow, and where to make common changes.

Wayfarers is being developed as a **modular monolith**: one Next.js application deployed as a unit. The travel-profile module groups survey UI, types, validation, defaults, choices and server submission. Shared infrastructure under `src/lib/supabase` owns cookie clients, session setup and verification helpers; `src/proxy.ts` refreshes sessions. Supabase provides managed PostgreSQL storage through the module's private storage implementation. ESLint enforces access through the module's public entry points.

```text
src/
├── app/                              # Next.js entry points
│   ├── layout.tsx
│   ├── page.tsx
│   ├── globals.css
│   ├── icon.svg
│   └── api/
│       └── trips/
│           └── route.ts              # HTTP checks and response handling
├── modules/
│   └── travel-profile/
│       ├── contract.ts               # Public types and validation schemas
│       ├── server.ts                 # Public server-only submission interface
│       ├── storage.ts                # Private Supabase persistence
│       ├── types.ts                  # Profile and internal survey types
│       ├── validation.ts             # Validation implementation
│       ├── travel-options.ts         # Defaults, choices, presets and helpers
│       └── ui/
│           ├── index.ts              # Public survey entry point
│           ├── Onboarding.tsx        # Survey state, drafts and submission
│           ├── TripDetails.tsx
│           ├── TravelInterests.tsx
│           ├── TravelStyle.tsx
│           ├── PracticalPreferences.tsx
│           ├── ProfileSummary.tsx
│           └── ProgressIndicator.tsx
└── components/
    └── ui/                           # Generic reusable UI
        ├── FormInput.tsx
        ├── SelectCard.tsx
        ├── Slider.tsx
        └── Icon.tsx

supabase/
└── migrations/                       # Versioned database changes
tests/
├── fixtures.ts
├── unit/
│   ├── api.test.ts
│   └── travel-profile/
│       ├── server.test.ts
│       └── validation.test.ts
└── e2e/
    └── onboarding.spec.ts
docs/
├── README.md                         # Documentation index
├── architecture/                     # Codebase and file guide
├── stage-1/                          # Profile inputs, sessions and drafts
├── stage-2/                          # Discovery UI and AI experiment plan
├── database/                         # Schema, SQL factories and integration
├── setup/                            # Local/hosted Supabase and deployment
└── operations/                       # Save limits and profile retention
public/
└── images/                           # Locally served scenic background
```

Application code uses these public entry points:

| Entry point                         | Callers                 | Exposes                                      |
| ----------------------------------- | ----------------------- | -------------------------------------------- |
| `@/modules/travel-profile/contract` | Browser and server code | Profile types and validation schemas         |
| `@/modules/travel-profile/ui`       | The home page           | Survey component                             |
| `@/modules/travel-profile/server`   | Server code             | Save/load operations and configuration check |

The dependency flow is `survey → /api/trips → server.ts → storage.ts → Supabase`. The contract stays independent of server and storage code. Both server and storage import `server-only`, so Next.js rejects their use in browser code. Generic UI stays shared under `src/components/ui`.

The `architecture/public-travel-profile-imports` rule in `eslint.config.mjs` rejects imports of private implementation files from outside the module. It resolves `@/` aliases and relative paths before checking the destination, including imports, re-exports, literal dynamic imports and TypeScript import types. Public entry points are also accessible through equivalent relative paths and explicit file extensions. Files inside the module may import each other. The only test exceptions allow `tests/fixtures.ts` and `tests/unit/travel-profile/validation.test.ts` to import `travel-options.ts`; they do not allow access to storage or other private files. Run `npm run lint` to check these rules. This uses ESLint's [custom rule support](https://eslint.org/docs/latest/extend/custom-rules).

The endpoint handles HTTP checks and formatting, then calls `submitTravelProfile(body)`. The server interface validates the complete submission, checks configuration, verifies cookie authentication and coordinates owner-scoped persistence. It returns a saved reference or an `invalid`, `unavailable`, `unauthenticated`, `auth-unavailable` or `storage-failed` result without HTTP response objects or private database errors. The endpoint maps these results to the existing HTTP responses. The server-rendered home page uses `isDatabaseConfigured()` from the same public server interface. Storage passes the validated questionnaire to the SQL factory and maps the returned user UUID, Form timestamps and Form.json into the existing response. SQL atomically replaces the owner’s current Form and populates its dependent rows. The last successful save wins, including retries of older answers.

`package.json` and `package-lock.json` define the npm toolchain. `tsconfig.json`, `next.config.ts`, `eslint.config.mjs` and `postcss.config.mjs` configure strict TypeScript, Next.js, linting and Tailwind 4. `vitest.config.ts` and `playwright.config.ts` configure the two test suites. Next.js generates `AGENTS.md` with instructions for future development; existing `.idea` files are preserved.

Run `npm run format` to consistently format the source, tests and project configuration with Prettier.

## Data and API

See [the personalisation input inventory](docs/stage-1/personalisation-inputs.md) for every field, default, requirement, allowed value, storage mapping and future AI use. [The complete example request](docs/stage-1/personalisation-example.json) is checked against the shared submission schema by the unit suite. The answer schema still covers every collected profile field. Issue #7 adds a separate migration for verified ownership and update timestamps.

`POST /api/trips` accepts `Content-Type: application/json` with:

```ts
{
  profile: TravelProfile;
}
```

Zod validates every field on the server before insertion, trims text, enforces valid dates, score ranges, unique favourites, enum values and bounded notes. The API accepts payloads up to 32 KiB. It rejects mismatched browser origins and does not return private database errors. Responses are not cached.

| Status          | Meaning                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------- |
| 200             | Profile created or updated; returns `{ profile: { id, createdAt, updatedAt, answers } }`    |
| 400 / 413 / 415 | Invalid JSON, oversized payload or unsupported content type                                 |
| 403             | Browser origin does not match the application origin                                        |
| 401             | Missing or invalid authentication; draft retained                                           |
| 422             | Invalid profile; includes field errors                                                      |
| 503             | Supabase is not configured or authentication is temporarily unavailable; retry is available |
| 502             | Database write failed; retry is available                                                   |

Form stores the complete questionnaire JSON, a generated replaceable BIGINT form_id, the stable Supabase user_id and Form timestamps. Owner-only RLS allows reads; authenticated writes use the restricted factory. Direct table mutations are denied and legacy rows stay in a restricted archive. The API keeps { id, createdAt, updatedAt, answers }: id is user_id, the timestamps belong to the current Form, and answers comes from Form.json. Form IDs remain internal and are never converted to JavaScript numbers. Ordinary saves use a user-scoped publishable-key client. See the [authentication guide](docs/stage-1/anonymous-auth.md) for the migration and retry rules. One Save operation now creates or updates the profile, and the survey stays editable after saving. Owner-aware draft recovery is described in [the #10 guide](docs/stage-1/draft-recovery.md); Save API limits and 90-day anonymous retention are described in [the operations guide](docs/operations/profile-retention.md).

`GET /api/trips` independently verifies cookie authentication and reads only the
current owner's Form through the public profile service and a user-scoped
`load_my_form` RPC, recording activity without changing saved-answer timestamps. HTTP 200 returns `{ profile: { id, createdAt, updatedAt, answers } }`,
using the same schema as Save. Answers come directly from `form.json`. A
successful authenticated no-row query returns `{ profile: null }`. Missing/invalid
auth returns 401, configuration/auth service failures return 503, and database
failures, unexpected duplicates or invalid stored profiles return 502. Responses
are no-store, and caller-supplied owner/profile IDs never select a profile.

On page opening, session inspection records available, absent or lost identity
without creating an Auth user. Half-filled local answers do not require an Auth
session. Save creates an identity only after recorded absence, rechecking under
the existing helper's cross-tab lock to reuse another tab's new session. Failed
checks stay unknown and never trigger signup. No Form is written until Save.
When unfinished local answers and a saved Form both exist, the UI offers
**Resume unfinished answers** or **Load saved version**. The local draft is
preserved and editing, Save and autosaving pause until selection. Resume keeps
the draft; Load replaces the local answers with the saved version and clears
the draft. Neither choice writes to the database. With no unfinished local
answers, the saved Form opens directly in editable review. Temporary opening/retrieval failures support retry
while preserving answers. A lost previous identity is not silently replaced;
explicit recovery remains available when saving. The [shared #8/#10 draft lifecycle](docs/stage-1/draft-recovery.md) checks verified ownership, warns about changed baselines and preserves newer revisions when an older Save completes.

## Save limits and retention

Save defaults to 10 attempts per verified user in a 60-second window. Excess
requests return 429 with Retry-After; answers and drafts remain available for retry.
Anonymous profiles become eligible for cleanup after 90 days without a successful
load or save. See [counter configuration, cleanup preview and scheduler setup](docs/operations/profile-retention.md).
Production requires shared Redis unless explicitly running one persistent process.
This limit covers the Next.js API only; direct Supabase calls are outside its scope.

Your profile is saved in this browser. Clearing site data may delete your saved profile.

## Checks

Issue #15 adds [selective SQL updates](docs/database/form-components.md) for every
questionnaire attribute and individual interest scores, with atomic relational
synchronization and an automatic Form update timestamp. It is a separate database
capability; the survey continues using its existing full-save flow.

```sh
npm run lint
npm run typecheck
npm test
npx playwright install chromium
npm run test:e2e
npm run test:auth
npm run build
```

The survey browser suite starts an explicitly unconfigured app for its real API failure test; the separate authentication suite starts an isolated local Supabase protocol fixture. It uses a separate explicit mocked response to verify confirmed-success rendering, retry behaviour, loading and duplicate-click protection without writing to a live database. Unit tests mock the database client to check the factory contract, response ownership and retries. Actual Supabase connectivity must be verified using the setup steps above when credentials are available.

Issue #14 verification: the application uses the #13 SQL factory and preserves the existing response, UI and drafts. See [integration and security evidence](docs/database/form-integration.md). Hosted Supabase verification remains a release prerequisite; no hosted configuration or migration was changed by this work.

Playwright covers all four steps in desktop, tablet and mobile Chromium, required fields, date ordering, interest presets and selection, retained values, refresh restoration, review edits, the exact full submitted profile, unconfigured storage, failure/retry, a simulated successful response and viewport overflow at 320, 768, 1024 and 1440 px. It also checks that the local scenic image loads, its layer covers the viewport and the form panel is not filtered. Browser screenshots/traces are written to ignored `test-results/`.

## Credits

Scenic photograph: [Lago di Braies via Unsplash](https://images.unsplash.com/photo-1501785888041-af3ef285b470), downloaded as a local asset under the [Unsplash License](https://unsplash.com/license). The licence permits copying and distribution as part of this website, including commercial use; it excludes selling the image unchanged or compiling a competing image service. Typography: DM Sans, distributed by Fontsource under its included open font licence. Icons: Lucide.

Country destinations and the required trip name use the [country catalogue migration and startup initializer](docs/database/countries.md). Apply the new migration with the matching application; startup seeding optionally uses a server-only secret key.
