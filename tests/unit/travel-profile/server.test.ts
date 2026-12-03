import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { profileId, sessionId, userId, validProfile } from "../../fixtures";

const mocks = vi.hoisted(() => ({
  createServerClient: vi.fn(),
  cookies: vi.fn(),
  getClaims: vi.fn(),
  from: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.createServerClient }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
import { isDatabaseConfigured, submitTravelProfile } from "@/modules/travel-profile/server";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  mocks.cookies.mockResolvedValue({ getAll: () => [], set: vi.fn() });
  mocks.getClaims.mockResolvedValue({ data: null, error: null });
  mocks.createServerClient.mockReturnValue({
    auth: { getClaims: mocks.getClaims },
    from: mocks.from,
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("authenticated profile saving", () => {
  it("requires a verified identity before touching profile storage", async () => {
    expect(await submitTravelProfile({ profileId, profile: validProfile() })).toEqual({
      kind: "unauthenticated",
    });
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("validates answers before authenticating, including when configuration is missing", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect(await submitTravelProfile({ profileId, profile: {} })).toMatchObject({
      kind: "invalid",
      errors: { destinations: expect.any(String) },
    });
    expect(mocks.createServerClient).not.toHaveBeenCalled();
  });
  it("uses only public configuration and never falls back to a privileged key", async () => {
    expect(isDatabaseConfigured()).toBe(true);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("SUPABASE_SECRET_KEY", "private-key");
    expect(isDatabaseConfigured()).toBe(false);
    expect(await submitTravelProfile({ profileId, profile: validProfile() })).toEqual({
      kind: "unavailable",
    });
    expect(mocks.createServerClient).not.toHaveBeenCalled();
  });
  it.each(["https://your-project.supabase.co", "bad URL", "file:///tmp/database"])(
    "rejects unusable configuration: %s",
    (url) => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
      expect(isDatabaseConfigured()).toBe(false);
    },
  );
  it.each([
    { error: { code: "refresh_token_not_found" }, kind: "unauthenticated" },
    { error: { name: "AuthInvalidJwtError" }, kind: "unauthenticated" },
    { error: { name: "AuthRetryableFetchError", status: 503 }, kind: "auth-unavailable" },
  ])("classifies auth failures without writing: $kind", async ({ error, kind }) => {
    mocks.getClaims.mockResolvedValue({ data: null, error });
    expect(await submitTravelProfile({ profileId, profile: validProfile() })).toEqual({ kind });
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("returns a retryable auth failure when signature-key fetching throws", async () => {
    mocks.getClaims.mockRejectedValue(new Error("private signing-key endpoint details"));
    expect(await submitTravelProfile({ profileId, profile: validProfile() })).toEqual({
      kind: "auth-unavailable",
    });
    expect(mocks.from).not.toHaveBeenCalled();
  });
});

function database(
  insertError: { code: string } | null = null,
  existing: Record<string, unknown> | null = null,
  lookupError: object | null = null,
) {
  mocks.getClaims.mockResolvedValue({ data: { claims: { sub: userId } }, error: null });
  const single = vi.fn().mockResolvedValue({ data: existing, error: lookupError });
  const eq = vi.fn();
  eq.mockReturnValue({ eq, single });
  const insert = vi.fn().mockReturnValue({
    select: () => ({
      single: async () => ({
        data: insertError ? null : { id: profileId, created_at: "2026-12-03T01:00:00Z" },
        error: insertError,
      }),
    }),
  });
  mocks.from.mockReturnValue({ insert, select: () => ({ eq }) });
  return { insert, eq };
}

describe("owned profile persistence", () => {
  it("maps every answer and derives ownership only from verified claims", async () => {
    const { insert } = database();
    const result = await submitTravelProfile({
      profileId,
      sessionId,
      user_id: sessionId,
      userId: sessionId,
      profile: { ...validProfile(), startingLocation: " Kyoto " },
    });
    expect(result).toEqual({
      kind: "saved",
      profile: { id: profileId, createdAt: "2026-12-03T01:00:00Z" },
    });
    expect(insert).toHaveBeenCalledWith({
      id: profileId,
      user_id: userId,
      destinations: ["Kyoto, Japan", "Osaka, Japan"],
      departure_date: "2027-04-03",
      return_date: "2027-04-10",
      travellers: 2,
      companions: "partner",
      starting_location: "Kyoto",
      ending_location: "Osaka",
      transport: "undecided",
      interest_scores: validProfile().interests,
      top_interests: ["nature", "culture", "food"],
      travel_pace: "balanced",
      adventure_level: "moderate",
      tourist_preference: "mixture",
      daily_schedule: "flexible",
      free_time_preference: "some",
      style_notes: "",
      budget: "midrange",
      accommodation: "hotels",
      max_daily_travel_time: "1to2",
      walking: "moderate",
      visited_places: "",
      activities_to_avoid: "",
      additional_instructions: "",
    });
    expect(mocks.createServerClient).toHaveBeenCalledWith(
      "https://example.supabase.co",
      "sb_publishable_test",
      expect.any(Object),
    );
  });
  it("reuses the saved reference only when the owned row has identical answers", async () => {
    const { insert } = database();
    await submitTravelProfile({ profileId, profile: validProfile() });
    const row = insert.mock.calls[0][0];
    const { eq } = database(
      { code: "23505" },
      {
        ...row,
        created_at: "2026-12-03T01:00:00Z",
        updated_at: "2026-12-03T01:00:00Z",
        interest_scores: Object.fromEntries(Object.entries(row.interest_scores).reverse()),
      },
    );
    expect(await submitTravelProfile({ profileId, profile: validProfile() })).toEqual({
      kind: "saved",
      profile: { id: profileId, createdAt: "2026-12-03T01:00:00Z" },
    });
    expect(eq).toHaveBeenCalledWith("user_id", userId);
    expect(eq).toHaveBeenCalledWith("id", profileId);
  });
  it("does not claim success for an existing ID with different answers", async () => {
    const { insert } = database();
    await submitTravelProfile({ profileId, profile: validProfile() });
    database({ code: "23505" }, { ...insert.mock.calls[0][0], budget: "luxury" });
    expect(await submitTravelProfile({ profileId, profile: validProfile() })).toEqual({
      kind: "conflict",
    });
  });
  it.each([null, { message: "private lookup error" }])(
    "exposes no data when a duplicate is not visible or cannot be read",
    async (error) => {
      database({ code: "23505" }, null, error);
      expect(await submitTravelProfile({ profileId, profile: validProfile() })).toEqual({
        kind: "storage-failed",
      });
    },
  );
  it("returns a safe failure for a rejected insert", async () => {
    database({ code: "42501" });
    expect(await submitTravelProfile({ profileId, profile: validProfile() })).toEqual({
      kind: "storage-failed",
    });
  });
});
