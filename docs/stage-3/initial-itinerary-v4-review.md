# Initial itinerary v4: retain practical commitments (#67)

Status: **one authorised v4 Kyoto comparison recorded; awaiting human review.** This candidate
is on `stage-3.2`, based on `1e01943` plus the uncommitted #67 work. V1 remains the
default. The original offline checks and subsequent authorised result are recorded below.

The [v3 Kyoto comparison](experiments/runs/20270102T070913443Z-baseline-v3/comparison.md)
showed better handling of unknown visit/departure timing and a named evening walk.
It still omitted the opening/access reminder and did not explicitly retain the
requested long lunch, regular breaks or extra airport buffer. V4 targets those
gaps while retaining the concise style and existing Stage 3.1 contracts.

## Candidate instructions

The [standalone v4 source](../../src/modules/itinerary/prompts/initial-v4.ts) keeps
v3's timing and evening sections unchanged. A new practical-commitments section
and final self-check require applicable requests from **both** `styleNotes` and
`additionalInstructions` to remain explicit in the existing output fields.
Combining related details is encouraged; dropping them for brevity is not.

| Commitment     | V4 direction                                                                                                                                                                                                                                                             | Kyoto baseline review target, not a generated observation                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Opening/access | On a day with a planned venue visit whose details are missing, put a concise named-venue confirmation note in `additional_remarks`. Ingredient or train checks do not replace it. Combine related checks without generic repeated warnings or claims of verified access. | Explicitly ask to confirm Nijo Castle opening/admission/access details before the visit.                                                 |
| Long lunch     | When requested, explicitly reserve a long, unhurried lunch in `food.lunch` on sightseeing days with lunch. Keep ordinary meals out of activities; retain `null` when a departure-day meal window is unknown.                                                             | A long vegetarian lunch near the market is visible in the lunch field, not merely inferred from "at your own pace".                      |
| Regular breaks | When requested, explicitly allow regular rest breaks in the relevant sightseeing day's activities or remarks. Do not fill rest blocks with extra visits.                                                                                                                 | Regular breaks are stated alongside the day's visits; "unhurried" alone is insufficient.                                                 |
| Airport buffer | When requested, final-day remarks explicitly allow generous extra time for transfers/delays as well as confirmation of the travel window. Checking train schedules alone is insufficient.                                                                                | Retain the airport transfer and an explicit extra buffer without inventing a numerical duration, departure time or fixed transfer block. |

V3's safeguards remain: no unsupported venue clock time, inferred arrival or early
hotel check-in; an unknown airport departure window stays in remarks with empty
activity blocks where appropriate. Non-empty evening suggestions need a concrete
optional activity at a named place or bounded named area, while genuine rest
evenings may remain empty.

Complete original requirements, selected occurrence/location context, feasible
omissions, nearby grouping and ordinary meals in `food` remain unchanged.
Omissions need no explanation, coverage gate or retry. The self-check is an
instruction within the single response; it adds no validator, repair request,
continuation, extra provider call or output field. Offline checks cannot prove
that a model will follow these instructions.

## Offline evidence

Explicit selection is required:

```sh
npm run --silent itinerary:test -- --case baseline --prompt v4
npm run --silent itinerary:test -- --all --prompt v4
```

