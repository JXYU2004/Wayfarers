import { itinerarySchema } from "@/modules/itinerary/contract";
import type { ItineraryPageState } from "@/components/itinerary/ItineraryPage";
import example from "../../../../../docs/stage-3/itinerary-example.json" with { type: "json" };

// Preview fixtures only. They are never a fallback for a saved itinerary.
const itinerary = itinerarySchema.parse(example);
const longItinerary = itinerarySchema.parse({
  days: Array.from({ length: 14 }, (_, index) => ({
    ...itinerary.days[0],
    date: `2027-04-${String(index + 3).padStart(2, "0")}`,
    activities: {
      ...itinerary.days[0].activities,
      morning: [
        ...itinerary.days[0].activities.morning,
        "Take your time in the gardens, with breaks for photographs and a quiet spot to sit. Leave enough flexibility to adjust the visit to the weather and your energy on the day.",
      ],
    },
    food: {
      ...itinerary.days[0].food,
      others: ["Pause for tea near the gardens.", "Pick up a snack for the journey back."],
    },
    accommodations: [
      "Stay near Kyoto Station for convenient transport.",
      "Allow time to check in and settle in before heading out again.",
    ],
    additional_remarks: [
      "This extended sample tests multiple entries, long descriptions and day navigation. Confirm opening hours and transport arrangements before travelling.",
      `Sample wrapping reference: ${"LongUnbrokenSampleReference".repeat(8)}`,
    ],
  })),
});

export type ItineraryPreviewCase = {
  id: string;
  label: string;
  description: string;
  state: ItineraryPageState;
  title?: string;
};

export const itineraryPreviewCases: ItineraryPreviewCase[] = [
  {
    id: "completed",
    label: "Completed itinerary",
    description: "The original checked-in sample, with a completed-state message.",
    state: { kind: "completed", itinerary },
  },
  {
    id: "empty",
    label: "No itinerary yet",
    description: "An empty page with a demonstration-only create action.",
    state: { kind: "empty" },
  },
  {
    id: "loading",
    label: "Initial loading",
    description: "A static loading example. It stays here until you choose another sample.",
    state: { kind: "loading", itinerary: null },
  },
  {
    id: "refreshing",
    label: "Loading · keep existing plan",
    description: "Loading another response keeps the last displayed itinerary readable.",
    state: { kind: "loading", itinerary },
  },
  {
    id: "generating",
    label: "Initial generation in progress",
    description:
      "A static generation example. No generation, polling or automatic completion runs.",
    state: { kind: "generating", itinerary: null },
  },
  {
    id: "updating",
    label: "Generation · keep existing plan",
    description: "An update in progress keeps the last displayed itinerary readable.",
    state: { kind: "generating", itinerary },
  },
  {
    id: "unavailable",
    label: "Unavailable itinerary",
    description: "No content could be displayed. The retry action refers to retrieval.",
    state: { kind: "unavailable", itinerary: null },
  },
  {
    id: "unavailable-retained",
    label: "Unavailable · keep existing plan",
    description: "Unavailable content does not remove the last displayed itinerary.",
    state: { kind: "unavailable", itinerary },
  },
  {
    id: "load-error",
    label: "Recoverable loading error",
    description:
      "Retry loading requests retrieval only. This demo records the callback without sending a request.",
    state: { kind: "error", operation: "retrieval", retryable: true, itinerary: null },
  },
  {
    id: "load-error-retained",
    label: "Loading error · keep existing plan",
    description:
      "A retrieval error leaves the current itinerary readable and its day links available.",
    state: { kind: "error", operation: "retrieval", retryable: true, itinerary },
  },
  {
    id: "generation-error",
    label: "Recoverable generation error",
    description:
      "Retry generation is distinct from retrying retrieval. This demo does not create a new plan.",
    state: { kind: "error", operation: "generation", retryable: true, itinerary: null },
  },
  {
    id: "generation-error-retained",
    label: "Generation error · keep existing plan",
    description: "A failed update keeps the current itinerary available.",
    state: { kind: "error", operation: "generation", retryable: true, itinerary },
  },
  {
    id: "quota",
    label: "Quota refusal · keep existing plan",
    description:
      "A sample refusal with an explicit reset timestamp. It does not check or enforce an allowance.",
    state: { kind: "quota", resetAt: "2027-04-04T00:00:00Z", itinerary },
  },
  {
    id: "quota-no-reset",
    label: "Quota refusal · reset time unknown",
    description:
      "No existing plan and no reset time. The page does not invent a countdown or offer a retry.",
    state: { kind: "quota", resetAt: null, itinerary: null },
  },
  {
    id: "nonretryable-error",
    label: "Error · retry unavailable",
    description:
      "A nonretryable failure offers no retry action. Returning to Discover remains available.",
    state: { kind: "error", operation: "generation", retryable: false, itinerary },
  },
  {
    id: "long-content",
    label: "Long content · 14 sample days",
    description:
      "An extended, hand-authored stress fixture for multiple entries, long words and a scrolling day list.",
    title: "Kyoto and the surrounding countryside, at your own pace.",
    state: { kind: "completed", itinerary: longItinerary },
  },
];
