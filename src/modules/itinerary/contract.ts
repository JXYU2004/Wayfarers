import { z } from "zod";
import { recommendationPlaceSchema } from "@/modules/recommendations/contract";
import { bookmarkSourceSchema } from "@/modules/recommendations/library-contract";
import { recommendationFormSchema } from "@/modules/recommendations/read-contract";

// Message/token limits will be chosen in Stage 3.2; do not copy Stage 1's notes cap.
const text = z.string().trim().min(1);
const versionNumber = z.number().int().positive();

// 1. Frontend -> backend: the recommendation ID is supplied once for all references.
export const selectedPlaceReferenceSchema = bookmarkSourceSchema.omit({ generationId: true });
const selectedReferences = z.array(selectedPlaceReferenceSchema).min(1);
export const itinerarySelectionSchema = z.strictObject({
  recommendationId: z.uuid(),
  selectedPlaces: selectedReferences,
});

// 2. Frontend -> backend: retries retain their action ID; reselection updates one itinerary.
export const itineraryActionRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("initial"),
    recommendationId: z.uuid(),
    selectionVersion: versionNumber,
    actionId: z.uuid(),
  }),
  z.strictObject({
    kind: z.literal("reselection"),
    itineraryId: z.uuid(),
    versionNumber,
    selectionVersion: versionNumber,
    actionId: z.uuid(),
  }),
]);

// The server verifies source membership and loads these details; browser references are not proof.
export const selectedPlaceSchema = z.strictObject({
  reference: selectedPlaceReferenceSchema,
  place: recommendationPlaceSchema,
});
const selectedPlaces = z.array(selectedPlaceSchema).min(1);

// 3. Backend -> AI: use the source recommendation's original form and verified places.
export const itineraryGenerationInputSchema = z.strictObject({
  recommendationForm: recommendationFormSchema,
  selectedPlaces,
});

// 4. AI -> backend: one row per date, with the five agreed display columns.
const entries = z.array(text);
const daySchema = z.strictObject({
  date: z.iso.date(),
  activities: z.strictObject({ morning: entries, afternoon: entries, evening: entries }),
  food: z.strictObject({
    breakfast: text.nullable(),
    lunch: text.nullable(),
    dinner: text.nullable(),
    others: entries,
  }),
  accommodations: entries,
  additional_remarks: entries,
});
export const itinerarySchema = z.strictObject({
  days: z
    .array(daySchema)
    .min(1)
    .refine(
      (days) => days.every((day, index) => index === 0 || days[index - 1].date < day.date),
      "Itinerary dates must be distinct and in chronological order.",
    ),
});

// 5. Frontend -> backend: the server retrieves the itinerary and verifies its version.
export const itineraryChatRequestSchema = z.strictObject({
  itineraryId: z.uuid(),
  versionNumber,
  actionId: z.uuid(),
  message: text,
});

const conversationMessageSchema = z.strictObject({
  role: z.enum(["user", "assistant"]),
  text,
});
const followUpContext = {
  recommendationForm: recommendationFormSchema.nullable(),
  selectedPlaces: selectedPlaces.nullable(),
  itinerary: itinerarySchema.nullable(),
  conversation: z.array(conversationMessageSchema),
};

// 6. Backend -> AI: missing context values are explicit nulls; no supplied history is [].
// Stage 3.2 must establish context availability and token limits, including any provider-held state.
export const itineraryFollowUpInputSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...followUpContext, kind: z.literal("chat"), message: text }),
  z.strictObject({
    ...followUpContext,
    kind: z.literal("reselection"),
    selectedPlaces,
    message: z.null(),
  }),
]);

// 7. AI -> backend: null means discussion only; a revision reuses the complete itinerary schema.
export const itineraryChatResponseSchema = z.strictObject({
  reply: text,
  itinerary: itinerarySchema.nullable(),
});

const actionScope = { ownerId: z.uuid(), actionId: z.uuid() };
// Failures may occur before an owner/action is verified; never fabricate those identities.
const failureScope = { ownerId: z.uuid().nullable(), actionId: z.uuid().nullable(), message: text };

// 8. Backend -> frontend: completed content is returned only after successful persistence.
// Ownership, input versions and revision advancement need server checks.
export const itineraryOutcomeSchema = z.discriminatedUnion("kind", [
  itinerarySelectionSchema.extend({
    kind: z.literal("saved"),
    ownerId: z.uuid(),
    selectionVersion: versionNumber,
  }),
  z
    .strictObject({
      ...actionScope,
      kind: z.literal("completed"),
      itineraryId: z.uuid(),
      versionNumber,
      reply: text.nullable(),
      itinerary: itinerarySchema.nullable(),
    })
    .refine(
      (result) => result.reply !== null || result.itinerary !== null,
      "A completed action must contain a reply or an itinerary.",
    ),
  z.strictObject({
    ...actionScope,
    kind: z.literal("in-progress"),
    itineraryId: z.uuid().nullable(),
    versionNumber: versionNumber.nullable(),
  }),
  z.strictObject({
    ...failureScope,
    kind: z.literal("invalid-input"),
    fields: z.record(z.string(), text).nullable(),
  }),
  z.strictObject({ ...failureScope, kind: z.literal("stale-version") }),
  z.strictObject({
    ...failureScope,
    kind: z.literal("allowance-exhausted"),
    resetAt: z.iso.datetime({ offset: true }).nullable(),
  }),
  z.strictObject({ ...failureScope, kind: z.literal("unavailable") }),
  z.strictObject({ ...failureScope, kind: z.literal("failed"), retryable: z.boolean() }),
]);

export type SelectedPlaceReference = z.infer<typeof selectedPlaceReferenceSchema>;
export type SelectedPlace = z.infer<typeof selectedPlaceSchema>;
export type ItinerarySelection = z.infer<typeof itinerarySelectionSchema>;
export type ItineraryActionRequest = z.infer<typeof itineraryActionRequestSchema>;
export type ItineraryGenerationInput = z.infer<typeof itineraryGenerationInputSchema>;
export type Itinerary = z.infer<typeof itinerarySchema>;
export type ItineraryChatRequest = z.infer<typeof itineraryChatRequestSchema>;
export type ItineraryFollowUpInput = z.infer<typeof itineraryFollowUpInputSchema>;
export type ItineraryChatResponse = z.infer<typeof itineraryChatResponseSchema>;
export type ItineraryOutcome = z.infer<typeof itineraryOutcomeSchema>;
