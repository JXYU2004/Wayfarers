# Stage 3.2.3: experimental itinerary chat (#68)

This standalone experiment lets a developer act as a user of the trip-planning
assistant in a terminal. It starts from the **hand-authored Kyoto sample** used
by the initial experiment, including its original complete form, both instruction
fields, selected places and 3–4 April 2027 itinerary. It does not read a real
user's saved trip. No website routes, database writes, application quota
coordination, saved versions or durable messages are introduced.

Initial generation and its prompt remain separate for concurrent Stage 3.2.2
work. Neither experiment needs to generate another initial plan to try a follow-up.

## Minimal offline check

```sh
npm run --silent itinerary:follow-up
npm run --silent itinerary:follow-up -- --case discussion
npm run --silent itinerary:follow-up -- --help
```

The default checks just two hand-authored examples: an explanation with
`itinerary: null` and a complete revision shifting the trip one day later. They
reuse the existing source fixture rather than duplicating its form or itinerary.
The check validates input/output contracts and prepares the provider request. It
does not load `.env.local`, import the server provider, construct an SDK client or
contact Gemini. One safe JSON record per example is written to stderr.

Passing this mode proves the samples and preparation are structurally valid; it
does not prove that Gemini will produce them or follow the prompt.

## Authorised terminal experiment

After explicit authorisation for a bounded live session:

```sh
npm run --silent itinerary:follow-up -- --chat --live --max-calls 5
```

`--chat` requires both `--live` and an explicit integer `--max-calls` from 1 to 20. This is a provisional experiment bound, not a production allowance. Each
submitted provider attempt consumes one slot, including timeouts, provider
errors and invalid responses. No automatic retry, repair or continuation occurs.
Commands, blanks and context rejected locally make no provider call.

Live mode loads root `.env.local` after validating arguments and fixtures. Set
`GEMINI_API_KEY` privately and `GEMINI_MODEL` to an available model ID; there is
no default model. Injected environment values are also supported. Running the
command is not a substitute for the repository's explicit authorisation policy.

The terminal prints the sample identity, configured model and provisional limits
before reading messages. Type any trip question or change request, for example:

```text
You: Why did you choose Nishiki Market?
You: Split up Saturday's activities because it feels hectic.
You: Keep the existing dates and give me a quieter afternoon.
You: Shift the whole trip one day later.
```

Replies should explain, clarify or redirect unrelated questions with
`itinerary: null`. A clear revision returns a reply and the **whole** revised
itinerary. Date changes are permitted without mutating the original form. The
prompt preserves unaffected preferences and accepted changes, prioritises
selected places wherever feasible, and allows feasibility-driven omissions.
Unsupported factual certainty, bookings and extra trip days without agreement
are discouraged by the prompt; structural validation cannot establish quality.

Local controls:

| Command | Behaviour                                      |
| ------- | ---------------------------------------------- |
| `/show` | Print the current experimental itinerary.      |
| `/help` | Show controls.                                 |
| `/exit` | End and discard the session. EOF also ends it. |

The session keeps the latest valid plan and successful user/assistant turns in
memory. Discussion leaves the plan unchanged. A validated revision becomes the
current plan for the next request. Failed requests and invalid revisions leave
the plan and successful conversation unchanged; the failed message is not added
to history. Resending is a new explicit attempt. Closing prevents late results
from being accepted. A new invocation starts again from the sample.

After the call budget is exhausted, `/show`, `/help` and `/exit` remain available;
further messages make no calls. The experiment does not save a transcript.

## Context, provider and diagnostics

[`generateItineraryFollowUp`](../../src/modules/itinerary/follow-up-server.ts)
is a reusable server-only operation accepting the `chat` and `reselection` variants
of the existing `itineraryFollowUpInputSchema`. It returns the existing
`itineraryChatResponseSchema` shape, `{ reply, itinerary }`. The runner handles
terminal/file concerns; the operation handles input validation, request
preparation, one Gemini attempt, response validation and safe diagnostics. Later
Stage 3.8 callers must supply owned context and coordinate admission/persistence.
The separate [Stage 3.2.4 reselection experiment](reselection-itinerary-experiment.md)
adds structured place updates, three offline samples and an in-memory reselection
operation. The default two chat examples and interactive chat controls are unchanged.

