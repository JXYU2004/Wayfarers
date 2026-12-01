import { afterEach, describe, expect, it, vi } from "vitest";
import { profileId, sessionId, validProfile } from "../fixtures";

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@supabase/supabase-js", () => mocks);
import { isDatabaseConfigured, saveTripProfile } from "@/lib/supabase";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
function configure() {
  vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SECRET_KEY", "test-server-only-key");
}

describe("server-side Supabase storage", () => {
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
    const result = await saveTripProfile(profileId, sessionId, validProfile());
    expect(result.id).toBe(profileId);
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
    expect((await saveTripProfile(profileId, sessionId, validProfile())).id).toBe(profileId);
    expect(eq).toHaveBeenCalledWith("session_id", sessionId);
  });
});
