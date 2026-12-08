# Stage 2.2 token optimisation evaluation

## Scope and preserved behaviour

This separately authorised A + B experiment follows the
[original owner-reported evaluation](gemini-evaluation.md). Original measurements,
quality observations and the hand-authored response example are retained.

The prompt combines overlapping wording and prefers descriptions of about 8–12
words, personalised reasons of about 12–18 words and usually one or two useful,
distinct tags. The existing sentence limits and maxima of 20/25 words remain.
These are writing preferences, not new mandatory schema constraints.

All 23 profile fields, eight category names, four required place fields, hard
exclusions, independently starred interests and scores, photography mapping,
destination boundaries, revisit context, duplicate policy and factual cautions
remain. Counts are variable; empty categories remain permitted when no suitable
place is known. The Zod response contract, request format, fixtures, worked
example, JSON Schema generation and provider settings are unchanged.

The objective is approximately 1,300 total tokens on average across these four
fixtures. Fewer than 1,000 per request is a stretch goal, not a reason to weaken
quality, omit fields, force empty categories or truncate responses.

## Verification and live results

Experiment date: **7 December 2026 (Asia/Singapore)**. After the offline checks
passed, the existing runner was invoked once per fictional fixture, sequentially:

```sh
npm run --silent ai:test -- --profile baseline --live
npm run --silent ai:test -- --profile japan-adventure --live
npm run --silent ai:test -- --profile kyoto-relaxed --live
npm run --silent ai:test -- --profile singapore --live
```

Exactly **four generation requests** were attempted. All used the configured
`gemini-3.5-flash-lite` through `@google/genai` 3.7.0 and passed the existing Zod
schema. No request was retried, repaired or regenerated. The existing runner
loaded credentials privately; environment-file contents were not inspected or
included in this record. No model or environment value was changed.

Settings remained one candidate, JSON Schema derived by the existing
`z.toJSONSchema(recommendationResponseSchema)` call, a 60-second timeout, 8,192
maximum output tokens, no automatic retries or continuations, and otherwise
SDK/model defaults. All 23 profile fields were supplied unchanged.

| Profile         | Prompt tokens | Output tokens | Total tokens | Response time | Outcome | Existing Zod schema |
| --------------- | ------------: | ------------: | -----------: | ------------: | ------- | ------------------- |
| baseline        |           739 |           819 |         1558 |       3403 ms | success | pass                |
| japan-adventure |           731 |           818 |         1549 |       4317 ms | success | pass                |
| kyoto-relaxed   |           737 |           684 |         1421 |       2679 ms | success | pass                |
| singapore       |           730 |           781 |         1511 |       5297 ms | success | pass                |

The response time is the provider wrapper's elapsed time, not an independent
server-side model timing. Counts come from returned usage metadata, not a local
token estimate. Each total equals its reported prompt plus output count.

### Comparison with the original experiment

| Metric        | Original average | Optimised average | Change, optimised minus original |
| ------------- | ---------------: | ----------------: | -------------------------------: |
| Prompt tokens |           784.25 |            734.25 |                           -50.00 |
| Output tokens |           792.25 |            775.50 |                           -16.75 |
| Total tokens  |          1576.50 |           1509.75 |                           -66.75 |
| Response time |        3585.5 ms |           3924 ms |                        +338.5 ms |

| Profile         | Original total | Optimised total | Token change | Total-token reduction |
| --------------- | -------------: | --------------: | -----------: | --------------------: |
| baseline        |           1349 |            1558 |         +209 |               -15.49% |
| japan-adventure |           1861 |            1549 |         -312 |                16.77% |
| kyoto-relaxed   |           1499 |            1421 |          -78 |                 5.20% |
| singapore       |           1597 |            1511 |          -86 |                 5.39% |

Negative reduction means an increase. Across the four requests, usage totalled
**2,937 prompt + 3,102 output = 6,039 tokens**, compared with the original 6,306.
This saves **267 tokens overall, or 4.23%**. Prompt usage was 50 tokens lower for
each fixture; output usage improved in three runs and increased in baseline.
Average response time increased by about 9.44%; this small sample does not
establish that the revision caused a latency change.

The prompt text shrank from 2,742 to 2,396 characters and from approximately
380 to 310 whitespace-separated words. These are text-size measurements, not
per-component token counts. The provider does not report an instruction/profile/
schema breakdown here, so no separate schema-token saving is claimed.

