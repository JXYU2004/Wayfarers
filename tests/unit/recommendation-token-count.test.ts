import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FinishReason } from "@google/genai";
import { confirmedProfile, sessionId, userId, validProfile } from "../fixtures";
import example from "../../docs/stage-2/recommendation-example.json";
import { prepareRecommendationRequest } from "@/modules/recommendations/request";
import { prepareRecommendationGeneration } from "@/modules/recommendations/prepareRecommendationGeneration";
import {
  countRecommendationInputTokens,
  generateRecommendations,
} from "@/modules/recommendations/server";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  generate: vi.fn(),
  resolve: vi.fn(),
  load: vi.fn(),
  admit: vi.fn(),
  finalize: vi.fn(),
  refund: vi.fn(),
}));
vi.mock("@/modules/recommendations/resolve", () => ({ resolveRecommendation: mocks.resolve }));
vi.mock("@/modules/travel-profile/server", () => ({
  loadTravelProfileForPreparation: mocks.load,
}));
vi.mock("@/modules/recommendations/generation-storage", () => ({
  admitRecommendationGeneration: mocks.admit,
  finalizeRecommendationGeneration: mocks.finalize,
  refundRecommendationTokens: mocks.refund,
}));
vi.mock("@google/genai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@google/genai")>()),
  GoogleGenAI: class {
    models = { generateContent: mocks.generate };
  },
}));

