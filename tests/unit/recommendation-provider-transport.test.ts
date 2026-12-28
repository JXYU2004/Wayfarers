import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@google/genai";
import example from "../../docs/stage-2/recommendation-example.json";
import { validProfile } from "../fixtures";
import {
  countRecommendationInputTokens,
  generateRecommendations,
} from "@/modules/recommendations/server";
import { prepareRecommendationRequest } from "@/modules/recommendations/request";
import {
  providerFailureDetails,
  reportProviderDiagnostics,
} from "@/modules/recommendations/provider-diagnostics";

// Keep the actual installed SDK: only the HTTP transport is replaced. This
// catches client conversion, default parameters, retries and error wrapping.
const fakeKey = "offline-transport-test-key";
const model = "gemini-3.5-flash-lite";
const profile = validProfile();
let transport: ReturnType<typeof vi.fn>;
let info: ReturnType<typeof vi.spyOn>;
const entries = (): Record<string, unknown>[] =>
  info.mock.calls.map(
    (call: unknown[]) => JSON.parse(call[0] as string) as Record<string, unknown>,
  );
const reply = () =>
  Response.json({
    candidates: [
      {
        content: { role: "model", parts: [{ text: JSON.stringify(example) }] },
        finishReason: "STOP",
      },
    ],
    usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 200, totalTokenCount: 300 },
  });

