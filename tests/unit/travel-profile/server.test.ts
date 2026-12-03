import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmedProfile, profileId, sessionId, userId, validProfile } from "../../fixtures";

const mocks = vi.hoisted(() => ({
  createServerClient: vi.fn(),
  cookies: vi.fn(),
  getClaims: vi.fn(),
  rpc: vi.fn(),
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
    rpc: mocks.rpc,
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
    expect(mocks.rpc).not.toHaveBeenCalled();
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
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("returns a retryable auth failure when signature-key fetching throws", async () => {
    mocks.getClaims.mockRejectedValue(new Error("private signing-key endpoint details"));
    expect(await submitTravelProfile({ profileId, profile: validProfile() })).toEqual({
      kind: "auth-unavailable",
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

const answerRow = {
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
};
const savedRow = {
  ...answerRow,
  id: profileId,
  user_id: userId,
  created_at: "2026-12-03T01:00:00Z",
  updated_at: "2026-12-03T02:00:00Z",
};
function database(data: object | null = savedRow, error: object | null = null) {
  mocks.getClaims.mockResolvedValue({ data: { claims: { sub: userId } }, error: null });
  mocks.rpc.mockReturnValue({ single: async () => ({ data, error }) });
}

describe("single owner profile saving", () => {
  it("saves by verified owner without requiring a browser profile ID", async () => {
    database();
    expect(await submitTravelProfile({ profile: validProfile() })).toEqual({
      kind: "saved",
      profile: confirmedProfile(),
    });
    expect(mocks.rpc).toHaveBeenCalledWith("save_my_trip_profile", { p_answers: answerRow });
  });
  it("maps every answer and excludes submitted identity and metadata", async () => {
    database();
    const result = await submitTravelProfile({
      profileId: sessionId,
      sessionId,
      user_id: sessionId,
      created_at: "2000-01-01",
      profile: { ...validProfile(), startingLocation: " Kyoto " },
    });
    expect(result).toEqual({ kind: "saved", profile: confirmedProfile() });
    expect(mocks.rpc).toHaveBeenCalledWith("save_my_trip_profile", { p_answers: answerRow });
    expect(mocks.createServerClient).toHaveBeenCalledWith(
      "https://example.supabase.co",
      "sb_publishable_test",
      expect.any(Object),
    );
  });
  it("returns updated canonical answers under the same ID instead of a creation conflict", async () => {
    database();
    const first = await submitTravelProfile({ profile: validProfile() });
    database({ ...savedRow, budget: "luxury", updated_at: "2026-12-03T03:00:00Z" });
    const second = await submitTravelProfile({ profile: { ...validProfile(), budget: "luxury" } });
    expect(first).toEqual({ kind: "saved", profile: confirmedProfile() });
    expect(second).toEqual({
      kind: "saved",
      profile: {
        ...confirmedProfile(),
        updatedAt: "2026-12-03T03:00:00Z",
        answers: { ...validProfile(), budget: "luxury" },
      },
    });
  });
  it("allows repeated saves without asking the browser to choose a row", async () => {
    database();
    const first = await submitTravelProfile({ profile: validProfile() });
    expect(await submitTravelProfile({ profile: validProfile() })).toEqual(first);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });
  it.each([
    { data: null, error: { code: "42501", message: "private database details" } },
    { data: null, error: null },
    { data: { ...savedRow, destinations: [] }, error: null },
    { data: { ...savedRow, updated_at: null }, error: null },
  ])("does not report success for rejected or invalid saved data", async ({ data, error }) => {
    database(data, error);
    expect(await submitTravelProfile({ profile: validProfile() })).toEqual({
      kind: "storage-failed",
    });
  });
});
