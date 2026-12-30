# Gemini provider remediation for review

Prepared on 28 December 2026 on `2.7.1-saved-places-integration`, based on
`992f4dcfedff89b9413f1752a849b9afbb5dc6e1`. Changes are local and uncommitted.
No credentials, model configuration, hosted settings, schema or migrations were
changed. No commit, push, redeployment or new live provider request was performed.

## Diagnosis and evidence

The deployed Preview completed and persisted one live generation, but subsequent
generation and explicit retry returned HTTP 502 with
`kind=generation-failed`, `errorCode=provider`. That public classification did
not preserve the upstream status; the exact causes of those historical failures
cannot be recovered from the existing response alone.

Local investigation found concrete request/diagnostic defects:

1. The installed `@google/genai` 3.7.0 uses `/v1/models/...:generateContent` by
   default, while the application counts the request through `/v1beta`. A new
   test using the actual SDK and an intercepted HTTP transport reproduced this
   mismatch. Generation now explicitly uses `v1beta`, matching counting and the
   [documented generation endpoint](https://aistudio.google.com/api-reference/generate-content).
2. Both requests supplied `candidateCount: 1`. Google's
   [current troubleshooting guide](https://aistudio.google.com/docs/troubleshooting#check-api)
   identifies candidate count as unsupported on Gemini 3 and 4. Both requests
   now omit this option. The application accepts exactly one returned candidate;
   unexpected multiple candidates are rejected before accessing the SDK's text
   getter. Automatic continuation and additional requests remain disabled.
3. HTTP 400 classification scanned the complete SDK error message for any API-key
   mention. Because that message can be serialized JSON, an unrelated error with
   an `apiKey` metadata field could be mislabeled as authentication. The new test
   reproduced this. Classification now examines recognized API-key rejection
   reasons or explicit rejection wording in the error's own message.

These fixes remove confirmed compatibility/classification defects. They are not
proof that every previously observed hosted failure had the same cause. Live
confirmation requires a separately approved Preview deployment and retest.

## Safe diagnostics

`src/modules/recommendations/provider-diagnostics.ts` writes one structured
`recommendation-provider` server log per counting or generation operation.
The log projects only these fields:

| Field            | Allowed content                                                                               |
| ---------------- | --------------------------------------------------------------------------------------------- |
| `event`          | Fixed `recommendation-provider`                                                               |
| `operation`      | `count-tokens` or `generate-content`                                                          |
| `apiVersion`     | Fixed `v1beta`                                                                                |
| `model`          | Validated bare model ID; omitted on invalid/missing configuration                             |
| `elapsedMs`      | Finite nonnegative rounded duration                                                           |
| `outcome`        | `success` or an existing public error classification                                          |
| `httpStatus`     | Valid numeric HTTP status, when known                                                         |
| `providerStatus` | Explicit canonical allowlist, such as `INVALID_ARGUMENT`, `RESOURCE_EXHAUSTED`, `UNAVAILABLE` |
| `providerReason` | Explicit low-cardinality allowlist, such as `API_KEY_INVALID` or `RATE_LIMIT_EXCEEDED`        |
| `transportCode`  | Explicit Node/network-code allowlist, such as `ECONNRESET`                                    |
| `failureSource`  | Fixed `configuration`, `http`, `network`, `deadline`, `response` or `sdk`                     |

Unknown provider strings are dropped. The logger never serializes provider
messages, bodies, headers, URLs, keys, cookies, prompts, answers, generated text,
stacks, causes, owner IDs or request/work IDs. Diagnostic fields stay server-side;
public API responses continue to use the existing error contract. Logging failure
cannot change a successful generation or the accounting result.

Illustrative event from an offline HTTP-503 test, not a live observation:

```json
{
  "event": "recommendation-provider",
  "apiVersion": "v1beta",
  "operation": "generate-content",
  "model": "gemini-3.5-flash-lite",
  "elapsedMs": 1200,
  "outcome": "provider",
  "httpStatus": 503,
  "providerStatus": "UNAVAILABLE",
  "failureSource": "http"
}
```

An HTTP-200 result with `failureSource=response` identifies output validation;
HTTP-400 `INVALID_ARGUMENT` indicates a rejected request; HTTP-429
`RESOURCE_EXHAUSTED` identifies a provider limit. `failureSource=sdk` with no HTTP
status honestly records that no upstream status could be established. Do not
infer billing, authentication, model availability or retryability from an unknown
classification alone. The log does not automatically retry any operation.

## Review surface

- `src/modules/recommendations/server.ts`: aligned API version, supported request
  configuration, exact candidate validation, safe classification and diagnostics.
- `src/modules/recommendations/provider-diagnostics.ts`: explicit projection and
  allowlists for server logs.
- `tests/unit/recommendation-provider-transport.test.ts`: exercises the real SDK
  with fake credentials and intercepted HTTP; checks the wire request, one-call
  behavior, upstream statuses, privacy, output validation and deadlines.
- Existing provider/counting tests: updated configuration expectations and muted
  the new safe informational logs during unrelated assertions.

SQL reservation, cancellation, finalization and refund behavior is unchanged.
The 60-second provider deadline and 180-second Vercel route declaration remain.

## Validation and deployment gate

Final checks passed: **650 unit tests across 30 files, TypeScript, ESLint and the
production build**. This includes 15 new tests exercising the real installed SDK
and diagnostic privacy, rather than replacing the SDK implementation.
Results are recorded in `.gemini-remediation-checks.log`. Verification uses
`verify:deployment`, which blanks hosted credentials for its child processes.
No live integration success is claimed for this uncommitted patch.

After review, obtain explicit approval before committing, pushing or deploying
the resulting exact source revision to Preview. Then repeat dedicated-user
generation and explicit retry, inspect only the safe event fields, verify persisted
results and clean up only the new test owners. Production deployment and hosted
migrations remain outside the approved scope.
