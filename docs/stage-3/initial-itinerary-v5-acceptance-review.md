# #67 acceptance review: four v5 representative trips

Status: **accepted by the user: v5 is the chosen prompt for #67.** The user
accepted the four representative outputs with the documented limitations deferred
to [follow-up work](initial-itinerary-follow-up-work.md), and authorised closing
the issue. The observations below are retained; acceptance does not imply that
the known quality limitations were fixed.

The unchanged v5 implementation is `stage-3.2` at `0e48a08`. Each new case ran
once on **2 January 2027 at 08:34 UTC** with configured `gemini-3.5-flash-lite`,
a 60-second deadline, an 8,192-token output cap, one attempt and no retries or
continuation. The earlier Kyoto observation is preserved and included below.

## Saved observations

Each run directory contains the unchanged fixture, exact prepared request,
prompt and source snapshot, raw validated itinerary, diagnostics/JSONL, manifest
and readable result. The original output embedded in each fixture is a
hand-authored structural aid, not the generated response or a fallback.

| V5 case                                  | Output and diagnostics                                                                                                                                                            | Provider time | Input tokens | Output tokens | Total tokens |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------: | -----------: | ------------: | -----------: |
| Kyoto baseline, 2 days                   | [Result](experiments/runs/20270102T075444224Z-baseline-v5/result.md) · [Diagnostics](experiments/runs/20270102T075444224Z-baseline-v5/diagnostics.json)                           |       1,687ms |        1,743 |           274 |        2,017 |
| Gentle Singapore/access, 3 days          | [Result](experiments/runs/20270102T083427647Z-relaxed-access-v5/result.md) · [Diagnostics](experiments/runs/20270102T083427647Z-relaxed-access-v5/diagnostics.json)               |       3,467ms |        1,767 |           447 |        2,214 |
| Dispersed selections, 2 days             | [Result](experiments/runs/20270102T083431887Z-dispersed-selection-v5/result.md) · [Diagnostics](experiments/runs/20270102T083431887Z-dispersed-selection-v5/diagnostics.json)     |       5,187ms |        2,028 |           433 |        2,461 |
| Sparse selections/repeated names, 6 days | [Result](experiments/runs/20270102T083437875Z-sparse-repeated-names-v5/result.md) · [Diagnostics](experiments/runs/20270102T083437875Z-sparse-repeated-names-v5/diagnostics.json) |       5,668ms |        1,756 |           773 |        2,529 |

The **three new calls** used 5,551 input + 1,653 output = **7,204 total tokens**.
The total across the four v5 observations is 9,221 tokens. These are measured
usage counts, not a monetary-cost calculation. Case size and trip length differ;
cross-case latency/token differences are not a prompt-version benchmark. The
[Kyoto v1–v5 comparison](experiments/runs/20270102T075444224Z-baseline-v5/comparison.md)
remains unchanged for the same-input version comparison.

The [structured acceptance record](experiments/reviews/initial-v5-representative-review.json)
saves the criteria, observations, exact diagnostics, source/test hashes, raw
artifact hashes and preservation evidence.

## Acceptance criteria

