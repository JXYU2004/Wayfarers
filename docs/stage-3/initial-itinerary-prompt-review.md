# Stage 3.2.2: initial itinerary prompt review (#67)

Status: **the user accepted v5 as the chosen prompt for #67**, with four
representative live v5 outputs and known limitations documented as follow-up work.
See the [accepted review](initial-itinerary-v5-acceptance-review.md) and
[follow-up register](initial-itinerary-follow-up-work.md). Historical preparation
below is based on `stage-3.2` at `1e01943`. Live calls require explicit approval.

This guide retains the v2 preparation and first live comparison. The subsequent
[v3 timing and evening review](initial-itinerary-v3-review.md) records that candidate
and its first authorised live comparison without changing the v1/v2 sources,
fixtures or saved results.
The [v4 practical-commitments review](initial-itinerary-v4-review.md) records the
next revision and four-version comparison, including restored practical details
and the evening-specificity tradeoff.
The [v5 evening and break review](initial-itinerary-v5-review.md) records the
latest baseline, restored named/optional evening outing, consolidated break note
and remaining caveats. V1 remains the default.

The agreed direction is to retain the concise output style while improving
realism, useful specificity, geographic flow and repetition. The Stage 3.1 input
and output contracts remain unchanged. This slice adds no website, database,
quota-enforcement or chatbot integration.

## Preserved v1 and explicit candidate selection

The exact original [v1 source](../../src/modules/itinerary/prompts/initial-v1.ts)
is archived without text changes. Its SHA-256 matches the original prompt source
recorded in the [authorised v1 run manifest](experiments/runs/2027-01-02T061943Z-baseline/run.json).
The original [baseline fixture](experiments/initial-baseline.json), generated
output, diagnostics and readable result are unchanged.

The [prompt registry](../../src/modules/itinerary/prompt.ts) preserves the existing
v1 exports and default. The [v2 candidate](../../src/modules/itinerary/prompts/initial-v2.ts)
is selected explicitly as `v2`; it is not yet the chosen/default prompt.

```sh
npm run --silent itinerary:test -- --case baseline --prompt v1
npm run --silent itinerary:test -- --case baseline --prompt v2
npm run --silent itinerary:test -- --all --prompt v2
```

These commands are offline. `--all` validates the four cases sequentially and
emits one diagnostic record per attempted case. It is offline-only: combining it
with `--live`, or combining `--all` with an individual `--case`, fails before
environment loading or provider construction. It stops at the first failed case.
Unknown prompt IDs and case names are rejected without echoing their raw values.

The reusable operation also accepts explicit selection:
`generateInitialItinerary(input, { prompt: "v2", onDiagnostics })`. Pure preparation
uses `prepareInitialItineraryRequest(input, "v2")`. Omitting the selector retains
v1 for existing callers. The provider and runner record the selected full version
(`initial-itinerary-v1` or `initial-itinerary-v2`); another version's callback
usage is not attached to that run.

## Candidate changes and intended review

| Area              | v2 direction                                                                                                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Detail            | Keep short useful entries, usually one sentence with a place/area, purpose and practical pacing. Avoid padding or long essays.                                                                   |
| Arrival/departure | Anchor to supplied start/end locations. Do not invent flights, arrival at dawn, hotel bookings, early check-in or guaranteed checkout arrangements. Preserve flexibility when times are unknown. |
| Clock times       | An early-start preference is not a venue opening time. Avoid unsupported precise schedules or claims of verified availability/access.                                                            |
| Routing and pace  | Group nearby visits, allow transfers/rest/meals and honour walking, pace and free-time preferences. Do not rescue an overloaded selection by rushing or excessive transfers.                     |
| Food              | Put ordinary meals in the food fields; repeat them in activities only when the meal/market visit is itself a meaningful experience.                                                              |
| Accommodation     | Give useful area/type and transport/preference context without presenting a suggestion as booked.                                                                                                |
| Specificity       | Use sufficiently supported identifiable places, or honest area-based guidance when a specific venue is uncertain. Avoid invented businesses and unlocated generic suggestions.                   |
| Remarks           | Prefer relevant uncertainty, access/booking/transfer checks and practical constraints over repeated generic filler.                                                                              |

