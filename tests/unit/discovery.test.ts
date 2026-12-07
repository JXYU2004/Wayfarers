import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import example from "../../docs/stage-2/recommendation-example.json";
import { validProfile } from "../fixtures";
import { savedRecommendationPreferences, generatedPlaces } from "@/lib/recommendations/live";
import { recommendationResponseSchema } from "@/modules/recommendations/contract";

const mocks = vi.hoisted(() => ({ discover: vi.fn() }));
vi.mock("@/modules/recommendations/discovery-server", () => ({
  discoverRecommendations: mocks.discover,
}));
import { GET, POST } from "@/app/api/recommendations/route";

describe("live recommendation boundary", () => {
  beforeEach(() => mocks.discover.mockReset());
  it("maps saved stars and all eight AI categories including personalised reasons", () => {
    const profile = validProfile();
    profile.destinations = ["Singapore"];
    profile.topInterests = ["photography", "hiddenGems", "food"];
    expect(savedRecommendationPreferences(profile)).toEqual({
      favourites: ["sightseeing", "hiddenGems", "food"],
      destinations: ["Singapore"],
      source: "saved",
    });
    const places = generatedPlaces(recommendationResponseSchema.parse(example), "generation");
    expect(new Set(places.map((place) => place.category)).size).toBe(8);
    expect(new Set(places.map((place) => place.id)).size).toBe(places.length);
    expect(places.every((place) => place.personalisedReason)).toBe(true);
  });
  it("GET only reads, is private/no-store, and does not start generation", async () => {
    mocks.discover.mockResolvedValue({ status: "missing" });
    const response = await GET(new NextRequest("http://localhost/api/recommendations"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.discover).toHaveBeenCalledExactlyOnceWith();
  });
  it("POST generates only for the caller and rejects supplied profile/owner selectors", async () => {
    const request = (body: unknown, origin = "http://localhost") =>
      new NextRequest("http://localhost/api/recommendations", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await POST(request({ userId: "someone", profile: {} }))).status).toBe(400);
    expect((await POST(request({}, "https://other.example"))).status).toBe(403);
    expect(mocks.discover).not.toHaveBeenCalled();
    mocks.discover.mockResolvedValue({ status: "pending" });
    expect((await POST(request({ retry: true }))).status).toBe(202);
    expect(mocks.discover).toHaveBeenCalledExactlyOnceWith(true, true);
  });
  it("returns a retry delay without starting another request", async () => {
    mocks.discover.mockResolvedValue({
      status: "rate-limited",
      retryAfter: 80,
      message: "Please wait",
    });
    const response = await POST(
      new NextRequest("http://localhost/api/recommendations", {
        method: "POST",
        headers: { origin: "http://localhost", "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("80");
  });
});
