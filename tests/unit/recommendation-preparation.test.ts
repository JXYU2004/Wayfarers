import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { userId, sessionId, validProfile } from "../fixtures";
import { prepareHistoricalContext } from "@/modules/recommendations/prepare";
import { preparedRecommendationSchema } from "@/modules/recommendations/preparation-contract";
import { recommendationResolutionSchema } from "@/modules/recommendations/resolution-contract";
import response from "../../docs/stage-2/recommendation-example.json";

const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  cookies: vi.fn(),
  claims: vi.fn(),
  rpc: vi.fn(),
  context: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.client }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
vi.mock("@/modules/recommendations/context", () => ({ loadHistoricalContext: mocks.context }));

const requestId = "22222222-2222-4222-8222-222222222222";
const generationRequired = { kind: "generation-required", requestId };
const savedRow = {
  user_id: userId,
  json: validProfile(),
  created_at: "2026-12-03T01:00:00Z",
  updated_at: "2026-12-03T02:00:00Z",
};
const historicalContext = {
  generationId: sessionId,
  snapshot: {
    snapshot_version: 1,
    destinations: savedRow.json.destinations,
    departure_date: savedRow.json.departureDate,
    return_date: savedRow.json.returnDate,
    nature_score: savedRow.json.interests.nature,
    adventure_score: savedRow.json.interests.adventure,
    culture_score: savedRow.json.interests.culture,
    food_score: savedRow.json.interests.food,
    shopping_score: savedRow.json.interests.shopping,
    photography_score: savedRow.json.interests.photography,
    relaxation_score: savedRow.json.interests.relaxation,
    hidden_gems_score: savedRow.json.interests.hiddenGems,
  },
  response,
};

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  mocks.cookies.mockResolvedValue({ getAll: () => [], set: vi.fn() });
  mocks.claims.mockResolvedValue({ data: { claims: { sub: userId } }, error: null });
  mocks.client.mockReturnValue({ auth: { getClaims: mocks.claims }, rpc: mocks.rpc });
  mocks.context.mockResolvedValue({ kind: "loaded", context: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

function resolveWith(resolution: unknown = generationRequired) {
  mocks.rpc.mockResolvedValueOnce({ data: { ownerId: userId, resolution }, error: null });
}

it("loads the complete current answers using the resolved request ID", async () => {
  resolveWith();
  mocks.rpc.mockResolvedValueOnce({ data: savedRow, error: null });
  resolveWith();
  expect(await prepareHistoricalContext()).toEqual({
    kind: "generation-required",
    requestId,
    profile: validProfile(),
    context: null,
  });
  expect(mocks.context).toHaveBeenCalledExactlyOnceWith(validProfile());
  expect(mocks.rpc.mock.calls).toEqual([
    [
      "resolve_my_recommendation",
      {
        p_prompt_version: 1,
        p_response_version: 1,
        p_load_content: false,
      },
    ],
    ["load_my_form_for_preparation", { p_expected_request_id: requestId }],
    [
      "resolve_my_recommendation",
      {
        p_prompt_version: 1,
        p_response_version: 1,
        p_load_content: false,
      },
    ],
  ]);
});

it("returns a validated internal handoff with current answers and separate historical identity", async () => {
  resolveWith();
  const profile = { ...validProfile(), budget: "premium" };
  mocks.rpc.mockResolvedValueOnce({ data: { ...savedRow, json: profile }, error: null });
  resolveWith();
  mocks.context.mockResolvedValue({ kind: "loaded", context: historicalContext });
  const handoff = await prepareHistoricalContext();
  expect(handoff).toEqual({
    kind: "generation-required",
    requestId,
    profile,
    context: historicalContext,
  });
  expect(preparedRecommendationSchema.safeParse(handoff).success).toBe(true);
  // Internal profile/context material must not fit the existing browser response contract.
  expect(recommendationResolutionSchema.safeParse(handoff).success).toBe(false);
});

it.each([
  undefined,
  { ...historicalContext, generationId: "invalid" },
  { ...historicalContext, response: {} },
  { ...historicalContext, snapshot: { ...historicalContext.snapshot, nature_score: 11 } },
])("rejects missing or malformed context at the final handoff boundary", async (context) => {
  resolveWith();
  mocks.rpc.mockResolvedValueOnce({ data: savedRow, error: null });
  resolveWith();
  mocks.context.mockResolvedValue({ kind: "loaded", context });
  expect(await prepareHistoricalContext()).toEqual({ kind: "storage-failed" });
});

it.each([
  { requestId: "invalid" },
  { profile: {} },
  { kind: "inputs-loaded" },
  { unexpected: true },
])("rejects incomplete or unexpected handoff fields", (change) => {
  expect(
    preparedRecommendationSchema.safeParse({
      kind: "generation-required",
      requestId,
      profile: validProfile(),
      context: null,
      ...change,
    }).success,
  ).toBe(false);
});

it.each([
  { kind: "missing-profile" },
  { kind: "in-progress", requestId, workId: sessionId },
  {
    kind: "ready",
    requestId,
    recommendation: { id: sessionId, createdAt: savedRow.created_at, tripName: "Japan" },
  },
])("passes through $kind without loading AI inputs", async (resolution) => {
  mocks.rpc.mockResolvedValueOnce({ data: { ownerId: userId, resolution }, error: null });
  expect(await prepareHistoricalContext()).toEqual({ kind: "resolved", resolution });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
  expect(mocks.context).not.toHaveBeenCalled();
});

it("aborts when a save changes the request before Form retrieval", async () => {
  resolveWith();
  mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "40001" } });
  expect(await prepareHistoricalContext()).toEqual({ kind: "request-changed" });
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
  expect(mocks.context).not.toHaveBeenCalled();
});

