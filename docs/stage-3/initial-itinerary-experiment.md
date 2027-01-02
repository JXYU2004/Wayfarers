# Stage 3.2.1: initial itinerary experiment (#66)

This standalone experiment prepares an initial itinerary request from a sample
recommendation collection's complete original form and selected occurrences.
It reuses the Stage 3.1 input/output contracts and the existing Gemini environment
configuration. It introduces no website routes, selection persistence, itinerary
storage, application quota admission or chatbot behaviour.

The implementation is based on `stage-3-itinerary` at `10baecd`, including the
approved itinerary UI. Stage 2's prompt, provider and response contract are unchanged.

## Offline use

From the repository root:

```sh
npm run --silent itinerary:test
npm run --silent itinerary:test -- --case baseline
npm run --silent itinerary:test -- --help
```

Offline is the default. It does not load `.env.local`, import the server provider,
construct a Gemini client or make network calls. It validates the input, resolves
selected references against the one sample source, prepares the request and
validates the hand-authored output fixture. A successful run exits zero and emits
one JSON diagnostic record to stderr with `mode: "offline"` and
`outcome: "fixture-validated"`. There is no generated output on stdout.

Case names are allowlisted; arbitrary input paths and extra initial instructions
are not accepted. Invalid arguments or fixtures exit nonzero with a safe outcome.

## Fixture and contracts

[`initial-baseline.json`](experiments/initial-baseline.json) is an experiment
envelope, not a new API or database contract. It contains:

- One sample source collection, its ID, its complete `{ version: 1, answers }`
  original form and its Stage 2 recommendation response.
- A selection using the existing `recommendationId` and category/index references.
- A hand-authored output validated with `itinerarySchema`.

The fixture describes 3–4 April 2027, beginning at Kyoto Station and ending at
Kansai International Airport. Both `styleNotes` and `additionalInstructions` are
nonempty. The selected occurrences are Nijo Castle and Nishiki Market. The garden
visit demonstrates a gap-filling suggestion. This is sample material, not a live
Gemini observation or proof of travel feasibility, opening hours or dietary suitability.

[`prepareItineraryFixture`](../../scripts/itinerary-fixture.ts) rejects a mismatched
source ID or unavailable occurrence and derives place details from that source.
It does not merge occurrences by name. This local fixture check is not ownership
verification; later backend integration must establish the owned source itself.

The provider input is exactly `itineraryGenerationInputSchema`: `recommendationForm`
and `selectedPlaces`. Both existing instruction fields and all other original
answers are preserved. Output is exactly `Itinerary`; diagnostics and version
metadata are kept outside its five-field daily structure.

Current preparation resolves selection references into plain place JSON objects
in `selectedPlaces`, without `{ reference, place }` wrappers. Archived experiment
requests and measurements retain the earlier format used when they were recorded.

## Reusable operation and baseline prompt

