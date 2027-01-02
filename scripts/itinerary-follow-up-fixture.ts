import baseline from "../docs/stage-3/experiments/initial-baseline.json" with { type: "json" };
import { itineraryChatResponseSchema } from "../src/modules/itinerary/contract";
import { itineraryChatInputSchema } from "../src/modules/itinerary/follow-up-request";
import { prepareItineraryFixture } from "./itinerary-fixture";

export const followUpCaseNames = ["discussion", "date-change"] as const;
export type FollowUpCaseName = (typeof followUpCaseNames)[number];

/** Two small hand-authored examples, reusing the original sample source and plan. */
export function prepareFollowUpFixture(caseId: FollowUpCaseName) {
  const { input: original, output: itinerary } = prepareItineraryFixture(baseline);
  const revised = structuredClone(itinerary);
  revised.days[0].date = "2027-04-04";
  revised.days[1].date = "2027-04-05";
  const discussion = caseId === "discussion";
  const input = itineraryChatInputSchema.parse({
    ...original,
    kind: "chat",
    itinerary,
    conversation: [],
    message: discussion
      ? "Why did you choose Nishiki Market?"
      : "Shift the whole trip one day later, keeping the same length.",
  });
  const output = itineraryChatResponseSchema.parse({
    reply: discussion
      ? "Nishiki Market matches your food interests; check vegetarian ingredients with vendors."
      : "I shifted the trip to 4–5 April, preserving the original preferences.",
    itinerary: discussion ? null : revised,
  });
  return { input, output };
}
