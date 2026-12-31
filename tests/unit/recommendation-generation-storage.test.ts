import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { confirmedProfile, sessionId, userId } from "../fixtures";
import example from "../../docs/stage-2/recommendation-example.json";
import {
  admitRecommendationGeneration,
  cancelRecommendationGeneration,
  finalizeRecommendationGeneration,
  refundRecommendationTokens,
} from "@/modules/recommendations/generation-storage";
import { register } from "@/instrumentation";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  claims: vi.fn(),
  privileged: vi.fn(),
  rpc: vi.fn(),
  seed: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: mocks.session }));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.privileged }));
vi.mock("@/lib/seed-countries", () => ({ seedCountries: mocks.seed }));

const requestId = "22222222-2222-4222-8222-222222222222";
const claim = {
  kind: "admitted",
  workId: sessionId,
  reservedTokens: 4996,
  resetAt: "2027-01-01T00:00:00Z",
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_offline");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  mocks.session.mockResolvedValue({ auth: { getClaims: mocks.claims } });
  mocks.claims.mockResolvedValue({ data: { claims: { sub: userId } }, error: null });
  mocks.privileged.mockReturnValue({ rpc: mocks.rpc });
  mocks.rpc.mockResolvedValue({ data: claim, error: null });
});
afterEach(() => vi.unstubAllEnvs());

