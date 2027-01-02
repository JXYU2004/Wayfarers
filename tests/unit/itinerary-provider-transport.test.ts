import { afterEach, beforeEach, expect, it, vi } from "vitest";
import baseline from "../../docs/stage-3/experiments/initial-baseline.json" with { type: "json" };
import { prepareItineraryFixture } from "../../scripts/itinerary-fixture";
import { generateInitialItinerary } from "@/modules/itinerary/server";
import { getInitialItineraryPrompt } from "@/modules/itinerary/prompt";
import {
  prepareInitialItineraryRequest,
  initialItineraryResponseJsonSchema,
} from "@/modules/itinerary/request";

// The installed SDK is real; every HTTP request is intercepted before any network IO.
const fakeKey = "offline-itinerary-transport-key";
const model = "gemini-offline-test";
const { input, output } = prepareItineraryFixture(baseline);
let transport: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubEnv("GEMINI_API_KEY", fakeKey);
  vi.stubEnv("GEMINI_MODEL", model);
  transport = vi.fn().mockImplementation(async () =>
    Response.json({
      candidates: [
        {
          content: { role: "model", parts: [{ text: JSON.stringify(output) }] },
          finishReason: "STOP",
        },
      ],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 200, totalTokenCount: 300 },
    }),
  );
  vi.stubGlobal("fetch", transport);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("sends exactly one supported v1beta itinerary request through the installed SDK", async () => {
  const onDiagnostics = vi.fn();
  expect(await generateInitialItinerary(input, { onDiagnostics })).toEqual(output);
  expect(transport).toHaveBeenCalledTimes(1);
  const [url, options] = transport.mock.calls[0];
  expect(String(url)).toBe(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
  );
  const body = JSON.parse(options.body);
  const request = prepareInitialItineraryRequest(input);
  expect(body.generationConfig).toMatchObject({
    responseMimeType: "application/json",
    responseJsonSchema: initialItineraryResponseJsonSchema,
    maxOutputTokens: 8192,
  });
  expect(body.generationConfig).not.toHaveProperty("candidateCount");
  expect(body.systemInstruction.parts[0].text).toBe(request.instructions);
  expect(body.contents[0].parts[0].text).toBe(request.input);
  expect(new Headers(options.headers).get("x-goog-api-key")).toBe(fakeKey);
  expect(onDiagnostics.mock.calls[0][0]).toMatchObject({
    model,
    outcome: "success",
    usage: { totalTokenCount: 300 },
  });
  expect(JSON.stringify(onDiagnostics.mock.calls)).not.toContain(fakeKey);
});

it.each(["v2", "v3", "v4", "v5"] as const)(
  "sends %s through the actual SDK transport with one attempt and the correct version",
  async (prompt) => {
    const onDiagnostics = vi.fn();
    expect(await generateInitialItinerary(input, { prompt, onDiagnostics })).toEqual(output);
    expect(transport).toHaveBeenCalledTimes(1);
    const body = JSON.parse(transport.mock.calls[0][1].body);
    expect(body.systemInstruction.parts[0].text).toBe(
      getInitialItineraryPrompt(prompt).instructions,
    );
    expect(body.generationConfig).toMatchObject({
      maxOutputTokens: 8192,
      responseJsonSchema: initialItineraryResponseJsonSchema,
    });
    expect(body.generationConfig).not.toHaveProperty("candidateCount");
    expect(onDiagnostics.mock.calls[0][0]).toMatchObject({
      promptVersion: getInitialItineraryPrompt(prompt).version,
      outcome: "success",
    });
  },
);

it.each([
  [400, "API_KEY_INVALID", "authentication"],
  [429, "RATE_LIMIT_EXCEEDED", "rate-limit"],
  [503, "UNAVAILABLE", "provider"],
])("classifies HTTP %s safely and makes no automatic retry", async (status, reason, outcome) => {
  transport.mockImplementation(async () =>
    Response.json(
      {
        error: {
          code: status,
          message: `${reason} ${fakeKey}`,
          details: [{ reason, metadata: { key: fakeKey } }],
        },
      },
      { status: status as number },
    ),
  );
  const onDiagnostics = vi.fn();
  const error = await generateInitialItinerary(input, { onDiagnostics }).catch((error) => error);
  expect(error).toMatchObject({ code: outcome });
  expect(error).not.toHaveProperty("cause");
  expect(String(error)).not.toContain(fakeKey);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(onDiagnostics.mock.calls[0][0]).toMatchObject({
    outcome,
    httpStatus: status,
    usage: null,
  });
  expect(JSON.stringify(onDiagnostics.mock.calls)).not.toContain(fakeKey);
});
