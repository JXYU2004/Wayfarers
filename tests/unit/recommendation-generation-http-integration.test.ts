import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { FinishReason } from "@google/genai";
import example from "../../docs/stage-2/recommendation-example.json";
import { confirmedProfile, sessionId, userId, validProfile } from "../fixtures";
import { POST } from "@/app/api/recommendations/generate/route";
import { recommendationGenerationHttpResponseSchema } from "@/modules/recommendations/generation-http-contract";

// Exercise the real route, resolver, coordinator, provider and storage wrappers.
// Only Auth/SQL transport, request-checked Form loading and external Gemini are fixtures.
const mocks = vi.hoisted(() => ({
  userClient: vi.fn(),
  adminClient: vi.fn(),
  cookies: vi.fn(),
  claims: vi.fn(),
  userRpc: vi.fn(),
  adminRpc: vi.fn(),
  load: vi.fn(),
  fetch: vi.fn(),
  generate: vi.fn(),
  retry: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.userClient }));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.adminClient }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
vi.mock("@/modules/travel-profile/server", () => ({ loadTravelProfileForPreparation: mocks.load }));
vi.mock("@google/genai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@google/genai")>()),
  GoogleGenAI: class {
    models = { generateContent: mocks.generate };
  },
}));

const requestId = "22222222-2222-4222-8222-222222222222";
const workId = sessionId;
const resetAt = "2026-12-22T00:00:00Z";
const profile = validProfile();
const recommendation = {
  id: "55555555-5555-4555-8555-555555555555",
  createdAt: "2026-12-15T00:00:00Z",
  tripName: profile.tripName,
  response: example,
};
const providerResponse = (text = JSON.stringify(example), used = 1500) => ({
  candidates: [{ finishReason: FinishReason.STOP }],
  text,
  usageMetadata: { totalTokenCount: used },
});
let state: "generation-required" | "in-progress" | "ready" | "cancelled";
let tokens: number;
let snapshots: (typeof recommendation)[];
let admissionUnavailable: boolean;

