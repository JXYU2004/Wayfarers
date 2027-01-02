# Initial itinerary v5: specific evenings and concise break reminders (#67)

Status: **one authorised v5 Kyoto result recorded; branch release authorised.** This candidate
is on `stage-3.2`, based on `1e01943` plus the uncommitted #67 work. V1 remains the
default. Representative-case evaluation and human quality acceptance remain pending.

The [v4 Kyoto comparison](experiments/runs/20270102T072020829Z-baseline-v4/comparison.md)
recorded explicit access checks, a long lunch, regular breaks and an airport
buffer while retaining flexible timing. However, its station-neighbourhood
evening stroll was less specific than v3's named outing, and break reminders
repeated as separate morning and afternoon activities.

## Candidate changes

The [standalone v5 source](../../src/modules/itinerary/prompts/initial-v5.ts) changes
only v4's evening guidance, break presentation and final self-check, apart from
the version/export names. It retains the existing concise output style.

| Area                   | V5 direction                                                                                                                                                                                                                                                                 | Review target for the next generated baseline                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Evening destination    | Pair a concrete activity with a named venue, street, bounded riverside segment or clearly identified named neighbourhood. A station's surrounding neighbourhood alone is insufficient, even if the station is named. A station itself needs a specific feature and activity. | A reader can locate the actual outing rather than infer a destination from "near Kyoto Station".                |
| Evening choice         | Explicitly label a non-empty evening outing optional. Fit route, base, walking limits and energy; preserve empty rest evenings and omit unsupported outings rather than inventing venues or guarantees.                                                                      | An optional named outing or an honest empty evening, without distant night transfers or invented opening hours. |
| Regular breaks         | Put the requested regular-break commitment once in a concise daily `additional_remarks` note. Do not repeat it per time block or create standalone reminder activities.                                                                                                      | One explicit daily rest-break note rather than separate morning/afternoon reminders.                            |
| Specific rest requests | Preserve explicitly requested break timing/location. A distinct requested rest stop may remain an activity without repeating the same commitment in remarks.                                                                                                                 | Deduplication does not remove a user's specific rest arrangement.                                               |
| Practical details      | Retain v4's named opening/access checks, long lunches in `food.lunch`, extra airport buffer and travel-window confirmation.                                                                                                                                                  | All four v4 commitments remain explicit and concise.                                                            |

V4's original-requirements and timing instructions remain unchanged, as do its
opening/access, long-lunch and airport-buffer instructions. The full original
form, including both `styleNotes` and `additionalInstructions`, still reaches
the request. Unknown event times stay uncertain, ordinary meals stay in `food`,
and unknown final-day activity windows can remain empty.

Selected places remain priorities subject to feasibility. Omissions need no
explanation and trigger no coverage gate or retry. Repeated names retain their
source occurrence/location context. Input/output contracts, provider settings,
website, database and dependencies are unchanged. The self-check is part of the
single response instruction; it adds no extra model call, validator, repair,
continuation or output field. These are prompt intentions, not observed v5 quality.

## Offline evidence

Select v5 explicitly; an omitted selector continues to use v1:

```sh
npm run --silent itinerary:test -- --case baseline --prompt v5
npm run --silent itinerary:test -- --all --prompt v5
```

