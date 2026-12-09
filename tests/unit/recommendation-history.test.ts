import { describe, expect, it } from "vitest";
import relaxedResponse from "../../docs/stage-2/results/2026-12-07-optimised/kyoto-relaxed.json";
import singaporeResponse from "../../docs/stage-2/results/2026-12-07-optimised/singapore.json";
import { mockRecommendations } from "@/lib/recommendations/mock-places";
import {
  formatGenerationDate,
  sampleGenerationHistory,
} from "@/lib/recommendations/sample-history";

describe("illustrative recommendation history", () => {
  it("retains the current collection and supplies two distinct older collections", () => {
    const original = structuredClone(mockRecommendations);
    const [latest, relaxed, singapore] = sampleGenerationHistory(mockRecommendations);
    expect(latest.recommendations).toBe(mockRecommendations);
    expect(latest.recommendations).toHaveLength(40);
    expect(relaxed.tripName).toBe("Kyoto Relaxed");
    expect(singapore.destinations).toEqual(["Singapore"]);
    expect(relaxed.recommendations).toHaveLength(7);
    expect(singapore.recommendations).toHaveLength(8);
    expect(relaxed.recommendations.some((place) => place.category === "adventure")).toBe(false);
    expect(singapore.recommendations.some((place) => place.name === "Maxwell Food Centre")).toBe(
      true,
    );
    expect(mockRecommendations).toEqual(original);
  });

  it("preserves every source place field without inventing a country or filling empty categories", () => {
    const [, relaxed, singapore] = sampleGenerationHistory(mockRecommendations);
    for (const [generation, response] of [
      [relaxed, relaxedResponse],
      [singapore, singaporeResponse],
    ] as const) {
      expect(
        generation.recommendations.map((place) => ({
          place_name: place.name,
          tags: place.tags,
          description: place.description,
          personalised_reason: place.personalisedReason,
        })),
      ).toEqual(Object.values(response.categories).flat());
      for (const place of generation.recommendations) expect(place).not.toHaveProperty("country");
    }
  });

  it("keeps entry identities distinct across generations and metadata ordered newest first", () => {
    const generations = sampleGenerationHistory(mockRecommendations);
    const ids = generations.flatMap((generation) => generation.recommendations.map(({ id }) => id));
    expect(new Set(ids).size).toBe(ids.length);
    const timestamps = generations.map(({ createdAt }) => Date.parse(createdAt));
    expect(timestamps).toEqual([...timestamps].sort((a, b) => b - a));
    expect(formatGenerationDate("2026-12-07T08:30:00Z")).toContain("7 Dec 2026");
    expect(formatGenerationDate("2026-12-07T08:30:00Z")).toMatch(/4:30.*SGT$/i);
  });
});
