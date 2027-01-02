import { z } from "zod";
import { itineraryChatResponseSchema, itineraryFollowUpInputSchema } from "./contract";
import { followUpPrompt } from "./follow-up-prompt";

// This operation handles typed chat only. Reselection is evaluated separately in 3.2.4.
export const itineraryChatInputSchema = itineraryFollowUpInputSchema.options[0];
export type ItineraryChatInput = z.infer<typeof itineraryChatInputSchema>;
export const followUpResponseJsonSchema = z.toJSONSchema(itineraryChatResponseSchema);

export function prepareFollowUpRequest(input: ItineraryChatInput) {
  return {
    instructions: followUpPrompt,
    input: JSON.stringify(itineraryChatInputSchema.parse(input)),
  };
}

export function measureFollowUpRequest(request: ReturnType<typeof prepareFollowUpRequest>) {
  const serialized = JSON.stringify({ ...request, responseJsonSchema: followUpResponseJsonSchema });
  return { characters: serialized.length, utf8Bytes: new TextEncoder().encode(serialized).length };
}