it("admits only for the verified owner with fixed server versions and private credentials", async () => {
  expect(await admitRecommendationGeneration(requestId, 4996)).toEqual({
    ...claim,
    ownerId: userId,
    requestId,
  });
  expect(mocks.privileged).toHaveBeenCalledExactlyOnceWith(
    "https://example.supabase.co",
    "sb_secret_offline",
    {
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("admit_recommendation_generation", {
    p_user_id: userId,
    p_request_id: requestId,
    p_reserved_tokens: 4996,
    p_prompt_version: 1,
    p_response_version: 1,
  });
});

it.each([true, false])(
  "cancellation returns SQL's %s result for the verified owner without refunds",
  async (cancelled) => {
    const retry = vi.fn().mockResolvedValue({ data: cancelled, error: null });
    mocks.rpc.mockReturnValue({ retry });
    expect(await cancelRecommendationGeneration({ requestId, workId: sessionId })).toEqual({
      kind: cancelled ? "cancelled" : "not-cancelled",
      ownerId: userId,
      requestId,
      workId: sessionId,
    });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("cancel_recommendation_generation", {
      p_user_id: userId,
      p_request_id: requestId,
      p_work_id: sessionId,
    });
    expect(retry).toHaveBeenCalledExactlyOnceWith(false);
  },
);

it("passes the explicit cancelled-work retry target without trusting a caller-supplied owner", async () => {
  const cancelled = { kind: "cancelled", requestId, workId: sessionId };
  mocks.rpc.mockResolvedValue({ data: cancelled, error: null });
  expect(await admitRecommendationGeneration(requestId, 4996, sessionId)).toEqual(cancelled);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("admit_recommendation_generation", {
    p_user_id: userId,
    p_request_id: requestId,
    p_reserved_tokens: 4996,
    p_prompt_version: 1,
    p_response_version: 1,
    p_retry_work_id: sessionId,
  });
});

it("does not cancel without verified authentication, and keeps malformed/failed SQL replies private", async () => {
  mocks.claims.mockResolvedValueOnce({ data: null, error: null });
  expect(await cancelRecommendationGeneration({ requestId, workId: sessionId })).toEqual({
    kind: "unauthenticated",
  });
  expect(mocks.rpc).not.toHaveBeenCalled();
  for (const reply of [
    { data: "true", error: null },
    { data: null, error: { message: "private" } },
  ]) {
    mocks.rpc.mockReturnValue({ retry: vi.fn().mockResolvedValue(reply) });
    expect(await cancelRecommendationGeneration({ requestId, workId: sessionId })).toEqual({
      kind: "storage-failed",
    });
  }
});

it.each([
  { data: null, error: null, kind: "unauthenticated" },
  { data: null, error: { name: "AuthRetryableFetchError" }, kind: "auth-unavailable" },
])("does not create a privileged client for $kind", async ({ data, error, kind }) => {
  mocks.claims.mockResolvedValue({ data, error });
  expect(await admitRecommendationGeneration(requestId, 4996)).toEqual({ kind });
  expect(mocks.privileged).not.toHaveBeenCalled();
});

it("fails closed when the private key is missing or the admission response is invalid", async () => {
  vi.stubEnv("SUPABASE_SECRET_KEY", "");
  expect(await admitRecommendationGeneration(requestId, 4996)).toEqual({ kind: "unavailable" });
  expect(mocks.rpc).not.toHaveBeenCalled();
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_offline");
  mocks.rpc.mockResolvedValue({ data: { ...claim, reservedTokens: -1 }, error: null });
  expect(await admitRecommendationGeneration(requestId, 4996)).toEqual({ kind: "storage-failed" });
});

it("finalizes the current-input snapshot without changing token balances", async () => {
  const profile = confirmedProfile().answers;
  const attempt = { ...claim, kind: "admitted" as const, ownerId: userId, requestId };
  mocks.rpc.mockResolvedValue({ data: { kind: "failed" }, error: null });
  await finalizeRecommendationGeneration(attempt, profile, null);
  const { tripName, departureDate, returnDate, destinations, interests } = profile;
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("finalize_recommendation_generation", {
    p_user_id: userId,
    p_request_id: requestId,
    p_work_id: sessionId,
    p_snapshot: { tripName, departureDate, returnDate, destinations, interests },
    p_response: null,
    p_recommendation_form: null,
  });
  expect(mocks.session).not.toHaveBeenCalled();
});

it("saves every admitted form answer, including both notes, with the completed response", async () => {
  const profile = {
    ...confirmedProfile().answers,
    styleNotes: "Quiet afternoons",
    additionalInstructions: "Vegetarian meals",
  };
  const attempt = { ...claim, kind: "admitted" as const, ownerId: userId, requestId };
  mocks.rpc.mockResolvedValue({
    data: {
      kind: "completed",
      recommendation: {
        id: sessionId,
        createdAt: "2026-12-30T00:00:00Z",
        tripName: profile.tripName,
        response: example,
      },
    },
    error: null,
  });
  await finalizeRecommendationGeneration(attempt, profile, example);
  expect(mocks.rpc).toHaveBeenCalledWith(
    "finalize_recommendation_generation",
    expect.objectContaining({
      p_recommendation_form: { version: 1, answers: profile },
    }),
  );
  expect(mocks.session).not.toHaveBeenCalled();
});

it("rejects an incomplete full profile before writing a completed result", async () => {
  const attempt = { ...claim, kind: "admitted" as const, ownerId: userId, requestId };
  const profile = confirmedProfile().answers;
  Reflect.deleteProperty(profile, "styleNotes");
  await expect(finalizeRecommendationGeneration(attempt, profile, example)).rejects.toThrow();
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("refunds the TS-calculated amount separately, in the original period, without retries", async () => {
  const attempt = { ...claim, kind: "admitted" as const, ownerId: userId, requestId };
  const retry = vi.fn().mockResolvedValue({ error: null });
  mocks.rpc.mockReturnValue({ retry });
  await refundRecommendationTokens(attempt, 3496);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("refund_recommendation_tokens", {
    p_user_id: userId,
    p_period_end: claim.resetAt,
    p_refund_tokens: 3496,
  });
  expect(retry).toHaveBeenCalledExactlyOnceWith(false);
});

it("does not call the database for a zero refund", async () => {
  await refundRecommendationTokens({ ...claim, kind: "admitted", ownerId: userId, requestId }, 0);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("validates completed content and keeps storage errors private", async () => {
  const attempt = { ...claim, kind: "admitted" as const, ownerId: userId, requestId };
  mocks.rpc.mockResolvedValue({ data: null, error: { message: "private database details" } });
  await expect(
    finalizeRecommendationGeneration(attempt, confirmedProfile().answers, example),
  ).rejects.toThrow("Generation finalization failed");
  mocks.rpc.mockResolvedValue({ data: { kind: "completed", recommendation: {} }, error: null });
  await expect(
    finalizeRecommendationGeneration(attempt, confirmedProfile().answers, example),
  ).rejects.toThrow();
});

it("starting another instance seeds countries without changing generation state", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  mocks.rpc.mockRejectedValue(new Error("Generation state must not be touched at startup"));
  await register();
  await register();
  expect(mocks.seed).toHaveBeenCalledTimes(2);
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(mocks.session).not.toHaveBeenCalled();
});

it("keeps optional startup failures from taking down an instance or leaking credentials", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  mocks.seed.mockRejectedValue(new Error("private-provider-credential"));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await expect(register()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "Country catalogue initialization failed. Check Supabase server configuration and migrations.",
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});