These commands validate hand-authored fixtures and prepare requests offline.
They do not load `.env.local`, import the provider or make a model request.
The four unchanged cases remain `baseline`, `relaxed-access`,
`dispersed-selection` and `sparse-repeated-names`, described in the
[original prompt review](initial-itinerary-prompt-review.md#four-sample-cases).
`--all --live` remains rejected before credential loading.

The [v4 offline record](experiments/reviews/initial-v4-offline.json) saves all
16 case/version combinations, current source/test hashes and preservation hashes.
Its zero-live-v4-call count describes that offline snapshot before the approved
run below; it is not a cumulative call counter.
Verified on the uncommitted #67 diff based on `1e01943`:

- All four cases passed with v1, v2, v3 and v4. Model, provider latency and token
  usage are unavailable in offline records; zero live v4 calls were made during
  those offline checks.
- All 39 snapshotted files are byte-for-byte unchanged: v1/v2/v3 prompt sources,
  the four fixtures, all three live-run directories, earlier offline records and
  the v3 review guide. V3's timing/evening sections are unchanged in v4 as well.
- The focused suite passed 138 tests in five files. All 805 unit tests in 36 files,
  typecheck, lint and production build passed through
  `npm run verify:deployment -- unit types lint build`, with live-service
  credentials blanked. Provider paths use doubles or intercepted SDK HTTP.
- For the Kyoto baseline, prepared sizes are 5,549 characters/bytes for v1,
  6,977 for v2, 8,094 for v3 and 10,000 for v4. V4 adds 1,906 over v3.
  This metric includes instructions, input JSON and schema; it is neither a token
  estimate nor a wire-byte or monetary-cost measurement. It does not predict
  actual v4 output length, tokens or latency, measured below.

Browser, authenticated-browser, database, concurrency and local Supabase
integration suites were not repeated because this slice changes standalone
instructions, version selection and their tests. UI, API contracts, SQL,
ownership, locking, dependencies and shared test infrastructure are unchanged.
This is offline experiment verification, not a full stage regression. No commit,
push or deployment has been performed for v4.

## First authorised v4 Kyoto observation

After explicit user approval, one v4 Kyoto request succeeded on **2 January 2027
at 07:20 UTC**, using the configured `gemini-3.5-flash-lite`, unchanged baseline
fixture, 60-second deadline, 8,192-token output cap, one attempt and no retries or
continuation. No other case or follow-up request ran.

Saved evidence includes the
[readable result](experiments/runs/20270102T072020829Z-baseline-v4/result.md),
[raw output](experiments/runs/20270102T072020829Z-baseline-v4/itinerary.json),
[diagnostics](experiments/runs/20270102T072020829Z-baseline-v4/diagnostics.json),
[exact prepared request](experiments/runs/20270102T072020829Z-baseline-v4/request.json),
[run manifest](experiments/runs/20270102T072020829Z-baseline-v4/run.json) and
[four-version comparison](experiments/runs/20270102T072020829Z-baseline-v4/comparison.md).

| Measurement      |      V1 |      V2 |      V3 |      V4 |
| ---------------- | ------: | ------: | ------: | ------: |
| Provider latency | 1,926ms | 2,023ms | 1,621ms | 2,075ms |
| Input tokens     |     797 |   1,053 |   1,274 |   1,626 |
| Output tokens    |     524 |     445 |     241 |     447 |
| Total tokens     |   1,321 |   1,498 |   1,515 |   2,073 |
| Activity entries |      10 |       5 |       3 |       5 |

All four targeted details are explicit in this output: named opening/access
checks for Nijo Castle and Nishiki Market, a long vegetarian lunch in `food.lunch`,
regular rest breaks in the morning and afternoon, and a generous extra airport
buffer alongside confirmation of the travel window/train schedule. The two
extra activity entries versus v3 are break reminders, not added attractions.

Both trip dates and selected visits remain. V3's timing improvements are retained:
the start is early but no clock time, arrival event or early check-in is invented;
final-day activity arrays remain empty while the airport travel window needs
confirmation. Ordinary meals are not repeated as activities.

The evening suggestion is mixed: it names Kyoto Station, improving location
over v2's unnamed station, but the surrounding-neighbourhood stroll is less
specific/bounded than v3's Gion/Shijo-Dori outing and is not explicitly optional.
The break reminders repeat across two blocks, and meals remain generic.
Consequently this run does not establish that all of v3's specificity improvements
were retained. Travel facts, access and route/walking suitability were not
independently verified; schema success does not prove complete prompt compliance.

Compared with v3, input tokens rose 27.6%, output tokens rose 85.5% and total
tokens rose 36.8%; provider latency was 454ms higher. V4 output tokens are close
to v2, but its longer instructions raise the total. One output per version is
not a repeated benchmark or evidence of consistent quality, savings or speed.
No current-pricing or monetary-cost calculation was performed.

Local validation reconfirmed the output schema, dates, prepared request,
diagnostics, same model/fixture/settings and historical preservation hashes.
All 39 protected historical files and the v4 offline record remain unchanged.
The prior 805-unit-test, typecheck, lint and build results were reused after
confirming unchanged executable source and test hashes. This slice adds only
evaluation artifacts and documentation; it is not a new full stage regression.

**Keep v1 as default and review v4 with the user.** V4 is not promoted and #67
remains open pending representative generated evidence and human acceptance.
The other three cases require separate live authorisation. No further call or
prompt revision follows automatically from this result. Resource tuning remains
#71 and chat/revision work remains #68. No commit, push or deployment was made.
