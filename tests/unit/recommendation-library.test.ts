import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import example from "../../docs/stage-2/recommendation-example.json";
import { GET as history } from "@/app/api/recommendations/history/route";
import {
  GET as bookmarks,
  POST as save,
  DELETE as remove,
} from "@/app/api/recommendations/bookmarks/route";

const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  cookies: vi.fn(),
  claims: vi.fn(),
  rpc: vi.fn(),
  rows: vi.fn(),
  from: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.client }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const generation = "33333333-3333-4333-8333-333333333333";
const bookmarkId = "44444444-4444-4444-8444-444444444444";
const source = { generationId: generation, category: "food_and_drinks", index: 0 };
const place = example.categories.food_and_drinks[0];
const input = { country: "Japan", place, source };
const saved = {
  id: bookmarkId,
  user_id: owner,
  country: "Japan",
  place,
  source_generation_id: generation,
  source_category: source.category,
  source_index: 0,
};
const summary = {
  id: generation,
  user_id: owner,
  trip_name: "Saved trip",
  created_at: "2026-12-15T08:00:00Z",
  destinations: ["Japan", "Italy"],
};
const query = {
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(),
  limit: vi.fn().mockReturnThis(),
  gt: vi.fn().mockReturnThis(),
  then: (resolve: (value: unknown) => unknown) => Promise.resolve(mocks.rows()).then(resolve),
};
function request(path: string, method = "GET", body?: unknown, origin?: string) {
  return new NextRequest("http://localhost:3000/api/recommendations/" + path, {
    method,
    headers: {
      ...(origin ? { origin } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  mocks.cookies.mockResolvedValue({ getAll: () => [], set: vi.fn() });
  mocks.claims.mockResolvedValue({ data: { claims: { sub: owner } }, error: null });
  mocks.client.mockReturnValue({
    auth: { getClaims: mocks.claims },
    rpc: mocks.rpc,
    from: mocks.from,
  });
  mocks.from.mockReturnValue(query);
  mocks.rows.mockResolvedValue({ data: [], error: null });
  mocks.rpc.mockResolvedValue({ data: saved, error: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("authenticated retained history", () => {
  it("lists only owner metadata with deterministic creation/UUID ordering and no LRU RPC", async () => {
    mocks.rows.mockResolvedValue({ data: [summary], error: null });
    const response = await history(request("history?ownerId=" + other));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      ownerId: owner,
      history: [
        {
          id: generation,
          tripName: summary.trip_name,
          createdAt: summary.created_at,
          destinations: summary.destinations,
        },
      ],
    });
    expect(mocks.from).toHaveBeenCalledWith("recommendation");
    expect(query.eq).toHaveBeenCalledWith("user_id", owner);
    expect(query.order.mock.calls).toEqual([
      ["created_at", { ascending: false }],
      ["id", { ascending: true }],
    ]);
    expect(query.limit).toHaveBeenCalledWith(3);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("distinguishes empty history from storage failure", async () => {
    expect(await (await history(request("history"))).json()).toEqual({
      ownerId: owner,
      history: [],
    });
    mocks.rows.mockResolvedValue({ data: null, error: { message: "private sentinel" } });
    const response = await history(request("history"));
    expect(response.status).toBe(502);
    expect(JSON.stringify(await response.json())).not.toContain("private sentinel");
  });
  it("loads a selected real UUID through the existing touching RPC and reconstructs all categories", async () => {
    mocks.rpc.mockResolvedValue({ data: { ...summary, ...example.categories }, error: null });
    const response = await history(request("history?id=" + generation));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ownerId: owner,
      recommendation: {
        id: generation,
        tripName: summary.trip_name,
        createdAt: summary.created_at,
        destinations: summary.destinations,
        response: example,
      },
    });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("load_my_recommendation", {
      p_id: generation,
    });
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("returns the same missing outcome for evicted or inaccessible selected IDs", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    expect(await (await history(request("history?id=" + generation))).json()).toEqual({
      ownerId: owner,
      recommendation: null,
    });
  });
  it.each(["invalid", "", "123"])("rejects malformed selected ID %j before storage", async (id) => {
    expect((await history(request("history?id=" + id))).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each([
    { ...summary, user_id: other },
    { ...summary, destinations: ["Invented"] },
    { ...summary, created_at: "invalid" },
  ])("rejects invalid/foreign metadata", async (row) => {
    mocks.rows.mockResolvedValue({ data: [row], error: null });
    expect((await history(request("history"))).status).toBe(502);
  });
  it.each([
    { ...summary, ...example.categories, user_id: other },
    { ...summary, ...example.categories, id: other },
    { ...summary, ...example.categories, hidden_gems_and_local_experiences: null },
  ])("rejects foreign, mismatched or incomplete selected content", async (row) => {
    mocks.rpc.mockResolvedValue({ data: row, error: null });
    expect((await history(request("history?id=" + generation))).status).toBe(502);
  });
});

describe("persistent saved places", () => {
  it("loads legacy copies without guessing their category or provenance", async () => {
    mocks.rows.mockResolvedValue({
      data: [{ ...saved, source_generation_id: null, source_category: null, source_index: null }],
      error: null,
    });
    expect(await (await bookmarks(request("bookmarks"))).json()).toEqual({
      ownerId: owner,
      bookmarks: [
        {
          id: bookmarkId,
          country: "Japan",
          place,
          source: null,
        },
      ],
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("paginates with a UUID cursor instead of silently truncating saved records", async () => {
    const rows = Array.from({ length: 500 }, (_, index) => ({
      ...saved,
      id: "a1000000-0000-4000-8000-" + String(index + 1).padStart(12, "0"),
      source_generation_id: null,
      source_category: null,
      source_index: null,
    }));
    mocks.rows
      .mockResolvedValueOnce({ data: rows, error: null })
      .mockResolvedValueOnce({ data: [], error: null });
    expect((await (await bookmarks(request("bookmarks"))).json()).bookmarks).toHaveLength(500);
    expect(query.gt).toHaveBeenCalledExactlyOnceWith("id", rows[499].id);
  });
  it.each([
    { ...saved, user_id: other },
    { ...saved, source_index: null },
    { ...saved, place: { place_name: "Incomplete" } },
  ])("rejects foreign or malformed saved records", async (row) => {
    mocks.rows.mockResolvedValue({ data: [row], error: null });
    expect((await bookmarks(request("bookmarks"))).status).toBe(502);
  });
  it("saves the country-confirmed occurrence using the existing writer overload and retains its UUID", async () => {
    const response = await save(request("bookmarks", "POST", input));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ownerId: owner,
      bookmark: { id: bookmarkId, country: "Japan", place, source },
    });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("save_my_place", {
      p_country: "Japan",
      p_place: place,
      p_generation_id: generation,
      p_category: source.category,
      p_index: 0,
    });
  });
  it.each([
    { ...input, ownerId: other },
    { ...input, country: "Invented" },
    { ...input, source: { ...source, index: -1 } },
    { ...input, source: { ...source, category: "unknown" } },
    { ...input, place: { ...place, category: "food" } },
  ])("rejects unapproved, forged or malformed save input", async (body) => {
    expect((await save(request("bookmarks", "POST", body))).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("returns safe eviction recovery without attempting generation", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: "WF002", message: "private sentinel" },
    });
    const response = await save(request("bookmarks", "POST", input));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "RECOMMENDATION_EVICTED" });
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(["save_my_place"]);
  });
  it.each([true, false])("deletion is owner-scoped and idempotent (%j)", async (removed) => {
    mocks.rpc.mockResolvedValue({ data: removed, error: null });
    const response = await remove(request("bookmarks", "DELETE", { id: bookmarkId }));
    expect(await response.json()).toEqual({ ownerId: owner, id: bookmarkId, removed });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("delete_my_saved_place", {
      p_id: bookmarkId,
    });
  });
  it("rejects a save response for a different owner or occurrence", async () => {
    mocks.rpc.mockResolvedValue({ data: { ...saved, user_id: other }, error: null });
    expect((await save(request("bookmarks", "POST", input))).status).toBe(502);
    mocks.rpc.mockResolvedValue({ data: { ...saved, source_index: 9 }, error: null });
    expect((await save(request("bookmarks", "POST", input))).status).toBe(502);
  });
});

describe.each([
  { name: "history", handler: () => history(request("history")) },
  { name: "bookmarks", handler: () => bookmarks(request("bookmarks")) },
  { name: "save", handler: () => save(request("bookmarks", "POST", input)) },
  { name: "delete", handler: () => remove(request("bookmarks", "DELETE", { id: bookmarkId })) },
])("$name session boundary", ({ handler }) => {
  it.each([
    { data: null, error: null, status: 401 },
    { data: null, error: { code: "refresh_token_not_found" }, status: 401 },
    { data: null, error: { name: "AuthRetryableFetchError" }, status: 503 },
  ])("requires a verified session ($status)", async ({ data, error, status }) => {
    mocks.claims.mockResolvedValue({ data, error });
    const response = await handler();
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
it("rejects cross-origin collection operations before any session or storage access", async () => {
  for (const [handler, path, method, body] of [
    [history, "history", "GET", undefined],
    [bookmarks, "bookmarks", "GET", undefined],
    [save, "bookmarks", "POST", input],
    [remove, "bookmarks", "DELETE", { id: bookmarkId }],
  ] as const)
    expect((await handler(request(path, method, body, "https://foreign.example"))).status).toBe(
      403,
    );
  expect(mocks.claims).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});