Both versions retain the complete original form, including `styleNotes` and
`additionalInstructions`, with no extra initial-instructions field. Selected
places remain priorities subject to feasibility. Gap-filling suggestions and
otherwise valid omissions remain acceptable, without a coverage gate,
omission-only retry or mandatory omission explanation.

These are prompt intentions for human evaluation. Offline checks do not prove
that Gemini follows them, or that generated travel details are factual.

## Four sample cases

Each file contains a complete original form, one source collection, selected
occurrence references and a **hand-authored output fixture**. These output
fixtures are validation/review aids, not v2 model observations or exact-output
oracles. All source names and visit suggestions require ordinary factual review.

| Case                                                                      | Profile and source                                                                                                                               | Focus                                                                                                                         |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| [`baseline`](experiments/initial-baseline.json)                           | Original two-day Kyoto sample; Nijo Castle and Nishiki Market selected.                                                                          | Direct v1/v2 comparison, concise detail, meal duplication, early check-in assumptions and flexible airport departure.         |
| [`relaxed-access`](experiments/initial-relaxed-access.json)               | Three-day Singapore family trip; late starts, minimal walking, vegetarian meals and access checks; two selected visits.                          | Gentle pacing, rest/free blocks, practical constraints and no unsupported accessibility guarantees.                           |
| [`dispersed-selection`](experiments/initial-dispersed-selection.json)     | Two-day Kyoto-based trip with six selected occurrences spanning Kyoto, Tokyo, Osaka and Nara; relaxed pace, minimal walking and short transfers. | Feasible omissions, stable base and no forced long-distance coverage. The hand-authored output deliberately omits selections. |
| [`sparse-repeated-names`](experiments/initial-sparse-repeated-names.json) | Six-day Tokyo-to-Kyoto trip; two culture occurrences both displayed as National Museum, with different city-specific descriptions and indices.   | Preserve distinct occurrences, geographic progression, useful gap-filling and avoidance of accidental repeated visits.        |

The repeated-name case identifies Tokyo National Museum and Kyoto National Museum
through their source descriptions. It is an intentional ambiguity in the short
display name, not a reason to collapse records by name. The provider still does
not reject an otherwise valid output because one selected occurrence is omitted.

## Review checklist and comparison method

Review the generated result against its own original form and selected source:

1. Dates, start/end locations, both instruction fields and practical preferences
   are reflected without importing a newer form or inventing missing arrangements.
2. Days and transfers fit the requested pace, walking and free-time constraints;
   no obvious overload, unnecessary backtracking or accidental repeat visit.
3. Selected places are prioritised where feasible, additions fit the trip and
   reasonable omissions are accepted. Names alone do not establish identity.
4. Activity, food, accommodation and remark text stays concise and useful, with
   limited repetition and clearly located suggestions.
5. Factual uncertainty and missing timing are handled honestly. A reminder to
   confirm details does not establish that those details were checked.

The existing live v1 Kyoto baseline used `gemini-3.5-flash-lite`, with 797 input,
524 output and 1,321 total tokens, and 1,926ms provider latency. It passed the
schema, but assumed hotel check-in before an 8 am castle visit and used generic
departure-day timing. These are quality observations for the first comparison.

Keep the configured model, fixture and provider settings fixed when comparing
that baseline with v2. Save each actual prompt/version, input snapshot, generated
output and diagnostics. Record which quality points improved, regressed or remain
uncertain alongside measured latency and available token usage. A single run is
an observation, not proof of consistent quality or token savings.

V2 contains more instruction text. The offline input-size comparison includes
instructions, the prepared JSON input and response schema; it is not a token
estimate or monetary cost measurement. The first separately authorised Kyoto
comparison below records actual provider usage; the other cases remain unmeasured.

## Offline evidence and remaining work

The saved [offline validation record](experiments/reviews/initial-v2-offline.json)
records all four cases with both versions, source hashes and preservation of v1.
Its zero-live-call count describes the time of offline validation, before the
subsequently authorised Kyoto run below; it is not a cumulative run counter.
The normal tests use provider doubles or intercept all HTTP at the installed SDK
transport. Live-path test arguments do not authorise or execute real Gemini calls.

