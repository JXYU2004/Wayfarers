import { z } from "zod";
import {
  itineraryGenerationInputSchema,
  itinerarySchema,
  type ItineraryGenerationInput,
} from "./contract";
import { initialItineraryPrompt } from "./prompt";

export const initialItineraryResponseJsonSchema = z.toJSONSchema(itinerarySchema);

/** Pure preparation, shared by the offline experiment and the server-only provider. */
export function prepareInitialItineraryRequest(input: ItineraryGenerationInput) {
  return {
    instructions: initialItineraryPrompt,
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
