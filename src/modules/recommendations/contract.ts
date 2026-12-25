import { z } from "zod";

const text = z.string().trim().min(1);
const placeSchema = z.strictObject({
  place_name: text,
  tags: z.array(text),
  description: text,
  personalised_reason: text,
});

export { placeSchema as recommendationPlaceSchema };

export const recommendationResponseSchema = z.strictObject({
  categories: z.strictObject({
    nature_and_scenery: z.array(placeSchema),
    food_and_drinks: z.array(placeSchema),
    culture_and_heritage: z.array(placeSchema),
    attractions_and_sightseeing: z.array(placeSchema),
    adventure_and_activities: z.array(placeSchema),
    shopping_and_entertainment: z.array(placeSchema),
    relaxation_and_leisure: z.array(placeSchema),
    hidden_gems_and_local_experiences: z.array(placeSchema),
  }),
});

export type RecommendationResponse = z.infer<typeof recommendationResponseSchema>;
