import type { InterestKey, TravelProfile } from "./types";

export const steps = [
  { title: "Trip" },
  { title: "Interests" },
  { title: "Style" },
  { title: "Preferences" },
];

export const interests: { key: InterestKey; title: string; description: string; icon: string }[] = [
  {
    key: "nature",
    title: "Nature & scenery",
    description: "Mountains, lakes, beaches and landscapes that stay with you.",
    icon: "mountain",
  },
  {
    key: "adventure",
    title: "Adventure & outdoors",
    description: "Hiking, skiing, water sports and a little adrenaline.",
    icon: "compass",
  },
  {
    key: "culture",
    title: "Cities & culture",
    description: "Art, architecture, history and the heartbeat of a city.",
    icon: "landmark",
  },
  {
    key: "food",
    title: "Food & local experiences",
    description: "Market mornings, local flavours and memorable meals.",
    icon: "utensils",
  },
  {
    key: "shopping",
    title: "Shopping & entertainment",
    description: "Independent shops, live music and lively evenings.",
    icon: "bag",
  },
  {
    key: "photography",
    title: "Photography & sightseeing",
    description: "Beautiful viewpoints, iconic sights and golden-hour moments.",
    icon: "camera",
  },
  {
    key: "relaxation",
    title: "Relaxation & leisure",
    description: "Slow mornings, spa days and time to simply be.",
    icon: "sun",
  },
  {
    key: "hiddenGems",
    title: "Hidden gems & local discoveries",
    description: "Lesser-known places and experiences beyond the usual attractions.",
    icon: "gem",
  },
];

export const personalities: { name: string; scores: number[]; top: InterestKey[] }[] = [
  {
    name: "Nature lover",
    scores: [10, 7, 4, 5, 2, 9, 7, 8],
    top: ["nature", "photography", "hiddenGems"],
  },
  {
    name: "Adventure seeker",
    scores: [8, 10, 4, 6, 2, 7, 3, 9],
    top: ["adventure", "hiddenGems", "nature"],
  },
  {
    name: "Culture enthusiast",
    scores: [4, 3, 10, 8, 6, 8, 5, 9],
    top: ["culture", "hiddenGems", "photography"],
  },
  {
    name: "Food explorer",
    scores: [5, 4, 8, 10, 6, 6, 5, 9],
    top: ["food", "hiddenGems", "culture"],
  },
  {
    name: "Relaxed traveller",
    scores: [8, 2, 5, 8, 4, 6, 10, 6],
    top: ["relaxation", "nature", "food"],
  },
];

export const companions = [
  { value: "solo", label: "Solo", icon: "user" },
  { value: "friends", label: "Friends", icon: "users" },
  { value: "family", label: "Family", icon: "family" },
  { value: "partner", label: "Partner", icon: "heart" },
  { value: "other", label: "Other", icon: "more" },
] as const;
export const transportOptions = [
  { value: "public", label: "Public transport", icon: "train" },
  { value: "car", label: "Rental car", icon: "car" },
  { value: "combination", label: "Combination", icon: "route" },
  { value: "undecided", label: "Not decided yet", icon: "compass" },
] as const;
export const paceOptions = [
  {
    value: "relaxed",
    label: "Relaxed",
    description: "Fewer plans. More time to take it all in.",
    icon: "coffee",
  },
  {
    value: "balanced",
    label: "Balanced",
    description: "A little exploring, a little slowing down.",
    icon: "sun",
  },
  {
    value: "packed",
    label: "Packed",
    description: "Full days. As many discoveries as possible.",
    icon: "compass",
  },
] as const;
export const adventureOptions = [
  { value: "easy", label: "Easy-going" },
  { value: "moderate", label: "Moderate" },
  { value: "adventurous", label: "Adventurous" },
] as const;
export const touristOptions = [
  { value: "iconic", label: "Iconic attractions" },
  { value: "local", label: "Local life & hidden gems" },
  { value: "mixture", label: "A mixture of both" },
] as const;
export const scheduleOptions = [
  { value: "early", label: "Early starts" },
  { value: "flexible", label: "Flexible schedule" },
  { value: "late", label: "Late mornings" },
] as const;
export const freeTimeOptions = [
  { value: "structured", label: "A structured schedule" },
  { value: "some", label: "Some free time" },
  { value: "spontaneous", label: "Spontaneous exploring" },
] as const;
export const budgetOptions = [
  { value: "budget", label: "Budget", description: "Thoughtful & affordable", icon: "wallet" },
  { value: "midrange", label: "Mid-range", description: "Comfort & good value", icon: "coffee" },
  { value: "premium", label: "Premium", description: "A few special touches", icon: "gem" },
  { value: "luxury", label: "Luxury", description: "Exceptional experiences", icon: "sparkles" },
  { value: "undecided", label: "Not decided", description: "Keep things open", icon: "compass" },
] as const;
export const accommodationOptions = [
  { value: "hostels", label: "Hostels" },
  { value: "hotels", label: "Hotels" },
  { value: "resorts", label: "Resorts" },
  { value: "flexible", label: "Flexible" },
] as const;
export const travelTimeOptions = [
  { value: "under1", label: "Less than 1 hour" },
  { value: "1to2", label: "1–2 hours" },
  { value: "2to3", label: "2–3 hours" },
  { value: "3to5", label: "3–5 hours" },
  { value: "flexible", label: "Flexible" },
] as const;
export const walkingOptions = [
  { value: "minimal", label: "Minimal walking" },
  { value: "moderate", label: "Moderate walking" },
  { value: "extensive", label: "Extensive walking is fine" },
] as const;

export const defaultProfile: TravelProfile = {
  tripName: "",
  destinations: [],
  departureDate: "",
  returnDate: "",
  travellers: 2,
  companions: "partner",
  startingLocation: "",
  endingLocation: "",
  transport: "undecided",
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
  topInterests: [],
  pace: "balanced",
  adventureLevel: "moderate",
  touristPreference: "mixture",
  dailySchedule: "flexible",
  freeTime: "some",
  styleNotes: "",
  budget: "midrange",
  accommodation: "hotels",
  dailyTravelTime: "1to2",
  walking: "moderate",
  visitedPlaces: "",
  avoidActivities: "",
  additionalInstructions: "",
};

export function optionLabel(options: readonly { value: string; label: string }[], value: string) {
  return options.find((option) => option.value === value)?.label ?? value;
}

export function tripDuration(departure: string, arrival: string) {
  if (!departure || !arrival) return null;
  const nights = (Date.parse(arrival) - Date.parse(departure)) / 86_400_000;
  return Number.isFinite(nights) && nights > 0 ? { nights, days: nights + 1 } : null;
}

export function formatDate(date: string) {
  if (!date) return "Not set yet";
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return "Not set yet";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}