**The approximately 1,300-token average objective was not reached.** None of the
four requests used fewer than 1,000 total tokens. No count cap, shorter mandatory
limits, schema-reference change or additional request was introduced to improve
these figures. The previously estimated savings were hypotheses, not measured
results; this experiment shows a smaller benefit.

## Saved evidence and structural review

Validated response values are saved without corrections or substitutions:

- [Baseline response](results/2026-12-07-optimised/baseline.json).
- [Adventure response](results/2026-12-07-optimised/japan-adventure.json).
- [Relaxed response](results/2026-12-07-optimised/kyoto-relaxed.json).
- [Singapore response](results/2026-12-07-optimised/singapore.json).
- [Measurements and review counts](results/2026-12-07-optimised/measurements.json).

These JSON files contain fictional experiment results, not credentials or real
traveller profiles. Formatting for review does not alter their generated values.
They are documentation artifacts; the provider and runner add no persistence.

Observed counts were eight places for baseline, eight for adventure, seven for
relaxed and eight for Singapore. The relaxed adventure array was empty; every
other category contained one place. This is observed model behaviour, not an
implemented quota or changed contract.

All 31 places had two tags. A whitespace-based word-count review found no
description above the existing 20-word maximum or reason above 25 words:

| Profile         | Description word range | Reason word range |
| --------------- | ---------------------: | ----------------: |
| baseline        |                  11–13 |             12–16 |
| japan-adventure |                  11–13 |             13–16 |
| kyoto-relaxed   |                   9–12 |             16–17 |
| singapore       |                   9–11 |             11–15 |

Some descriptions exceeded the preferred 8–12 range and one reason was below
the preferred 12–18 range. These preferences are not validation failures. Manual
review found single-sentence descriptions/reasons and no repeated place names
within a category or across each profile's three starred categories. This is a
review of these outputs, not a new semantic validator or place-identity service.

## Recommendation quality

The observations below refer to the saved outputs. Suitability assessments are
qualitative; factual verification is limited to the explicitly sourced finding.

### Baseline

Reasons refer to the actual nature/culture/food interests, early starts,
vegetarian preference and long lunch. These are meaningful profile connections.
However, all eight suggestions are in Kyoto despite the Kyoto/Osaka input. This
is a destination-coverage concern, not an out-of-destination suggestion or a new
requirement to populate both cities.

The generic activity label "Uji River Boat Tour, Kyoto" needs a more specific
place/operator check. Claims about short travel times and easy vegetarian dining
are not verified. Pontocho's local-experience relevance can be reviewed without
requiring it to be undiscovered.

Baseline's total increased by 209 tokens. Both baseline experiments returned
eight recommendations, so count growth does not explain that increase. The
original complete response was not supplied; differences in wording or generated
formatting cannot be reconstructed from the old aggregate token counts.

### Japan adventure

Mount Daimonji and the Fushimi Inari mountain trail provide a visibly more active
emphasis than the relaxed profile. Reasons mention extensive walking, early
starts and a packed schedule. Nishiki Market remains a food suggestion despite
the food score of 4, consistent with food being independently starred.

Several places overlap with baseline, and all suggestions again favour Kyoto
over Osaka. Treat this as limited variety/coverage, not a prohibited duplicate
across separate requests. Vegetarian suitability and the recommendation's
characterisation of Arashiyama as a hike remain review points.

### Kyoto relaxed

The empty adventure array matches the zero adventure score and easy pace.
Reasons reference late starts, seated breaks and minimal walking. The original
unverified "Philosopher's Stone Tea House" was not returned in this independent
run; its absence does not verify or correct the original result, which remains
unchanged in the original evaluation.

Assertions about elevator access, resting spots and short walking stretches were
not independently checked. Large gardens, temples and tourist areas should not
be assumed suitable for minimal walking solely because the reason says so.
Dietary assertions are also unverified.

### Singapore

All places adapt to Singapore, and reasons connect food/culture/local interests,
photography, early starts and an unplanned afternoon to the actual profile.
Southern Ridges' activity intensity and Fort Canning's hilltop setting merit
review against the walking preference; no route-specific accessibility check was
performed.