These assessments follow the current [issue #67](https://github.com/JXYU2004/Wayfarers/issues/67).
The user has now accepted this experiment's scope, style and level of detail.

| Criterion                                                            | Accepted assessment                       | Evidence and retained limitations                                                                                                                                                                                            |
| -------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prompt revisions and representative outputs saved for comparison     | Met                                       | V1–v5 Kyoto history and all four representative v5 cases are saved with exact requests, inputs, outputs and diagnostics.                                                                                                     |
| Reviewed examples demonstrate the agreed style and detail            | Accepted with documented limitations      | The user accepted the concise style and four examples. Station-ending assumptions, access caveats and repeated template wording are deferred to follow-up work.                                                              |
| Prompt uses original dates/preferences and both instruction fields   | Verified and accepted with output caveats | Every exact request retains the complete original form, both note fields and selected occurrences; dates match the inclusive ranges. Remaining planning and preference-wording limitations are accepted for this experiment. |
| Feasible selected-place priorities, additions and accepted omissions | Accepted with documented limitations      | Distinct museums, gap filling and accepted omissions are demonstrated without a coverage gate or required explanation. Local prioritisation under unsupported final-day restrictions remains follow-up work.                 |
| Chosen prompt, limitations, latency and tokens recorded              | Met: v5 chosen by the user                | V5's four observations, historical comparisons and limitations are saved. Future integration should select v5 explicitly; the implicit legacy v1 default is preserved by this documentation-only change.                     |

## Per-case findings

### Kyoto baseline

The earlier result keeps both selected visits and adds an explicitly optional
Gion/Hanamikoji evening walk. A long vegetarian lunch, one daily break remark,
Nijo Castle opening/admission reminder and airport buffer are explicit. Leaving
the final day flexible is appropriate for the supplied airport endpoint and
unknown flight time. Meals remain generic, with the extra Nishiki access and
ingredient reminders from v4 absent.

### Gentle Singapore/access

The plan includes both selected visits on separate days, late/leisurely starts,
vegetarian meals, named optional evenings, venue opening/step-free checks and a
flexible final airport day. It stays within one main selected visit per half-day.

Caveats for review: the requested seated breaks become generic rest breaks;
one afternoon has a gallery visit despite the flexible-afternoon preference.
The hotel suggestion says it offers step-free access without identifying a
verified property, so access should remain a criterion requiring confirmation.
Taking the suggested hotel-rest afternoon and then returning to Tanglin Gate
could create backtracking; route, walking and transfer suitability are unverified.

### Dispersed selections

The response preserves the Kyoto base and avoids forcing distant Tokyo, Osaka
or Nara trips into a short, low-transfer itinerary. It includes Nijo Castle,
an optional Kamo River/Sanjo-dori walk, a long vegetarian lunch and access/food
checks. Otherwise valid omissions are accepted without an explanation or retry.

The material issue is the final day: the input ends at **Kyoto Station** and
supplies **no departure event or time**, yet the response invents a departure
constraint and empties the whole day. Local food priorities and the selected
Nishiki Market then receive little attention despite unused time. Feasibility
may justify omissions, including walking-intensive local visits; there is no
minimum coverage requirement. The unsupported scheduling restriction is the
quality concern to resolve, rather than enforcing a place count.

### Sparse selections/repeated names

The six-day response correctly distinguishes Tokyo National Museum and Kyoto
National Museum, makes one intercity move and adds nature/food suggestions
without repeating those selected museums. Named evenings are optional and some
blocks remain empty.

The same ordinary-station endpoint becomes an assumed departure, blanking the
last day. An evening museum-garden-area suggestion also lacks a relevant
opening/access caveat; availability is unverified, and this review does not
assert current opening hours. Identical regular-break remarks repeat across
five days and long lunches appear throughout although neither was requested
here. "Reserved" lunch wording may sound like a booking despite no supplied
reservation. Access reminders cover the selected museums but miss some added
venues; local route/walking suitability needs review.

## Accepted decision and follow-up work

The user explicitly accepted **initial-itinerary-v5 as the chosen prompt for
#67**, requested that known limitations be documented as follow-up work, and
authorised closing the issue plus committing and pushing the saved evidence.

The [follow-up register](initial-itinerary-follow-up-work.md) records station-endpoint
assumptions, access-dependent evening suggestions, conditional practical notes,
booking/access wording, routing and food specificity. These remain visible,
accepted limitations of the completed prompt experiment. Another revision or
live call is not required to complete #67.

Future integration can select v5 using `--prompt v5`,
`prepareInitialItineraryRequest(input, "v5")` or
`generateInitialItinerary(input, { prompt: "v5" })`. Changing the implicit legacy
default or adding website integration is a separate implementation decision.
No v6, extra Gemini call, hard coverage/access validator, mandatory omission
explanation or omission-only retry is introduced by this acceptance.

## Verification scope

All four v5 outputs pass the existing Stage 3.1 schema and exact date-range
checks. Each request matches its complete original form and selected occurrence
references, including both instruction fields. The prompt/settings match the
saved version, every new case has one attempt, and diagnostics match the raw
JSONL records. All 70 snapshotted prior files remain byte-for-byte unchanged.

The prior **880 unit tests**, typecheck, lint and production-build results are
reused because all 69 recorded source/test/configuration hashes still match.
Only saved artifacts and documentation changed. Browser, database, concurrency
and local Supabase integration suites were not repeated, and this is not a full
stage regression. Travel facts and real-world accessibility were not independently
verified. Human acceptance completes #67's prompt-review requirement with those
limitations recorded. The implicit prompt default and application code are unchanged.
