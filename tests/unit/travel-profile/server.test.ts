import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmedProfile, profileId, sessionId, userId, validProfile } from "../../fixtures";

const mocks = vi.hoisted(() => ({
  createServerClient: vi.fn(),
  cookies: vi.fn(),
  getClaims: vi.fn(),
  rpc: vi.fn(),
  consumeSaveAttempt: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.createServerClient }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
vi.mock("@/lib/request-limit", () => ({ consumeSaveAttempt: mocks.consumeSaveAttempt }));
import {
  isDatabaseConfigured,
  loadTravelProfile,
  submitTravelProfile,
} from "@/modules/travel-profile/server";

beforeEach(() => {
  mocks.consumeSaveAttempt.mockResolvedValue({ allowed: true });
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
    expect(mocks.consumeSaveAttempt).not.toHaveBeenCalled();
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

const savedRow = {
  form_id: "9007199254740993",
  user_id: userId,
  json: validProfile(),
  created_at: "2026-12-03T01:00:00Z",
  updated_at: "2026-12-03T02:00:00Z",
};
function database(data: object | null = savedRow, error: object | null = null) {
  mocks.getClaims.mockResolvedValue({ data: { claims: { sub: userId } }, error: null });
  mocks.rpc.mockReturnValue({ single: async () => ({ data, error }) });
}

describe("single owner profile retrieval", () => {
  it("does not query storage without independently verified authentication", async () => {
    expect(await loadTravelProfile()).toEqual({ kind: "unauthenticated" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each([
    { error: { code: "refresh_token_not_found" }, kind: "unauthenticated" },
    { error: { name: "AuthInvalidJwtError" }, kind: "unauthenticated" },
    { error: { name: "AuthRetryableFetchError" }, kind: "auth-unavailable" },
  ])("does not read on authentication failures: $kind", async ({ error, kind }) => {
    mocks.getClaims.mockResolvedValue({ data: null, error });
    expect(await loadTravelProfile()).toEqual({ kind });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("safely reports unavailable configuration and thrown authentication failures", async () => {
    mocks.getClaims.mockRejectedValue(new Error("private auth details"));
    expect(await loadTravelProfile()).toEqual({ kind: "auth-unavailable" });
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    expect(await loadTravelProfile()).toEqual({ kind: "unavailable" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("reads the verified owner's complete JSON and metadata through the user client", async () => {
    database();
    mocks.rpc.mockResolvedValue({ data: savedRow, error: null });
    expect(await loadTravelProfile()).toEqual({ kind: "loaded", profile: confirmedProfile() });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("load_my_form");
    expect(mocks.createServerClient).toHaveBeenCalledWith(
      "https://example.supabase.co",
      "sb_publishable_test",
      expect.any(Object),
    );
    expect(mocks.consumeSaveAttempt).not.toHaveBeenCalled();
  });
  it("returns null for a successful authenticated no-row query", async () => {
    database();
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    expect(await loadTravelProfile()).toEqual({ kind: "loaded", profile: null });
  });
  it.each([
    { data: null, error: { code: "PGRST116", details: "multiple rows" } },
    { data: null, error: { code: "42501", message: "private database details" } },
    { data: { ...savedRow, user_id: sessionId }, error: null },
    { data: { ...savedRow, json: {} }, error: null },
    { data: { ...savedRow, updated_at: null }, error: null },
  ])("does not turn query failures or invalid results into an empty profile", async (result) => {
    database();
    mocks.rpc.mockResolvedValue(result);
    expect(await loadTravelProfile()).toEqual({ kind: "storage-failed" });
  });
});

describe("single owner profile saving", () => {
  it("distinguishes the database generation block from other storage failures", async () => {
    database(null, { code: "WF001", message: "Recommendation generation is in progress" });
    expect(await submitTravelProfile({ profile: validProfile() })).toEqual({
      kind: "generation-in-progress",
    });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("insert_or_update_form", {
      p_json: validProfile(),
    });
  });
  it("counts failed writes and stops throttled requests before persistence", async () => {
    database(null, { code: "write_failed" });
    expect(await submitTravelProfile({ profile: validProfile() })).toEqual({
      kind: "storage-failed",
    });
    expect(mocks.consumeSaveAttempt).toHaveBeenCalledExactlyOnceWith(userId);
    mocks.rpc.mockClear();
    mocks.consumeSaveAttempt.mockResolvedValue({ allowed: false, retryAfter: 12 });
    expect(await submitTravelProfile({ profile: validProfile() })).toEqual({
      kind: "rate-limited",
      retryAfter: 12,
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.consumeSaveAttempt.mockRejectedValue(new Error("private limiter details"));
    expect(await submitTravelProfile({ profile: validProfile() })).toEqual({
      kind: "limiter-unavailable",
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("saves by verified owner without requiring a browser profile ID", async () => {
    database();
    expect(await submitTravelProfile({ profile: validProfile() })).toEqual({
      kind: "saved",
      profile: confirmedProfile(),
    });
    expect(mocks.rpc).toHaveBeenCalledWith("insert_or_update_form", { p_json: validProfile() });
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
    expect(mocks.rpc).toHaveBeenCalledWith("insert_or_update_form", { p_json: validProfile() });
    expect(mocks.createServerClient).toHaveBeenCalledWith(
      "https://example.supabase.co",
      "sb_publishable_test",
      expect.any(Object),
    );
  });
  it("returns updated canonical answers under the same ID instead of a creation conflict", async () => {
    database();
    const first = await submitTravelProfile({ profile: validProfile() });
    database({
      ...savedRow,
      form_id: "9007199254740994",
      json: { ...validProfile(), budget: "luxury" },
      created_at: "2026-12-03T03:00:00Z",
      updated_at: "2026-12-03T03:00:00Z",
    });
    const second = await submitTravelProfile({ profile: { ...validProfile(), budget: "luxury" } });
    expect(first).toEqual({ kind: "saved", profile: confirmedProfile() });
    expect(second).toEqual({
      kind: "saved",
      profile: {
        ...confirmedProfile(),
        createdAt: "2026-12-03T03:00:00Z",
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
    { data: { ...savedRow, json: { ...validProfile(), destinations: [] } }, error: null },
    { data: { ...savedRow, user_id: sessionId }, error: null },
    { data: { ...savedRow, user_id: null }, error: null },
    { data: { ...savedRow, json: null }, error: null },
    { data: { ...savedRow, updated_at: null }, error: null },
  ])("does not report success for rejected or invalid saved data", async ({ data, error }) => {
    database(data, error);
    expect(await submitTravelProfile({ profile: validProfile() })).toEqual({
      kind: "storage-failed",
    });
  });
});
