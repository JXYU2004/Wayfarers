import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { confirmedProfile, userId } from "../fixtures";
import example from "../../docs/stage-2/recommendation-example.json";

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  reserve: vi.fn(),
  settle: vi.fn(),
  generate: vi.fn(),
}));
vi.mock("@/modules/travel-profile/server", () => ({ loadTravelProfile: mocks.load }));
vi.mock("@/modules/recommendations/quota", async (original) => ({
  ...(await original<typeof import("@/modules/recommendations/quota")>()),
  createQuotaStore: () => ({ reserve: mocks.reserve, settle: mocks.settle }),
}));
vi.mock("@/modules/recommendations/server", async (original) => ({
  ...(await original<typeof import("@/modules/recommendations/server")>()),
  generateRecommendations: mocks.generate,
}));
import { generateForCurrentUser } from "@/modules/recommendations/application";
import { POST } from "@/app/api/recommendations/route";

const quota = { weeklyLimit: 30000, tokensLeft: 25165, resetAt: "2026-12-15T15:00:00Z" };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.load.mockResolvedValue({ kind: "loaded", profile: confirmedProfile() });
  mocks.reserve.mockResolvedValue({ kind: "reserved", ...quota });
  mocks.settle.mockResolvedValue({ kind: "settled", ...quota, tokensLeft: 28476 });
  mocks.generate.mockImplementation(async (_profile, options) => {
    await options.beforeGenerate(4835);
    await options.onDiagnostics({ usage: { totalTokenCount: 1524 } });
    return example;
  });
});

it("uses the verified owner's saved answers and awaits settlement", async () => {
  expect(await generateForCurrentUser()).toMatchObject({
    kind: "generated",
    recommendations: example,
    quota: { tokensLeft: 28476 },
  });
  expect(mocks.generate).toHaveBeenCalledWith(confirmedProfile().answers, expect.any(Object));
  const requestId = mocks.reserve.mock.calls[0][1];
  expect(mocks.reserve).toHaveBeenCalledWith(userId, requestId, 4835);
  expect(mocks.settle).toHaveBeenCalledWith(userId, requestId, 1524);
});

it("stops unauthenticated requests and reports reservation rejection without settlement", async () => {
  mocks.load.mockResolvedValueOnce({ kind: "unauthenticated" });
  expect(await generateForCurrentUser()).toEqual({ kind: "unauthenticated" });
  expect(mocks.generate).not.toHaveBeenCalled();
  mocks.reserve.mockResolvedValueOnce({ kind: "exhausted", ...quota, tokensLeft: 1000 });
  expect(await generateForCurrentUser()).toMatchObject({
    kind: "exhausted",
    quota: { tokensLeft: 1000 },
  });
  expect(mocks.settle).not.toHaveBeenCalled();
});

it("rejects cross-origin requests and returns an uncached reset time when exhausted", async () => {
  const request = (origin: string) =>
    new NextRequest("https://wayfarers.test/api/recommendations", {
      method: "POST",
      headers: { origin },
    });
  expect((await POST(request("https://other.test"))).status).toBe(403);
  expect(mocks.load).not.toHaveBeenCalled();
  mocks.reserve.mockResolvedValueOnce({ kind: "exhausted", ...quota, tokensLeft: 1000 });
  const response = await POST(request("https://wayfarers.test"));
  expect(response.status).toBe(429);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toMatchObject({
    code: "TOKEN_ALLOWANCE_EXHAUSTED",
    quota: { resetAt: quota.resetAt },
  });
});
