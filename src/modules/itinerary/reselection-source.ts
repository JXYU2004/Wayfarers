import { z } from "zod";
import { recommendationResponseSchema } from "@/modules/recommendations/contract";
import { itinerarySelectionSchema, selectedPlaceSchema, type ItinerarySelection } from "./contract";

// An explicitly bound experiment catalogue, not proof of browser ownership.
export const reselectionSourceSchema = z.strictObject({
  recommendationId: z.uuid(),
  recommendations: recommendationResponseSchema,
});
export type ReselectionSource = z.infer<typeof reselectionSourceSchema>;

export function resolveReselectionPlaces(source: ReselectionSource, value: ItinerarySelection) {
  const selection = itinerarySelectionSchema.parse(value);
  if (selection.recommendationId !== source.recommendationId)
    throw new Error("Selection source mismatch");
  return selection.selectedPlaces.map((reference) => {
    const place = source.recommendations.categories[reference.category][reference.index];
    if (!place) throw new Error("Selection occurrence unavailable");
    return selectedPlaceSchema.parse({ reference, place });
  });
}
