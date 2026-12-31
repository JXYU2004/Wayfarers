import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import responseExample from "../../docs/stage-2/recommendation-example.json";
import { GET as probe } from "@/app/api/recommendations/latest/route";
import { GET as content } from "@/app/api/recommendations/latest/content/route";
import { loadRecommendationForm } from "@/modules/recommendations/read";
import { validProfile } from "../fixtures";

const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  cookies: vi.fn(),
  claims: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.client }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));

const ownerId = "11111111-1111-4111-8111-111111111111";
const summary = {
  id: "33333333-3333-4333-8333-333333333333",
  createdAt: "2026-12-09T01:00:00+00:00",
  tripName: "Japan holiday",
};
const request = (headers = {}) =>
  new NextRequest("http://localhost:3000/api/recommendations/latest?user_id=untrusted", {
    headers,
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
  mocks.rpc.mockResolvedValue({ data: { ownerId, recommendation: summary }, error: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("chosen recommendation profile", () => {
  const saved = () => ({
    id: summary.id,
    recommendationForm: { version: 1, answers: validProfile() },
  });

  it("retrieves the exact saved form through an owner-checked read", async () => {
    const recommendation = saved();
    mocks.rpc.mockResolvedValue({ data: { ownerId, recommendation }, error: null });
    expect(await loadRecommendationForm(summary.id)).toEqual({ kind: "loaded", recommendation });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("read_my_recommendation_form", {
      p_id: summary.id,
    });
  });

  it("distinguishes missing or inaccessible content from a failed read", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await loadRecommendationForm(summary.id)).toEqual({
      kind: "loaded",
      recommendation: null,
    });
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "private" } });
    expect(await loadRecommendationForm(summary.id)).toEqual({ kind: "storage-failed" });
  });

  it("rejects foreign owners, wrong IDs, unsupported versions and incomplete forms", async () => {
    for (const data of [
      { ownerId: "22222222-2222-4222-8222-222222222222", recommendation: saved() },
      { ownerId, recommendation: { ...saved(), id: ownerId } },
      {
        ownerId,
        recommendation: {
          id: summary.id,
          recommendationForm: { version: 2, answers: validProfile() },
        },
      },
      {
        ownerId,
        recommendation: {
          id: summary.id,
          recommendationForm: {
            version: 1,
            answers: { ...validProfile(), additionalInstructions: undefined },
          },
        },
      },
    ]) {
      mocks.rpc.mockResolvedValueOnce({ data, error: null });
      expect(await loadRecommendationForm(summary.id)).toEqual({ kind: "storage-failed" });
    }
  });

  it("does not query without authentication or with an invalid recommendation ID", async () => {
    expect(await loadRecommendationForm("not-a-uuid")).toEqual({ kind: "storage-failed" });
    mocks.claims.mockResolvedValueOnce({ data: null, error: null });
    expect(await loadRecommendationForm(summary.id)).toEqual({ kind: "unauthenticated" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe.each([
  { name: "probe", handler: probe, loadContent: false },
  { name: "content", handler: content, loadContent: true },
])("$name read", ({ handler, loadContent }) => {
  it("returns validated owner data using only the requested read mode", async () => {
    const recommendation = loadContent ? { ...summary, response: responseExample } : summary;
    mocks.rpc.mockResolvedValue({ data: { ownerId, recommendation }, error: null });
    const response = await handler(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ recommendation });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("read_my_latest_recommendation", {
      p_load_content: loadContent,
    });
  });

  it("distinguishes an authenticated empty result from a failed database read", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    expect(await (await handler(request())).json()).toEqual({ recommendation: null });
    mocks.rpc.mockRejectedValue(new Error("private database details"));
    const response = await handler(request());
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const failure = await response.json();
    expect(failure).toMatchObject({ code: "RECOMMENDATIONS_UNAVAILABLE" });
    expect(JSON.stringify(failure)).not.toContain("private");
  });

  it.each([
    { data: null, error: null, status: 401 },
    { data: null, error: { code: "refresh_token_not_found" }, status: 401 },
    { data: null, error: { name: "AuthRetryableFetchError" }, status: 503 },
  ])(
    "does not query without verified authentication ($status)",
    async ({ data, error, status }) => {
      mocks.claims.mockResolvedValue({ data, error });
      expect((await handler(request())).status).toBe(status);
      expect(mocks.rpc).not.toHaveBeenCalled();
    },
  );

  it.each([
    { ownerId: "22222222-2222-4222-8222-222222222222", recommendation: summary },
    { ownerId, recommendation: { ...summary, createdAt: "invalid" } },
    { ownerId, recommendation: { ...summary, response: { categories: {} } } },
  ])("rejects mismatched ownership or invalid stored data", async (data) => {
    mocks.rpc.mockResolvedValue({ data, error: null });
    expect((await handler(request())).status).toBe(502);
  });

  it("rejects cross-origin reads before authentication", async () => {
    const response = await handler(request({ origin: "https://other.example" }));
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.client).not.toHaveBeenCalled();
  });

  it("returns configuration/authentication failures without touching storage", async () => {
    mocks.claims.mockRejectedValue(new Error("private auth details"));
    expect((await handler(request())).status).toBe(503);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    expect(await (await handler(request())).json()).toMatchObject({
      code: "DATABASE_NOT_CONFIGURED",
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
