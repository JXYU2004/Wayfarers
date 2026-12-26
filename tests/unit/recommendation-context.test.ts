import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { userId, sessionId, validProfile } from "../fixtures";
import response from "../../docs/stage-2/recommendation-example.json";
import { loadHistoricalContext } from "@/modules/recommendations/context";

const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  cookies: vi.fn(),
  claims: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.client }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));

const profile = validProfile();
const snapshot = {
  snapshot_version: 1,
  destinations: profile.destinations,
  departure_date: profile.departureDate,
  return_date: profile.returnDate,
  nature_score: profile.interests.nature,
  adventure_score: profile.interests.adventure,
  culture_score: profile.interests.culture,
  food_score: profile.interests.food,
  shopping_score: profile.interests.shopping,
  photography_score: profile.interests.photography,
  relaxation_score: profile.interests.relaxation,
  hidden_gems_score: profile.interests.hiddenGems,
};
const id = "11111111-1111-4111-8111-111111111111";
const candidate = { id, user_id: userId, ...snapshot };
const context = { generationId: id, snapshot, response };
const stored = { ownerId: userId, context };

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  mocks.cookies.mockResolvedValue({ getAll: () => [], set: vi.fn() });
  mocks.claims.mockResolvedValue({ data: { claims: { sub: userId } }, error: null });
  mocks.client.mockReturnValue({
    auth: { getClaims: mocks.claims },
    from: mocks.from,
    rpc: mocks.rpc,
  });
  mocks.from.mockReturnValue({ select: mocks.select });
  mocks.select.mockReturnValue({ eq: mocks.eq });
  mocks.eq.mockResolvedValue({ data: [candidate], error: null });
  mocks.rpc.mockResolvedValue({ data: stored, error: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it("compares snapshots and fetches only the best result, including a perfect historical match", async () => {
  mocks.eq.mockResolvedValue({
    data: [
      { ...candidate, id: sessionId, departure_date: "2027-04-04", return_date: "2027-04-11" },
      candidate,
    ],
    error: null,
  });
  expect(await loadHistoricalContext(profile)).toEqual({ kind: "loaded", context });
  expect(mocks.from).toHaveBeenCalledExactlyOnceWith("recommendation");
  expect(mocks.eq).toHaveBeenCalledExactlyOnceWith("user_id", userId);
  expect(mocks.select.mock.calls[0][0].split(",").sort()).toEqual(Object.keys(candidate).sort());
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("read_my_recommendation_context", { p_id: id });
});

it.each([{ candidates: [] }, { candidates: [{ ...candidate, destinations: ["Singapore"] }] }])(
  "returns null context without fetching a payload when no candidate qualifies",
  async ({ candidates }) => {
    mocks.eq.mockResolvedValue({ data: candidates, error: null });
    expect(await loadHistoricalContext(profile)).toEqual({ kind: "loaded", context: null });
    expect(mocks.rpc).not.toHaveBeenCalled();
  },
);

it("reselects from fresh snapshots if the selected result is evicted", async () => {
  mocks.eq.mockResolvedValueOnce({ data: [candidate], error: null });
  mocks.eq.mockResolvedValueOnce({ data: [{ ...candidate, id: sessionId }], error: null });
  mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
  mocks.rpc.mockResolvedValueOnce({
    data: {
      ownerId: userId,
      context: { ...context, generationId: sessionId },
    },
    error: null,
  });
  expect(await loadHistoricalContext(profile)).toEqual({
    kind: "loaded",
    context: { ...context, generationId: sessionId },
  });
  expect(mocks.rpc.mock.calls.map(([, args]) => args.p_id)).toEqual([id, sessionId]);
});

it("allows null context after eviction leaves no candidates", async () => {
  mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
  mocks.eq.mockResolvedValueOnce({ data: [candidate], error: null });
  mocks.eq.mockResolvedValueOnce({ data: [], error: null });
  expect(await loadHistoricalContext(profile)).toEqual({ kind: "loaded", context: null });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});

it("bounds repeated eviction retries and reports a retryable outcome", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  expect(await loadHistoricalContext(profile)).toEqual({ kind: "context-changed" });
  expect(mocks.rpc).toHaveBeenCalledTimes(3);
});

it.each([
  { data: null, error: { code: "42501" } },
  { data: null, error: null },
  { data: [{ ...candidate, user_id: sessionId }], error: null },
  { data: [{ ...candidate, nature_score: "invalid" }], error: null },
])("does not treat snapshot failures or invalid rows as no context", async (result) => {
  mocks.eq.mockResolvedValue(result);
  expect(await loadHistoricalContext(profile)).toEqual({ kind: "storage-failed" });
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it.each([
  { data: null, error: { code: "42501" } },
  { data: { ...stored, ownerId: sessionId }, error: null },
  { data: { ...stored, context: { ...context, generationId: sessionId } }, error: null },
  { data: { ...stored, context: { ...context, response: {} } }, error: null },
])("rejects failed, mismatched or invalid reconstructed responses", async (result) => {
  mocks.rpc.mockResolvedValue(result);
  expect(await loadHistoricalContext(profile)).toEqual({ kind: "storage-failed" });
  expect(mocks.eq).toHaveBeenCalledTimes(1);
});

it("returns storage-failed when the database throws", async () => {
  mocks.eq.mockRejectedValue(new Error("private database details"));
  expect(await loadHistoricalContext(profile)).toEqual({ kind: "storage-failed" });
});

it("requires configuration and verified authentication before reading", async () => {
  mocks.claims.mockResolvedValueOnce({ data: null, error: null });
  expect(await loadHistoricalContext(profile)).toEqual({ kind: "unauthenticated" });
  mocks.claims.mockResolvedValueOnce({ data: null, error: { name: "AuthRetryableFetchError" } });
  expect(await loadHistoricalContext(profile)).toEqual({ kind: "auth-unavailable" });
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
  expect(await loadHistoricalContext(profile)).toEqual({ kind: "unavailable" });
  expect(mocks.from).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});
