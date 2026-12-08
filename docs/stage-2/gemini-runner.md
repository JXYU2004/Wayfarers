# Stage 2.2 Gemini terminal runner

The standalone runner connects the unchanged Stage 2.1 contract to Google's
`@google/genai` SDK. It does not use the survey, authentication, Supabase,
dashboard or recommendation storage. The Step 1 setup files are preserved.

## Offline checks

From the repository root:

```sh
npm run --silent ai:test -- --help
npm run --silent ai:test -- --profile japan-adventure
npm run --silent ai:test -- --all
npm test
```

Without `--live`, the runner validates fixtures only. It does not read
`.env.local`, construct a Gemini client or make an API request. Normal unit
tests mock the Gemini SDK and do not need a key.

Available profile names, in batch order:

1. `baseline`: `docs/stage-1/personalisation-example.json` (Kyoto + Osaka).
2. `japan-adventure`: `docs/stage-2/profiles/japan-adventure.json`.
3. `kyoto-relaxed`: `docs/stage-2/profiles/kyoto-relaxed.json`.
4. `singapore`: `docs/stage-2/profiles/singapore.json`.

Profile names are an allowlist, not arbitrary file paths. All selected fixtures
are validated with the existing submission schema before any live request.

## Later live testing

The commands below **make real Gemini API requests**. Run them only after the
live experiment is authorised, model access is confirmed and quota is checked:

```sh
npm run --silent ai:test -- --profile japan-adventure --live
npm run --silent ai:test -- --all --live
```

Live mode explicitly loads the repository-root `.env.local`. Injected process
variables take precedence. `GEMINI_API_KEY` and `GEMINI_MODEL` must both be
nonempty; there is no model default. A blank model ID produces a configuration
failure before constructing the client. Enter credentials privately as described
in the [Step 1 setup guide](../setup/gemini-api.md).

Use npm's `--silent` option to suppress its own script banner when consuming
stdout as JSON. One profile prints formatted validated JSON to stdout. `--all` runs sequentially
and prints JSON Lines: one complete Stage 2.1 response object per line, in the
order above, without a new output envelope. Diagnostic messages and JSON summaries
go to stderr and contain the fixture name, configured model, elapsed milliseconds,
outcome and available numeric usage counts. The key, raw SDK errors and request
headers are never logged. The first failure stops the batch with a nonzero exit
status; previously completed JSON Lines remain on stdout.

## Provider behaviour

`src/modules/recommendations/server.ts` exposes `generateRecommendations(profile)`
for an already validated `TravelProfile`. It returns only the existing
`RecommendationResponse`. An optional `onDiagnostics` callback receives the
sanitised diagnostic summary separately. This module is marked `server-only`;
the npm runner uses Node's `react-server` export condition and `tsx` to load the
same implementation outside Next.js.

The client is constructed only when generation is requested and configuration
passes. `prepareRecommendationRequest()` supplies the shared fixed system instruction
and user JSON. The provider derives JSON Schema from the existing Zod response
schema, requests JSON, checks completion, parses the returned text and returns
Zod's validated data. Missing categories, extra fields and malformed JSON fail;
there is no repair, fallback sample response or automatic continuation.

Current resource settings are a 60-second deadline, 4,096 output
tokens and one candidate. SDK retries and continuation are explicitly disabled.
The output ceiling was reduced from the original 8,192 by issue #36. The terminal
runner remains an administrator experiment without a user identity; only the
authenticated application flow enforces the [seven-day allowance](token-allowance.md).
The output token ceiling does not impose a recommendation count. Other model
generation settings retain SDK/model defaults. A timeout aborts local waiting;
the service may still account for work already performed.

The existing Zod schema checks structure, not factual accuracy, duplicate places,
word counts or personalised suitability. Keep the prompt's existing overlap rules
when inspecting results: uniqueness within each category and across the three
starred categories; overlap involving unstarred categories is allowed.

The project owner has now reported successful live runs for all four fixtures
using `gemini-3.5-flash-lite`. See the [live evaluation record](gemini-evaluation.md)
for the supplied measurements, quality observations and an unverified place-name
finding. Successful response validation does not establish factual accuracy or
guarantee future model access or quota.

## Approved token optimisation

The A + B revision compresses overlapping prompt wording and prefers descriptions
of about 8–12 words, personalised reasons of about 12–18 words and usually one or
two distinct, useful tags. The existing one-sentence maxima remain 20 and 25
words respectively. These preferences add no Zod constraints or fixed counts.

All 23 profile fields, eight category names, four required place fields,
independent scores and manually starred interests, hard exclusions, photography
handling, revisit context, destination boundaries, duplicate policy and factual
cautions are retained. Empty categories remain acceptable when no suitable place
is known. JSON Schema generation, provider settings and the request format are
unchanged. See the [separate optimisation evaluation](gemini-optimisation-evaluation.md)
for measured results rather than treating shorter wording as proven token savings.
