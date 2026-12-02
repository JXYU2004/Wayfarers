import { afterEach, describe, expect, it, vi } from "vitest";
import { profileId, sessionId, validProfile } from "../../fixtures";

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@supabase/supabase-js", () => mocks);
import { isDatabaseConfigured, submitTravelProfile } from "@/modules/travel-profile/server";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

function configure() {
  vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SECRET_KEY", "test-server-only-key");
}

describe("travel-profile submission", () => {
  it("returns field errors before attempting storage, even when storage is unavailable", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    const result = await submitTravelProfile({ profileId, sessionId, profile: {} });

    expect(result).toMatchObject({
      kind: "invalid",
      errors: { destinations: expect.any(String), departureDate: expect.any(String) },
    });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("returns unavailable for a valid submission without creating a database client", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    expect(await submitTravelProfile({ profileId, sessionId, profile: validProfile() })).toEqual({
      kind: "unavailable",
    });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("rejects invalid input before creating a configured database client", async () => {
    configure();

    expect(
      await submitTravelProfile({ profileId: "invalid", sessionId, profile: validProfile() }),
    ).toMatchObject({ kind: "invalid", errors: { profileId: expect.any(String) } });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("returns a safe failure when the database client throws private details", async () => {
    configure();
    mocks.createClient.mockImplementation(() => {
      throw new Error("private database connection details");
    });

    expect(await submitTravelProfile({ profileId, sessionId, profile: validProfile() })).toEqual({
      kind: "storage-failed",
    });
  });
});

describe("travel-profile persistence through the server interface", () => {
  it("requires both a real URL and a server key", () => {
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(isDatabaseConfigured()).toBe(false);
    configure();
    expect(isDatabaseConfigured()).toBe(true);
    vi.stubEnv("SUPABASE_URL", "https://your-project.supabase.co");
    expect(isDatabaseConfigured()).toBe(false);
  });
  it("maps the full profile to PostgreSQL columns", async () => {
    configure();
    const single = vi.fn().mockResolvedValue({
      data: { id: profileId, created_at: "2026-12-01T01:00:00Z" },
      error: null,
    });
    const select = vi.fn().mockReturnValue({ single });
    const insert = vi.fn().mockReturnValue({ select });
    mocks.createClient.mockReturnValue({ from: vi.fn().mockReturnValue({ insert }) });
    const result = await submitTravelProfile({
      profileId,
      sessionId,
      profile: { ...validProfile(), startingLocation: " Kyoto ", endingLocation: " Osaka " },
    });
    expect(result).toEqual({
      kind: "saved",
      profile: { id: profileId, createdAt: "2026-12-01T01:00:00Z" },
    });
    expect(insert).toHaveBeenCalledWith({
      id: profileId,
      session_id: sessionId,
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
    expect(mocks.createClient).toHaveBeenCalledWith(
      "https://example.supabase.co",
      "test-server-only-key",
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
  });
  it("returns the original reference for a duplicate retry in the same session", async () => {
    configure();
    const insertSingle = vi.fn().mockResolvedValue({ data: null, error: { code: "23505" } });
    const lookupSingle = vi.fn().mockResolvedValue({
      data: { id: profileId, created_at: "2026-12-01T01:00:00Z" },
      error: null,
    });
    const eq = vi.fn();
    eq.mockReturnValue({ eq, single: lookupSingle });
    const from = vi.fn().mockReturnValue({
      insert: vi
        .fn()
        .mockReturnValue({ select: vi.fn().mockReturnValue({ single: insertSingle }) }),
      select: vi.fn().mockReturnValue({ eq }),
    });
    mocks.createClient.mockReturnValue({ from });
    expect(await submitTravelProfile({ profileId, sessionId, profile: validProfile() })).toEqual({
      kind: "saved",
      profile: { id: profileId, createdAt: "2026-12-01T01:00:00Z" },
    });
    expect(eq).toHaveBeenCalledWith("id", profileId);
    expect(eq).toHaveBeenCalledWith("session_id", sessionId);
  });

  it("returns a safe failure when insertion fails", async () => {
    configure();
    const single = vi.fn().mockResolvedValue({
      data: null,
      error: { code: "08006", message: "private database connection details" },
    });
    const insert = vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single }) });
    const lookup = vi.fn();
    mocks.createClient.mockReturnValue({
      from: vi.fn().mockReturnValue({ insert, select: lookup }),
    });

    expect(await submitTravelProfile({ profileId, sessionId, profile: validProfile() })).toEqual({
      kind: "storage-failed",
    });
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([
    { reason: "no matching record in this session", error: null },
    { reason: "a failed lookup", error: { message: "private database lookup details" } },
  ])("returns a safe failure for a duplicate retry with $reason", async ({ error }) => {
    configure();
    const insertSingle = vi.fn().mockResolvedValue({ data: null, error: { code: "23505" } });
    const lookupSingle = vi.fn().mockResolvedValue({ data: null, error });
    const eq = vi.fn();
    eq.mockReturnValue({ eq, single: lookupSingle });
    mocks.createClient.mockReturnValue({
      from: vi.fn().mockReturnValue({
        insert: vi
          .fn()
          .mockReturnValue({ select: vi.fn().mockReturnValue({ single: insertSingle }) }),
        select: vi.fn().mockReturnValue({ eq }),
      }),
    });

    expect(await submitTravelProfile({ profileId, sessionId, profile: validProfile() })).toEqual({
      kind: "storage-failed",
    });
    expect(eq).toHaveBeenCalledWith("id", profileId);
    expect(eq).toHaveBeenCalledWith("session_id", sessionId);
  });
});