beforeEach(() => {
  vi.stubEnv("GEMINI_API_KEY", fakeKey);
  vi.stubEnv("GEMINI_MODEL", model);
  transport = vi.fn().mockImplementation(async () => reply());
  vi.stubGlobal("fetch", transport);
  info = vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("real Gemini SDK transport and safe diagnostics", () => {
  it("sends one supported Gemini 3.5 request through the real SDK", async () => {
    expect(await generateRecommendations(profile)).toEqual(example);
    expect(transport).toHaveBeenCalledTimes(1);
    const [url, options] = transport.mock.calls[0];
    expect(String(url)).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    );
    const body = JSON.parse(options.body);
    expect(body.generationConfig).not.toHaveProperty("candidateCount");
    expect(body.generationConfig).toMatchObject({
      responseMimeType: "application/json",
      maxOutputTokens: 4096,
    });
    expect(body.contents[0].parts[0].text).toBe(prepareRecommendationRequest(profile).input);
    expect(new Headers(options.headers).get("x-goog-api-key")).toBe(fakeKey);
    expect(entries()).toEqual([
      expect.objectContaining({
        event: "recommendation-provider",
        operation: "generate-content",
        model,
        outcome: "success",
        httpStatus: 200,
        elapsedMs: expect.any(Number),
      }),
    ]);
    expect(JSON.stringify(entries())).not.toContain(fakeKey);
    expect(JSON.stringify(entries())).not.toContain(profile.tripName);
  });

  it("uses the same supported generation configuration when counting", async () => {
    transport.mockResolvedValueOnce(Response.json({ totalTokens: 900 }));
    expect(await countRecommendationInputTokens(prepareRecommendationRequest(profile))).toBe(900);
    await generateRecommendations(profile);
    const counted = JSON.parse(transport.mock.calls[0][1].body).generateContentRequest;
    const generated = JSON.parse(transport.mock.calls[1][1].body);
    expect(counted.generationConfig).toEqual(generated.generationConfig);
    expect(counted.generationConfig).not.toHaveProperty("candidateCount");
    expect(entries().map((e) => e.operation)).toEqual(["count-tokens", "generate-content"]);
  });

  it.each([
    [400, "INVALID_ARGUMENT", "provider"],
    [403, "PERMISSION_DENIED", "authentication"],
    [429, "RESOURCE_EXHAUSTED", "rate-limit"],
    [503, "UNAVAILABLE", "provider"],
  ])(
    "records only safe HTTP %s details from actual SDK errors",
    async (status, providerStatus, outcome) => {
      transport.mockImplementation(async () =>
        Response.json(
          {
            error: {
              code: status,
              status: providerStatus,
              message: `${fakeKey} private prompt ${profile.tripName} https://example.invalid/?key=${fakeKey}`,
              details: [{ reason: "RATE_LIMIT_EXCEEDED", metadata: { apiKey: fakeKey } }],
            },
          },
          { status },
        ),
      );
      const error = await generateRecommendations(profile).catch((e: Error) => e);
      expect(error).toMatchObject({ code: outcome });
      expect(error).not.toHaveProperty("cause");
      expect(String(error)).not.toContain(fakeKey);
      expect(transport).toHaveBeenCalledTimes(1);
      expect(entries()).toEqual([
        expect.objectContaining({
          operation: "generate-content",
          outcome,
          httpStatus: status,
          providerStatus,
          providerReason: "RATE_LIMIT_EXCEEDED",
          failureSource: "http",
        }),
      ]);
      const log = JSON.stringify(entries());
      for (const privateValue of [fakeKey, profile.tripName, "private prompt", "example.invalid"])
        expect(log).not.toContain(privateValue);
    },
  );

  it("retains safe canonical count-error details without the raw body", async () => {
    transport.mockResolvedValue(
      Response.json(
        {
          error: {
            status: "INVALID_ARGUMENT",
            message: "API key not valid " + fakeKey,
            details: [{ reason: "API_KEY_INVALID", metadata: { key: fakeKey } }],
          },
        },
        { status: 400 },
      ),
    );
    await expect(
      countRecommendationInputTokens(prepareRecommendationRequest(profile)),
    ).rejects.toMatchObject({ code: "authentication" });
    expect(entries()[0]).toMatchObject({
      operation: "count-tokens",
      outcome: "authentication",
      httpStatus: 400,
      providerStatus: "INVALID_ARGUMENT",
      providerReason: "API_KEY_INVALID",
      failureSource: "http",
    });
    expect(JSON.stringify(entries())).not.toContain(fakeKey);
  });

  it("drops unknown provider strings, headers, metadata, stack and causes", () => {
    const failure = new ApiError({
      status: 500,
      message: JSON.stringify({
        error: {
          status: fakeKey,
          message: fakeKey,
          details: [{ reason: fakeKey, metadata: { key: fakeKey } }],
        },
      }),
    });
    const details = providerFailureDetails(failure);
    expect(details.providerStatus).toBeUndefined();
    expect(details.providerReason).toBeUndefined();
    reportProviderDiagnostics(
      Object.assign(
        {
          operation: "generate-content" as const,
          elapsedMs: 5,
          outcome: "provider" as const,
          ...details,
        },
        { headers: { key: fakeKey }, stack: fakeKey, cause: failure, prompt: profile },
      ),
    );
    expect(entries()).toEqual([
      {
        event: "recommendation-provider",
        operation: "generate-content",
        elapsedMs: 5,
        outcome: "provider",
        httpStatus: 500,
      },
    ]);
  });

  it("projects only known transport codes from nested causes", () => {
    expect(
      providerFailureDetails(
        new TypeError(fakeKey, {
          cause: { code: "ECONNRESET", url: fakeKey },
        }),
      ),
    ).toMatchObject({ transportCode: "ECONNRESET" });
    expect(
      providerFailureDetails(
        new TypeError(fakeKey, {
          cause: { code: fakeKey },
        }),
      ).transportCode,
    ).toBeUndefined();
  });

  it.each([fakeKey, `gemini-${fakeKey}`])(
    "logs invalid configuration without the model value",
    async (invalidModel) => {
      vi.stubEnv("GEMINI_MODEL", invalidModel);
      await expect(generateRecommendations(profile)).rejects.toMatchObject({
        code: "invalid-model",
      });
      expect(transport).not.toHaveBeenCalled();
      expect(entries()[0]).toMatchObject({
        outcome: "invalid-model",
        failureSource: "configuration",
      });
      expect(entries()[0]).not.toHaveProperty("model");
      expect(JSON.stringify(entries())).not.toContain(fakeKey);
    },
  );

  it("rejects extra candidates before the SDK text getter can warn", async () => {
    const body = await reply().json();
    body.candidates.push(body.candidates[0]);
    transport.mockResolvedValue(Response.json(body));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(generateRecommendations(profile)).rejects.toMatchObject({
      code: "invalid-response",
    });
    expect(warn).not.toHaveBeenCalled();
    expect(entries()[0]).toMatchObject({
      outcome: "invalid-response",
      httpStatus: 200,
      failureSource: "response",
    });
  });

  it("distinguishes invalid output from an HTTP rejection without logging output text", async () => {
    transport.mockResolvedValue(
      Response.json({
        candidates: [
          {
            content: { role: "model", parts: [{ text: fakeKey }] },
            finishReason: "STOP",
          },
        ],
      }),
    );
    await expect(generateRecommendations(profile)).rejects.toMatchObject({ code: "invalid-json" });
    expect(entries()[0]).toMatchObject({
      outcome: "invalid-json",
      httpStatus: 200,
      failureSource: "response",
    });
    expect(JSON.stringify(entries())).not.toContain(fakeKey);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("records a deadline on the real SDK path without retrying", async () => {
    vi.useFakeTimers();
    transport.mockImplementation(() => new Promise(() => {}));
    const pending = generateRecommendations(profile);
    const rejected = expect(pending).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(60_000);
    await rejected;
    expect(entries()[0]).toMatchObject({ outcome: "timeout", failureSource: "deadline" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("cannot turn a logging outage into a failed generation or refund decision", async () => {
    info.mockImplementation(() => {
      throw Error(fakeKey);
    });
    expect(await generateRecommendations(profile)).toEqual(example);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