it.each([null, historicalContext])(
  "discards preparation if a save changes the request during context loading",
  async (context) => {
    resolveWith();
    mocks.rpc.mockResolvedValueOnce({ data: savedRow, error: null });
    mocks.context.mockImplementationOnce(async () => {
      // Another tab saves B after we loaded A's Form and while context is being prepared.
      resolveWith({ kind: "generation-required", requestId: sessionId });
      return { kind: "loaded", context };
    });
    expect(await prepareHistoricalContext()).toEqual({ kind: "request-changed" });
    expect(mocks.context).toHaveBeenCalledExactlyOnceWith(validProfile());
    expect(mocks.rpc).toHaveBeenCalledTimes(3);
  },
);

it.each([
  { kind: "missing-profile" },
  { kind: "in-progress", requestId: sessionId, workId: userId },
  {
    kind: "ready",
    requestId: sessionId,
    recommendation: { id: sessionId, createdAt: savedRow.created_at, tripName: "Japan" },
  },
])(
  "discards preparation when the final lookup no longer belongs to the original Form request: $kind",
  async (resolution) => {
    resolveWith();
    mocks.rpc.mockResolvedValueOnce({ data: savedRow, error: null });
    resolveWith(resolution);
    expect(await prepareHistoricalContext()).toEqual({ kind: "request-changed" });
  },
);

it.each([
  { kind: "in-progress", requestId, workId: sessionId },
  {
    kind: "ready",
    requestId,
    recommendation: { id: sessionId, createdAt: savedRow.created_at, tripName: "Japan" },
  },
])(
  "follows the same request's $kind outcome if work advances during preparation",
  async (resolution) => {
    resolveWith();
    mocks.rpc.mockResolvedValueOnce({ data: savedRow, error: null });
    resolveWith(resolution);
    expect(await prepareHistoricalContext()).toEqual({ kind: "resolved", resolution });
    expect(mocks.context).toHaveBeenCalledOnce();
  },
);

it("does not return prepared inputs when the final lookup fails", async () => {
  resolveWith();
  mocks.rpc.mockResolvedValueOnce({ data: savedRow, error: null });
  mocks.rpc.mockRejectedValueOnce(new Error("private database details"));
  expect(await prepareHistoricalContext()).toEqual({ kind: "storage-failed" });
  expect(mocks.context).toHaveBeenCalledOnce();
});

it.each([
  { error: null, kind: "unauthenticated" },
  { error: { name: "AuthRetryableFetchError" }, kind: "auth-unavailable" },
])("preserves $kind from the final lookup", async ({ error, kind }) => {
  resolveWith();
  mocks.rpc.mockResolvedValueOnce({ data: savedRow, error: null });
  mocks.context.mockImplementationOnce(async () => {
    mocks.claims.mockResolvedValueOnce({ data: null, error });
    return { kind: "loaded", context: null };
  });
  expect(await prepareHistoricalContext()).toEqual({ kind });
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
});

it("returns missing-profile if the Form disappears after resolution", async () => {
  resolveWith();
  mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
  expect(await prepareHistoricalContext()).toEqual({
    kind: "resolved",
    resolution: { kind: "missing-profile" },
  });
});

it.each([
  { data: null, error: { code: "42501", message: "private database details" } },
  { data: { ...savedRow, user_id: sessionId }, error: null },
  { data: { ...savedRow, json: {} }, error: null },
])("rejects failed, foreign-owner or invalid Form reads", async (response) => {
  resolveWith();
  mocks.rpc.mockResolvedValueOnce(response);
  expect(await prepareHistoricalContext()).toEqual({ kind: "storage-failed" });
});

it("does not load inputs after a failed resolution", async () => {
  mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
  expect(await prepareHistoricalContext()).toEqual({ kind: "storage-failed" });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});

it.each(["storage-failed", "context-changed", "unauthenticated", "auth-unavailable"])(
  "propagates context outcome %s without claiming inputs are ready",
  async (kind) => {
    resolveWith();
    mocks.rpc.mockResolvedValueOnce({ data: savedRow, error: null });
    mocks.context.mockResolvedValue({ kind });
    expect(await prepareHistoricalContext()).toEqual({ kind });
  },
);

it("preserves authentication failures both before resolution and before Form retrieval", async () => {
  mocks.claims.mockResolvedValueOnce({ data: null, error: null });
  expect(await prepareHistoricalContext()).toEqual({ kind: "unauthenticated" });
  expect(mocks.rpc).not.toHaveBeenCalled();

  resolveWith();
  mocks.claims.mockResolvedValueOnce({ data: { claims: { sub: userId } }, error: null });
  mocks.claims.mockResolvedValueOnce({ data: null, error: { name: "AuthRetryableFetchError" } });
  expect(await prepareHistoricalContext()).toEqual({ kind: "auth-unavailable" });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});
