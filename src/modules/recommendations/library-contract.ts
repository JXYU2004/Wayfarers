import { z } from "zod";
import { countries } from "@/modules/travel-profile/contract";
import { recommendationPlaceSchema, recommendationResponseSchema } from "./contract";
import { completedRecommendationSchema, recommendationSummarySchema } from "./read-contract";

export const countrySchema = z.string().refine((country) => countries.includes(country), {
  message: "Choose a country from the list.",
});
export const sourceCategorySchema = recommendationResponseSchema.shape.categories.keyof();
export const bookmarkSourceSchema = z.strictObject({
  generationId: z.uuid(),
  category: sourceCategorySchema,
  index: z.number().int().min(0).max(2_147_483_647),
});
export const historySummarySchema = recommendationSummarySchema.extend({
  destinations: z.array(countrySchema).min(1).max(10),
});
export const historyContentSchema = completedRecommendationSchema.extend({
  destinations: historySummarySchema.shape.destinations,
});
export const savedPlaceSchema = z.strictObject({
  id: z.uuid(),
  country: countrySchema,
  place: recommendationPlaceSchema,
  source: bookmarkSourceSchema.nullable(),
});
export const savePlaceRequestSchema = z.strictObject({
  country: countrySchema,
  place: recommendationPlaceSchema,
  source: bookmarkSourceSchema,
});
export const deletePlaceRequestSchema = z.strictObject({ id: z.uuid() });
export const historyListSchema = z.strictObject({
  ownerId: z.uuid(),
  history: z.array(historySummarySchema).max(3),
});
export const historySelectionSchema = z.strictObject({
  ownerId: z.uuid(),
  recommendation: historyContentSchema.nullable(),
});
export const bookmarkListSchema = z.strictObject({
  ownerId: z.uuid(),
  bookmarks: z.array(savedPlaceSchema),
});
export const savedPlaceResponseSchema = z.strictObject({
  ownerId: z.uuid(),
  bookmark: savedPlaceSchema,
});
export const deletedPlaceResponseSchema = z.strictObject({
  ownerId: z.uuid(),
  id: z.uuid(),
  removed: z.boolean(),
});

export type BookmarkSource = z.infer<typeof bookmarkSourceSchema>;
export type HistorySummary = z.infer<typeof historySummarySchema>;
export type HistoryContent = z.infer<typeof historyContentSchema>;
export type SavedPlace = z.infer<typeof savedPlaceSchema>;
export type SavePlaceRequest = z.infer<typeof savePlaceRequestSchema>;

export function occurrenceKey(source: BookmarkSource) {
  return `${source.generationId}:${source.category}:${source.index}`;
}
