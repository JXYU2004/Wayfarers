/**
 * Stage 3 itinerary contracts
 *
 * Frontend -> backend requests support four user actions:
 * 1. Selection: read or change the places selected from a recommendation.
 * 2. Generation: create an itinerary, replacing the current one if the source differs.
 * 3. Update: revise the current itinerary using selections from the same recommendation.
 * 4. Chat: send a message about the current itinerary.
 *
 * Frontend -> backend: Generation and Update share itineraryGenerationRequestSchema;
 * the backend chooses the operation from saved state.
 * Backend -> AI: Generation and Update have separate input contracts.
 * These actions are not a count of schemas. The schemas below define
 * requests, supporting data, backend -> AI inputs, AI outputs and browser responses.
 *
 * Selection may be empty. Generation and updates identify a saved selection;
 * the backend must load it and require at least one place before calling AI.
 */
import { z } from "zod";
import { recommendationPlaceSchema } from "@/modules/recommendations/contract";
import { sourceCategorySchema } from "@/modules/recommendations/library-contract";
import { recommendationFormSchema } from "@/modules/recommendations/read-contract";

// Shared request/response text. Message/token limits belong to Stage 3.2, not Stage 1's notes cap.
const text = z.string().trim().min(1);
// Both content counters are positive integers; they advance independently of schema/format versions.
const positiveVersion = z.number().int().positive();

// Selection data used by selection requests/responses to locate places before resolving their JSON.
// selectedPlace: a single place selected from a recommendation.
// reference: its category/index within that recommendation; the enclosing selection supplies recommendationId.
export const selectedPlaceReferenceSchema = z.strictObject({
  category: sourceCategorySchema,
  index: z.number().int().min(0).max(2_147_483_647),
});
// Selection data: a reference list may be empty while editing or after clearing.
const selectedReferences = z.array(selectedPlaceReferenceSchema);
// Complete selection data used by fixtures; read/change requests below have their own shapes.
// The recommendation ID is supplied once for all references.
export const itinerarySelectionSchema = z.strictObject({
  recommendationId: z.uuid(),
  selectedPlaces: selectedReferences,
});

// Selection read request (frontend -> backend): GET /api/itinerary/selection.
// Identify the recommendation whose saved selection to retrieve.
// selectedPlaces is returned by the backend, so it is not part of this request.
export const selectionReadRequestSchema = z.strictObject({
  recommendationId: z.uuid(),
});
// Selection change request's nested edit: set membership (selected: true adds, false removes),
// or clear all selected places with { kind: "clear" }.
export const selectionChangeSchema = z.discriminatedUnion("kind", [
  selectedPlaceReferenceSchema.extend({ kind: z.literal("set"), selected: z.boolean() }),
  z.strictObject({ kind: z.literal("clear") }),
]);
// Selection change request (frontend -> backend): POST /api/itinerary/selection.
// Pair the edit with the recommendation ID whose selection to change.
// recommendationId is supplied once at the request level; the category/index in change refers to that recommendation.
export const selectionChangeRequestSchema = selectionReadRequestSchema.extend({
  change: selectionChangeSchema,
});
// Selection response (backend -> frontend): returned by both the read and change requests.
// Contains the confirmed selection, its version and the verified owner.
export const savedSelectionSchema = selectionReadRequestSchema.extend({
  ownerId: z.uuid(),
  // Versions the selected-place list. Meaningful selection edits advance it.
  // Generation captures/rechecks it internally to detect edits made while AI is running.
  selectionVersion: positiveVersion,
  selectedPlaces: z.array(selectedPlaceReferenceSchema),
});
export type SelectionChange = z.infer<typeof selectionChangeSchema>;
export type SelectionChangeRequest = z.infer<typeof selectionChangeRequestSchema>;
export type SavedSelection = z.infer<typeof savedSelectionSchema>;

