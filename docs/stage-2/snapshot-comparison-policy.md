# Stage 2.5.1 snapshot comparison policy

Implemented scoring rules and calibration examples for Stage 2.5.1. See the [roadmap](stage-2-recommendations.md#stage-25-build-the-generation-endpoint) for the remaining endpoint work.

**Status:** Implemented in [`comparison.ts`](../../src/modules/recommendations/comparison.ts) and covered by [`recommendation-comparison.test.ts`](../../tests/unit/recommendation-comparison.test.ts). The comparator uses Stage 2.4's version-1 comparison snapshot and is called by the implemented #46 context loader. Both are retained unchanged as legacy code under the [fresh-generation decision](fresh-generation-decision.md); new AI calls will not use historical context. Snapshot-field insertion and existing tests remain unchanged. The rules below document the retained legacy behavior.

**Purpose:** Select at most one previous recommendation to supply as optional context for a new AI call. Compare the submitted `TravelProfile` directly against the user's up to three retained snapshots, reading only destinations, departure/return dates and eight interest scores. There is no preliminary snapshot insert, full-request fingerprint or comparison of other profile fields. Trip name and starred-interest order do not affect this score.

A qualifying historical result is context, not authorization to return it unchanged. The legacy #46 path reconstructs its `{ "categories": { ... } }` response in PostgreSQL and supplies a [server-only handoff](stage-2-recommendations.md#46-preparation-and-handoff-contract) containing the current matched request/profile and optional historical context; no qualifying candidate means null context. Comparison and context-only retrieval do not update LRU access timestamps. Stage 2.5.3 will bypass this path and build the prompt from the current form only. #45 already supplies saved-change identity and completed/pending lookup separately; atomic duplicate-generation protection remains Stage 2.5.3 work.

The planned [save/dashboard policy](stage-2-recommendations.md#agreed-save-and-dashboard-behavior-planned) requires a new generation for every saved change, including economic A → premium B → economic again producing C. Historical A cannot fulfill that new request and will not be supplied as context under the current decision. Unchanged saves and retries follow the same saved-change request. Opening the dashboard displays the most recently created retained completed generation; that display rule is separate from this legacy comparator's context ranking. These application behaviors are not implemented by Stage 2.5.1.

#### Date measurements and hard eligibility boundaries

Use UTC calendar-day arithmetic, inclusive start/end dates and fractional midpoints:

```text
duration_days = end_day - start_day + 1
midpoint_day = (start_day + end_day) / 2

S = shorter duration in days
L = longer duration in days
duration_difference = L - S
maximum_allowed_difference = floor(sqrt(3) * (S + 4))
midpoint_distance = abs(current_midpoint - candidate_midpoint)
```

The duration boundary retains the accepted ranges from calibration; it is not the old nonlinear scoring curve. For a one-day trip, the maximum difference is eight days: a nine-day candidate passes this gate and a ten-day candidate fails. For a seven-day versus fourteen-day comparison, the maximum difference is nineteen days and the actual difference is seven, so the pair passes the duration gate. Passing a gate does not guarantee the final score qualifies.

Reject a candidate before scoring when any of the following holds:

- Its `snapshot_version` is unsupported (the current version is 1), or its snapshot cannot be interpreted correctly.
- Its canonical country-name set differs from the submitted form's set. Ignore order; do not mutate the supplied arrays or infer geography.
- Any one of the eight interest scores differs by **more than 5**. Differences of exactly 5 are allowed.
- The unadjusted midpoint distance is **more than 30 days**. Exactly 30 is allowed by this gate.
- The duration difference exceeds `maximum_allowed_difference`.

There are no holiday-calendar rules. Christmas examples influence proximity calibration, but the comparator does not independently identify holidays. One-day examples describe the comparator's date arithmetic; Stage 1 currently requires return after departure. Stage 2.5.1 does not change questionnaire validation to enable same-day trips.

#### Linear component scores and weighted combination

For eligible candidates, calculate:

```text
duration_similarity = 1 - duration_difference / (maximum_allowed_difference + 1)
period_similarity = max(0, 1 - (1.1 * midpoint_distance) / 30)
interest_similarity = sum(1 - abs(current_score - candidate_score) / 5) / 8

date_similarity = duration_similarity * period_similarity
raw_score = 40 * date_similarity + 60 * interest_similarity
final_similarity = clamp((raw_score - 50) / 50, 0, 1)
```

The `+1` places zero duration credit at the first disallowed integer difference, giving the last valid duration a small positive score. It is the agreed adjustment that makes the three-day versus seven-day example qualify with one-point interest differences. Calendar distance has a **1.1 multiplier**, but the hard thirty-day gate uses the original distance. Consequently period credit reaches zero before that gate; eligibility and scoring are intentionally distinct.

Dates contribute **40%**, with duration and proximity multiplied together. Interests contribute **60%**, equally divided among the eight scores. Interest differences are rescaled over the allowed 0–5 range; this replaces the earlier `10 - difference` calculation. There is no separate duration/proximity weighted sum, sigmoid, logarithm or fitted date curve.

Accept `final_similarity >= 0.5` (equivalently `raw_score >= 75`). Do not round intermediate values or scores before filtering or ranking. Keep the minimum final similarity configurable, defaulting to 0.5. Select the highest unrounded score; use ascending generation UUID as the deterministic tie-breaker. Return the selected generation ID, or null if none qualifies. A perfect snapshot match follows the same context-selection path.

#### Calibration examples

Countries match in these examples. Each interest column assumes **all eight scores** differ by the stated amount. A check mark means the final score meets 0.5. Values are rounded only for presentation; hard-rejected candidates are not scored.

**Current trip: December 12, one day.**

| Candidate | Days | Date points /40 | Identical interests | Each differs by 1 | Each differs by 2 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dec 12 | 1 | 40.0 | 1.000 ✓ | 0.760 ✓ | 0.520 ✓ |
| Dec 13 | 1 | 38.5 | 0.971 ✓ | 0.731 ✓ | 0.491 ✗ |
| Dec 12–13 | 2 | 34.9 | 0.898 ✓ | 0.658 ✓ | 0.418 ✗ |
| Dec 11–13 | 3 | 31.1 | 0.822 ✓ | 0.582 ✓ | 0.342 ✗ |
| Dec 13–14 | 2 | 33.6 | 0.872 ✓ | 0.632 ✓ | 0.392 ✗ |
| Dec 17 | 1 | 32.7 | 0.853 ✓ | 0.613 ✓ | 0.373 ✗ |
| Dec 19 | 1 | 29.7 | 0.795 ✓ | 0.555 ✓ | 0.315 ✗ |
| Dec 26 | 1 | 19.5 | 0.589 ✓ | 0.349 ✗ | 0.109 ✗ |
| Dec 12–18 | 7 | 11.9 | 0.437 ✗ | 0.197 ✗ | 0.000 ✗ |
| Dec 12–20 | 9 | 3.8 | 0.276 ✗ | 0.036 ✗ | 0.000 ✗ |
| Dec 12–21 | 10 | Duration rejection | — | — | — |
| Dec 12–25 | 14 | Duration rejection | — | — | — |
| Jan 12 | 1 | Midpoint rejection | — | — | — |

**Current trip: December 12–18, seven days.**

| Candidate | Days | Date points /40 | Identical interests | Each differs by 1 | Each differs by 2 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dec 15 | 1 | 13.3 | 0.467 ✗ | 0.227 ✗ | 0.000 ✗ |
| Dec 14–16 | 3 | 27.7 | 0.754 ✓ | 0.514 ✓ | 0.274 ✗ |
| Dec 13–17 | 5 | 35.0 | 0.900 ✓ | 0.660 ✓ | 0.420 ✗ |
| Dec 12–18 | 7 | 40.0 | 1.000 ✓ | 0.760 ✓ | 0.520 ✓ |
| Dec 13–19 | 7 | 38.5 | 0.971 ✓ | 0.731 ✓ | 0.491 ✗ |
| Dec 17–23 | 7 | 32.7 | 0.853 ✓ | 0.613 ✓ | 0.373 ✗ |
| Dec 19–25 | 7 | 29.7 | 0.795 ✓ | 0.555 ✓ | 0.315 ✗ |
| Dec 26–Jan 1 | 7 | 19.5 | 0.589 ✓ | 0.349 ✗ | 0.109 ✗ |
| Dec 12–25 | 14 | 22.7 | 0.653 ✓ | 0.413 ✗ | 0.173 ✗ |
| Dec 12–Jan 10 | 30 | Duration rejection | — | — | — |
| Jan 12–18 | 7 | Midpoint rejection | — | — | — |

#### Implemented interface and verification

- `selectRecommendationContext(form, candidates, minimumSimilarity = 0.5)` returns a generation ID or null. It accepts the existing `TravelProfile` and candidate snapshot columns; its candidate type and scoring helpers stay local to `comparison.ts`. `contract.ts` is unchanged. The caller is responsible for owner-filtering candidates. Country comparison uses the supplied canonical names as sets; it does not translate aliases or infer countries.
- Invalid calendar dates, reversed date ranges, unsupported snapshot versions and noninteger/out-of-range interest scores reject a candidate. An invalid minimum similarity (nonfinite or outside 0–1) throws `RangeError`.
- `tests/unit/recommendation-comparison.test.ts` contains 79 cases covering the calibration examples, hard boundaries, final-score boundaries, country-set order, unsupported versions, invalid values, UTC date arithmetic, no candidates, deterministic selection and unchanged inputs. These are offline tests with no database or Gemini calls.
- Database inspection/reconstruction and owner verification were implemented in #46 and remain legacy code. Stage 2.5.3 will handle fresh generation, quota and completed-result persistence without historical context. No partial recommendation is inserted, and the current request/provider, database schema, API endpoints and UI are unchanged by 2.5.1. The comparator is called by its unit tests and the legacy context loader, not by an application endpoint.

Run the focused checks with:

```sh
npm test -- tests/unit/recommendation-comparison.test.ts
```

**Completion:** Given a submitted form, owner-filtered candidate snapshots and a configurable minimum similarity, the comparator deterministically selects the best eligible context ID or returns null. The agreed rules and calibration cases pass unit tests without database writes, AI calls or input mutation.
