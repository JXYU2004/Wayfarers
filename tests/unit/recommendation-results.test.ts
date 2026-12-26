import { describe, expect, it } from "vitest";
import example from "../../docs/stage-2/recommendation-example.json";
import { recommendationsFromResult } from "@/lib/recommendations/results";
import { completedRecommendationSchema } from "@/modules/recommendations/read-contract";

const result = completedRecommendationSchema.parse({
  id: "81000000-0000-4000-8000-000000000001",
  tripName: "Saved trip",
  createdAt: "2026-12-15T08:00:00Z",
  response: example,
});
const categories = [
  ["nature_and_scenery", "nature"],
  ["food_and_drinks", "food"],
  ["culture_and_heritage", "culture"],
  ["attractions_and_sightseeing", "sightseeing"],
  ["adventure_and_activities", "adventure"],
  ["shopping_and_entertainment", "shopping"],
  ["relaxation_and_leisure", "relaxation"],
  ["hidden_gems_and_local_experiences", "hiddenGems"],
] as const;
describe("saved AI response to dashboard adapter", () => {
  it.each(categories)("maps %s to %s without losing fields or order", (key, category) => {
    const places = recommendationsFromResult(result).filter((place) => place.category === category);
    expect(places).toEqual(
      result.response.categories[key].map((place, index) => ({
        id: `${result.id}:${category}:${index}`,
        source: { generationId: result.id, category: key, index },
        category,
        name: place.place_name,
        tags: place.tags,
        description: place.description,
        personalisedReason: place.personalised_reason,
        imageUrl: `/images/recommendations/${category}.svg`,
      })),
    );
  });
  it("keeps repeated names/occurrences distinct and stable within each generation", () => {
    const input = structuredClone(result);
    const place = input.response.categories.food_and_drinks[0];
    input.response.categories.food_and_drinks = [place, place];
    input.response.categories.culture_and_heritage = [place];
    const mapped = recommendationsFromResult(input);
    expect(new Set(mapped.map((place) => place.id)).size).toBe(mapped.length);
    expect(mapped.filter((value) => value.name === place.place_name).length).toBeGreaterThanOrEqual(
      3,
    );
    expect(recommendationsFromResult(input)).toEqual(mapped);
    const next = recommendationsFromResult({
      ...input,
      id: "81000000-0000-4000-8000-000000000002",
    });
    expect(next.every((value) => !mapped.some((old) => old.id === value.id))).toBe(true);
  });
  it("accepts valid empty categories and an empty completed collection", () => {
    const input = structuredClone(result);
    for (const [key] of categories) input.response.categories[key] = [];
    expect(completedRecommendationSchema.safeParse(input).success).toBe(true);
    expect(recommendationsFromResult(input)).toEqual([]);
  });
  it("does not mutate the stored response or share mutable tag arrays", () => {
    const original = structuredClone(result);
    const mapped = recommendationsFromResult(result);
    mapped[0].tags.push("Changed in view");
    expect(result).toEqual(original);
  });
  it.each([
    {},
    { ...result, response: { categories: {} } },
    {
      ...result,
      response: {
        categories: {
          ...result.response.categories,
          food_and_drinks: [{ place_name: "Incomplete" }],
        },
      },
    },
  ])("rejects malformed completed data at the shared boundary (%j)", (value) => {
    expect(completedRecommendationSchema.safeParse(value).success).toBe(false);
  });
});
