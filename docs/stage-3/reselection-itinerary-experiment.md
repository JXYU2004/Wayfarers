# Stage 3.2.4: itinerary reselection experiment (#69)

Status: **accepted by the user with documented limitations on 2 January 2027.**
See the [#69 acceptance review](reselection-itinerary-acceptance-review.md).
The sample output JSON remains hand-authored structural material, separate from
the actual model outputs; it is not an exact-output oracle or a fallback.
The #67 initial prompts/results and the existing chat prompt are unchanged.

## Inputs and prompt

The existing Stage 3.1 reselection contract is used without changes:

- `kind: "reselection"`, nonempty replacement `selectedPlaces`, `message: null`.
- The source collection's complete original form, current itinerary and explicit
  previous conversation. Both original instruction fields remain present.
- The existing `{ reply, itinerary }` output, with the whole replacement itinerary
  or `null` for an explanation/clarification without a replacement.

[`prepareFollowUpRequest`](../../src/modules/itinerary/follow-up-request.ts) and
[`generateItineraryFollowUp`](../../src/modules/itinerary/follow-up-server.ts)
now handle both variants. Chat continues using the unchanged
`itinerary-follow-up-v1` prompt; reselection uses the separate
[`itinerary-reselection-v1`](../../src/modules/itinerary/reselection-prompt.ts).
Diagnostics identify the selected version. Unknown/invalid input is rejected,
and raw errors, trip text and credentials remain excluded from diagnostics.

The new prompt treats the supplied selections as the replacement priorities.
It preserves useful current arrangements and applicable accepted changes, including
revised dates, rather than restoring superseded original details or earlier
place-specific conversation priorities. Deselection removes priority, not
permission to suggest the place. Feasible omissions and useful additions remain
valid without a coverage gate, required omission explanation or retry.

Settings are unchanged: configured model, 60-second deadline, 8,192 output tokens,
65,536 prepared-request bytes, one attempt and no retries or continuation. Request
bytes include instructions, JSON context and response schema, not provider tokens.

## Three sample cases

All cases reuse the original Kyoto source collection and initial selection A:
Nijo Castle and Nishiki Market. The existing experimental itinerary has an
accepted shift to **4–5 April** and a quiet vegetarian dinner near Kyoto Station;
the original form stays **3–4 April**. Existing conversation records that accepted
change. No initial-generation call is needed to seed the experiment.

| Case                   | Replacement priorities                            | Structural example                                                                                                                                                                                                   |
| ---------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reselection-add`      | A plus Kyoto Botanical Gardens                    | [Snapshot](experiments/reselection/reselection-add.json): a short garden visit is added while retaining the accepted dates and dinner arrangement.                                                                   |
| `reselection-remove`   | Nishiki Market only                               | [Snapshot](experiments/reselection/reselection-remove.json): the castle loses priority and the example leaves more free time.                                                                                        |
| `reselection-disjoint` | Kyoto Botanical Gardens only; zero overlap with A | [Snapshot](experiments/reselection/reselection-disjoint.json): the same plan is adapted to C, retaining dates and history. An optional deselected-market food suggestion demonstrates that deselection is not a ban. |

The [executable fixtures](../../scripts/itinerary-reselection-fixture.ts) are the
source of these snapshots. They resolve references against the original catalogue
and preserve the original form. They do not establish opening hours, access,
walking/transfer feasibility or generated quality.

## Offline terminal commands

```sh
npm run --silent itinerary:follow-up -- --reselection
npm run --silent itinerary:follow-up -- --case reselection-add
npm run --silent itinerary:follow-up -- --case reselection-remove
npm run --silent itinerary:follow-up -- --case reselection-disjoint
```

The first validates all three cases offline; single-case commands validate only
that sample. No environment file, provider or model is loaded in offline mode.
`--reselection --live`, mixing `--reselection` with `--case`, and combining
reselection flags with `--chat` are rejected before credentials are loaded.

Existing default execution still checks only `discussion` and `date-change`.
Interactive `--chat` controls and behaviour remain unchanged; there is no new
typed `/reselect` command. A separately authorised one-shot live evaluation can
use one explicit reselection case with `--live`. Approval is required before
executing such a command; routine tests never make paid calls.

## In-memory session and failure handling

[`createFollowUpSession`](../../src/modules/itinerary/follow-up-session.ts) accepts
an optional `selectionSource` and initial successful `conversation`. Its
`reselect(selection)` operation resolves the source ID and category/index references
against that bound catalogue; it does not trust caller-supplied replacement place
details. An empty selection, a different source or an unavailable reference is
rejected locally before a provider call. A source is not needed for existing chat;
reselection without one is rejected. An inconsistent initial source/selection
is rejected when constructing a bound session.

A validated non-null replacement updates the same in-memory itinerary and active
selection together. The previous conversation is retained; the actual assistant
reply is appended without a fabricated user message. Subsequent chat receives the
updated plan and selection. A valid clarification with `itinerary: null` retains
the previous plan/priorities and adds only its real assistant reply.

Provider failure or invalid output preserves the last successful plan, active
selection and conversation. Failed submitted calls still consume the local call
budget; invalid local selections and oversized context do not. There is no retry,
repair or fixture fallback. Both actions share busy/closed guards and ignore late
results after closure. Snapshots, the bound catalogue and provider inputs are
isolated from caller mutation.

This is an explicitly supplied experiment catalogue, not application ownership
verification. Real source retrieval, selection controls, database writes, version
advancement and persisted conversation belong to later stages. The full prior
successful conversation is retained and sent as the existing experimental baseline;
choosing a bounded/filtered context policy after reselection remains #70.

## Offline verification and remaining evaluation

The [offline evidence](experiments/reviews/reselection-offline.json) records source
hashes, request sizes, safe diagnostics and validation of the three sample cases.
On the #69 working diff based on `af6b44f`:

- The focused contract/chat/reselection suites passed **132 tests in seven files**.
- All **909 unit tests in 42 files**, types, lint and production build passed via
  `npm run verify:deployment -- unit types lint build`, with service credentials
  blanked. SDK tests intercept HTTP; session/runner tests inject providers.
- Coverage includes all three updates and chat afterward, source mismatch/missing
  references, accepted dates/history, null clarification, invalid/failed responses,
  retaining a prior successful reselection, mutation isolation, concurrency guards,
  call/context limits, selected-version diagnostics and unchanged chat regression.
- Browser, database, native database concurrency and local Supabase integration
  suites were not repeated because UI, API contracts, ownership, SQL, database
  locking, dependencies and shared test infrastructure are unchanged. This is
  not a full stage regression.

The user subsequently approved one live call per case with those limits. All
three produced validated replacements; their outputs, diagnostics and before/after
state are saved in the acceptance review. The offline record's zero-live count
describes its earlier snapshot. Actual outputs are stored separately from the
three hand-authored samples. The user accepted #69 with the documented
sample-coverage and planning limitations and authorised commit/push and issue
closure. The [follow-up register](reselection-itinerary-follow-up-work.md) records
the remaining work. This acceptance does not authorise deployment or further
live calls.