// Generation/update/chat request fields. Delivery retries keep the same actionId.
const itineraryAction = { actionId: z.uuid() };

// Generation/Update request (frontend -> backend): recommendation, confirmed selection version and action ID.
// The backend loads its saved selection and the owner's current itinerary; Generation also loads the original form.
// No itinerary means initial generation; the same source means Update; a different source means replacement.
// Compare the submitted selectionVersion with the DB before admitting work; reject stale selections.
// Capture itineraryVersion internally and recheck both versions before saving; neither is sent to AI.
// It validates the AI output, saves it, then returns the saved result. Failure preserves the existing plan.
export const itineraryGenerationRequestSchema = z.strictObject({
  ...itineraryAction,
  recommendationId: z.uuid(),
  // Expected saved-list version confirmed by this browser, not an itinerary or file-format version.
  selectionVersion: positiveVersion,
});

// AI input and future itinerary storage use full place JSON, without category/index reference wrappers.
// The backend resolves the owned selection first; Stage 3.4 saves independent copies with the itinerary.
// AI Generation/Update requires at least one place, for both first and later generations.
// Chat does not send selected places or the original form.
const selectedPlacesForGeneration = z.array(recommendationPlaceSchema).min(1);

// Generation AI input data (backend -> AI): original form and verified place JSON for initial/replacement work.
// This schema validates the data only. prepareInitialItineraryRequest() in request.ts separately adds
// the predefined instructions from prompt.ts (default: v1); prompt text is not validated by this schema.
// Each generation saves independent copies of these inputs in Stage 3.4; indexes alone are not enough.
export const itineraryGenerationInputSchema = z.strictObject({
  recommendationForm: recommendationFormSchema,
  selectedPlaces: selectedPlacesForGeneration,
});

// Generation/update/chat itinerary output: descriptive lists within each day.
const entries = z.array(text);
// Generation/update/chat itinerary output: one date with the five agreed display columns.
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
// Shared itinerary content for AI responses, saved plans and JSON files.
export const itinerarySchema = z.strictObject({
  days: z
    .array(daySchema)
    .min(1)
    .refine(
      (days) => days.every((day, index) => index === 0 || days[index - 1].date < day.date),
      "Itinerary dates must be distinct and in chronological order.",
    ),
});

// Itinerary JSON export/import (app <-> file): share this shape for download and upload.
// Plan content only; form/place snapshots, conversation and owner/source IDs are not included.
// Import updates the current owned itinerary/chat and retains its context/history; it cannot create a new chat.
// Stage 3.6 validates file size; Stage 3.4 must save imports for the verified owner without an AI call.
export const itineraryFileSchema = z.strictObject({
  // File format version, independent of selectionVersion and itineraryVersion.
  formatVersion: z.literal(1),
  itinerary: itinerarySchema,
});

// Chat request (frontend -> backend): submit a message for the identified itinerary/version.
// The server retrieves the itinerary and verifies its version.
export const itineraryChatRequestSchema = z.strictObject({
  ...itineraryAction,
  itineraryId: z.uuid(),
  // Versions the itinerary this message refers to, independently of the selected-place list.
  itineraryVersion: positiveVersion,
  message: text,
});

// Chat/update AI requests: one previous user or assistant message.
const conversationMessageSchema = z.strictObject({
  role: z.enum(["user", "assistant"]),
  text,
});
// Chat/update AI requests: ordered history, shared privately by both input variants.
// The backend loads owned history; browser requests do not supply it.
// One conversation belongs to each itinerary, identified by itineraryId; there is no separate conversationId.
const conversationSchema = z.array(conversationMessageSchema);
// Chat/update AI requests share the required current itinerary and conversation history ([] when empty).
// The original form is only sent for Generation; Update separately supplies the new selected places.
// Stage 3.2 establishes context availability and token limits, including any provider-held state.
const followUpContext = {
  itinerary: itinerarySchema,
  conversation: conversationSchema,
};

