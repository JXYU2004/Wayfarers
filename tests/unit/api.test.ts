import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { profileId, sessionId, validProfile } from "../fixtures";

const db = vi.hoisted(() => ({ isDatabaseConfigured: vi.fn(), saveTripProfile: vi.fn() }));
vi.mock("@/lib/supabase", () => db);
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
    db.isDatabaseConfigured.mockReturnValue(true);
  });
  it("validates before attempting a database write", async () => {
    const response = await POST(request({ profileId, sessionId, profile: {} }));
    expect(response.status).toBe(422);
    expect(db.saveTripProfile).not.toHaveBeenCalled();
  });
  it("explicitly returns 503 when Supabase is unavailable", async () => {
    db.isDatabaseConfigured.mockReturnValue(false);
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect((await response.json()).message).toContain("has not been saved");
    expect(db.saveTripProfile).not.toHaveBeenCalled();
  });
  it("returns a saved reference only after insertion succeeds", async () => {
    const saved = { id: profileId, createdAt: "2026-12-01T01:00:00.000Z" };
    db.saveTripProfile.mockResolvedValue(saved);
    const response = await POST(request());
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ profile: saved });
    expect(db.saveTripProfile).toHaveBeenCalledWith(profileId, sessionId, validProfile());
  });
  it("returns a clear retryable error without exposing database internals", async () => {
    db.saveTripProfile.mockRejectedValue(new Error("private database connection details"));
    const response = await POST(request());
    const body = await response.json();
    expect(response.status).toBe(502);
    expect(body.message).toContain("Please try again");
    expect(body.message).not.toContain("private");
  });
  it("rejects cross-origin requests", async () => {
    expect((await POST(request(undefined, { origin: "https://other.example" }))).status).toBe(403);
  });
  it("accepts a matching browser origin when Next.js uses an internal hostname", async () => {
    db.isDatabaseConfigured.mockReturnValue(false);
    expect(
      (await POST(request(undefined, { origin: "http://127.0.0.1:3000", host: "127.0.0.1:3000" })))
        .status,
    ).toBe(503);
  });
  it("rejects unsupported content types", async () => {
    expect((await POST(request(undefined, { "content-type": "text/plain" }))).status).toBe(415);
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
  });
  it("limits payload size", async () => {
    expect((await POST(request({ notes: "a".repeat(33_000) }))).status).toBe(413);
  });
});
