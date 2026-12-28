import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import example from "../../docs/stage-2/recommendation-example.json";
import { POST, maxDuration, runtime } from "@/app/api/recommendations/generate/route";
import {
  recommendationGenerationHttpResponseSchema,
  recommendationGenerationRequestTimeoutMs,
} from "@/modules/recommendations/generation-http-contract";

const mocks = vi.hoisted(() => ({ inspect: vi.fn(), generate: vi.fn() }));
vi.mock("@/modules/recommendations/resolve", () => ({
  findCurrentRecommendationState: mocks.inspect,
}));
vi.mock("@/modules/recommendations/prepareRecommendationGeneration", () => ({
  prepareRecommendationGeneration: mocks.generate,
}));

const ownerId = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const workId = "33333333-3333-4333-8333-333333333333";
const other = "44444444-4444-4444-8444-444444444444";
const recommendation = {
  id: "55555555-5555-4555-8555-555555555555",
  createdAt: "2026-12-15T00:00:00Z",
  tripName: "Saved trip",
  response: example,
};
const pending = { kind: "generation-required", requestId };
const ready = { kind: "ready", requestId, recommendation };
const inProgress = { kind: "in-progress", requestId, workId };
const metadata = (resolution: unknown, owner = ownerId) => ({
  kind: "resolved",
  ownerId: owner,
  resolution,
});
const readyMetadata = {
  kind: "ready",
  requestId,
  recommendation: {
    id: recommendation.id,
    createdAt: recommendation.createdAt,
    tripName: recommendation.tripName,
  },
};
function proofs(after: unknown, before: unknown = metadata(pending)) {
  mocks.inspect.mockResolvedValue(after).mockResolvedValueOnce(before);
}
function request(body?: string, headers: Record<string, string> = {}) {
  return new NextRequest("http://localhost:3000/api/recommendations/generate?ownerId=forged", {
    method: "POST",
    headers: { origin: "http://localhost:3000", ...headers },
    body,
  });
}
async function reply(input = request()) {
  const response = await POST(input);
  const body: unknown = await response.json();
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(recommendationGenerationHttpResponseSchema.safeParse(body).success).toBe(true);
  return { status: response.status, body };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.inspect.mockResolvedValue(metadata(pending));
  mocks.generate.mockResolvedValue({ kind: "token-count-failed" });
});
afterEach(() => vi.useRealTimers());

