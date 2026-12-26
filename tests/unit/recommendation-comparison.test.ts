import { describe, expect, it } from "vitest";
import { selectRecommendationContext } from "@/modules/recommendations/comparison";
import type { TravelProfile } from "@/modules/travel-profile/contract";
import { validProfile } from "../fixtures";

type Candidate = Parameters<typeof selectRecommendationContext>[1][number];
const firstId = "00000000-0000-4000-8000-000000000001";
const secondId = "00000000-0000-4000-8000-000000000002";
const date = (offset: number) =>
  new Date(Date.UTC(2026, 11, 12 + offset)).toISOString().slice(0, 10);

function form(end = 0): TravelProfile {
  return {
    ...validProfile(),
    departureDate: date(0),
    returnDate: date(end),
    interests: {
      nature: 5,
      adventure: 5,
      culture: 5,
      food: 5,
      shopping: 5,
      photography: 5,
      relaxation: 5,
      hiddenGems: 5,
    },
  };
}

function candidate(start = 0, end = start, gap = 0, overrides: Partial<Candidate> = {}): Candidate {
  return {
    id: firstId,
    snapshot_version: 1,
    destinations: ["Japan", "Italy"],
    departure_date: date(start),
    return_date: date(end),
    nature_score: 5 + gap,
    adventure_score: 5 + gap,
    culture_score: 5 + gap,
    food_score: 5 + gap,
    shopping_score: 5 + gap,
    photography_score: 5 + gap,
    relaxation_score: 5 + gap,
    hidden_gems_score: 5 + gap,
    ...overrides,
  };
}

// Frozen numerical expectations from the agreed policy, not a second implementation.
const oneDay = [
  [0, 0, [1, 0.76, 0.52]],
  [1, 1, [0.971, 0.731, 0.491]],
  [0, 1, [0.898, 0.658, 0.418]],
  [-1, 1, [0.822, 0.582, 0.342]],
  [1, 2, [0.872, 0.632, 0.392]],
  [5, 5, [0.853, 0.613, 0.373]],
  [7, 7, [0.795, 0.555, 0.315]],
  [14, 14, [0.589, 0.349, 0.109]],
  [0, 6, [0.437, 0.197, 0]],
  [0, 8, [0.276, 0.036, 0]],
] as const;
const sevenDays = [
  [3, 3, [0.467, 0.227, 0]],
  [2, 4, [0.754, 0.514, 0.274]],
  [1, 5, [0.9, 0.66, 0.42]],
  [0, 6, [1, 0.76, 0.52]],
  [1, 7, [0.971, 0.731, 0.491]],
  [5, 11, [0.853, 0.613, 0.373]],
  [7, 13, [0.795, 0.555, 0.315]],
  [14, 20, [0.589, 0.349, 0.109]],
  [0, 13, [0.653, 0.413, 0.173]],
] as const;

describe.each([
  [0, oneDay],
  [6, sevenDays],
] as const)("%i-day reference end offset", (end, rows) => {
  for (const [start, finish, scores] of rows) {
    it.each([0, 1, 2])(
      `matches ${date(start)}–${date(finish)} with interest difference %i`,
      (gap) => {
        const current = form(end);
        const stored = candidate(start, finish, gap);
        const expected = scores[gap];
        expect(selectRecommendationContext(current, [stored])).toBe(
          expected >= 0.5 ? firstId : null,
        );
        // Probe either side of the displayed score's rounding interval through the public API.
        expect(
          selectRecommendationContext(current, [stored], Math.max(0, expected - 0.00051)),
        ).toBe(firstId);
        if (expected < 1)
          expect(selectRecommendationContext(current, [stored], expected + 0.00051)).toBeNull();
      },
    );
  }
});

it("matches country sets without regard to order and rejects different sets", () => {
  expect(
    selectRecommendationContext(form(), [candidate(0, 0, 0, { destinations: ["Italy", "Japan"] })]),
  ).toBe(firstId);
  for (const destinations of [["Japan"], ["France", "Italy"], []])
    expect(
      selectRecommendationContext(form(), [candidate(0, 0, 0, { destinations })], 0),
    ).toBeNull();
});