const fakeKey = "offline-counting-secret";
const model = "gemini-offline-test";
const requestId = "22222222-2222-4222-8222-222222222222";
const profile = validProfile();
const request = prepareRecommendationRequest(profile);
const attempt = {
  kind: "admitted",
  ownerId: userId,
  requestId,
  workId: sessionId,
  reservedTokens: 4996,
  resetAt: "2026-12-20T00:00:00Z",
};
const recommendation = {
  id: sessionId,
  createdAt: confirmedProfile().createdAt,
  tripName: profile.tripName,
  response: example,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.stubEnv("GEMINI_API_KEY", fakeKey);
  vi.stubEnv("GEMINI_MODEL", model);
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockResolvedValue(Response.json({ totalTokens: 900 }));
  mocks.resolve.mockResolvedValue({
    kind: "resolved",
    resolution: { kind: "generation-required", requestId },
  });
  mocks.load.mockResolvedValue({ kind: "loaded", profile: confirmedProfile(profile) });
  mocks.admit.mockResolvedValue(attempt);
  mocks.generate.mockResolvedValue({
    candidates: [{ finishReason: FinishReason.STOP }],
    text: JSON.stringify(example),
    usageMetadata: { totalTokenCount: 1500 },
  });
  mocks.finalize.mockResolvedValue({ kind: "completed", recommendation });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("recommendation input-token counting", () => {
  it("counts the same Form, instructions and schema used by generation", async () => {
    expect(await countRecommendationInputTokens(request)).toBe(900);
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:countTokens`,
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": fakeKey },
        cache: "no-store",
        signal: expect.any(AbortSignal),
      }),
    );
    const counted = JSON.parse(mocks.fetch.mock.calls[0][1].body).generateContentRequest;
    mocks.generate.mockResolvedValue({
      candidates: [{ finishReason: FinishReason.STOP }],
      text: JSON.stringify(example),
    });
    await generateRecommendations(profile);
    const generated = mocks.generate.mock.calls[0][0];
    expect(counted).toEqual({
      model: `models/${generated.model}`,
      contents: generated.contents,
      systemInstruction: { parts: [{ text: generated.config.systemInstruction }] },
      generationConfig: {
        responseMimeType: generated.config.responseMimeType,
        responseJsonSchema: generated.config.responseJsonSchema,
        maxOutputTokens: generated.config.maxOutputTokens,
      },
    });
    expect(JSON.parse(counted.contents[0].parts[0].text)).toEqual({ profile });
    // Offline comparison verifies both calls send the same input material.
  });

  it.each([undefined, null, 0, -1, 1.5, "900", Number.MAX_SAFE_INTEGER + 1])(
    "rejects an unusable count (%s) without estimating or generating",
    async (totalTokens) => {
      mocks.fetch.mockResolvedValue(Response.json({ totalTokens }));
      await expect(countRecommendationInputTokens(request)).rejects.toMatchObject({
        code: "invalid-token-count",
      });
      expect(mocks.fetch).toHaveBeenCalledTimes(1);
      expect(mocks.generate).not.toHaveBeenCalled();
    },
  );

  it.each([
    [401, "authentication"],
    [403, "authentication"],
    [404, "model-unavailable"],
    [429, "rate-limit"],
    [503, "provider"],
  ])("sanitises HTTP %s failures without retrying", async (status, code) => {
    mocks.fetch.mockResolvedValue(new Response(fakeKey, { status }));
    const error = await countRecommendationInputTokens(request).catch((caught: Error) => caught);
    expect(error).toMatchObject({ code });
    expect(String(error)).not.toContain(fakeKey);
    expect(error).not.toHaveProperty("cause");
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    { error: { message: "API key not valid. " + fakeKey } },
    { error: { details: [{ reason: "API_KEY_INVALID", metadata: { key: fakeKey } }] } },
  ])("classifies invalid-key HTTP 400 responses without retaining the body", async (body) => {
    mocks.fetch.mockResolvedValue(Response.json(body, { status: 400 }));
    const error = await countRecommendationInputTokens(request).catch((caught: Error) => caught);
    expect(error).toMatchObject({ code: "authentication" });
    expect(String(error)).not.toContain(fakeKey);
    expect(error).not.toHaveProperty("cause");
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps schema-related HTTP 400 responses separate from authentication failures", async () => {
    mocks.fetch.mockResolvedValue(
      Response.json({ error: { message: "Invalid schema" } }, { status: 400 }),
    );
    await expect(countRecommendationInputTokens(request)).rejects.toMatchObject({
      code: "provider",
    });
  });

  it.each([
    [new TypeError(fakeKey), "network"],
    [new DOMException(fakeKey, "TimeoutError"), "timeout"],
  ])("handles network/deadline failures (%s)", async (failure, code) => {
    mocks.fetch.mockRejectedValue(failure);
    const error = await countRecommendationInputTokens(request).catch((caught: Error) => caught);
    expect(error).toMatchObject({ code });
    expect(String(error)).not.toContain(fakeKey);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed JSON rather than returning a guessed budget", async () => {
    mocks.fetch.mockResolvedValue(new Response("not JSON"));
    await expect(countRecommendationInputTokens(request)).rejects.toMatchObject({
      code: "provider",
    });
  });

  it.each([
    ["GEMINI_API_KEY", "", "missing-api-key"],
    ["GEMINI_MODEL", "", "missing-model"],
    ["GEMINI_MODEL", "https://invalid.example", "invalid-model"],
  ])("checks %s before sending credentials", async (name, value, code) => {
    vi.stubEnv(name, value);
    await expect(countRecommendationInputTokens(request)).rejects.toMatchObject({ code });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});

describe("fresh generation coordinator", () => {
  it("preserves safe authentication classification before admission without spending allowance", async () => {
    mocks.fetch.mockResolvedValue(
      Response.json({ error: { message: "API_KEY_INVALID " + fakeKey } }, { status: 400 }),
    );
    expect(await prepareRecommendationGeneration()).toEqual({
      kind: "token-count-failed",
      errorCode: "authentication",
    });
    expect(mocks.admit).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("preserves safe model classification after admission while finalizing failure normally", async () => {
    const { ApiError } = await import("@google/genai");
    mocks.generate.mockRejectedValue(new ApiError({ status: 404, message: fakeKey }));
    mocks.finalize.mockResolvedValue({ kind: "failed" });
    expect(await prepareRecommendationGeneration()).toEqual({
      kind: "generation-failed",
      errorCode: "model-unavailable",
    });
    expect(mocks.finalize).toHaveBeenCalledWith(attempt, profile, null);
    expect(mocks.refund).not.toHaveBeenCalled();
  });
  it("returns cancellation without loading, counting, reserving or calling Gemini", async () => {
    const resolution = { kind: "cancelled", requestId, workId: sessionId };
    mocks.resolve.mockResolvedValue({ kind: "resolved", resolution });
    expect(await prepareRecommendationGeneration()).toEqual({ kind: "resolved", resolution });
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.admit).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("forwards an exact explicit cancelled retry and rejects stale targets before counting", async () => {
    const resolution = { kind: "cancelled", requestId, workId: sessionId };
    mocks.resolve.mockResolvedValue({ kind: "resolved", resolution });
    expect(await prepareRecommendationGeneration({ requestId, workId: userId })).toEqual({
      kind: "request-changed",
    });
    expect(await prepareRecommendationGeneration({ requestId: userId, workId: sessionId })).toEqual(
      { kind: "request-changed" },
    );
    expect(mocks.fetch).not.toHaveBeenCalled();
    await prepareRecommendationGeneration({ requestId, workId: sessionId });
    expect(mocks.admit).toHaveBeenCalledExactlyOnceWith(requestId, 4996, sessionId);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
  });

  it("a cancellation during counting prevents provider execution at admission", async () => {
    const cancelled = { kind: "cancelled", requestId, workId: sessionId };
    mocks.admit.mockResolvedValue(cancelled);
    expect(await prepareRecommendationGeneration()).toEqual({
      kind: "resolved",
      resolution: cancelled,
    });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.refund).not.toHaveBeenCalled();
  });

  it("admits the measured budget, then generates and settles the matched current Form", async () => {
    expect(await prepareRecommendationGeneration()).toEqual({
      kind: "resolved",
      resolution: { kind: "ready", requestId, recommendation },
    });
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith(requestId);
    expect(mocks.admit).toHaveBeenCalledExactlyOnceWith(requestId, 4996);
    expect(mocks.finalize).toHaveBeenCalledExactlyOnceWith(attempt, profile, example);
    expect(mocks.refund).toHaveBeenCalledExactlyOnceWith(attempt, 3496);
  });

  it.each([
    { kind: "resolved", resolution: { kind: "missing-profile" } },
    { kind: "resolved", resolution: { kind: "in-progress", requestId, workId: sessionId } },
    {
      kind: "resolved",
      resolution: {
        kind: "ready",
        requestId,
        recommendation: {
          id: sessionId,
          createdAt: confirmedProfile().createdAt,
          tripName: profile.tripName,
          response: example,
        },
      },
    },
    { kind: "unauthenticated" },
    { kind: "storage-failed" },
  ])("skips counting when resolution stops preparation ($kind)", async (outcome) => {
    mocks.resolve.mockResolvedValue(outcome);
    expect(await prepareRecommendationGeneration()).toEqual(outcome);
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([{ kind: "request-changed" }, { kind: "storage-failed" }])(
    "does not count inputs after a Form loading failure ($kind)",
    async (outcome) => {
      mocks.load.mockResolvedValue(outcome);
      expect(await prepareRecommendationGeneration()).toEqual(outcome);
      expect(mocks.fetch).not.toHaveBeenCalled();
    },
  );

  it("returns missing-profile when the Form disappears before loading", async () => {
    mocks.load.mockResolvedValue({ kind: "loaded", profile: null });
    expect(await prepareRecommendationGeneration()).toEqual({
      kind: "resolved",
      resolution: { kind: "missing-profile" },
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([
    [new Response("unavailable", { status: 503 }), "provider"],
    [Response.json({}), "invalid-token-count"],
  ])("stops preparation when counting fails", async (response, errorCode) => {
    mocks.fetch.mockResolvedValue(response);
    expect(await prepareRecommendationGeneration()).toEqual({
      kind: "token-count-failed",
      errorCode,
    });
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.admit).not.toHaveBeenCalled();
  });

  it.each([
    { kind: "allowance-exhausted", resetAt: attempt.resetAt },
    { kind: "request-changed" },
    { kind: "storage-failed" },
    { kind: "unauthenticated" },
  ])("does not generate when admission returns $kind", async (outcome) => {
    mocks.admit.mockResolvedValue(outcome);
    expect(await prepareRecommendationGeneration()).toEqual(outcome);
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.finalize).not.toHaveBeenCalled();
  });

  it("reuses the winner when another caller claims work during preparation", async () => {
    mocks.admit.mockResolvedValue({ kind: "existing-work" });
    const outcome = {
      kind: "resolved",
      resolution: { kind: "in-progress", requestId, workId: sessionId },
    };
    mocks.resolve
      .mockResolvedValueOnce({
        kind: "resolved",
        resolution: { kind: "generation-required", requestId },
      })
      .mockResolvedValueOnce(outcome);
    expect(await prepareRecommendationGeneration()).toEqual(outcome);
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it.each([
    [
      "invalid JSON",
      {
        candidates: [{ finishReason: FinishReason.STOP }],
        text: "invalid",
        usageMetadata: { totalTokenCount: 1200 },
      },
      1200,
    ],
    ["missing usage", { candidates: [{ finishReason: FinishReason.STOP }], text: "invalid" }, null],
  ])("settles failed validation with %s", async (_, response, usedTokens) => {
    mocks.generate.mockResolvedValue(response);
    mocks.finalize.mockResolvedValue({ kind: "failed" });
    expect(await prepareRecommendationGeneration()).toEqual({
      kind: "generation-failed",
      errorCode: "invalid-json",
    });
    expect(mocks.finalize).toHaveBeenCalledExactlyOnceWith(attempt, profile, null);
    if (usedTokens === null) expect(mocks.refund).not.toHaveBeenCalled();
    else expect(mocks.refund).toHaveBeenCalledExactlyOnceWith(attempt, 4996 - usedTokens);
  });

  it("marks a timed-out/lost provider response failed without refunding unknown consumption", async () => {
    mocks.generate.mockRejectedValue(new DOMException("deadline", "TimeoutError"));
    mocks.finalize.mockResolvedValue({ kind: "failed" });
    expect(await prepareRecommendationGeneration()).toEqual({
      kind: "generation-failed",
      errorCode: "timeout",
    });
    expect(mocks.finalize).toHaveBeenCalledExactlyOnceWith(attempt, profile, null);
    expect(mocks.refund).not.toHaveBeenCalled();
  });

  it("settles known provider usage even when saving fails", async () => {
    mocks.finalize
      .mockRejectedValueOnce(new Error("storage failure"))
      .mockResolvedValueOnce({ kind: "failed" });
    expect(await prepareRecommendationGeneration()).toEqual({ kind: "generation-failed" });
    expect(mocks.finalize.mock.calls).toEqual([
      [attempt, profile, example],
      [attempt, profile, null],
    ]);
  });

  it("returns a storage failure if failure finalization cannot be committed", async () => {
    mocks.generate.mockRejectedValue(new Error("provider failure"));
    mocks.finalize.mockRejectedValue(new Error("database unavailable"));
    expect(await prepareRecommendationGeneration()).toEqual({ kind: "storage-failed" });
  });

  it("does not refund when another caller already finalized the attempt", async () => {
    mocks.finalize.mockResolvedValue({ kind: "already-finalized" });
    await prepareRecommendationGeneration();
    expect(mocks.refund).not.toHaveBeenCalled();
  });

  it("does not retry refunds or mark a saved result failed when a refund response is lost", async () => {
    mocks.refund.mockRejectedValue(new Error("response lost"));
    expect(await prepareRecommendationGeneration()).toEqual({ kind: "storage-failed" });
    expect(mocks.finalize).toHaveBeenCalledExactlyOnceWith(attempt, profile, example);
    expect(mocks.refund).toHaveBeenCalledExactlyOnceWith(attempt, 3496);
  });

  it("logs usage exceeding the reservation and keeps the refund at zero", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    mocks.generate.mockResolvedValue({
      candidates: [{ finishReason: FinishReason.STOP }],
      text: JSON.stringify(example),
      usageMetadata: { totalTokenCount: 5500 },
    });
    expect(await prepareRecommendationGeneration()).toMatchObject({
      kind: "resolved",
      resolution: { kind: "ready" },
    });
    expect(mocks.refund).toHaveBeenCalledExactlyOnceWith(attempt, 0);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "Token usage exceeded the reservation; no tokens refunded.",
      { reservedTokens: 4996, usedTokens: 5500 },
    );
  });
});