[`prepareInitialItineraryRequest`](../../src/modules/itinerary/request.ts) is pure
and shared by offline checks and the provider. The baseline prompt is versioned as
`initial-itinerary-v1` in [`prompt.ts`](../../src/modules/itinerary/prompt.ts).
The exact v1 text is now archived in
[`prompts/initial-v1.ts`](../../src/modules/itinerary/prompts/initial-v1.ts).
V1 remains the default. The separate [#67 prompt review](initial-itinerary-prompt-review.md)
adds explicit `--prompt v2` selection and four offline cases; the original
baseline fixture and recorded live observation below are unchanged.

[`generateInitialItinerary(input, { onDiagnostics })`](../../src/modules/itinerary/server.ts)
is server-only and returns a validated `Itinerary`. It constructs its SDK client
only after validating input and configuration. It requests JSON Schema output,
requires a complete single candidate and validates the parsed JSON against the
existing Stage 3.1 schema. The caller owns persistence, work identity, admission
and any later explicitly requested retries.

Selected-place inclusion is a feasibility-aware prompt rule. Otherwise valid
output with omissions is accepted; there is no coverage gate, omission-only retry,
JSON repair, fallback sample output or automatic continuation. Diagnostic callbacks
cannot change the provider result, and raw SDK errors are not retained as causes.

The provider uses `GEMINI_API_KEY` and `GEMINI_MODEL`, with no model default. It
follows the current Stage 2 compatibility pattern: explicit Developer API
`v1beta`, no unsupported candidate-count setting and one SDK attempt. Safe HTTP
classification helpers are reused without changing recommendation behaviour.

Provisional experiment settings are a 60-second deadline and 8,192 output tokens,
with no automatic retries or continuation. This bounded ceiling provides baseline
headroom for the daily structure; it is not a measured production allowance or
an application quota decision. Stage 3.2.6 will evaluate initial/follow-up limits
from real observations. A local timeout does not establish that the provider did
not account for work already performed.

## Diagnostics and results

[`scripts/itinerary-test.ts`](../../scripts/itinerary-test.ts) emits one JSON run
record to stderr for each attempted case, including failures. Help is not a run.
The record includes:

- Case, offline/live mode, prompt version and `schemaVersion: "stage-3.1"`.
- A safe configured model ID in live mode; offline/unknown values use `null`.
- `inputSize.characters` (JavaScript UTF-16 code units) and `inputSize.utf8Bytes`.
  These measure the deterministic JSON serialization of system instructions,
  prepared input text and output JSON Schema. They are not token estimates, HTTP
  wire sizes or quota-reservation values.
- Total `elapsedMs`, plus nullable provider `providerElapsedMs`.
- Available nonnegative safe-integer usage fields: prompt, candidate, thought,
  cached-content and total token counts. Missing usage is `null`, not measured zero.
- A safe outcome, optional HTTP status as a nullable field and the experiment settings.

Usage already returned by Gemini is retained even if its output is truncated,
malformed or schema-invalid. Credentials, raw errors, request headers, profile
text and invalid raw output are not written to the diagnostic record. Validated
live itinerary JSON goes separately to stdout; a failed run never substitutes
the expected fixture.

## Authorised live evaluation

The user must explicitly authorise each live evaluation under `AGENTS.md` before
it is executed. The single-case command is:

```sh
npm run --silent itinerary:test -- --case baseline --live
```

Live mode loads the root `.env.local` only after validating the fixture, then
uses the reusable provider for one generation attempt. Injected environment
configuration is supported. Keep output and diagnostics as separate local
artifacts, and record the revision, prompt version and observed outcome before
promoting any reviewed sample into the evaluation documentation. Do not commit
credentials or treat an offline fixture as evidence of live behaviour.

One expressly authorised baseline request succeeded on **2 January 2027 at
06:19 UTC**, using the implementation working diff based on `10baecd`. The saved
[itinerary](experiments/runs/2027-01-02T061943Z-baseline/itinerary.json),
[diagnostics](experiments/runs/2027-01-02T061943Z-baseline/diagnostics.json),
[exact input fixture](experiments/runs/2027-01-02T061943Z-baseline/fixture.json) and
[run manifest](experiments/runs/2027-01-02T061943Z-baseline/run.json) preserve the
result, invocation bounds and source hashes. No credentials are included.

| Observation                       | Recorded result                                                          |
| --------------------------------- | ------------------------------------------------------------------------ |
| Model / prompt                    | `gemini-3.5-flash-lite` / `initial-itinerary-v1`                         |
| Provider latency / runner elapsed | 1,926ms / 2,748ms                                                        |
| Input / output / total usage      | 797 / 524 / 1,321 tokens                                                 |
| Response                          | HTTP 200; successful Stage 3.1 schema validation                         |
| Limits                            | 60 seconds; 8,192 output tokens; one attempt; no retries or continuation |

The response contains both original dates and both selected places. It reflects
vegetarian meal preferences, a station-area hotel and extra airport transfer
time. The generated first morning assumes arrival and hotel check-in before an
8 am castle visit; the source did not establish that check-in arrangement. The
departure-day stroll and transfer timing are also generic because no flight time
was supplied. These are observations for #67's human prompt-quality review, not
additional structural gates. Opening hours, schedules and factual details were
not independently verified.

This supplies the live-generation evidence required by #66. It is one baseline
observation, not a completed quality evaluation; further model calls require new
authorisation. Prompt quality, pacing and feasibility review continue in #67.

## Verification and parallel handoff

The new unit suites cover source/reference validation, preservation of both
instruction fields, deterministic preparation and sizes, offline isolation,
safe runner records, schema enforcement, omissions, missing-versus-zero usage,
timeouts and sanitised errors. Transport tests use the real installed SDK with
all HTTP intercepted; tests of the live code path use doubles and make no AI call.

Run focused checks with:

```sh
npm test -- --maxWorkers=2 tests/unit/itinerary-experiment.test.ts tests/unit/itinerary-provider.test.ts tests/unit/itinerary-provider-transport.test.ts tests/unit/itinerary-runner.test.ts
```

Verified on the #66 working diff based on `10baecd`:

- Default offline execution and the documented npm `--case baseline` command
  passed. The baseline request measured 5,549 characters / 5,549 UTF-8 bytes under
  the metric above; model, provider latency and usage were correctly `null`.
- All 756 unit tests in 35 files passed, including 60 new experiment/provider/
  runner/transport tests. The initial focused pass covered 59 tests; the additional
  deferred-import case passed in the subsequent complete unit run.
- Types, lint, production build, changed-file formatting, documentation links and
  diff checks passed. Service credentials were blanked for combined verification.
- Existing website, UI, Stage 2 provider/prompt, public itinerary contract,
  database, dependency lockfile, environment and Vercel files are unchanged.

Browser/database/integration suites were not repeated because this standalone
slice does not change those flows. The unit/build results are offline verification;
the separate single live observation above is not a full stage regression or a
complete model evaluation. The implementation and live baseline were committed
as `1e01943`; #66 was subsequently closed as completed after review.

#67 can tune the initial prompt and add representative cases using this runner.
#68 can add a separate follow-up prompt/provider operation using the existing chat
contracts. Preserve the initial operation and explicit live opt-in while doing
that work. Selection persistence and itinerary storage remain independent tracks;
this experiment alone does not complete the connected Stage 3.6 milestone.