it("allows a five-point interest change but rejects a six-point change in either direction", () => {
  const current = form();
  current.interests.food = 4;
  expect(selectRecommendationContext(current, [candidate(0, 0, 0, { food_score: 9 })])).toBe(
    firstId,
  );
  expect(
    selectRecommendationContext(current, [candidate(0, 0, 0, { food_score: 10 })], 0),
  ).toBeNull();
  current.interests.food = 10;
  expect(
    selectRecommendationContext(current, [candidate(0, 0, 0, { food_score: 4 })], 0),
  ).toBeNull();
});

it("keeps duration and unadjusted midpoint eligibility separate from scoring", () => {
  expect(selectRecommendationContext(form(), [candidate(0, 8)], 0)).toBe(firstId);
  for (const end of [9, 13, 29])
    expect(selectRecommendationContext(form(), [candidate(0, end)], 0)).toBeNull();
  expect(selectRecommendationContext(form(6), [candidate(0, 13)], 0)).toBe(firstId);
  expect(selectRecommendationContext(form(6), [candidate(0, 29)], 0)).toBeNull();
  for (const offset of [-30, 28, 30])
    expect(selectRecommendationContext(form(), [candidate(offset)], 0)).toBe(firstId);
  for (const offset of [-31, 31])
    expect(selectRecommendationContext(form(), [candidate(offset)], 0)).toBeNull();
});

it("includes an exact 0.5 score and does not round before applying a threshold", () => {
  // Fifteen days apart yields 18 date points; two total interest points lost yield 57.
  const stored = candidate(15, 15, 0, { food_score: 7 });
  expect(selectRecommendationContext(form(), [stored])).toBe(firstId);
  expect(selectRecommendationContext(form(), [stored], 0.5 + 1e-12)).toBeNull();
  expect(selectRecommendationContext(form(), [stored], 0.5 - 1e-12)).toBe(firstId);
});

it("selects the highest score, breaks exact ties by UUID and handles empty or rejected candidates", () => {
  const current = form();
  const best = candidate(0, 0, 0, { id: secondId });
  const worse = candidate(1);
  expect(selectRecommendationContext(current, [worse, best])).toBe(secondId);
  expect(selectRecommendationContext(current, [best, worse])).toBe(secondId);
  const equal = candidate();
  expect(selectRecommendationContext(current, [best, equal])).toBe(firstId);
  expect(selectRecommendationContext(current, [equal, best])).toBe(firstId);
  expect(selectRecommendationContext(current, [])).toBeNull();
  expect(selectRecommendationContext(current, [candidate(31)])).toBeNull();
});

it.each([
  { snapshot_version: 2 },
  { departure_date: "invalid" },
  { departure_date: "2026-02-30" },
  { departure_date: date(1), return_date: date(0) },
  { nature_score: NaN },
  { nature_score: Infinity },
  { nature_score: 5.5 },
  { nature_score: -1 },
  { nature_score: 11 },
])("rejects an uninterpretable candidate: %j", (override) => {
  expect(selectRecommendationContext(form(), [candidate(0, 0, 0, override)], 0)).toBeNull();
});

it.each([
  ["2028-02-29", "2028-03-01"],
  ["2027-03-13", "2027-03-14"],
  ["2026-12-31", "2027-01-01"],
])("uses UTC calendar days across %s–%s", (start, end) => {
  const current = { ...form(), departureDate: start, returnDate: end };
  expect(
    selectRecommendationContext(
      current,
      [candidate(0, 0, 0, { departure_date: start, return_date: end })],
      1,
    ),
  ).toBe(firstId);
});

it("does not mutate inputs or compare fields outside the agreed snapshot", () => {
  const current = { ...form(), tripName: "Different name", topInterests: [] };
  const stored = candidate(0, 0, 0, { destinations: ["Italy", "Japan"] });
  const candidates = [stored];
  const before = structuredClone({ current, candidates });
  Object.freeze(current.destinations);
  Object.freeze(current.interests);
  Object.freeze(current);
  Object.freeze(stored.destinations);
  Object.freeze(stored);
  Object.freeze(candidates);
  expect(selectRecommendationContext(current, candidates)).toBe(firstId);
  expect({ current, candidates }).toEqual(before);
});

it.each([-1, 1.1, NaN, Infinity])("rejects an invalid minimum similarity: %s", (threshold) => {
  expect(() => selectRecommendationContext(form(), [], threshold)).toThrow(RangeError);
});
