# Stage 2.2 live Gemini evaluation

This is the original experiment record. References below to unchanged prompts
and no additional requests describe that documentation update. The subsequently
authorised A + B revision and four new requests are documented separately in the
[token optimisation evaluation](gemini-optimisation-evaluation.md); the original
measurements and observations below are retained.

## Evidence and scope

This record documents four actual live experiments reported by the project
owner using the existing fictional profile fixtures and `gemini-3.5-flash-lite`.
The measurements and quality observations below were supplied by the owner;
this documentation update did not rerun the experiments or independently
verify the recommended places.

All four requests were reported to have returned successfully and passed the
existing Stage 2.1 Zod response validation. Complete live response JSON and
execution timestamps were not supplied with this record. The existing
`recommendation-example.json` remains a hand-authored Stage 2.1 example, not a
saved live result.

No generated output was replaced, corrected or rewritten. The prompt, request
format, response schema, category names and profile fixtures remain unchanged.
No additional Gemini requests, database writes or endpoint changes were made.

## Model and experiment configuration

| Setting                   | Value / evidence                                                                                          |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| Model used                | `gemini-3.5-flash-lite`, reported for all four live runs                                                  |
| Provider                  | Gemini Developer API                                                                                      |
| SDK                       | `@google/genai` 3.7.0 in the current project manifest                                                     |
| Generation mode           | Non-streaming `models.generateContent()`                                                                  |
| Candidates                | One                                                                                                       |
| Response format           | JSON Schema derived from the existing Zod response schema; parsed output is validated by that same schema |
| Request timeout           | 60 seconds                                                                                                |
| Output token ceiling      | 8,192                                                                                                     |
| Automatic retries         | Disabled (`attempts: 1`, including the original request)                                                  |
| Automatic continuation    | Disabled                                                                                                  |
| Other generation settings | SDK/model defaults; no explicit sampling or thinking overrides                                            |
| Inputs                    | The unchanged fixed instructions and all 23 profile fields                                                |

The resource and transport settings above describe the current
[`server.ts`](../../src/modules/recommendations/server.ts) implementation; they
were not reconstructed from captured request traces. The token ceiling is not
a fixed recommendation count. Credentials and environment-file contents are
not part of this record.

## Actual live measurements

| Profile         | Model                 | Response time | Prompt tokens | Output tokens | Total tokens | Outcome |
| --------------- | --------------------- | ------------- | ------------- | ------------- | ------------ | ------- |
| baseline        | gemini-3.5-flash-lite | 3092 ms       | 789           | 560           | 1349         | success |
| japan-adventure | gemini-3.5-flash-lite | 4729 ms       | 781           | 1080          | 1861         | success |
| kyoto-relaxed   | gemini-3.5-flash-lite | 3487 ms       | 787           | 712           | 1499         | success |
| singapore       | gemini-3.5-flash-lite | 3034 ms       | 780           | 817           | 1597         | success |

Calculated from these four measurements:

- **Average response time: 3,585.5 ms (3.5855 seconds).**
- Response-time range: **3,034–4,729 ms**.
- Total prompt usage: **3,137 tokens**.
- Total output usage: **3,169 tokens**.
- **Total token usage: 6,306 tokens** across four requests.
- Average total usage: **1,576.5 tokens per request**.

The average response time is `(3092 + 4729 + 3487 + 3034) / 4`.
Token totals reconcile: `3137 + 3169 = 6306`; each reported row also has
`prompt tokens + output tokens = total tokens`.

Prompt usage stayed between 780 and 789 tokens. Output usage ranged from 560
to 1,080 tokens, with the adventure run returning the largest output-token
count and longest reported response time. These are observations from four
individual runs, not evidence that one caused the other or a latency guarantee.
No live provider errors were reported for these runs. They do not establish
rate-limit capacity or exercise live timeout, quota or authentication failures.

## Recommendation quality review

The observations in this section are the owner's reported review of the live
outputs. Assessments are qualitative judgements, separate from the successful
JSON/schema validation and numerical measurements.

### Baseline

Fixture: [baseline Kyoto + Osaka](../stage-1/personalisation-example.json).

**Reported observations:** One recommendation was returned in each of the
eight categories, giving eight recommendations in this response.

