import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/recommendations/cancel/route";
import { requestCancellation, SessionLost } from "@/lib/recommendations/client-api";

const cancel = vi.hoisted(() => vi.fn());
vi.mock("@/modules/recommendations/generation-storage", () => ({
  cancelRecommendationGeneration: cancel,
}));
const ownerId = "11111111-1111-4111-8111-111111111111";
const target = {
  requestId: "22222222-2222-4222-8222-222222222222",
  workId: "33333333-3333-4333-8333-333333333333",
};
function request(body: unknown = target, origin = "http://localhost:3000") {
  return new NextRequest("http://localhost:3000/api/recommendations/cancel", {
    method: "POST",
    headers: { origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
beforeEach(() => vi.resetAllMocks());

it.each(["cancelled", "not-cancelled"] as const)(
  "returns an uncached %s outcome without generating",
  async (kind) => {
    cancel.mockResolvedValue({ kind, ownerId, ...target });
    const response = await POST(request());
    expect(response.status).toBe(kind === "cancelled" ? 200 : 409);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ kind, ownerId, ...target });
    expect(cancel).toHaveBeenCalledExactlyOnceWith(target);
  },
);

it("rejects foreign origins, malformed IDs and caller-supplied ownership before cancellation", async () => {
  expect((await POST(request(target, "https://foreign.invalid"))).status).toBe(403);
  for (const body of [{ ...target, ownerId }, {}, { ...target, workId: "bad" }])
    expect((await POST(request(body))).status).toBe(400);
  const invalidJson = new NextRequest("http://localhost:3000/api/recommendations/cancel", {
    method: "POST",
    body: "{",
  });
  expect((await POST(invalidJson)).status).toBe(400);
  expect(cancel).not.toHaveBeenCalled();
});

it.each([
  ["unauthenticated", 401],
  ["auth-unavailable", 503],
  ["unavailable", 503],
  ["storage-failed", 502],
] as const)("preserves %s errors", async (kind, status) => {
  cancel.mockResolvedValue({ kind });
  expect((await POST(request())).status).toBe(status);
});

it("does not expose raw storage exceptions", async () => {
  cancel.mockRejectedValue(new Error("private credentials"));
  const response = await POST(request());
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain("private credentials");
});

it("the client validates outcome/status and treats ambiguous replies as unconfirmed", async () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  try {
    fetch.mockResolvedValueOnce(
      Response.json({ kind: "not-cancelled", ownerId, ...target }, { status: 409 }),
    );
    expect(await requestCancellation(target)).toEqual({
      kind: "not-cancelled",
      ownerId,
      ...target,
    });
    expect(fetch).toHaveBeenCalledWith(
      "/api/recommendations/cancel",
      expect.objectContaining({ method: "POST", body: JSON.stringify(target) }),
    );
    fetch.mockResolvedValueOnce(
      Response.json({ kind: "cancelled", ownerId, ...target }, { status: 502 }),
    );
    await expect(requestCancellation(target)).rejects.toThrow("couldn’t confirm cancellation");
    fetch.mockResolvedValueOnce(Response.json({}, { status: 401 }));
    await expect(requestCancellation(target)).rejects.toBeInstanceOf(SessionLost);
  } finally {
    fetch.mockRestore();
  }
});
