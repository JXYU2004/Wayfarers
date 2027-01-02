import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { prepareFollowUpFixture } from "../../scripts/itinerary-follow-up-fixture";
import { generateItineraryFollowUp } from "@/modules/itinerary/follow-up-server";
import { prepareReselectionFixture } from "../../scripts/itinerary-reselection-fixture";
import {
  followUpResponseJsonSchema,
  prepareFollowUpRequest,
} from "@/modules/itinerary/follow-up-request";

// Real installed SDK, with all HTTP intercepted. No Gemini calls.
const fixture = prepareFollowUpFixture("date-change");
const fakeKey = "offline-follow-up-transport-key";
let transport: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubEnv("GEMINI_API_KEY", fakeKey);
  vi.stubEnv("GEMINI_MODEL", "gemini-offline-test");
  transport = vi.fn(async () =>
    Response.json({
      candidates: [
        {
          content: { role: "model", parts: [{ text: JSON.stringify(fixture.output) }] },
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

it("sends the existing chat envelope schema and complete context through one v1beta request", async () => {
  const onDiagnostics = vi.fn();
  expect(await generateItineraryFollowUp(fixture.input, { onDiagnostics })).toEqual(fixture.output);
  expect(transport).toHaveBeenCalledOnce();
  const [url, options] = transport.mock.calls[0];
  expect(String(url)).toBe(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-offline-test:generateContent",
  );
  const body = JSON.parse(options.body);
  const prepared = prepareFollowUpRequest(fixture.input);
  expect(body.generationConfig).toMatchObject({
    responseMimeType: "application/json",
    responseJsonSchema: followUpResponseJsonSchema,
    maxOutputTokens: 8192,
  });
  expect(body.generationConfig).not.toHaveProperty("candidateCount");
  expect(body.contents[0].parts[0].text).toBe(prepared.input);
  expect(body.systemInstruction.parts[0].text).toBe(prepared.instructions);
  expect(onDiagnostics.mock.calls[0][0]).toMatchObject({
    outcome: "success",
    usage: { totalTokenCount: 300 },
  });
  expect(JSON.stringify(onDiagnostics.mock.calls)).not.toContain(fakeKey);
});

it.each([
  [400, "API_KEY_INVALID", "authentication"],
  [429, "RATE_LIMIT_EXCEEDED", "rate-limit"],
  [503, "UNAVAILABLE", "provider"],
])("makes only one HTTP attempt on %s and withholds raw errors", async (status, reason, code) => {
  transport.mockImplementation(async () =>
    Response.json(
      { error: { code: status, message: `${reason} ${fakeKey}`, details: [{ reason }] } },
      { status: Number(status) },
    ),
  );
  const onDiagnostics = vi.fn();
  const error = await generateItineraryFollowUp(fixture.input, { onDiagnostics }).catch(
    (value) => value,
  );
  expect(error).toMatchObject({ code });
  expect(error).not.toHaveProperty("cause");
  expect(String(error)).not.toContain(fakeKey);
  expect(transport).toHaveBeenCalledOnce();
  expect(onDiagnostics.mock.calls[0][0]).toMatchObject({
    outcome: code,
    httpStatus: status,
    usage: null,
  });
});

it("sends reselection as a structured event through exactly one intercepted SDK request", async () => {
  const f = prepareReselectionFixture("reselection-disjoint"),
    onDiagnostics = vi.fn();
  transport.mockResolvedValue(
    Response.json({
      candidates: [
        {
          content: { role: "model", parts: [{ text: JSON.stringify(f.output) }] },
          finishReason: "STOP",
        },
      ],
      usageMetadata: { totalTokenCount: 55 },
    }),
  );
  expect(await generateItineraryFollowUp(f.input, { onDiagnostics })).toEqual(f.output);
  expect(transport).toHaveBeenCalledOnce();
  const body = JSON.parse(transport.mock.calls[0][1].body);
  expect(JSON.parse(body.contents[0].parts[0].text)).toEqual(f.input);
  expect(body.systemInstruction.parts[0].text).toBe(prepareFollowUpRequest(f.input).instructions);
  expect(body.generationConfig).toMatchObject({
    maxOutputTokens: 8192,
    responseJsonSchema: followUpResponseJsonSchema,
  });
  expect(body.generationConfig).not.toHaveProperty("candidateCount");
  expect(onDiagnostics.mock.calls[0][0]).toMatchObject({
    promptVersion: "itinerary-reselection-v1",
    outcome: "success",
    usage: { totalTokenCount: 55 },
  });
});
