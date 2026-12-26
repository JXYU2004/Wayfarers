import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import responseExample from "../../docs/stage-2/recommendation-example.json";
import { GET, POST } from "@/app/api/recommendations/resolve/route";
import { findCurrentRecommendationRequest } from "@/modules/recommendations/resolve";

const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  cookies: vi.fn(),
  claims: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.client }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
const ownerId = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const workId = "33333333-3333-4333-8333-333333333333";
const recommendation = {
  id: "44444444-4444-4444-8444-444444444444",
  createdAt: "2026-12-09T01:00:00+00:00",
  tripName: "Japan",
  response: responseExample,
};
const request = (headers = {}) =>
  new NextRequest("http://localhost:3000/api/recommendations/resolve", {
    method: "POST",
    headers,
    body: JSON.stringify({
      userId: workId,
      status: "completed",
      resultId: workId,
      requestId: workId,
    }),
  });

it("returns verified owner/current-request metadata for post-response checks without loading content", async () => {
  const resolution = {
    kind: "ready",
    requestId,
    recommendation: {
      id: recommendation.id,
      createdAt: recommendation.createdAt,
      tripName: recommendation.tripName,
    },
  };
  mocks.rpc.mockResolvedValue({ data: { ownerId, resolution }, error: null });
  const response = await GET(request());
  expect(await response.json()).toEqual({ ownerId, resolution });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("resolve_my_recommendation", {
    p_prompt_version: 1,
    p_response_version: 1,
    p_load_content: false,
  });
});

it("rejects a foreign-owner metadata proof and cross-origin verification", async () => {
  mocks.rpc.mockResolvedValue({
    data: { ownerId: workId, resolution: { kind: "generation-required", requestId } },
    error: null,
  });
  expect((await GET(request())).status).toBe(502);
  mocks.rpc.mockClear();
  expect((await GET(request({ origin: "https://untrusted.invalid" }))).status).toBe(403);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  mocks.cookies.mockResolvedValue({ getAll: () => [], set: vi.fn() });
  mocks.claims.mockResolvedValue({
    data: { claims: { sub: ownerId, is_anonymous: true } },
    error: null,
  });
  mocks.client.mockReturnValue({ auth: { getClaims: mocks.claims }, rpc: mocks.rpc });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it.each([
  { kind: "missing-profile" },
  { kind: "generation-required", requestId },
  { kind: "in-progress", requestId, workId },
  { kind: "cancelled", requestId, workId },
  { kind: "ready", requestId, recommendation },
])(
  "returns validated $kind state and never accepts browser lifecycle/owner claims",
  async (resolution) => {
    mocks.rpc.mockResolvedValue({ data: { ownerId, resolution }, error: null });
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(resolution);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("resolve_my_recommendation", {
      p_prompt_version: 1,
      p_response_version: 1,
      p_load_content: true,
    });
  },
);

it("offers a server-only status lookup without a display touch", async () => {
  const { id, createdAt, tripName } = recommendation;
  const resolution = { kind: "ready", requestId, recommendation: { id, createdAt, tripName } };
  mocks.rpc.mockResolvedValue({ data: { ownerId, resolution }, error: null });
  expect(await findCurrentRecommendationRequest()).toEqual({ kind: "resolved", resolution });
  expect(mocks.rpc).toHaveBeenCalledWith("resolve_my_recommendation", {
    p_prompt_version: 1,
    p_response_version: 1,
    p_load_content: false,
  });
});

it.each([
  null,
  { ownerId: workId, resolution: { kind: "generation-required", requestId } },
  { ownerId, resolution: { kind: "in-progress", requestId } },
  {
    ownerId,
    resolution: { kind: "ready", requestId, recommendation: { ...recommendation, response: {} } },
  },
])("rejects missing, foreign-owner or invalid stored resolution: %j", async (data) => {
  mocks.rpc.mockResolvedValue({ data, error: null });
  expect((await POST(request())).status).toBe(502);
});

it("keeps storage failure distinct from a missing profile and hides private details", async () => {
  mocks.rpc.mockRejectedValue(new Error("private storage details"));
  const response = await POST(request());
  expect(response.status).toBe(502);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    code: "RECOMMENDATIONS_UNAVAILABLE",
    message: "We couldn’t load your recommendations right now. Please try again.",
  });
});

it.each([
  { data: null, error: null, status: 401 },
  { data: null, error: { code: "refresh_token_not_found" }, status: 401 },
  { data: null, error: { name: "AuthRetryableFetchError" }, status: 503 },
])(
  "does not resolve requests without verified ownership ($status)",
  async ({ data, error, status }) => {
    mocks.claims.mockResolvedValue({ data, error });
    expect((await POST(request())).status).toBe(status);
    expect(mocks.rpc).not.toHaveBeenCalled();
  },
);

it("rejects cross-origin requests and unavailable configuration before touching storage", async () => {
  expect((await POST(request({ origin: "https://other.example" }))).status).toBe(403);
  expect(mocks.client).not.toHaveBeenCalled();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
  expect((await POST(request())).status).toBe(503);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
