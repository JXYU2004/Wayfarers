import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { RetrievalResult, SubmissionResult } from "@/modules/travel-profile/server";
import { confirmedProfile, profileId, sessionId, validProfile } from "../fixtures";

const submission = vi.hoisted(() => ({
  submitTravelProfile: vi.fn<(body: unknown) => Promise<SubmissionResult>>(),
  loadTravelProfile: vi.fn<() => Promise<RetrievalResult>>(),
}));
vi.mock("@/modules/travel-profile/server", () => submission);
import { GET, POST } from "@/app/api/trips/route";

function request(
  body: unknown = { profileId, sessionId, profile: validProfile() },
  extraHeaders: Record<string, string> = {},
) {
  return new NextRequest("http://localhost:3000/api/trips", {
    method: "POST",
    headers: { "content-type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
  });
}

describe("GET /api/trips", () => {
  beforeEach(() => vi.resetAllMocks());
  it.each([null, confirmedProfile()])(
    "returns the module's profile without a caller-supplied owner",
    async (profile) => {
      submission.loadTravelProfile.mockResolvedValue({ kind: "loaded", profile });
      const response = await GET(
        new NextRequest(`http://localhost:3000/api/trips?user_id=${sessionId}`),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ profile });
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(submission.loadTravelProfile).toHaveBeenCalledExactlyOnceWith();
    },
  );
  it.each([
    { kind: "unauthenticated" as const, status: 401 },
    { kind: "unavailable" as const, status: 503 },
    { kind: "auth-unavailable" as const, status: 503 },
    { kind: "storage-failed" as const, status: 502 },
  ])("returns a safe uncached error for $kind", async ({ kind, status }) => {
    submission.loadTravelProfile.mockResolvedValue({ kind });
    const response = await GET(new NextRequest("http://localhost:3000/api/trips"));
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).not.toHaveProperty("profile");
  });
  it("rejects a mismatched Origin before reading", async () => {
    const response = await GET(
      new NextRequest("http://localhost:3000/api/trips", {
        headers: { origin: "https://other.example" },
      }),
    );
    expect(response.status).toBe(403);
    expect(submission.loadTravelProfile).not.toHaveBeenCalled();
  });
});

describe("POST /api/trips", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    submission.submitTravelProfile.mockResolvedValue({ kind: "unavailable" });
  });
  it("maps module validation failures to the existing field-error response", async () => {
    const errors = { destinations: "Add at least one destination." };
    submission.submitTravelProfile.mockResolvedValue({ kind: "invalid", errors });
    const response = await POST(request({ profileId, sessionId, profile: {} }));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      message: "Please check the highlighted details before continuing.",
      errors,
    });
    expect(submission.submitTravelProfile).toHaveBeenCalledWith({
      profileId,
      sessionId,
      profile: {},
    });
  });
  it("explicitly returns 503 when Supabase is unavailable", async () => {
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      code: "DATABASE_NOT_CONFIGURED",
      message:
        "Development preview: Supabase is not configured. Your profile has not been saved to a database. Your draft is still available in this browser.",
    });
  });
  it("maps confirmed module success to the existing saved-reference response", async () => {
    const saved = confirmedProfile();
    submission.submitTravelProfile.mockResolvedValue({ kind: "saved", profile: saved });
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ profile: saved });
    expect(submission.submitTravelProfile).toHaveBeenCalledExactlyOnceWith({
      profileId,
      sessionId,
      profile: validProfile(),
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("returns a safe uncached 429 with the retry interval", async () => {
    submission.submitTravelProfile.mockResolvedValue({ kind: "rate-limited", retryAfter: 12 });
    const response = await POST(request());
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("12");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      code: "SAVE_RATE_LIMITED",
      message: expect.stringContaining("12 seconds"),
    });
  });
  it("maps module storage failure to the existing retryable error", async () => {
    submission.submitTravelProfile.mockResolvedValue({ kind: "storage-failed" });
    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      message:
        "We couldn’t save your profile right now. Your draft is safe in this browser. Please try again in a moment.",
    });
  });
  it("returns an uncached 409 when generation blocks saving", async () => {
    submission.submitTravelProfile.mockResolvedValue({ kind: "generation-in-progress" });
    const response = await POST(request());
    expect(response.status).toBe(409);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      code: "GENERATION_IN_PROGRESS",
      message:
        "Recommendations are still being generated. Please wait for them to finish before saving. Your draft is still here.",
    });
  });
  it.each([
    { kind: "unauthenticated" as const, status: 401, code: "AUTH_REQUIRED" },
    { kind: "auth-unavailable" as const, status: 503, code: "AUTH_UNAVAILABLE" },
  ])("maps $kind to a safe uncached response", async ({ kind, status, code }) => {
    submission.submitTravelProfile.mockResolvedValue({ kind });
    const response = await POST(request());
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ code });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("rejects cross-origin requests", async () => {
    expect((await POST(request(undefined, { origin: "https://other.example" }))).status).toBe(403);
    expect(submission.submitTravelProfile).not.toHaveBeenCalled();
  });
  it("accepts a matching browser origin when Next.js uses an internal hostname", async () => {
    expect(
      (await POST(request(undefined, { origin: "http://127.0.0.1:3000", host: "127.0.0.1:3000" })))
        .status,
    ).toBe(503);
    expect(submission.submitTravelProfile).toHaveBeenCalledOnce();
  });
  it("rejects unsupported content types", async () => {
    expect((await POST(request(undefined, { "content-type": "text/plain" }))).status).toBe(415);
    expect(submission.submitTravelProfile).not.toHaveBeenCalled();
  });
  it("rejects malformed JSON", async () => {
    const response = await POST(
      new NextRequest("http://localhost:3000/api/trips", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      }),
    );
    expect(response.status).toBe(400);
    expect(submission.submitTravelProfile).not.toHaveBeenCalled();
  });
  it("limits payload size", async () => {
    expect((await POST(request({ notes: "a".repeat(33_000) }))).status).toBe(413);
    expect(submission.submitTravelProfile).not.toHaveBeenCalled();
  });
});
