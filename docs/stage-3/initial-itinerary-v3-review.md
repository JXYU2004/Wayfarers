# Initial itinerary v3: timing and evening specificity (#67)

Status: **one authorised v3 Kyoto comparison recorded; awaiting human review.**
The candidate is on `stage-3.2`, based on `1e01943` plus the uncommitted #67 work.
V1 remains the default. The v1/v2 prompt sources, four input/output fixtures and
both historical live-run directories are preserved byte-for-byte.

## Why another revision

The [authorised v2 Kyoto comparison](experiments/runs/20270102T065316978Z-baseline-v2/comparison.md)
removed explicit early hotel check-in and ordinary meal duplication. It still
attached an 8 am start preference to a castle visit, assumed an early airport
departure without a flight time, dropped the opening-hours reminder and used an
unlocated evening suggestion near "the station". These are observed weaknesses
in one output; they are not evidence about every possible v2 response.

The [v3 source](../../src/modules/itinerary/prompts/initial-v3.ts) addresses those
cases while retaining short entries and the existing Stage 3.1 JSON shape.

| Concern                          | V3 instruction                                                                                                                                                                      | What to inspect in a future generated result                                                                          |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Preferred early start            | Treat a preferred start as an early, unhurried start, not a confirmed admission or venue clock time. Use a fixed visit/event time only when explicitly supplied as an arrangement.  | No unsupported 8 am castle visit; honour the preference without implying opening hours.                               |
| Starting location                | Start from the supplied location without assuming the traveller has just arrived that morning.                                                                                      | No invented arrival, dawn journey, hotel check-in or booking.                                                         |
| Unknown airport/departure timing | Do not choose an early departure or assign the transfer to a time block when no event time is supplied. Put the transfer requirement and the need to confirm its window in remarks. | The airport endpoint remains visible without a made-up departure schedule.                                            |
| Final-day uncertainty            | Leave activities empty when no activity window is established; explicitly condition any optional local suggestion on a confirmed window.                                            | No full sightseeing day that might conflict with an unknown departure. An empty day is acceptable.                    |
| Visit access                     | Include a concise relevant confirmation note for opening/access details that have not been supplied.                                                                                | Relevant uncertainty is visible without claiming that details have been verified.                                     |
| Non-empty evening activity       | Give a concrete optional activity at a named place or clearly bounded, named area appropriate to the route, base, walking limits and energy.                                        | A reader can locate the outing and understand what to do; "relax and explore near the station" alone is insufficient. |
| Rest/free evenings               | Keep genuine rest/free blocks as `[]`.                                                                                                                                              | No forced outing, invented venue, distant night transfer or vague padding merely to fill an evening.                  |

The original complete form still includes both `styleNotes` and
`additionalInstructions`. Selected places remain priorities subject to feasibility;
omissions do not require an explanation and do not trigger a coverage gate,
repair request or retry. Repeated names retain their source occurrence/location
context. Ordinary meals remain in `food` unless the meal or market visit is itself
a meaningful experience. V3 does not add a hard timing or specificity validator:
these are prompt intentions requiring model observation and human review.

## Offline comparison

Explicit selection is required; omitting `--prompt` continues to use v1:

```sh
npm run --silent itinerary:test -- --all --prompt v1
npm run --silent itinerary:test -- --all --prompt v2
npm run --silent itinerary:test -- --all --prompt v3
```

