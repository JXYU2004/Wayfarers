import { z } from "zod";
import { recommendationResponseSchema } from "../src/modules/recommendations/contract";
import { recommendationFormSchema } from "../src/modules/recommendations/read-contract";
import {
  itineraryGenerationInputSchema,
  itinerarySchema,
  itinerarySelectionSchema,
} from "../src/modules/itinerary/contract";

// Experiment envelope only; this is not a new browser or persistence contract.
const fixtureSchema = z.strictObject({
  source: z.strictObject({
    recommendationId: z.uuid(),
    recommendationForm: recommendationFormSchema,
    recommendations: recommendationResponseSchema,
  }),
  selection: itinerarySelectionSchema,
  output: itinerarySchema,
});

export function prepareItineraryFixture(value: unknown) {
  const fixture = fixtureSchema.parse(value);
  if (fixture.selection.recommendationId !== fixture.source.recommendationId)
    throw new Error("Fixture source mismatch");
  const input = itineraryGenerationInputSchema.parse({
    recommendationForm: fixture.source.recommendationForm,
    selectedPlaces: fixture.selection.selectedPlaces.map((reference) => {
      const place = fixture.source.recommendations.categories[reference.category][reference.index];
      if (!place) throw new Error("Fixture occurrence is unavailable");
      return { reference, place };
    }),
  });
  return { input, output: fixture.output };
}