The baseline sends the complete original form, selected places, current itinerary,
all successful prior turns and the separate latest message on every call. Prior
conversation excludes the latest message. It assumes no provider-held memory.
Explicit null context is permitted by the shared contract; the prompt asks for
missing essential context rather than inventing a plan. The terminal always
starts with complete sample context. Later Stage 1 saves are never consulted.

Provisional settings are a 60-second deadline, 8,192 output tokens, one attempt
and a 65,536-byte prepared-request bound. The byte metric includes serialized
instructions, context and response JSON Schema; it is not a token estimate or
HTTP wire size. At the context bound the terminal ends clearly, without silently
trimming history or making a provider call. Stage 3.2.5 evaluates a bounded
relevant-history strategy, and 3.2.6 must choose measured production budgets.
These settings are independent of initial-generation prompt tuning.

Safe diagnostics go to stderr and contain mode, case/turn, prompt/schema versions,
configured model, request size, provider latency, available token usage, outcome,
HTTP status and settings. Unknown usage is null rather than measured zero; usage
already returned is retained even when output is invalid. Diagnostics exclude
credentials, profile/message text, raw errors and invalid raw output. Terminal
replies/plans go to stdout for review, with control sequences stripped from replies.

A single explicitly authorised live fixture can also be inspected:

```sh
npm run --silent itinerary:follow-up -- --case discussion --live
npm run --silent itinerary:follow-up -- --case date-change --live
```

Each command makes one attempt; neither is part of routine verification.

## Verification and handoff

Focused suites:

```sh
npm test -- --maxWorkers=2 tests/unit/itinerary-follow-up-provider.test.ts tests/unit/itinerary-follow-up-transport.test.ts tests/unit/itinerary-follow-up-session.test.ts tests/unit/itinerary-follow-up-runner.test.ts
```

Provider tests use controlled responses. Transport tests exercise the installed
SDK with all HTTP intercepted. Terminal tests use injected input and a fake
provider, including clarification, revisions, date changes, failure recovery,
local commands, EOF, call limits and context exhaustion. These are offline code
checks, not observations of real model quality.

No live follow-up evaluation has been performed for this implementation. Before
calling the provider ready for integration, record authorised human observations
for explanations, activity/date changes, ambiguous and unrelated questions, and
infeasible requests. Review preservation of preferences and accepted changes,
travel feasibility and factual uncertainty. Valid JSON alone is insufficient.
Reselection live evaluation and long-conversation context evaluation continue in
3.2.4–3.2.5 respectively; resource
settings and final provider readiness remain 3.2.6–3.2.7 work.

Verified on **2 January 2027**, against the implementation diff based on
`1e01943`:

- `npm run lint` and `npm run typecheck` passed.
- `npm test -- --maxWorkers=2` passed: **819 tests in 39 files**, including
  63 new follow-up tests in four files. All provider traffic was controlled or
  intercepted; no live Gemini calls were made.
- `npm run build` passed with Gemini and Supabase secret-key environment
  variables blanked. The sandboxed compiler initially stalled and was
  interrupted; the retry outside the restricted sandbox completed successfully.
- Both offline examples, help, and the existing initial-generation offline
  command passed. A real CLI smoke check with fake credentials exercised
  `/help`, `/show`, and `/exit` without sending a model request.
- Changed-file formatting, documentation links and diff whitespace checks passed.
- Existing initial-generation code, shared itinerary contracts, database and
  website files, dependencies and lockfile are unchanged. Browser/database/
  integration suites were not run because this standalone slice changes none of
  those flows. Full stage/deployment regression is not claimed.

The implementation and offline checks are ready for review. Real follow-up
quality and latency remain unverified pending explicitly authorised experiments.
