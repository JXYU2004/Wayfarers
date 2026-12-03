import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { SubmissionResult } from "@/modules/travel-profile/server";
import { profileId, sessionId, validProfile } from "../fixtures";

const submission = vi.hoisted(() => ({
  submitTravelProfile: vi.fn<(body: unknown) => Promise<SubmissionResult>>(),
}));
vi.mock("@/modules/travel-profile/server", () => submission);
import { POST } from "@/app/api/trips/route";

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
    const saved = { id: profileId, createdAt: "2026-12-01T01:00:00.000Z" };
    submission.submitTravelProfile.mockResolvedValue({ kind: "saved", profile: saved });
    const response = await POST(request());
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ profile: saved });
    expect(submission.submitTravelProfile).toHaveBeenCalledExactlyOnceWith({
      profileId,
      sessionId,
      profile: validProfile(),
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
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
  it.each([
    { kind: "unauthenticated" as const, status: 401, code: "AUTH_REQUIRED" },
    { kind: "auth-unavailable" as const, status: 503, code: "AUTH_UNAVAILABLE" },
    { kind: "conflict" as const, status: 409, code: "PROFILE_CONFLICT" },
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
