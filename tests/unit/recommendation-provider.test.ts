import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, FinishReason } from "@google/genai";
import { z } from "zod";
import sample from "../../docs/stage-1/personalisation-example.json";
import example from "../../docs/stage-2/recommendation-example.json";
import { submissionSchema } from "@/modules/travel-profile/contract";
import { recommendationResponseSchema } from "@/modules/recommendations/contract";
import { prepareRecommendationRequest } from "@/modules/recommendations/request";
import { generateRecommendations } from "@/modules/recommendations/server";

const sdk = vi.hoisted(() => ({ construct: vi.fn(), generate: vi.fn() }));
vi.mock("@google/genai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@google/genai")>();
  return {
    ...actual,
    GoogleGenAI: class {
      models = { generateContent: sdk.generate };
      constructor(options: unknown) {
        sdk.construct(options);
      }
    },
  };
});

const fakeKey = "offline-test-secret-never-use-as-a-real-key";
const model = "gemini-offline-test";
const profile = submissionSchema.parse(sample).profile;
const success = () => ({
  candidates: [{ finishReason: FinishReason.STOP }],
  text: JSON.stringify(example),
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 200, totalTokenCount: 300 },
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("GEMINI_API_KEY", fakeKey);
  vi.stubEnv("GEMINI_MODEL", model);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected network call in an offline test");
    }),
  );
  sdk.generate.mockResolvedValue(success());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Gemini recommendation provider", () => {
  it("is lazy, reuses the exact contract, and explicitly disables extra requests", async () => {
    expect(sdk.construct).not.toHaveBeenCalled();
    const diagnostics = vi.fn();
    expect(await generateRecommendations(profile, { onDiagnostics: diagnostics })).toEqual(example);
    expect(sdk.construct).toHaveBeenCalledExactlyOnceWith({ apiKey: fakeKey, enterprise: false });
    const prepared = prepareRecommendationRequest(profile);
    expect(sdk.generate).toHaveBeenCalledExactlyOnceWith({
      model,
      contents: [{ role: "user", parts: [{ text: prepared.input }] }],
      config: {
        systemInstruction: prepared.instructions,
        responseMimeType: "application/json",
        responseJsonSchema: z.toJSONSchema(recommendationResponseSchema),
        candidateCount: 1,
        maxOutputTokens: 4096,
        automaticContinuation: false,
        abortSignal: expect.any(AbortSignal),
        httpOptions: { timeout: 60_000, retryOptions: { attempts: 1 } },
      },
    });
    expect(diagnostics).toHaveBeenCalledExactlyOnceWith({
      model,
      elapsedMs: expect.any(Number),
      outcome: "success",
      usage: { promptTokenCount: 100, candidatesTokenCount: 200, totalTokenCount: 300 },
    });
    expect(JSON.stringify(diagnostics.mock.calls)).not.toContain(fakeKey);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns Zod's validated and trimmed data, without adding fields", async () => {
    const padded = structuredClone(example);
    padded.categories.culture_and_heritage[0].place_name = "  Nijo Castle, Kyoto  ";
    sdk.generate.mockResolvedValue({ ...success(), text: JSON.stringify(padded) });
    expect(await generateRecommendations(profile)).toEqual(example);
  });

  it.each([
    ["GEMINI_API_KEY", "", "missing-api-key"],
    ["GEMINI_API_KEY", "  ", "missing-api-key"],
    ["GEMINI_MODEL", "", "missing-model"],
    ["GEMINI_MODEL", "  ", "missing-model"],
    ["GEMINI_MODEL", fakeKey, "invalid-model"],
  ])(
    "rejects missing or invalid %s configuration before constructing a client",
    async (name, value, code) => {
      vi.stubEnv(name, value);
      await expect(generateRecommendations(profile)).rejects.toMatchObject({ code });
      expect(sdk.construct).not.toHaveBeenCalled();
      expect(sdk.generate).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["invalid JSON", { ...success(), text: "```json\n{}\n```" }, "invalid-json"],
    ["missing categories", { ...success(), text: '{"categories":{}}' }, "invalid-response"],
    ["empty text", { ...success(), text: "  " }, "empty-response"],
    ["missing text", { candidates: [{ finishReason: FinishReason.STOP }] }, "empty-response"],
    ["missing candidates", { text: JSON.stringify(example) }, "empty-response"],
    ["blocked prompt", { promptFeedback: { blockReason: "SAFETY" } }, "blocked-response"],
    [
      "safety refusal",
      { ...success(), candidates: [{ finishReason: FinishReason.SAFETY }] },
      "blocked-response",
    ],
    [
      "recitation refusal",
      { ...success(), candidates: [{ finishReason: FinishReason.RECITATION }] },
      "blocked-response",
    ],
    [
      "token truncation",
      { ...success(), candidates: [{ finishReason: FinishReason.MAX_TOKENS }] },
      "truncated-response",
    ],
    [
      "continuation",
      { ...success(), candidates: [{ finishReason: FinishReason.CONTINUATION }] },
      "truncated-response",
    ],
    ["unfinished result", { ...success(), candidates: [{}] }, "incomplete-response"],
  ])("rejects %s without repair or another request", async (_, response, code) => {
    sdk.generate.mockResolvedValue(response);
    const diagnostics = vi.fn();
    await expect(
      generateRecommendations(profile, { onDiagnostics: diagnostics }),
    ).rejects.toMatchObject({ code });
    expect(sdk.generate).toHaveBeenCalledTimes(1);
    expect(diagnostics.mock.calls[0][0].outcome).toBe(code);
  });

  it.each([
    [new ApiError({ status: 400, message: "API_KEY_INVALID " + fakeKey }), "authentication"],
    [new ApiError({ status: 401, message: fakeKey }), "authentication"],
    [new ApiError({ status: 403, message: fakeKey }), "authentication"],
    [new ApiError({ status: 404, message: fakeKey }), "model-unavailable"],
    [new ApiError({ status: 429, message: fakeKey }), "rate-limit"],
    [new ApiError({ status: 503, message: fakeKey }), "provider"],
    [new ApiError({ status: 504, message: fakeKey }), "timeout"],
    [new ApiError({ status: 400, message: "invalid schema " + fakeKey }), "provider"],
    [new TypeError("fetch failed " + fakeKey), "network"],
    [new Error(fakeKey), "provider"],
    [Object.assign(new Error(fakeKey), { name: "AbortError" }), "timeout"],
  ])("sanitises provider failures without retaining credentials (%s)", async (error, code) => {
    sdk.generate.mockRejectedValue(error);
    const log = vi.spyOn(console, "log");
    const warn = vi.spyOn(console, "warn");
    const errorLog = vi.spyOn(console, "error");
    const failure = await generateRecommendations(profile).catch((caught: Error) => caught);
    expect(failure).toMatchObject({ code });
    expect(String(failure)).not.toContain(fakeKey);
    expect(failure).not.toHaveProperty("cause");
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(errorLog).not.toHaveBeenCalled();
    expect(sdk.generate).toHaveBeenCalledTimes(1);
  });

  it("aborts a hung request at the deadline without retrying", async () => {
    vi.useFakeTimers();
    sdk.generate.mockReturnValue(new Promise(() => {}));
    const pending = generateRecommendations(profile);
    const rejected = expect(pending).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(60_000);
    await rejected;
    expect(sdk.generate.mock.calls[0][0].config.abortSignal.aborted).toBe(true);
    expect(sdk.generate).toHaveBeenCalledTimes(1);
  });

  it("only reports whitelisted numeric usage metadata", async () => {
    sdk.generate.mockResolvedValue({
      ...success(),
      usageMetadata: {
        promptTokenCount: 100,
        candidatesTokenCount: fakeKey,
        totalTokenCount: -1,
        secret: fakeKey,
      },
    });
    const diagnostics = vi.fn();
    await generateRecommendations(profile, { onDiagnostics: diagnostics });
    expect(diagnostics.mock.calls[0][0].usage).toEqual({ promptTokenCount: 100 });
    expect(JSON.stringify(diagnostics.mock.calls)).not.toContain(fakeKey);
  });

  it("counts the complete generation request and reserves before spending", async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ totalTokens: 739 }));
    const beforeGenerate = vi.fn(async () => {
      expect(sdk.generate).not.toHaveBeenCalled();
    });
    await generateRecommendations(profile, { beforeGenerate });
    expect(beforeGenerate).toHaveBeenCalledExactlyOnceWith(4835);
    const body = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
    expect(body.generateContentRequest).toMatchObject({
      model: `models/${model}`,
      systemInstruction: {
        role: "user",
        parts: [{ text: prepareRecommendationRequest(profile).instructions }],
      },
      contents: [{ role: "user", parts: [{ text: prepareRecommendationRequest(profile).input }] }],
      generationConfig: {
        maxOutputTokens: 4096,
        responseJsonSchema: z.toJSONSchema(recommendationResponseSchema),
      },
    });
  });

  it("does not generate when counting or reservation fails", async () => {
    const beforeGenerate = vi.fn();
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ totalTokens: -1 }));
    await expect(generateRecommendations(profile, { beforeGenerate })).rejects.toMatchObject({
      code: "provider",
    });
    expect(beforeGenerate).not.toHaveBeenCalled();
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ totalTokens: 739 }));
    beforeGenerate.mockRejectedValueOnce(new Error("No allowance"));
    await expect(generateRecommendations(profile, { beforeGenerate })).rejects.toThrow(
      "No allowance",
    );
    expect(sdk.generate).not.toHaveBeenCalled();
  });

  it("awaits usage settlement even when generated JSON is invalid", async () => {
    sdk.generate.mockResolvedValue({ ...success(), text: "invalid" });
    let settled = false;
    await expect(
      generateRecommendations(profile, {
        onDiagnostics: async ({ usage }) => {
          await Promise.resolve();
          expect(usage?.totalTokenCount).toBe(300);
          settled = true;
        },
      }),
    ).rejects.toMatchObject({ code: "invalid-json" });
    expect(settled).toBe(true);
  });
});