function request(body?: string) {
  return new NextRequest("http://localhost:3000/api/recommendations/generate", {
    method: "POST",
    headers: { origin: "http://localhost:3000" },
    body,
  });
}
async function body(response: Response) {
  const value: unknown = await response.json();
  expect(recommendationGenerationHttpResponseSchema.safeParse(value).success).toBe(true);
  expect(response.headers.get("cache-control")).toBe("no-store");
  return value;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("SUPABASE_SECRET_KEY", "offline-generation-http-storage");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  vi.stubEnv("GEMINI_API_KEY", "offline-generation-http-provider");
  vi.stubEnv("GEMINI_MODEL", "gemini-offline-test");
  vi.stubGlobal("fetch", mocks.fetch);
  state = "generation-required";
  tokens = 30000;
  snapshots = [
    { ...recommendation, id: "66666666-6666-4666-8666-666666666666", tripName: "Older trip" },
  ];
  admissionUnavailable = false;
  mocks.cookies.mockResolvedValue({ getAll: () => [], set: vi.fn() });
  mocks.claims.mockResolvedValue({
    data: { claims: { sub: userId, is_anonymous: true } },
    error: null,
  });
  mocks.userClient.mockReturnValue({ auth: { getClaims: mocks.claims }, rpc: mocks.userRpc });
  mocks.adminClient.mockReturnValue({ rpc: mocks.adminRpc });
  mocks.load.mockResolvedValue({ kind: "loaded", profile: confirmedProfile(profile) });
  mocks.fetch.mockImplementation(async () => Response.json({ totalTokens: 900 }));
  mocks.generate.mockResolvedValue(providerResponse());
  mocks.retry.mockResolvedValue({ error: null });
  mocks.userRpc.mockImplementation(async (name, params) => {
    expect(name).toBe("resolve_my_recommendation");
    expect(params).toMatchObject({ p_prompt_version: 1, p_response_version: 1 });
    let resolution: unknown = { kind: state, requestId };
    if (state === "in-progress" || state === "cancelled")
      resolution = { kind: state, requestId, workId };
    if (state === "ready") {
      const { response, ...summary } = recommendation;
      resolution = {
        kind: state,
        requestId,
        recommendation: params.p_load_content ? { ...summary, response } : summary,
      };
    }
    return { data: { ownerId: userId, resolution }, error: null };
  });
  mocks.adminRpc.mockImplementation((name, params) => {
    expect(params.p_user_id).toBe(userId);
    if (name === "admit_recommendation_generation") {
      if (admissionUnavailable)
        return Promise.resolve({ data: null, error: { message: "private SQL details" } });
      expect(params.p_request_id).toBe(requestId);
      expect(params.p_reserved_tokens).toBe(4996);
      if (state === "cancelled" && params.p_retry_work_id !== workId)
        return Promise.resolve({ data: { kind: "cancelled", requestId, workId }, error: null });
      if (state !== "generation-required" && state !== "cancelled")
        return Promise.resolve({ data: { kind: "existing-work" }, error: null });
      if (tokens < params.p_reserved_tokens)
        return Promise.resolve({
          data: { kind: "allowance-exhausted", resetAt: null },
          error: null,
        });
      tokens -= params.p_reserved_tokens;
      state = "in-progress";
      return Promise.resolve({
        data: {
          kind: "admitted",
          workId,
          reservedTokens: params.p_reserved_tokens,
          resetAt,
        },
        error: null,
      });
    }
    if (name === "finalize_recommendation_generation") {
      expect(params).toMatchObject({ p_request_id: requestId, p_work_id: workId });
      if (params.p_response === null) {
        state = "generation-required";
        return Promise.resolve({ data: { kind: "failed" }, error: null });
      }
      expect(params.p_response).toEqual(example);
      expect(params.p_recommendation_form).toEqual({ version: 1, answers: profile });
      expect(params.p_snapshot).toEqual({
        tripName: profile.tripName,
        departureDate: profile.departureDate,
        returnDate: profile.returnDate,
        destinations: profile.destinations,
        interests: profile.interests,
      });
      state = "ready";
      snapshots.push(recommendation);
      return Promise.resolve({ data: { kind: "completed", recommendation }, error: null });
    }
    expect(name).toBe("refund_recommendation_tokens");
    expect(params.p_period_end).toBe(resetAt);
    tokens += params.p_refund_tokens;
    return { retry: mocks.retry };
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("generation HTTP integration with the existing backend", () => {
  it("returns durable cancellation without counting, reserving or generating", async () => {
    state = "cancelled";
    const response = await POST(request());
    expect(response.status).toBe(409);
    expect(await body(response)).toEqual({ kind: "cancelled", ownerId: userId, requestId, workId });
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.adminRpc).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(tokens).toBe(30000);
  });

  it("explicit retry passes its cancelled target through the route/coordinator/storage path", async () => {
    state = "cancelled";
    const response = await POST(request(JSON.stringify({ retry: { requestId, workId } })));
    expect(response.status).toBe(200);
    expect(await body(response)).toMatchObject({ kind: "ready", ownerId: userId, requestId });
    expect(mocks.adminRpc).toHaveBeenNthCalledWith(
      1,
      "admit_recommendation_generation",
      expect.objectContaining({
        p_request_id: requestId,
        p_retry_work_id: workId,
        p_user_id: userId,
      }),
    );
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(tokens).toBe(28500);
  });

  it.each(["counting", "quota"])("a refused %s retry preserves cancellation", async (failure) => {
    state = "cancelled";
    if (failure === "counting") mocks.fetch.mockRejectedValue(new TypeError("offline"));
    else tokens = 1000;
    const before = tokens;
    const response = await POST(request(JSON.stringify({ retry: { requestId, workId } })));
    expect(response.status).toBe(failure === "counting" ? 503 : 429);
    expect(await body(response)).toMatchObject({
      kind: failure === "counting" ? "token-count-failed" : "allowance-exhausted",
      ownerId: userId,
      requestId,
    });
    expect(state).toBe("cancelled");
    expect(tokens).toBe(before);
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("generates only from the saved Form, persists its snapshot and awaits one settlement", async () => {
    const response = await POST(
      request(
        JSON.stringify({
          ownerId: "forged",
          profile: { budget: "premium" },
          reservedTokens: 1,
          refundTokens: 30000,
        }),
      ),
    );
    expect(response.status).toBe(200);
    expect(await body(response)).toEqual({
      kind: "ready",
      ownerId: userId,
      requestId,
      recommendation,
    });
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith(requestId);
    expect(JSON.parse(mocks.generate.mock.calls[0][0].contents[0].parts[0].text)).toEqual({
      profile,
    });
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(mocks.adminRpc.mock.calls.map(([name]) => name)).toEqual([
      "admit_recommendation_generation",
      "finalize_recommendation_generation",
      "refund_recommendation_tokens",
    ]);
    expect(mocks.retry).toHaveBeenCalledExactlyOnceWith(false);
    expect(tokens).toBe(28500);
    expect(snapshots).toHaveLength(2);
  });

  it.each(["ready", "in-progress"] as const)(
    "repeated %s requests do not count, generate or reserve",
    async (classification) => {
      state = classification;
      for (let index = 0; index < 2; index++) {
        const response = await POST(request());
        expect(response.status).toBe(classification === "ready" ? 200 : 202);
        expect(await body(response)).toMatchObject({
          kind: classification,
          ownerId: userId,
          requestId,
        });
      }
      expect(mocks.fetch).not.toHaveBeenCalled();
      expect(mocks.generate).not.toHaveBeenCalled();
      expect(mocks.adminRpc).not.toHaveBeenCalled();
      expect(tokens).toBe(30000);
    },
  );

  it("competing HTTP requests reuse the admission winner and execute/refund once", async () => {
    let counted!: () => void;
    let releaseCount!: () => void;
    let releaseGeneration!: () => void;
    const bothCounted = new Promise<void>((resolve) => {
      counted = resolve;
    });
    const countGate = new Promise<void>((resolve) => {
      releaseCount = resolve;
    });
    const generationGate = new Promise<void>((resolve) => {
      releaseGeneration = resolve;
    });
    let arrivals = 0;
    mocks.fetch.mockImplementation(async () => {
      if (++arrivals === 2) counted();
      await countGate;
      return Response.json({ totalTokens: 900 });
    });
    mocks.generate.mockImplementation(async () => {
      await generationGate;
      return providerResponse();
    });
    const first = POST(request());
    const second = POST(request());
    try {
      await bothCounted;
      releaseCount();
      expect((await Promise.race([first, second])).status).toBe(202);
      expect(mocks.generate).toHaveBeenCalledTimes(1);
      releaseGeneration();
      const responses = await Promise.all([first, second]);
      expect(responses.map((response) => response.status).sort()).toEqual([200, 202]);
      for (const response of responses) await body(response);
      expect(
        mocks.adminRpc.mock.calls.filter(([name]) => name === "admit_recommendation_generation"),
      ).toHaveLength(2);
      expect(
        mocks.adminRpc.mock.calls.filter(([name]) => name === "finalize_recommendation_generation"),
      ).toHaveLength(1);
      expect(mocks.retry).toHaveBeenCalledExactlyOnceWith(false);
      expect(tokens).toBe(28500);
      expect(snapshots).toHaveLength(2);
    } finally {
      releaseCount();
      releaseGeneration();
      await Promise.allSettled([first, second]);
    }
  });

  it("preserves the nullable exhausted allowance and does not execute the provider", async () => {
    tokens = 1000;
    const response = await POST(request());
    expect(response.status).toBe(429);
    expect(await body(response)).toEqual({
      kind: "allowance-exhausted",
      ownerId: userId,
      requestId,
      resetAt: null,
    });
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.adminRpc).toHaveBeenCalledTimes(1);
    expect(tokens).toBe(1000);
    expect(snapshots).toHaveLength(1);
  });

  it("settles rejected provider output without changing older completed snapshots or the saved profile", async () => {
    const historical = structuredClone(snapshots);
    mocks.generate.mockResolvedValue(providerResponse("invalid JSON", 1200));
    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(await body(response)).toEqual({
      kind: "generation-failed",
      errorCode: "invalid-json",
      ownerId: userId,
      requestId,
    });
    expect(snapshots).toEqual(historical);
    expect(tokens).toBe(28800);
    expect(mocks.retry).toHaveBeenCalledExactlyOnceWith(false);
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith(requestId);
    expect(profile).toEqual(validProfile());
  });

  it("counting failure prevents admission and exposes no raw exception", async () => {
    mocks.fetch.mockRejectedValue(new TypeError("private provider request details"));
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await body(response)).toEqual({
      kind: "token-count-failed",
      errorCode: "network",
      ownerId: userId,
      requestId,
    });
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.adminRpc).not.toHaveBeenCalled();
    expect(tokens).toBe(30000);
  });

  it("failed admission never calls the provider or reveals SQL details", async () => {
    admissionUnavailable = true;
    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(await body(response)).toMatchObject({ code: "RECOMMENDATIONS_UNAVAILABLE" });
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.adminRpc).toHaveBeenCalledTimes(1);
    expect(tokens).toBe(30000);
  });

  it("a missing private generation configuration prevents provider execution", async () => {
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await body(response)).toMatchObject({ code: "DATABASE_NOT_CONFIGURED" });
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });

  it("a lost identity cannot reach SQL or Gemini", async () => {
    mocks.claims.mockResolvedValue({ data: null, error: { code: "refresh_token_not_found" } });
    const response = await POST(request());
    expect(response.status).toBe(401);
    expect(await body(response)).toMatchObject({ code: "AUTH_REQUIRED" });
    expect(mocks.userRpc).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.adminRpc).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("a foreign-owner RPC envelope cannot authorize generation", async () => {
    mocks.userRpc.mockResolvedValue({
      data: {
        ownerId: "77777777-7777-4777-8777-777777777777",
        resolution: { kind: "generation-required", requestId },
      },
      error: null,
    });
    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(await body(response)).toMatchObject({ code: "RECOMMENDATIONS_UNAVAILABLE" });
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });
});
