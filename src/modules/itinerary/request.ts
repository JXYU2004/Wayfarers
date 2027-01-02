import { z } from "zod";
import {
  itineraryGenerationInputSchema,
  itineraryGenerationResponseSchema,
  type ItineraryGenerationInput,
} from "./contract";
import { getInitialItineraryPrompt, type InitialItineraryPromptId } from "./prompt";

export const initialItineraryResponseJsonSchema = z.toJSONSchema(itineraryGenerationResponseSchema);

/** Pure preparation, shared by the offline experiment and the server-only provider. */
export function prepareInitialItineraryRequest(
  input: ItineraryGenerationInput,
  prompt: InitialItineraryPromptId = "v1",
) {
  return {
    instructions: getInitialItineraryPrompt(prompt).instructions,
    input: JSON.stringify(itineraryGenerationInputSchema.parse(input)),
  };
}

export function measureInitialItineraryRequest(
  request: ReturnType<typeof prepareInitialItineraryRequest>,
) {
  // A reproducible input-size metric, not a provider token estimate or wire-byte count.
  const serialized = JSON.stringify({
    ...request,
    responseJsonSchema: initialItineraryResponseJsonSchema,
  });
  return {
    characters: serialized.length,
    utf8Bytes: new TextEncoder().encode(serialized).byteLength,
  };
}