**Qualitative assessment:** Recommendations generally matched the Kyoto and
Osaka profile. Some category assignments deserve closer examination. This does
not establish that every classification or place was independently verified.

### Japan adventure

Fixture: [Japan adventure](profiles/japan-adventure.json).

**Reported observations:** Hiking and outdoor activities featured prominently.
Suggestions included Mount Daimonji and Kurama to Kibune. Some recommendations
overlapped with the baseline, and category arrays contained varying numbers of
recommendations. Exact per-category counts were not supplied.

**Qualitative assessment:** Mount Daimonji and Kurama to Kibune were considered
appropriate adventure-oriented suggestions for this profile. Overlap between
two separate experiments is not itself a violation of the existing
within-response duplicate policy.

### Kyoto relaxed

Fixture: [Kyoto relaxed](profiles/kyoto-relaxed.json).

**Reported observations:** The adventure category was an empty array. The
generated place name **"Philosopher's Stone Tea House"** could not be verified.
The name is retained exactly as supplied and has not been substituted with
another place.

**Qualitative assessment:** Recommendations reflected a slower pace and more
accessible activities. Accessibility here is a review judgement, not verified
accessibility information. An empty adventure category is permitted by the
existing contract and prompt and is consistent with this profile's low
adventure preference.

**Unresolved factual finding:** "Philosopher's Stone Tea House" is an
**unverified place name and possible hallucination**. Inability to verify it
does not prove that the business does not exist. It remains flagged for
independent verification; the original generated result is unchanged.

### Singapore

Fixture: [Singapore](profiles/singapore.json).

**Reported observations:** Places included Singapore Botanic Gardens, Maxwell
Food Centre, Buddha Tooth Relic Temple, Merlion Park and Tiong Bahru.

**Qualitative assessment:** Recommendations adapted to the Singapore
destination, and personalised reasons generally reflected the profile's
interests. This review does not independently verify every place or every
factual claim in the response.

## Known limitations

- Valid JSON and successful Zod validation do not guarantee factual accuracy.
  Place names and business existence require independent verification.
- Category relevance can be inconsistent and should be reviewed against the
  existing category boundaries.
- Recommendation counts vary. The baseline's one-place-per-category result
  does not establish a count requirement for other responses.
- Empty category arrays are permitted by the existing Stage 2.1 contract and
  prompt. The relaxed run's empty adventure category is not a schema failure.
- Popular destinations may appear under hidden gems. Review their local
  experience relevance; the existing prompt does not require places to be
  undiscovered or secret.
- Personalised reasons should be compared with actual profile inputs,
  including scores, independently starred interests, pace and exclusions.
- Descriptions should be checked against the existing one-sentence,
  **20-word maximum**, and personalised reasons against the existing
  one-sentence, **25-word maximum**. These limits are prompt instructions, not
  enforced by the current Zod schema. No exhaustive word-count review is
  claimed here.
- Duplicate review must follow the existing policy: no duplicates within a
  category or across the three starred categories; overlap involving
  unstarred categories is allowed. Cross-profile overlap is a separate
  comparison, not a prohibited duplicate.
- Four successful runs do not establish repeatability, production performance
  or available account quota. No broader reliability or factual-accuracy rate
  can be calculated from the supplied evidence.

## Future considerations

These are review opportunities, not new contract requirements or implemented
changes:

1. Independently verify uncertain place identities and business existence,
   starting with "Philosopher's Stone Tea House". Record any findings separately
   from the original output rather than silently correcting it.
2. Review category assignments and hidden-gem/local-experience relevance
   against the current prompt, retaining the agreed category names.
3. Compare reasons, exclusions and activity intensity with each fixture, and
   check the existing description/reason word limits and duplicate policy.
4. Use any separately authorised repeat experiments to assess variability in
   latency, tokens, counts and recommendation quality. No repeat requests were
   made for this documentation update.
5. Use the observed evidence to inform later discussions about count, coverage
   and validation policies. Those decisions remain governed by the
   [Stage 2 roadmap](stage-2-recommendations.md#stage-22-build-the-standalone-ai-experiment);
   this record does not amend Stage 2.1 or introduce a different model/provider.

The reported result is successful live integration and structural validation
for all four fixtures, with factual and classification quality limitations
explicitly retained for review.