// Chat AI request (backend -> AI): current itinerary/history and the user's message, without form/place inputs.
export const itineraryChatInputSchema = z.strictObject({
  ...followUpContext,
  kind: z.literal("chat"),
  message: text,
});

// Update AI request (backend -> AI): revise the current itinerary using updated selections
// from the same recommendation. Send the current itinerary/history and resolved new places, without the original form.
// Validate the AI response with itinerarySelectionUpdateResponseSchema, not itineraryChatResponseSchema.
export const itinerarySelectionUpdateInputSchema = z.strictObject({
  ...followUpContext,
  kind: z.literal("reselection"),
  selectedPlaces: selectedPlacesForGeneration,
  message: z.null(),
});

// AI -> backend response contracts

// Generation: complete itinerary, without a reply envelope.
export const itineraryGenerationResponseSchema = itinerarySchema;

// Selection-based Update: complete revised itinerary, without a reply envelope.
export const itinerarySelectionUpdateResponseSchema = itinerarySchema;

// Chat: required reply plus a complete revised itinerary, or null for discussion only.
export const itineraryChatResponseSchema = z.strictObject({
  reply: text,
  itinerary: itinerarySchema.nullable(),
});

const actionScope = { ownerId: z.uuid(), actionId: z.uuid() };
// Failures may occur before an owner/action is verified; never fabricate those identities.
const failureScope = { ownerId: z.uuid().nullable(), actionId: z.uuid().nullable(), message: text };

// Selection/generation/update/chat responses (backend -> frontend): action outcomes and failures.
// Completed content is returned only after successful persistence.
// Ownership, input versions and revision advancement need server checks.
// Generation/Update handlers must include an itinerary; reply-only completion is reserved for Chat.
export const itineraryOutcomeSchema = z.discriminatedUnion("kind", [
  savedSelectionSchema.extend({
    kind: z.literal("saved"),
  }),
  z
    .strictObject({
      ...actionScope,
      kind: z.literal("completed"),
      itineraryId: z.uuid(),
      // Advances when an itinerary revision is successfully saved; discussion alone does not advance it.
      itineraryVersion: positiveVersion,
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
    itineraryVersion: positiveVersion.nullable(),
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

// Generation/update lookup response (backend -> frontend): metadata for the Generate/Update button.
// Matching recommendation IDs mean Update. A different source means Generate a replacement.
// null means a successful lookup found no itinerary; a failed lookup must return an error instead.
export const currentItineraryResponseSchema = z.strictObject({
  ownerId: z.uuid(),
  itinerary: z
    .strictObject({
      itineraryId: z.uuid(),
      recommendationId: z.uuid(),
      itineraryVersion: positiveVersion,
    })
    .nullable(),
});

export type SelectedPlaceReference = z.infer<typeof selectedPlaceReferenceSchema>;
export type SelectedPlace = z.infer<typeof recommendationPlaceSchema>;
export type ItinerarySelection = z.infer<typeof itinerarySelectionSchema>;
export type ItineraryGenerationRequest = z.infer<typeof itineraryGenerationRequestSchema>;
export type ItineraryGenerationInput = z.infer<typeof itineraryGenerationInputSchema>;
export type Itinerary = z.infer<typeof itinerarySchema>;
export type ItineraryFile = z.infer<typeof itineraryFileSchema>;
export type ItineraryChatRequest = z.infer<typeof itineraryChatRequestSchema>;
export type ItineraryChatInput = z.infer<typeof itineraryChatInputSchema>;
export type ItinerarySelectionUpdateInput = z.infer<typeof itinerarySelectionUpdateInputSchema>;
export type ItineraryChatResponse = z.infer<typeof itineraryChatResponseSchema>;
export type ItineraryOutcome = z.infer<typeof itineraryOutcomeSchema>;
export type CurrentItineraryResponse = z.infer<typeof currentItineraryResponseSchema>;
