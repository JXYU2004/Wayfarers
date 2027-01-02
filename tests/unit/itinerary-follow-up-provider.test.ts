import { afterEach, beforeEach, expect, it, vi } from "vitest";
import baseline from "../../docs/stage-3/experiments/initial-baseline.json" with { type: "json" };
import { prepareItineraryFixture } from "../../scripts/itinerary-fixture";
import { generateItineraryFollowUp } from "@/modules/itinerary/follow-up-server";
import type { ItineraryFollowUpInput } from "@/modules/itinerary/contract";
import { ApiError } from "@google/genai";
import { FOLLOW_UP_SETTINGS } from "@/modules/itinerary/follow-up-provider-contract";
import {
  prepareReselectionFixture,
  reselectionCaseNames,
} from "../../scripts/itinerary-reselection-fixture";
import {
  measureFollowUpRequest,
  prepareFollowUpRequest,
} from "@/modules/itinerary/follow-up-request";

const sdk = vi.hoisted(() => ({ construct: vi.fn(), generate: vi.fn() }));
vi.mock("@google/genai", async (original) => ({
  ...(await original<typeof import("@google/genai")>()),
  GoogleGenAI: class {
    models = { generateContent: sdk.generate };
    constructor(options: unknown) {
      sdk.construct(options);
    }
  },
}));
const { input: original, output } = prepareItineraryFixture(baseline);
const input: Extract<ItineraryFollowUpInput, { kind: "chat" }> = {
  ...original,
  kind: "chat",
  itinerary: output,
  conversation: [],
  message: "Why did you choose Nishiki Market?",
};
const discussion = {
  reply: "It offers food exploration matching your interests.",
  itinerary: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("GEMINI_API_KEY", "offline-follow-up-key");
  vi.stubEnv("GEMINI_MODEL", "gemini-offline-test");
  sdk.generate.mockResolvedValue({
    candidates: [{ finishReason: "STOP" }],
    text: JSON.stringify(discussion),
    usageMetadata: { totalTokenCount: 123 },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("returns a validated discussion and reports follow-up diagnostics without mutating the trip", async () => {
  const before = structuredClone(input);
  const onDiagnostics = vi.fn();
  expect(await generateItineraryFollowUp(input, { onDiagnostics })).toEqual(discussion);
  expect(input).toEqual(before);
  expect(sdk.generate).toHaveBeenCalledOnce();
  expect(onDiagnostics).toHaveBeenCalledWith(
    expect.objectContaining({
      promptVersion: "itinerary-follow-up-v1",
      outcome: "success",
      usage: { totalTokenCount: 123 },
    }),
  );
  const request = sdk.generate.mock.calls[0][0];
  expect(JSON.parse(request.contents[0].parts[0].text)).toEqual(input);
  expect(request.config.responseMimeType).toBe("application/json");
  expect(request.config.httpOptions.retryOptions.attempts).toBe(1);
});

it("returns a complete date-changing revision without mutating the original form", async () => {
  const revised = structuredClone(output);
  revised.days[0].date = "2027-04-04";
  revised.days[1].date = "2027-04-05";
  sdk.generate.mockResolvedValue({
    candidates: [{ finishReason: "STOP" }],
    text: JSON.stringify({ reply: "Moved one day later.", itinerary: revised }),
  });
  const before = structuredClone(input);
  expect(
    (await generateItineraryFollowUp({ ...input, message: "Move the trip one day later." }))
      .itinerary,
  ).toEqual(revised);
  expect(input).toEqual(before);
});

it.each(reselectionCaseNames)(
  "accepts %s with null message and matching prompt diagnostics",
  async (name) => {
    const f = prepareReselectionFixture(name),
      before = structuredClone(f.input),
      onDiagnostics = vi.fn();
    sdk.generate.mockResolvedValue({
      candidates: [{ finishReason: "STOP" }],
      text: JSON.stringify(f.output),
    });
    expect(await generateItineraryFollowUp(f.input, { onDiagnostics })).toEqual(f.output);
    expect(f.input).toEqual(before);
    expect(sdk.generate).toHaveBeenCalledOnce();
    const request = sdk.generate.mock.calls[0][0];
    expect(JSON.parse(request.contents[0].parts[0].text)).toEqual(f.input);
    expect(request.config.systemInstruction).toBe(prepareFollowUpRequest(f.input).instructions);
    expect(onDiagnostics.mock.calls[0][0]).toMatchObject({
      promptVersion: "itinerary-reselection-v1",
      outcome: "success",
      inputSize: measureFollowUpRequest(prepareFollowUpRequest(f.input)),
    });
  },
);

it("retains reselection usage on invalid output without repair or retry", async () => {
  const f = prepareReselectionFixture("reselection-disjoint"),
    onDiagnostics = vi.fn();
  sdk.generate.mockResolvedValue({
    candidates: [{ finishReason: "STOP" }],
    text: "invalid JSON",
    usageMetadata: { totalTokenCount: 17 },
  });
  await expect(generateItineraryFollowUp(f.input, { onDiagnostics })).rejects.toMatchObject({
    code: "invalid-json",
  });
  expect(sdk.generate).toHaveBeenCalledOnce();
  expect(onDiagnostics.mock.calls[0][0]).toMatchObject({
    promptVersion: "itinerary-reselection-v1",
    outcome: "invalid-json",
    usage: { totalTokenCount: 17 },
  });
});

it.each([
  ["GEMINI_API_KEY", "", "missing-api-key"],
  ["GEMINI_MODEL", "", "missing-model"],
  ["GEMINI_MODEL", "https://invalid.test", "invalid-model"],
  ["GEMINI_MODEL", "gemini-offline-follow-up-key", "invalid-model"],
])("rejects invalid %s configuration before constructing a client", async (name, value, code) => {
  vi.stubEnv(name, value);
  const onDiagnostics = vi.fn();
  await expect(generateItineraryFollowUp(input, { onDiagnostics })).rejects.toMatchObject({ code });
  expect(sdk.construct).not.toHaveBeenCalled();
  expect(JSON.stringify(onDiagnostics.mock.calls)).not.toContain("offline-follow-up-key");
});

it.each([
  { ...input, message: " " },
  { ...input, selectedPlaces: [] },
  { ...input, kind: "reselection", message: "invented chat instruction" },
])("rejects invalid or unsupported inputs without calling Gemini (%#)", async (invalid) => {
  await expect(generateItineraryFollowUp(invalid as unknown as typeof input)).rejects.toMatchObject(
    { code: "invalid-input" },
  );
  expect(sdk.construct).not.toHaveBeenCalled();
});

it("reports oversized context without silently dropping history or constructing a client", async () => {
  const onDiagnostics = vi.fn();
  await expect(
    generateItineraryFollowUp({ ...input, message: "あ".repeat(30_000) }, { onDiagnostics }),
  ).rejects.toMatchObject({ code: "context-limit" });
  expect(sdk.construct).not.toHaveBeenCalled();
  expect(onDiagnostics.mock.calls[0][0].inputSize.utf8Bytes).toBeGreaterThan(
    FOLLOW_UP_SETTINGS.maxInputBytes,
  );
});

it.each([
  [{ candidates: [], text: "" }, "empty-response"],
  [{ candidates: [{ finishReason: "STOP" }], text: "" }, "empty-response"],
  [{ candidates: [{ finishReason: "STOP" }], text: "not JSON" }, "invalid-json"],
  [
    { candidates: [{ finishReason: "STOP" }], text: '{"reply":"Updated","itinerary":{"days":[]}}' },
    "invalid-response",
  ],
  [
    { candidates: [{ finishReason: "STOP" }], text: '{"reply":"Missing itinerary"}' },
    "invalid-response",
  ],
  [
    { candidates: [{ finishReason: "STOP" }], text: '{"reply":"","itinerary":null}' },
    "invalid-response",
  ],
  [{ candidates: [{ finishReason: "MAX_TOKENS" }], text: "partial" }, "truncated-response"],
  [{ candidates: [{ finishReason: "CONTINUATION" }], text: "partial" }, "truncated-response"],
  [{ candidates: [{ finishReason: "SAFETY" }] }, "blocked-response"],
  [{ promptFeedback: { blockReason: "SAFETY" } }, "blocked-response"],
  [{ candidates: [{}], text: "{}" }, "incomplete-response"],
  [{ candidates: [{ finishReason: "OTHER" }], text: "{}" }, "incomplete-response"],
  [
    { candidates: [{ finishReason: "STOP" }, { finishReason: "STOP" }], text: "{}" },
    "invalid-response",
  ],
])("classifies invalid provider responses and retains their usage (%#)", async (response, code) => {
  sdk.generate.mockResolvedValue({ ...response, usageMetadata: { totalTokenCount: 77 } });
  const onDiagnostics = vi.fn();
  await expect(generateItineraryFollowUp(input, { onDiagnostics })).rejects.toMatchObject({ code });
  expect(sdk.generate).toHaveBeenCalledOnce();
  expect(onDiagnostics.mock.calls[0][0]).toMatchObject({
    outcome: code,
    usage: { totalTokenCount: 77 },
  });
});

it.each([
  [400, "API_KEY_INVALID", "authentication"],
  [403, "PERMISSION_DENIED", "authentication"],
  [404, "NOT_FOUND", "model-unavailable"],
  [429, "RATE_LIMIT_EXCEEDED", "rate-limit"],
  [503, "UNAVAILABLE", "provider"],
  [504, "DEADLINE_EXCEEDED", "timeout"],
])("sanitizes HTTP %s failures without automatic retries", async (status, reason, code) => {
  sdk.generate.mockRejectedValue(
    new ApiError({
      status: Number(status),
      message: JSON.stringify({
        error: { message: `private-value ${reason}`, details: [{ reason }] },
      }),
    }),
  );
  const onDiagnostics = vi.fn();
  const error = await generateItineraryFollowUp(input, { onDiagnostics }).catch((value) => value);
  expect(error).toMatchObject({ code });
  expect(error).not.toHaveProperty("cause");
  expect(String(error)).not.toContain("private-value");
  expect(JSON.stringify(onDiagnostics.mock.calls)).not.toContain("private-value");
  expect(sdk.generate).toHaveBeenCalledOnce();
});

it("aborts on its deadline without retrying", async () => {
  vi.useFakeTimers();
  sdk.generate.mockImplementation(() => new Promise(() => {}));
  const pending = expect(generateItineraryFollowUp(input)).rejects.toMatchObject({
    code: "timeout",
  });
  await vi.advanceTimersByTimeAsync(FOLLOW_UP_SETTINGS.timeoutMs);
  await pending;
  expect(sdk.generate.mock.calls[0][0].config.abortSignal.aborted).toBe(true);
  expect(sdk.generate).toHaveBeenCalledOnce();
});

it.each([
  undefined,
  { totalTokenCount: 0 },
  { totalTokenCount: -1 },
  { totalTokenCount: NaN },
  { totalTokenCount: 3, privateValue: 7 },
])(
  "keeps unavailable usage distinct from zero and projects safe fields (%#)",
  async (usageMetadata) => {
    sdk.generate.mockResolvedValue({
      candidates: [{ finishReason: "STOP" }],
      text: JSON.stringify(discussion),
      usageMetadata,
    });
    const onDiagnostics = vi.fn();
    await generateItineraryFollowUp(input, { onDiagnostics });
    expect(onDiagnostics.mock.calls[0][0].usage).toEqual(
      usageMetadata &&
        Number.isSafeInteger(usageMetadata.totalTokenCount) &&
        usageMetadata.totalTokenCount >= 0
        ? { totalTokenCount: usageMetadata.totalTokenCount }
        : null,
    );
  },
);

it("accepts omissions, explicit absent context and throwing diagnostic observers", async () => {
  const revised = structuredClone(output);
  revised.days[0].activities.morning = [];
  sdk.generate.mockResolvedValue({
    candidates: [{ finishReason: "STOP" }],
    text: JSON.stringify({ reply: "A feasible alternative.", itinerary: revised }),
  });
  expect(
    (
      await generateItineraryFollowUp(input, {
        onDiagnostics: () => {
          throw new Error("observer");
        },
      })
    ).itinerary,
  ).toEqual(revised);
  sdk.generate.mockResolvedValue({
    candidates: [{ finishReason: "STOP" }],
    text: JSON.stringify({ reply: "Please supply your current plan.", itinerary: null }),
  });
  expect(
    await generateItineraryFollowUp({
      ...input,
      recommendationForm: null,
      selectedPlaces: null,
      itinerary: null,
    }),
  ).toEqual({ reply: "Please supply your current plan.", itinerary: null });
});

it("prepares all context without duplicating the message and measures UTF-8 request bytes", () => {
  const withHistory = {
    ...input,
    message: "京都",
    conversation: [
      { role: "user" as const, text: "Earlier question" },
      { role: "assistant" as const, text: "Earlier answer" },
    ],
  };
  const prepared = prepareFollowUpRequest(withHistory);
  expect(JSON.parse(prepared.input)).toEqual(withHistory);
  expect(measureFollowUpRequest(prepared).utf8Bytes).toBeGreaterThan(
    measureFollowUpRequest(prepared).characters,
  );
  expect(prepared.instructions).toContain("BOTH styleNotes and additionalInstructions");
});