describe("protected recommendation generation HTTP contract", () => {
  it("returns backend cancellation and forwards only the explicit retry target", async () => {
    const cancelled = { kind: "cancelled", requestId, workId };
    mocks.inspect.mockResolvedValue(metadata(cancelled));
    mocks.generate.mockResolvedValue({ kind: "resolved", resolution: cancelled });
    expect(await reply()).toEqual({ status: 409, body: { ...cancelled, ownerId } });
    expect(mocks.generate).toHaveBeenCalledExactlyOnceWith();
    mocks.generate.mockClear();
    mocks.generate.mockResolvedValue({ kind: "token-count-failed" });
    expect(await reply(request(JSON.stringify({ retry: { requestId, workId } })))).toEqual({
      status: 503,
      body: { kind: "token-count-failed", ownerId, requestId },
    });
    expect(mocks.generate).toHaveBeenCalledExactlyOnceWith({ requestId, workId });
  });

  it.each([null, {}, { requestId, workId: "bad" }, { requestId, workId, ownerId }])(
    "rejects an invalid explicit retry target (%j)",
    async (retry) => {
      expect(await reply(request(JSON.stringify({ retry })))).toMatchObject({
        status: 400,
        body: { code: "INVALID_GENERATION_RETRY" },
      });
      expect(mocks.generate).not.toHaveBeenCalled();
    },
  );

  it.each(["https://untrusted.invalid", "null", "not a URL", "https://localhost:3000"])(
    "rejects origin %s before any owner lookup or generation",
    async (origin) => {
      expect(await reply(request(undefined, { origin }))).toMatchObject({
        status: 403,
        body: { code: "ORIGIN_REJECTED" },
      });
      expect(mocks.inspect).not.toHaveBeenCalled();
      expect(mocks.generate).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["unauthenticated", 401, "AUTH_REQUIRED"],
    ["unavailable", 503, "DATABASE_NOT_CONFIGURED"],
    ["auth-unavailable", 503, "AUTH_UNAVAILABLE"],
    ["storage-failed", 502, "RECOMMENDATIONS_UNAVAILABLE"],
  ] as const)(
    "fails closed on initial %s without invoking generation",
    async (kind, status, code) => {
      mocks.inspect.mockResolvedValue({ kind });
      expect(await reply()).toMatchObject({ status, body: { code } });
      expect(mocks.generate).not.toHaveBeenCalled();
    },
  );

  it("returns a verified missing profile without attempting generation", async () => {
    mocks.inspect.mockResolvedValue(metadata({ kind: "missing-profile" }));
    expect(await reply()).toEqual({ status: 200, body: { ownerId, kind: "missing-profile" } });
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it.each([pending, readyMetadata])(
    "returns validated current completion after $kind",
    async (before) => {
      proofs(metadata(readyMetadata), metadata(before));
      mocks.generate.mockResolvedValue({ kind: "resolved", resolution: ready });
      expect(await reply()).toEqual({ status: 200, body: { ...ready, ownerId } });
      expect(mocks.generate).toHaveBeenCalledExactlyOnceWith();
      expect(mocks.inspect).toHaveBeenCalledTimes(2);
    },
  );

  it("follows a matching work identity without claiming completion", async () => {
    proofs(metadata(inProgress), metadata(inProgress));
    mocks.generate.mockResolvedValue({ kind: "resolved", resolution: inProgress });
    expect(await reply()).toEqual({ status: 202, body: { ...inProgress, ownerId } });
    expect(mocks.generate).toHaveBeenCalledExactlyOnceWith();
  });

  it.each([
    [{ kind: "generation-failed" }, 502],
    [{ kind: "token-count-failed" }, 503],
    [{ kind: "token-count-failed", errorCode: "authentication" }, 503],
    [{ kind: "generation-failed", errorCode: "model-unavailable" }, 502],
    [{ kind: "allowance-exhausted", resetAt: "2026-12-22T00:00:00+00:00" }, 429],
    [{ kind: "allowance-exhausted", resetAt: null }, 429],
  ] as const)(
    "associates $0.kind only with a reverified current saved request",
    async (result, status) => {
      mocks.generate.mockResolvedValue(result);
      expect(await reply()).toEqual({ status, body: { ownerId, requestId, ...result } });
      expect(mocks.inspect).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ["unauthenticated", 401, "AUTH_REQUIRED"],
    ["unavailable", 503, "DATABASE_NOT_CONFIGURED"],
    ["auth-unavailable", 503, "AUTH_UNAVAILABLE"],
    ["storage-failed", 502, "RECOMMENDATIONS_UNAVAILABLE"],
  ] as const)("keeps coordinator %s errors unscoped and private", async (kind, status, code) => {
    mocks.generate.mockResolvedValue({ kind, ownerId: other, prompt: "private prompt" });
    const actual = await reply();
    expect(actual).toMatchObject({ status, body: { code } });
    expect(actual.body).not.toHaveProperty("ownerId");
    expect(actual.body).not.toHaveProperty("requestId");
    expect(JSON.stringify(actual.body)).not.toContain("private prompt");
    expect(mocks.inspect).toHaveBeenCalledTimes(1);
  });

  it("does not publish arbitrary provider details as an error classification", async () => {
    mocks.generate.mockResolvedValue({
      kind: "token-count-failed",
      errorCode: "private-credential",
    });
    const actual = await reply();
    expect(actual).toMatchObject({ status: 502, body: { code: "RECOMMENDATIONS_UNAVAILABLE" } });
    expect(JSON.stringify(actual.body)).not.toContain("private-credential");
  });

  it.each([
    ["unauthenticated", 401, "AUTH_REQUIRED"],
    ["unavailable", 503, "DATABASE_NOT_CONFIGURED"],
    ["auth-unavailable", 503, "AUTH_UNAVAILABLE"],
    ["storage-failed", 502, "RECOMMENDATIONS_UNAVAILABLE"],
  ] as const)(
    "does not publish completion after verification becomes %s",
    async (kind, status, code) => {
      proofs({ kind });
      mocks.generate.mockResolvedValue({ kind: "resolved", resolution: ready });
      expect(await reply()).toMatchObject({ status, body: { code } });
    },
  );

  it.each([
    JSON.stringify({
      ownerId: other,
      profile: { budget: "premium" },
      requestId: other,
      workId: other,
      resultId: other,
      status: "completed",
      promptVersion: 900,
      reservedTokens: 1,
      refundTokens: 30000,
    }),
    "{invalid json",
    "null",
    "",
  ])("ignores client answers, identities and accounting input (%s)", async (body) => {
    const input = request(body, { "x-owner-id": other });
    expect(await reply(input)).toEqual({
      status: 503,
      body: { kind: "token-count-failed", ownerId, requestId },
    });
    expect(mocks.inspect).toHaveBeenNthCalledWith(1);
    expect(mocks.generate).toHaveBeenCalledExactlyOnceWith();
  });

  it("returns an unscoped conflict when backend admission rejects the request identity", async () => {
    mocks.generate.mockResolvedValue({ kind: "request-changed" });
    expect(await reply()).toEqual({ status: 409, body: { kind: "request-changed" } });
    expect(mocks.generate).toHaveBeenCalledTimes(1);
  });

  it.each([metadata({ ...pending, requestId: other }), metadata(pending, other)])(
    "never relabels an older ready result with changed owner/request metadata (%j)",
    async (after) => {
      proofs(after);
      mocks.generate.mockResolvedValue({ kind: "resolved", resolution: ready });
      expect(await reply()).toEqual({ status: 409, body: { kind: "request-changed" } });
    },
  );

  it.each(["generation-failed", "token-count-failed", "allowance-exhausted"])(
    "does not assign an unscoped %s failure to a newer request",
    async (kind) => {
      proofs(metadata({ ...pending, requestId: other }));
      mocks.generate.mockResolvedValue({ kind, resetAt: null });
      expect(await reply()).toEqual({ status: 409, body: { kind: "request-changed" } });
    },
  );

  it("discards a completed payload after the verified profile disappears", async () => {
    proofs(metadata({ kind: "missing-profile" }));
    mocks.generate.mockResolvedValue({ kind: "resolved", resolution: ready });
    expect(await reply()).toEqual({ status: 200, body: { kind: "missing-profile", ownerId } });
  });

  it.each([
    [{ ...ready, requestId: other }, readyMetadata],
    [ready, { ...readyMetadata, recommendation: { ...readyMetadata.recommendation, id: other } }],
    [ready, pending],
    [inProgress, { ...inProgress, workId: other }],
    [inProgress, readyMetadata],
    [pending, pending],
    [{ kind: "missing-profile" }, pending],
  ])(
    "requires matching request/work/result proof instead of replaying work (%j)",
    async (resolution, status) => {
      proofs(metadata(status));
      mocks.generate.mockResolvedValue({ kind: "resolved", resolution });
      expect(await reply()).toEqual({ status: 409, body: { kind: "request-changed" } });
      expect(mocks.generate).toHaveBeenCalledTimes(1);
    },
  );

  it.each([readyMetadata, inProgress])(
    "does not replace newer $kind work with an old failure",
    async (status) => {
      proofs(metadata(status));
      mocks.generate.mockResolvedValue({ kind: "generation-failed" });
      expect(await reply()).toEqual({ status: 409, body: { kind: "request-changed" } });
    },
  );

  it.each([
    null,
    {},
    { ...ready, recommendation: { ...recommendation, response: {} } },
    { ...ready, profile: "private prompt" },
  ])("rejects malformed coordinator content without leaks (%j)", async (resolution) => {
    proofs(metadata(readyMetadata));
    mocks.generate.mockResolvedValue({ kind: "resolved", resolution });
    expect(await reply()).toMatchObject({
      status: 502,
      body: { code: "RECOMMENDATIONS_UNAVAILABLE" },
    });
  });

  it.each(["not a date", 42, undefined])("rejects invalid reset metadata (%s)", async (resetAt) => {
    mocks.generate.mockResolvedValue({ kind: "allowance-exhausted", resetAt });
    expect(await reply()).toMatchObject({
      status: 502,
      body: { code: "RECOMMENDATIONS_UNAVAILABLE" },
    });
  });

  it.each(["before", "after"])("rejects invalid %s owner proof", async (phase) => {
    const invalid = metadata(pending, "not an owner UUID");
    if (phase === "before") mocks.inspect.mockResolvedValue(invalid);
    else proofs(invalid);
    expect(await reply()).toMatchObject({
      status: 502,
      body: { code: "RECOMMENDATIONS_UNAVAILABLE" },
    });
    if (phase === "before") expect(mocks.generate).not.toHaveBeenCalled();
  });

  it.each([null, { kind: "unexpected", credential: "private exception details" }])(
    "fails closed on an unsupported coordinator outcome (%j)",
    async (result) => {
      mocks.generate.mockResolvedValue(result);
      expect(await reply()).toMatchObject({
        status: 502,
        body: { code: "RECOMMENDATIONS_UNAVAILABLE" },
      });
    },
  );

  it.each(["inspection", "coordinator", "confirmation"])(
    "hides raw %s exceptions and does not retry",
    async (stage) => {
      const error = new Error("private exception details: profile/prompt/credentials");
      if (stage === "inspection") mocks.inspect.mockRejectedValue(error);
      else if (stage === "coordinator") mocks.generate.mockRejectedValue(error);
      else mocks.inspect.mockResolvedValueOnce(metadata(pending)).mockRejectedValueOnce(error);
      const result = await reply();
      expect(result).toMatchObject({ status: 502, body: { code: "RECOMMENDATIONS_UNAVAILABLE" } });
      expect(JSON.stringify(result)).not.toContain("private exception details");
      expect(mocks.generate.mock.calls.length).toBeLessThanOrEqual(1);
    },
  );

  it("awaits long coordinator settlement and exposes a separate generation request budget", async () => {
    vi.useFakeTimers();
    proofs(metadata(readyMetadata));
    let settled = false;
    mocks.generate.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 121_000));
      settled = true;
      return { kind: "resolved", resolution: ready };
    });
    let returned = false;
    const response = reply().then((value) => {
      returned = true;
      return value;
    });
    await vi.advanceTimersByTimeAsync(20_001);
    expect(returned).toBe(false);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(100_999);
    expect((await response).status).toBe(200);
    expect(settled).toBe(true);
    expect(runtime).toBe("nodejs");
    expect(maxDuration).toBe(180);
    expect(recommendationGenerationRequestTimeoutMs).toBeGreaterThan(maxDuration * 1000);
  });
});