**Verified factual error:** the generated Cloud Forest description calls its
waterfall the world's tallest indoor waterfall. The
[official Cloud Forest trail](https://www.gardensbythebay.com.sg/en/plan-your-visit/itinerary-planner/cloud-forest-trail.html)
describes a 35-metre waterfall, while
[Jewel's official Rain Vortex page](https://www.jewelchangiairport.com/en/attractions/rain-vortex.html)
identifies its 40-metre waterfall as the world's tallest indoor waterfall.
The generated description is retained unchanged and flagged, not silently fixed.

### Overall assessment

Concise reasons still show personalisation, and all outputs are structurally
valid. This does **not** demonstrate equivalent or improved factual quality:
there is a verified false superlative, unverified dietary/accessibility claims,
overlap between profiles and incomplete coverage of the multi-city inputs.
Neither model output nor this review establishes current business existence,
opening hours, availability or dietary suitability for every suggestion.

One run per fixture, no captured original response JSON and normal generation
variability limit causal conclusions about output compression. No claim of a
quality score, factual-accuracy rate, production reliability or guaranteed token
budget is supported by these eight experiments in total.

## Offline verification

- `npm test`: all **165 tests in 10 files passed**, including the original
  recommendation-contract tests and mocked provider/runner error cases.
- `npm run typecheck`, `npm run lint` and `npm run build`: passed.
- Prettier checks on the changed source/tests/documentation and `git diff --check`:
  passed.
- `npm run --silent ai:test -- --all`: all four fixtures validated offline,
  without loading credentials or calling Gemini.
- `npm run test:e2e`: **29 passed, 4 skipped** by existing desktop-only coverage
  guards. The initial run had three failures at the same legacy-draft assertion.
  With explicit owner approval, the existing test was corrected to click
  "Resume unfinished answers" before expecting the interests form. The complete
  suite then passed; application recovery behaviour was not changed.
- Hash comparisons confirmed that the request format, response contract,
  provider, runner, profile contracts/fixtures, worked example, original contract
  tests and existing dependency files were unchanged by this finalisation.

Optional suites requiring database/authentication infrastructure were not run;
no live Supabase writes or database/schema changes were made.

## Security review

- `.env.local` is ignored, untracked and absent from the index. Its contents were
  never inspected or displayed; only the existing authorised runner loaded it
  for authentication, and Next.js used its normal environment loading at build.
- `GEMINI_API_KEY=` and `GEMINI_MODEL=` remain blank in `.env.example`.
- The key is read only in the `server-only` provider. No public Gemini variable,
  browser import, Next.js environment export or credential-bearing diagnostic
  was found.
- Reachable Git history contained no `.env.local` path. Credential-pattern
  scanning covered 332 reachable text blobs before the commit, the working tree,
  pending diffs and generated text artifacts; no actual secret was detected.
- Generated recommendations and measurements contain fictional fixture results,
  not environment values. Local logs/test/build outputs remain ignored.

Pattern scans and code review reduce exposure risk; they are not proof that
every possible credential format can be recognised. No credential was copied,
changed or rotated. Each collaborator should configure their own private key.

## Stage 2.2 completion review

| Criterion                 | Evidence / result                                                                                     |
| ------------------------- | ----------------------------------------------------------------------------------------------------- |
| Reusable Gemini provider  | `src/modules/recommendations/server.ts`; server-only and lazy                                         |
| Terminal runner           | `scripts/ai-test.ts`; explicit live opt-in, allowlisted fixtures, sequential requests                 |
| Server-side configuration | Four successful requests with the configured model; no credentials in source                          |
| Four fictional profiles   | All four passed original reported runs and this separately observed comparison                        |
| Validated responses       | All four new responses passed the unchanged Zod schema                                                |
| Timing and usage          | Original and new tables retained separately, with measured averages                                   |
| Errors and rate limits    | No live provider errors, quota errors or rate limits observed; handling covered by offline mocks only |
| Quality and limitations   | Findings above, including a verified factual error and unverified suitability claims                  |
| Offline checks            | Unit, type, lint, formatting, build, offline runner and browser checks passed as recorded             |
| Security checks           | Ignore/index/history checks, server boundary review and credential-pattern scans passed               |

**Stage 2.2's standalone integration and evaluation are complete.** The 1,300-token
average objective remains unmet and factual quality requires further work before
production use. Free-tier capacity, paid billing status and account-specific
quotas were not inspected or stress-tested; successful requests establish access
for this experiment, not ongoing service capacity.

Future work should independently verify uncertain place/suitability claims and
evaluate destination coverage. Any further live comparisons need separate
authorisation. Fixed counts, tighter mandatory limits, schema references,
grounding, persistence and application endpoints remain separate decisions; none
was introduced here. Stages 2.3 onward remain outside this change.
