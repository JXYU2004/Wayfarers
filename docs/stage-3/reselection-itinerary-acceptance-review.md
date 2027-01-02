# #69 reselection experiment: live acceptance review

Status: **accepted by the user with documented limitations on 2 January 2027.**
The user authorised completion and closure of #69 and commit/push on `stage-3.2`,
with no deployment. The [follow-up register](reselection-itinerary-follow-up-work.md)
records the remaining quality and evaluation work. No additional model call or
retry was made for acceptance. GitHub records the current issue closure state.

The evaluated implementation is based on `stage-3.2` at `af6b44f` plus the
#69 diff included with this review. Calls ran on **2 January 2027 at 09:18 UTC** using
`gemini-3.5-flash-lite` and `itinerary-reselection-v1`. Each had a 60-second
deadline, 8,192-token output cap, one attempt and no retries or continuation.

## Saved results

| Case                    | Result and diagnostics                                                                                                                                                              | Provider time | Input tokens | Output tokens | Total tokens |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------: | -----------: | ------------: | -----------: |
| Add garden priority     | [Result](experiments/runs/20270102T091804528Z-reselection-add-live/result.md) · [Diagnostics](experiments/runs/20270102T091804528Z-reselection-add-live/diagnostics.json)           |       3,155ms |        1,122 |           464 |        1,586 |
| Remove castle priority  | [Result](experiments/runs/20270102T091808231Z-reselection-remove-live/result.md) · [Diagnostics](experiments/runs/20270102T091808231Z-reselection-remove-live/diagnostics.json)     |       1,478ms |        1,002 |           429 |        1,431 |
| Disjoint A→C priorities | [Result](experiments/runs/20270102T091810187Z-reselection-disjoint-live/result.md) · [Diagnostics](experiments/runs/20270102T091810187Z-reselection-disjoint-live/diagnostics.json) |       2,714ms |        1,000 |           409 |        1,409 |

Total: **3,124 input + 1,302 output = 4,426 tokens**. One observation per case
does not establish repeatable quality, latency or token savings. No priced
monetary-cost calculation was performed.

Each directory saves the exact request and submitted input, bound source,
replacement selection, prompt/source snapshot, response, itinerary, diagnostics,
and before/after session state. The copied hand-authored sample is labelled
separately; it was not used as a fallback or to repair the actual response.
The [structured review](experiments/reviews/reselection-live-review.json) records
criteria, field changes, observations, hashes and offline failure-replay evidence.

## Acceptance criteria

The current [#69 criteria](https://github.com/JXYU2004/Wayfarers/issues/69) are
assessed below. The user accepted all four with the recorded boundaries; the
technical assessments and raw observations are preserved.

| Criterion                                                            | Assessment                                                 | Evidence and boundary                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Updated selected places and `message: null`                          | **Demonstrated**                                           | All three actual submitted inputs use the agreed reselection variant, with nonempty replacement priorities and no typed/fabricated user instruction.                                                                                                                                                  |
| Same feasibility-aware inclusion rule as initial generation          | **Demonstrated with quality caveats**                      | The prompt prioritises replacement selections while allowing useful additions and feasible omissions without a coverage gate, required explanation or retry. New priorities appear in all responses; real-world travel/access feasibility was not independently verified.                             |
| Added/removed and disjoint selections affect the same plan           | **Demonstrated; limited routing stress**                   | Active priorities change A→A+garden, A→market and A→garden-only, with zero overlap in the last case. All preserve the same source/session, accepted dates, dinner and existing history. The garden was already in the seed plan, so this is stronger priority/state evidence than new-route evidence. |
| Validated output and previous successful result available on failure | **Demonstrated through live success and offline failures** | Three full replacements pass the shared schema. Six offline replays accept a captured real result, then inject timeout or invalid output; each retains the last successful plan, selection and history without retries. No paid failure request was induced.                                          |

## What the three calls show

All cases preserve **4–5 April 2027**, despite the original form retaining
3–4 April. All retain the quiet vegetarian dinner near Kyoto Station. The bound
recommendation ID stays the same and the original two conversation messages
remain intact. Only the actual assistant reply is appended; no fake user message
is created. Actual persisted IDs, versions and conversation storage remain later
implementation work.

The add response changes seven itinerary text fields, mainly rest/meal/transport
wording. The removal response changes only the final-day airport-buffer wording.
The disjoint response returns an itinerary identical to the seed, while the
session's active selection changes to the garden alone.

This is compatible with the agreed policy: deselection removes priority rather
than prohibiting a visit, and useful existing arrangements can remain. The
seed already contains Nijo Castle, Nishiki Market and an unselected garden visit,
so all three replacement priority lists can fit its existing route. Keeping the
castle/market in the disjoint result is not itself a contract failure. No minimum
coverage, mandatory exclusion or required itinerary-difference gate is added.

## Limitations and acceptance decision

- These samples give limited evidence about genuinely new destinations requiring
  rerouting. An optional stronger follow-up would choose a source place absent
  from the current plan. This would require a new approved input and model call;
  none was made here.
- The add response introduces an **8:00 AM castle start** without confirmed
  admission/opening data. Original start preferences remain distinct from
  confirmed venue times.
- The afternoon airport transfer was already present in the hand-authored seed
  and remains in the responses despite an unknown flight time. Generic opening,
  ticket and transfer reminders do not verify those arrangements.
- The disjoint reply says dates were updated even though those dates were
  already accepted in the seed; the actual itinerary dates are preserved.
- Route, walking, opening/access and schedule facts were not independently
  verified. This experiment demonstrates structured updates and preservation,
  rather than production planning guarantees.

**Decision: the user accepted #69’s standalone experiment with these limitations
recorded as follow-up work.** All four criteria are accepted within the documented
experimental scope. No further prompt version or live request is required for
completion. Stronger rerouting evidence should use a stronger sample stimulus,
without treating permitted retained visits as an error or retrying these calls.

The [follow-up register](reselection-itinerary-follow-up-work.md) records concrete
review goals. Context window/filtering policy after reselection remains #70. The
full-history experimental baseline is retained without claiming a production
context policy. The structured review keeps its original pre-acceptance issue
snapshot and adds the explicit user decision separately.

## Verification

- All three responses use the shared `{ reply, itinerary }` schema and return a
  complete non-null itinerary. Submitted inputs match the approved fixture inputs.
- Before/after checks verify stable source identity, replacement active priorities,
  retained history and accepted dates/dinner. Captured responses were replayed
  locally with injected timeout and malformed-revision failures, with zero extra
  model calls and unchanged last-successful state.
- All 104 snapshotted prior files remain unchanged. Raw responses and diagnostics
  were not edited. Existing chat and #67 prompts/results are preserved.
- The passing **909 unit tests**, types, lint and production-build results are
  reused after source/test hash checks. Only evaluation artifacts and documentation
  changed during this live-review step. Browser/database/integration suites were
  not repeated; a full stage regression is not claimed.
