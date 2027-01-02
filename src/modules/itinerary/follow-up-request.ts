import { z } from "zod";
import {
  itineraryChatResponseSchema,
  itineraryFollowUpInputSchema,
  type ItineraryFollowUpInput,
} from "./contract";
import { followUpPrompt, FOLLOW_UP_PROMPT_VERSION } from "./follow-up-prompt";
import { reselectionPrompt, RESELECTION_PROMPT_VERSION } from "./reselection-prompt";

export const itineraryChatInputSchema = itineraryFollowUpInputSchema.options[0];
export type ItineraryChatInput = z.infer<typeof itineraryChatInputSchema>;
export const itineraryReselectionInputSchema = itineraryFollowUpInputSchema.options[1];
export type ItineraryReselectionInput = z.infer<typeof itineraryReselectionInputSchema>;
export function getFollowUpPromptVersion(kind: ItineraryFollowUpInput["kind"]) {
  return kind === "reselection" ? RESELECTION_PROMPT_VERSION : FOLLOW_UP_PROMPT_VERSION;
}
export const followUpResponseJsonSchema = z.toJSONSchema(itineraryChatResponseSchema);

export function prepareFollowUpRequest(input: ItineraryFollowUpInput) {
  const validated = itineraryFollowUpInputSchema.parse(input);
  return {
    instructions: validated.kind === "reselection" ? reselectionPrompt : followUpPrompt,
    input: JSON.stringify(validated),
  };
}

export function measureFollowUpRequest(request: ReturnType<typeof prepareFollowUpRequest>) {
  const serialized = JSON.stringify({ ...request, responseJsonSchema: followUpResponseJsonSchema });
  return { characters: serialized.length, utf8Bytes: new TextEncoder().encode(serialized).length };
}