Both commands are offline. They validate existing hand-authored fixtures and
prepare requests without loading `.env.local`, importing the provider or making
a Gemini request. Combining `--all` with `--live` is rejected before credential
loading. The four unchanged cases remain `baseline`, `relaxed-access`,
`dispersed-selection` and `sparse-repeated-names`, described in the
[original prompt review](initial-itinerary-prompt-review.md#four-sample-cases).

The [v5 offline record](experiments/reviews/initial-v5-offline.json) saves all
20 case/version combinations, source/test hashes and historical preservation
hashes. Its zero-live-v5-call count is a snapshot before the subsequently approved
Kyoto run, not a cumulative counter. Verified on the #67 diff based on `1e01943`:

- All four cases passed with v1–v5, with model, provider latency and token usage
  unavailable. Zero live v5 calls were made during those offline checks.
- All 54 snapshotted files remain byte-for-byte unchanged: v1–v4 prompt sources,
  four fixtures, all four live-run directories, prior offline records and the
  v3/v4 review guides. Retained v4 timing and practical instructions also match.
- The focused suite passed 150 tests in five files. All 817 unit tests in 36
  files, typecheck, lint and production build passed through
  `npm run verify:deployment -- unit types lint build`, with live-service
  credentials blanked. Provider paths use doubles or intercepted SDK HTTP.
- Kyoto prepared request sizes are 5,549 characters/bytes for v1, 6,977 for v2,
  8,094 for v3, 10,000 for v4 and 10,708 for v5. The 708-character/byte increase
  over v4 is an input-size measurement including instructions, JSON input and
  response schema; it is not a token, wire-byte or monetary-cost estimate.
  Actual output length, token usage and latency require separate measurement,
  recorded for the authorised baseline below.

Browser, authenticated-browser, database, native concurrency and local Supabase
integration suites were not repeated: this slice changes standalone instructions,
version selection and their tests. UI, API contracts, SQL, ownership, locking,
dependencies and shared test infrastructure are unchanged. This is offline
experiment verification, not a full stage regression. The user subsequently
authorised committing, pushing and deploying the prepared branch once ready.

## First authorised v5 Kyoto observation

One explicitly approved v5 request succeeded on **2 January 2027 at 07:54 UTC**
with configured `gemini-3.5-flash-lite`, the unchanged Kyoto input, a 60-second
deadline, 8,192-token output cap, one attempt and no retries or continuation.
No additional model request ran.

Saved evidence:
[readable output](experiments/runs/20270102T075444224Z-baseline-v5/result.md),
[raw output](experiments/runs/20270102T075444224Z-baseline-v5/itinerary.json),
[diagnostics](experiments/runs/20270102T075444224Z-baseline-v5/diagnostics.json),
[exact request](experiments/runs/20270102T075444224Z-baseline-v5/request.json),
[manifest](experiments/runs/20270102T075444224Z-baseline-v5/run.json) and
[v1–v5 comparison](experiments/runs/20270102T075444224Z-baseline-v5/comparison.md).

| Measurement      |      V1 |      V2 |      V3 |      V4 |      V5 |
| ---------------- | ------: | ------: | ------: | ------: | ------: |
| Provider latency | 1,926ms | 2,023ms | 1,621ms | 2,075ms | 1,687ms |
| Input tokens     |     797 |   1,053 |   1,274 |   1,626 |   1,743 |
| Output tokens    |     524 |     445 |     241 |     447 |     274 |
| Total tokens     |   1,321 |   1,498 |   1,515 |   2,073 |   2,017 |
| Activity entries |      10 |       5 |       3 |       5 |       3 |

V5 explicitly offers an optional Gion/Hanamikoji Street walk and has one daily
rest-break remark instead of repeated reminder activities. Both dates and
selected visits remain. The Nijo Castle opening/admission check, long vegetarian
lunch and generous extra airport transfer/delay buffer are explicit. Timing stays
flexible, with no unsupported clock time or arrival/check-in assumption and empty
final-day activities pending confirmation of the airport travel window.

Compared with v4, input tokens rose 7.2%, output tokens fell 38.7% and total tokens
fell 2.7%; provider latency was 388ms lower. One observation per version does not
establish repeatable savings, speed or quality, and no priced cost calculation
was performed. The 54 protected historical files and v5 offline record remain
unchanged, and the prior passing checks were initially reused after source/test
hash validation. Remote #68 work discovered before push is integrated and checked
separately; it does not alter the saved request or historical run evidence.

The [combined branch verification](experiments/reviews/initial-prompts-release-checks.json)
records the update with remote #68 commit `75eb562`: all 880 unit tests in 40
files, types, lint and production build passed. The four initial v5 fixtures and
two follow-up examples also passed offline. Only the documentation index needed
a conflict resolution, retaining both guides; neither experiment's executable
code was changed during integration.

Remaining caveats: the additional Nishiki Market opening/access check and explicit
vendor-ingredient confirmation present in v4 are absent. Meals remain generic,
and the lunch area is less explicit. Travel facts, access and route/walking
suitability were not independently verified. The result meets this baseline's
targeted evening/break changes while retaining its main practical commitments;
schema success is not complete prompt-compliance or representative-case evidence.

The user authorised commit, push and deployment after this run. This work uses
the existing `stage-3.2` Preview path; it does not merge into `main`, promote v5
to the default or connect the standalone experiment to the website. The other
three cases remain offline-only and require separate live authorisation. #67
remains open pending representative evidence and human acceptance. Resource
tuning remains #71; separate follow-up chat work is #68.