All commands above are offline. The runner validates the existing hand-authored
fixtures and prepares each version's request. It does not generate a model
response, load `.env.local`, construct a provider or evaluate travel factuality.
The four cases remain `baseline`, `relaxed-access`, `dispersed-selection` and
`sparse-repeated-names`, as described in the [initial prompt review](initial-itinerary-prompt-review.md#four-sample-cases).
Combining `--all` with `--live` is rejected before credentials are loaded.

The [offline record](experiments/reviews/initial-v3-offline.json) records all
12 case/version combinations, source hashes, preservation hashes and request
sizes. Size counts include instructions, input JSON and response schema; they
are not token or monetary cost estimates. V3 has more instruction text, so actual
token usage and latency need measurement rather than an assumed improvement.
That record's zero-live-call count is a snapshot before the subsequently
authorised Kyoto run below; it is not a cumulative call count.

Verified on the uncommitted #67 diff based on `1e01943`:

- All 12 case/version combinations passed offline, with model, provider latency
  and token usage unavailable. During those offline checks, no live v3 request
  was made.
- SHA-256 comparison confirmed that all 23 snapshotted files were unchanged:
  both earlier prompt sources, all four fixtures and every saved v1/v2 live-run
  artifact. Their historical records were not rewritten.
- The focused itinerary suite passed 126 tests in five files. The complete unit
  suite passed 793 tests in 36 files; typecheck, lint and production build passed
  through `npm run verify:deployment -- unit types lint build` with live-service
  credentials blanked. Runner/provider tests use doubles or intercept all SDK HTTP.
- For the same Kyoto input, request sizes are 5,549 characters/bytes for v1,
  6,977 for v2 and 8,094 for v3. V3 adds 1,117 characters/bytes over v2. These
  sizes do not predict actual output length, tokens or latency, measured below.

Browser, database, native concurrency and local Supabase integration suites were
not repeated: this revision changes standalone prompt selection, instructions and
their tests, with no UI, API contract, SQL, ownership, locking or shared test
infrastructure changes. This is offline experiment verification, not a full stage
regression or proof that the model follows the new instructions. No commit, push
or deployment has been performed for this revision.

## First authorised v3 Kyoto observation

After the user explicitly approved one call, the v3 baseline succeeded on
**2 January 2027 at 07:09 UTC** using the configured `gemini-3.5-flash-lite`, the
unchanged Kyoto fixture, a 60-second deadline, an 8,192-token output cap, one
attempt and no continuation or retries. No other live case or follow-up ran.

Saved evidence includes the
[readable result](experiments/runs/20270102T070913443Z-baseline-v3/result.md),
[raw output](experiments/runs/20270102T070913443Z-baseline-v3/itinerary.json),
[diagnostics](experiments/runs/20270102T070913443Z-baseline-v3/diagnostics.json),
[exact request](experiments/runs/20270102T070913443Z-baseline-v3/request.json),
[manifest](experiments/runs/20270102T070913443Z-baseline-v3/run.json) and
[v1/v2/v3 comparison](experiments/runs/20270102T070913443Z-baseline-v3/comparison.md).
The prepared request, source/test hashes, fixture, historical preservation hashes
and existing Stage 3.1 output schema were revalidated locally. Both older prompt
sources and their saved results remain unchanged. The prior 793-test unit run,
types, lint and build results were reused because executable code and test hashes
still match; this live-evaluation slice adds only artifacts and documentation.

| Measurement      |      V1 |      V2 |      V3 |
| ---------------- | ------: | ------: | ------: |
| Provider latency | 1,926ms | 2,023ms | 1,621ms |
| Input tokens     |     797 |   1,053 |   1,274 |
| Output tokens    |     524 |     445 |     241 |
| Total tokens     |   1,321 |   1,498 |   1,515 |
| Activity entries |      10 |       5 |       3 |

V3 retained both trip dates and selected visits. It removed the unsupported
8 am castle/arrival assumption and put the airport transfer in remarks with a
request to confirm its schedule/window; all final-day activity arrays are empty.
Its evening walk names Gion near Shijo-Dori, improving on v2's unlocated station
neighbourhood. The output is more conservative and shorter, with ordinary meals
kept in `food`.

Important gaps remain: v3 still omits the opening/access confirmation reminder,
does not explicitly retain the original long-lunch and regular-break notes, and
does not explicitly allocate the requested extra airport buffer. The evening
outing is named but its optionality and walking/route suitability are not explicit
or independently verified. Meals remain generic. These are quality observations;
schema success does not establish that all original requirements were followed.

Compared with v2, output tokens fell 45.8% while total tokens rose 1.1% because
the input grew. Provider latency was 402ms lower in this observation. One result
per version does not establish repeatable quality, savings or speed; no priced
monetary-cost calculation or independent travel-fact verification was performed.

**Keep v1 as the default and review v3 with the user.** The other three cases
remain offline-only and require separate live authorisation. Representative
generated examples and human quality acceptance remain pending, so #67 stays
open. No further call or prompt revision is implied by this result. Final resource
tuning remains #71 and chat/revision work remains #68.
