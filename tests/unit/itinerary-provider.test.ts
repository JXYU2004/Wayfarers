import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, FinishReason } from "@google/genai";
import baseline from "../../docs/stage-3/experiments/initial-baseline.json" with { type: "json" };
import { prepareItineraryFixture } from "../../scripts/itinerary-fixture";
import { generateInitialItinerary } from "@/modules/itinerary/server";
import {
  INITIAL_ITINERARY_PROVIDER_SETTINGS as settings,
  type ItineraryProviderDiagnostics,
} from "@/modules/itinerary/provider-contract";
import {
  INITIAL_ITINERARY_PROMPT_VERSION,
  getInitialItineraryPrompt,
} from "@/modules/itinerary/prompt";
import {
  initialItineraryResponseJsonSchema,
  measureInitialItineraryRequest,
  prepareInitialItineraryRequest,
} from "@/modules/itinerary/request";

const sdk = vi.hoisted(() => ({ construct: vi.fn(), generate: vi.fn() }));
vi.mock("@google/genai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@google/genai")>()),
  GoogleGenAI: class {
    models = { generateContent: sdk.generate };
    constructor(options: unknown) {
      sdk.construct(options);
    }
  },
}));

const fakeKey = "offline-itinerary-secret-never-a-real-key";
const model = "gemini-offline-test";
const { input, output } = prepareItineraryFixture(baseline);
const success = () => ({
  candidates: [{ finishReason: FinishReason.STOP }],
  text: JSON.stringify(output),
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 200, totalTokenCount: 300 },
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("GEMINI_API_KEY", fakeKey);
  vi.stubEnv("GEMINI_MODEL", model);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected network call in offline tests");
    }),
  );
  sdk.generate.mockResolvedValue(success());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("initial itinerary provider", () => {
  it.each(["v2", "v3", "v4", "v5"] as const)(
    "uses the explicit %s candidate with matching request metrics and diagnostic version",
    async (prompt) => {
      const onDiagnostics = vi.fn();
      expect(await generateInitialItinerary(input, { prompt, onDiagnostics })).toEqual(output);
      const prepared = prepareInitialItineraryRequest(input, prompt);
      expect(sdk.generate).toHaveBeenCalledOnce();
      expect(sdk.generate.mock.calls[0][0].config.systemInstruction).toBe(
        getInitialItineraryPrompt(prompt).instructions,
      );
      expect(sdk.generate.mock.calls[0][0].contents[0].parts[0].text).toBe(prepared.input);
      expect(onDiagnostics.mock.calls[0][0]).toMatchObject({
        promptVersion: getInitialItineraryPrompt(prompt).version,
        inputSize: measureInitialItineraryRequest(prepared),
        outcome: "success",
      });
    },
  );

  it("rejects an unknown prompt before any client construction without echoing its value", async () => {
    const onDiagnostics = vi.fn();
    await expect(
      generateInitialItinerary(input, { prompt: "private-prompt-value" as "v2", onDiagnostics }),
    ).rejects.toMatchObject({ code: "invalid-input" });
    expect(sdk.construct).not.toHaveBeenCalled();
    expect(onDiagnostics).toHaveBeenCalledOnce();
    expect(JSON.stringify(onDiagnostics.mock.calls)).not.toContain("private-prompt-value");
  });
  it("lazily makes one supported request and reports metrics separately from the unchanged itinerary shape", async () => {
    expect(sdk.construct).not.toHaveBeenCalled();
    const onDiagnostics = vi.fn();
    expect(await generateInitialItinerary(input, { onDiagnostics })).toEqual(output);
    expect(sdk.construct).toHaveBeenCalledExactlyOnceWith({
      apiKey: fakeKey,
      enterprise: false,
      httpOptions: { apiVersion: "v1beta" },
    });
    const prepared = prepareInitialItineraryRequest(input);
    expect(sdk.generate).toHaveBeenCalledExactlyOnceWith({
      model,
      contents: [{ role: "user", parts: [{ text: prepared.input }] }],
      config: {
        systemInstruction: prepared.instructions,
        responseMimeType: "application/json",
        responseJsonSchema: initialItineraryResponseJsonSchema,
        maxOutputTokens: settings.maxOutputTokens,
        automaticContinuation: false,
        abortSignal: expect.any(AbortSignal),
        httpOptions: { timeout: settings.timeoutMs, retryOptions: { attempts: 1 } },
      },
    });
    expect(onDiagnostics).toHaveBeenCalledExactlyOnceWith({
      model,
      promptVersion: INITIAL_ITINERARY_PROMPT_VERSION,
      inputSize: measureInitialItineraryRequest(prepared),
      elapsedMs: expect.any(Number),
      usage: { promptTokenCount: 100, candidatesTokenCount: 200, totalTokenCount: 300 },
      outcome: "success",
      httpStatus: 200,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["GEMINI_API_KEY", "", "missing-api-key"],
    ["GEMINI_MODEL", "", "missing-model"],
    ["GEMINI_MODEL", fakeKey, "invalid-model"],
    ["GEMINI_MODEL", "gemini-" + fakeKey, "invalid-model"],
    ["GEMINI_MODEL", "https://example.invalid", "invalid-model"],
  ])(
    "rejects invalid %s configuration without constructing a client",
    async (name, value, code) => {
      vi.stubEnv(name, value);
      const onDiagnostics = vi.fn();
      await expect(generateInitialItinerary(input, { onDiagnostics })).rejects.toMatchObject({
        code,
      });
      expect(sdk.construct).not.toHaveBeenCalled();
      expect(sdk.generate).not.toHaveBeenCalled();
      expect(onDiagnostics).toHaveBeenCalledOnce();
      expect(onDiagnostics.mock.calls[0][0]).toMatchObject({
        outcome: code,
        usage: null,
        httpStatus: null,
      });
      expect(JSON.stringify(onDiagnostics.mock.calls)).not.toContain(fakeKey);
    },
  );

  it("rejects invalid input before constructing the client and still emits one safe record", async () => {
    const onDiagnostics = vi.fn();
    await expect(
      generateInitialItinerary({ ...input, selectedPlaces: [] }, { onDiagnostics }),
    ).rejects.toMatchObject({ code: "invalid-input" });
    expect(sdk.construct).not.toHaveBeenCalled();
    expect(onDiagnostics).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ model, inputSize: null, outcome: "invalid-input", usage: null }),
    );
  });

  it.each([
    [{ candidates: [], text: "" }, "empty-response"],
    [{ ...success(), text: "" }, "empty-response"],
    [{ ...success(), text: "not JSON" }, "invalid-json"],
    [{ ...success(), text: '{"days":[]}' }, "invalid-response"],
    [
      { ...success(), candidates: [{ finishReason: FinishReason.MAX_TOKENS }] },
      "truncated-response",
    ],
    [
      { ...success(), candidates: [{ finishReason: FinishReason.CONTINUATION }] },
      "truncated-response",
    ],
    [{ ...success(), candidates: [{ finishReason: FinishReason.SAFETY }] }, "blocked-response"],
    [{ ...success(), promptFeedback: { blockReason: "SAFETY" } }, "blocked-response"],
    [{ ...success(), candidates: [{}] }, "incomplete-response"],
    [
      {
        ...success(),
        candidates: [{ finishReason: FinishReason.STOP }, { finishReason: FinishReason.STOP }],
      },
      "invalid-response",
    ],
  ])(
    "rejects incomplete or invalid output as %s without repair or retries",
    async (response, code) => {
      sdk.generate.mockResolvedValue(response);
      const onDiagnostics = vi.fn();
      await expect(generateInitialItinerary(input, { onDiagnostics })).rejects.toMatchObject({
        code,
      });
      expect(sdk.generate).toHaveBeenCalledTimes(1);
      expect(onDiagnostics.mock.calls[0][0].outcome).toBe(code);
      if ("usageMetadata" in response)
        expect(onDiagnostics.mock.calls[0][0].usage.totalTokenCount).toBe(300);
    },
  );

  it.each([
    [new ApiError({ status: 400, message: "API_KEY_INVALID " + fakeKey }), "authentication"],
    [new ApiError({ status: 403, message: fakeKey }), "authentication"],
    [new ApiError({ status: 404, message: fakeKey }), "model-unavailable"],
    [new ApiError({ status: 429, message: fakeKey }), "rate-limit"],
    [new ApiError({ status: 504, message: fakeKey }), "timeout"],
    [new ApiError({ status: 503, message: fakeKey }), "provider"],
    [new TypeError(fakeKey), "network"],
    [new Error(fakeKey), "provider"],
  ])("sanitises provider failures without retaining raw errors: %s", async (failure, code) => {
    sdk.generate.mockRejectedValue(failure);
    const onDiagnostics = vi.fn();
    const error = await generateInitialItinerary(input, { onDiagnostics }).catch((error) => error);
    expect(error).toMatchObject({ code });
    expect(error).not.toHaveProperty("cause");
    expect(String(error)).not.toContain(fakeKey);
    expect(JSON.stringify(onDiagnostics.mock.calls)).not.toContain(fakeKey);
    expect(JSON.stringify(onDiagnostics.mock.calls)).not.toContain(
      input.recommendationForm.answers.styleNotes,
    );
    expect(onDiagnostics).toHaveBeenCalledOnce();
    expect(sdk.generate).toHaveBeenCalledTimes(1);
  });

  it("aborts the one attempt at the experiment deadline", async () => {
    vi.useFakeTimers();
    sdk.generate.mockImplementation(() => new Promise(() => {}));
    const onDiagnostics = vi.fn();
    const pending = expect(
      generateInitialItinerary(input, { onDiagnostics }),
    ).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(settings.timeoutMs);
    await pending;
    expect(sdk.generate).toHaveBeenCalledTimes(1);
    expect(sdk.generate.mock.calls[0][0].config.abortSignal.aborted).toBe(true);
    expect(onDiagnostics.mock.calls[0][0]).toMatchObject({ outcome: "timeout", usage: null });
  });

  it("accepts structurally valid omissions and keeps unavailable usage distinct from measured zero", async () => {
    const omitted = structuredClone(output);
    omitted.days[0].activities.morning = [];
    sdk.generate.mockResolvedValue({
      ...success(),
      text: JSON.stringify(omitted),
      usageMetadata: undefined,
    });
    const events: ItineraryProviderDiagnostics[] = [];
    expect(
      await generateInitialItinerary(input, { onDiagnostics: (event) => events.push(event) }),
    ).toEqual(omitted);
    expect(events[0].usage).toBeNull();
    sdk.generate.mockResolvedValue({
      ...success(),
      usageMetadata: {
        totalTokenCount: 0,
        promptTokenCount: -1,
        candidatesTokenCount: Infinity,
        arbitrary: fakeKey,
      },
    });
    await generateInitialItinerary(input, { onDiagnostics: (event) => events.push(event) });
    expect(events[1].usage).toEqual({ totalTokenCount: 0 });
    expect(sdk.generate).toHaveBeenCalledTimes(2);
  });

  it("does not let diagnostic observers change a successful provider result", async () => {
    expect(
      await generateInitialItinerary(input, {
        onDiagnostics: () => {
          throw new Error(fakeKey);
        },
      }),
    ).toEqual(output);
  });
});