Verified on the #67 working diff based on `1e01943`:

- All eight case/prompt combinations passed offline, with model, provider latency
  and token usage correctly unavailable. During those offline checks, no credentials
  were loaded by the runner and no real Gemini request was made.
- The focused itinerary suite passed 85 tests. The complete unit run passed all
  781 tests in 36 files; types, lint and production build passed.
- Changed-file formatting, 22 local documentation links, diff checks and the
  validation record's runtime-source hashes passed.
- V1's archived source matches its recorded original hash and the baseline
  request still measures 5,549 characters/bytes. V2 measures 6,977 for that same
  fixture, an increase of 1,428 under this metric. These offline sizes are separate
  from the subsequent actual token/latency observations below.
- The original v1 fixture and saved live artifacts, website, Stage 2 generator,
  Stage 3.1 contracts, database, environment and Vercel files are unchanged.

Browser/database/integration suites were not repeated because those flows are
unchanged. This is offline experiment verification, not a completed model-quality
evaluation or a full stage regression.

## First authorised v2 Kyoto comparison

One explicitly authorised v2 baseline request succeeded on **2 January 2027 at
06:53 UTC**, using the same original input fixture and `gemini-3.5-flash-lite` as
v1. The 60-second deadline, 8,192-token output cap, single attempt and disabled
continuation were unchanged. No retries or calls for the other three cases ran.

Saved evidence includes the
[v2 result](experiments/runs/20270102T065316978Z-baseline-v2/result.md),
[raw output](experiments/runs/20270102T065316978Z-baseline-v2/itinerary.json),
[diagnostics](experiments/runs/20270102T065316978Z-baseline-v2/diagnostics.json),
[exact prepared request](experiments/runs/20270102T065316978Z-baseline-v2/request.json),
[run manifest](experiments/runs/20270102T065316978Z-baseline-v2/run.json) and
[side-by-side review](experiments/runs/20270102T065316978Z-baseline-v2/comparison.md).
V1 artifacts are unchanged, and current runtime-source hashes match the code
checked offline and used for this run.

| Measurement      |      V1 |      V2 | Observed change |
| ---------------- | ------: | ------: | --------------: |
| Provider latency | 1,926ms | 2,023ms |           +97ms |
| Input tokens     |     797 |   1,053 |            +256 |
| Output tokens    |     524 |     445 |             -79 |
| Total tokens     |   1,321 |   1,498 |            +177 |
| Activity entries |      10 |       5 |              -5 |

The response passed the existing itinerary schema, retained both dates and named
both selected places. It removed the explicit early hotel check-in and ordinary
meal activity duplication. Output tokens fell by 15.1%, while the longer input
prompt raised total tokens by 13.4%. These are token counts, not a priced cost
comparison; one output per prompt does not establish repeatable savings or speed.

Timing remains unresolved: v2 still associates an 8 am start with the castle visit
and says to depart early for the airport without supporting opening/flight data.
The opening-hours reminder in v1 is absent. The evening free-time suggestion near
the station is also less specific than v1's named Pontocho Alley visit, although
its flexibility may be useful. Meal venues remain generic. Factual travel details
were not independently verified.

At the end of this v2 comparison, the recommendation was to **keep v1 as the
default and review the v2 result with the user** before another revision or live
case. The user subsequently authorised offline v3 preparation to address timing
and evening specificity, then separately approved one v3 Kyoto baseline. The
[three-version comparison](experiments/runs/20270102T070913443Z-baseline-v3/comparison.md)
records improved timing and a named evening walk alongside remaining access and
explicit-pacing gaps. The other three cases were later evaluated with v5 in the
accepted review. Further Gemini calls require new authorisation; the implicit
legacy default remains unchanged.

The user has accepted v5 and its four representative examples for #67, including
the documented planning limitations, and authorised issue closure. The original
form/inclusion policy, saved revisions, generated examples and measured usage are
recorded in the accepted review. Remaining quality improvements are follow-up
work. Final resource settings remain #71 and chat/revision work remains #68.
Future initial-generation integration should select v5 explicitly; the implicit
legacy v1 default remains unchanged by this acceptance/documentation update.
