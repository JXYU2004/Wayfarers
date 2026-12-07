# Archived website experiment — Stages 2.3–2.6

**Historical record:** the approved cleanup on 7 December 2026 removes this website flow from `stage-2.1-2.2-AI-research`. Production runs `main` with profile saving and sample recommendations. Stage 2.1–2.2 standalone research is preserved. The migration has already been applied remotely and remains in Git with its database tests; existing generations and all other hosted data are preserved. The API, UI and generation-verifier instructions below describe the former experiment, not the current application or supported commands. Existing deployed research builds and hosted Gemini variables are kept at the owner's request; those older builds retain their original backend connections.

## Former experiment behavior

After **Save & discover places** confirms the profile save, the browser opens
`/recommendations`. It loads recommendations associated with the owner's saved
answers or starts generation for a new input. **Explore places** follows the same
path. Missing profiles and lost sessions link back to Trip preferences; unsaved
browser drafts are never used as AI input.

The existing Stage 2.2 Gemini provider receives all 23 validated saved fields.
The eight-category response is validated with the existing Zod contract before
storage and again on retrieval. The dashboard uses saved destinations and starred
interests, displays personalised reasons, and labels its local category images as
illustrations. Suggestions are model output; structural validation does not verify
place accuracy, opening hours or suitability.

## Storage and requests

Apply `20261207000000_recommendation_generations.sql` after the existing eight
migrations. It adds owner-scoped `public.recommendation_generations` and a private
attempt counter. Generations reference Auth users, not replaceable Form IDs;
deleting an Auth account cascades both tables under the existing retention policy.

Each generation retains the exact input snapshot and validated response JSON,
including every place. Identical saved answers reuse the same generation even
when a full save replaces the Form ID. Changed answers select a different cache
entry. The versioned MD5 of canonical JSON is a cache identifier, not an
authentication credential. If the prompt/contract changes incompatibly, update
the cache version in the database functions.

`GET /api/recommendations` only retrieves state. `POST /api/recommendations`
accepts only `{ "retry": true | false }`, verifies the same origin and loads the
authenticated owner's saved profile through the public travel-profile service.
It accepts no caller-supplied profile, owner or generation selector.

The database atomically claims work under the same owner lock used by Form
saving. Overlapping requests reuse pending work. A two-minute lease and unique
claim token prevent late completions from replacing a newer attempt. The provider
retains its existing 60-second timeout and one-attempt policy. The database limits
new generation attempts to **three per owner per ten minutes**, across processes
and changed inputs; reads and cache hits do not consume this allowance.

Ready results survive refresh. Pending work is polled without a second generation
request. Failed or abandoned requests remain failed on refresh until **Try again**
explicitly retries. Generation failures never undo a profile save. A profile
changed during generation cannot receive another input's results as its current
recommendations. Previous snapshots remain available to their owner in storage;
a history/regenerate interface and place bookmarks are separate future work.

Responses use `Cache-Control: no-store`: ready/missing results return 200, pending
202, missing profile 404, missing authentication 401, failed generation 502,
unavailable services 503, and limits 429 with `Retry-After`. Malformed, oversized,
incorrect-content-type and cross-origin POST requests are rejected before work.

## Local configuration and checks

Keep `GEMINI_API_KEY` and `GEMINI_MODEL` server-only in ignored `.env.local`,
alongside the hosted Supabase URL and publishable key. No service-role key is used
by the application. Start with `npm run dev`; saving a profile now opens the live
recommendation flow. Generation sends that profile to the configured Gemini API.

```sh
npm run lint
npm run typecheck
npm test
npm run test:db
npm run test:e2e
npm run test:auth
npm run build
```

Browser suites and the build share Next.js output; run them sequentially and stop
an existing development server first. If auth-test port 3001 is occupied, set
`WAYFARERS_AUTH_TEST_PORT` to a free port; do not stop an unrelated service.
Automated browser tests use explicit recommendation fixtures and do not make
Gemini requests. The PostgreSQL tests verify cache/input ownership, leases,
explicit retries, limits and account cascades; service tests cover concurrent
provider calls, stale inputs and invalid cached/provider output.

The local preview was reviewed, and the existing Vercel application now has
Supabase, shared Redis and server-only Gemini configuration. See the
[verified hosted connection](../setup/hosted-supabase.md#verified-vercel-connection--7-december-2026)
for the deployed revision, release method and production-origin checks.

## Verification record

On 7 December 2026, lint, typecheck, 184 unit tests, 171 database tests, 44
desktop/tablet/mobile browser tests and 25 authentication browser tests passed.
Four duplicate viewport sweeps were intentionally skipped on tablet/mobile.
The production build passed.

A real hosted verification generated eight Singapore places across all eight
categories using the configured Gemini provider. Two overlapping POST requests
produced exactly one database claim; subsequent POST/GET requests reused the same
stored generation. Owner isolation passed, and both synthetic accounts plus
their generations/attempt records were removed. The real local browser also
displayed recommendations and personalised reasons from its existing saved
profile. Existing user answers were preserved.

The subsequent Vercel connection at `a6eecba` passed lint, typecheck, 187 unit
tests and the production build. The deployed browser passed save, edit and full
reload. The public production origin separately passed owner isolation, real
Gemini generation/cache reuse, overlapping requests and the Redis save limit
(ten successes and one HTTP 429 from eleven concurrent saves). All four synthetic
accounts and their owned records were removed after verification.
