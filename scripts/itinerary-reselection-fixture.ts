import baseline from "../docs/stage-3/experiments/initial-baseline.json" with { type: "json" };
import {
  itineraryChatResponseSchema,
  itinerarySelectionSchema,
} from "../src/modules/itinerary/contract";
import { itineraryReselectionInputSchema } from "../src/modules/itinerary/follow-up-request";
import {
  resolveReselectionPlaces,
  reselectionSourceSchema,
} from "../src/modules/itinerary/reselection-source";
import { prepareItineraryFixture } from "./itinerary-fixture";

export const reselectionCaseNames = [
  "reselection-add",
  "reselection-remove",
  "reselection-disjoint",
] as const;
export type ReselectionCaseName = (typeof reselectionCaseNames)[number];

/** Hand-authored structural samples, not generated output or exact quality oracles. */
export function prepareReselectionFixture(caseId: ReselectionCaseName) {
  const { input: original, output: initial } = prepareItineraryFixture(baseline);
  const source = reselectionSourceSchema.parse({
    recommendationId: baseline.source.recommendationId,
    recommendations: baseline.source.recommendations,
  });
  const current = structuredClone(initial);
  current.days[0].date = "2027-04-04";
  current.days[1].date = "2027-04-05";
  current.days[0].food.dinner = "Quiet vegetarian dinner near Kyoto Station.";
  const conversation = [
    {
      role: "user" as const,
      text: "Move the trip one day later and keep dinner quiet near Kyoto Station.",
    },
    {
      role: "assistant" as const,
      text: "The current plan is 4–5 April with a quiet station-area dinner.",
    },
  ];
  const garden = { category: "nature_and_scenery" as const, index: 0 };
  const references =
    caseId === "reselection-add"
      ? [...baseline.selection.selectedPlaces, garden]
      : caseId === "reselection-remove"
        ? [baseline.selection.selectedPlaces[1]]
        : [garden];
  const selection = itinerarySelectionSchema.parse({
    recommendationId: source.recommendationId,
    selectedPlaces: references,
  });
  const input = itineraryReselectionInputSchema.parse({
    recommendationForm: original.recommendationForm,
    selectedPlaces: resolveReselectionPlaces(source, selection),
    itinerary: current,
    conversation,
    kind: "reselection",
    message: null,
  });
  const revised = structuredClone(current);
  if (caseId === "reselection-add") {
    revised.days[0].activities.morning = [
      "Choose a short suitable visit to Kyoto Botanical Gardens, with breaks.",
    ];
    revised.days[0].activities.afternoon = [
      "Visit Nijo Castle at a gentle pace if opening and access arrangements fit.",
    ];
    revised.days[0].food.lunch =
      "Long vegetarian lunch around Nishiki Market; confirm ingredients.";
  } else if (caseId === "reselection-remove") {
    revised.days[0].activities = {
      morning: [
        "Explore a suitable short section of Nishiki Market and check vegetarian ingredients.",
      ],
      afternoon: [],
      evening: [],
    };
  } else {
    revised.days[0].activities = {
      morning: ["Visit a short suitable route at Kyoto Botanical Gardens, with time to rest."],
      afternoon: [],
      evening: [],
    };
    revised.days[0].food.lunch = "Long vegetarian lunch near the chosen garden route.";
    revised.days[0].food.others = [
      "Nishiki Market remains an optional food suggestion if convenient, rather than a selected priority.",
    ];
  }
  revised.days[0].additional_remarks = [
    "Confirm opening/access details and choose transfers and walking compatible with the original preferences.",
  ];
  revised.days[1].activities = { morning: [], afternoon: [], evening: [] };
  revised.days[1].additional_remarks = [
    "Confirm the airport travel window and allow extra transfer buffer without inventing a departure time.",
  ];
  const output = itineraryChatResponseSchema.parse({
    reply:
      "I updated the same plan for the replacement priorities, preserving 4–5 April and the quiet vegetarian dinner.",
    itinerary: revised,
  });
  return {
    input,
    output,
    selection,
    source,
    seed: { ...original, itinerary: current, conversation },
    originalSelection: structuredClone(baseline.selection),
  };
}
