import type { InterestKey, TravelProfile } from "@/modules/travel-profile/contract";

const interestColumns = {
  nature: "nature_score",
  adventure: "adventure_score",
  culture: "culture_score",
  food: "food_score",
  shopping: "shopping_score",
  photography: "photography_score",
  relaxation: "relaxation_score",
  hiddenGems: "hidden_gems_score",
} as const;

// Only the stored snapshot columns are needed; ownership is checked by the caller.
type Candidate = {
  id: string;
  snapshot_version: number;
  destinations: readonly string[];
  departure_date: string;
  return_date: string;
} & Record<(typeof interestColumns)[InterestKey], number>;

function tripDates(start: string, end: string) {
  const dates = [start, end].map((value) => {
    const time = Date.parse(`${value}T00:00:00Z`);
    return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(time) &&
      new Date(time).toISOString().slice(0, 10) === value
      ? time / 86_400_000
      : NaN;
  });
  const [first, last] = dates;
  if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return null;
  return { duration: last - first + 1, midpoint: (first + last) / 2 };
}

function sameCountries(left: readonly string[], right: readonly string[]) {
  const a = new Set(left);
  const b = new Set(right);
  return a.size === b.size && [...a].every((country) => b.has(country));
}

function similarity(form: TravelProfile, candidate: Candidate): number | null {
  if (candidate.snapshot_version !== 1 || !sameCountries(form.destinations, candidate.destinations))
    return null;
  const current = tripDates(form.departureDate, form.returnDate);
  const stored = tripDates(candidate.departure_date, candidate.return_date);
  if (!current || !stored) return null;

  const distance = Math.abs(current.midpoint - stored.midpoint);
  const difference = Math.abs(current.duration - stored.duration);
  const allowedDifference = Math.floor(
    Math.sqrt(3) * (Math.min(current.duration, stored.duration) + 4),
  );
  if (distance > 30 || difference > allowedDifference) return null;

  let interestSimilarity = 0;
  for (const key of Object.keys(interestColumns) as InterestKey[]) {
    const scores = [form.interests[key], candidate[interestColumns[key]]];
    if (!scores.every((score) => Number.isInteger(score) && score >= 0 && score <= 10)) return null;
    const gap = Math.abs(scores[0] - scores[1]);
    if (gap > 5) return null;
    interestSimilarity += (1 - gap / 5) / 8;
  }

  const durationSimilarity = 1 - difference / (allowedDifference + 1);
  const periodSimilarity = Math.max(0, 1 - (1.1 * distance) / 30);
  const rawScore = 40 * durationSimilarity * periodSimilarity + 60 * interestSimilarity;
  return Math.max(0, Math.min(1, (rawScore - 50) / 50));
}

/** Select historical AI context without fetching results or changing LRU recency. */
export function selectRecommendationContext(
  form: TravelProfile,
  candidates: readonly Candidate[],
  minimumSimilarity = 0.5,
): string | null {
  if (!Number.isFinite(minimumSimilarity) || minimumSimilarity < 0 || minimumSimilarity > 1) {
    throw new RangeError("Minimum similarity must be between 0 and 1.");
  }
  let selected: string | null = null;
  let bestScore = minimumSimilarity;
  for (const candidate of candidates) {
    const score = similarity(form, candidate);
    if (score === null || score < bestScore) continue;
    if (score > bestScore || selected === null || candidate.id < selected) {
      selected = candidate.id;
      bestScore = score;
    }
  }
  return selected;
}
