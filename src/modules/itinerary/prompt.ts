import {
  INITIAL_ITINERARY_PROMPT_VERSION as v1Version,
  initialItineraryPrompt as v1,
} from "./prompts/initial-v1";
import {
  INITIAL_ITINERARY_V2_PROMPT_VERSION as v2Version,
  initialItineraryV2Prompt as v2,
} from "./prompts/initial-v2";
import {
  INITIAL_ITINERARY_V3_PROMPT_VERSION as v3Version,
  initialItineraryV3Prompt as v3,
} from "./prompts/initial-v3";
import {
  INITIAL_ITINERARY_V4_PROMPT_VERSION as v4Version,
  initialItineraryV4Prompt as v4,
} from "./prompts/initial-v4";
import {
  INITIAL_ITINERARY_V5_PROMPT_VERSION as v5Version,
  initialItineraryV5Prompt as v5,
} from "./prompts/initial-v5";

export const initialItineraryPrompts = {
  v1: { version: v1Version, instructions: v1 },
  v2: { version: v2Version, instructions: v2 },
  v3: { version: v3Version, instructions: v3 },
  v4: { version: v4Version, instructions: v4 },
  v5: { version: v5Version, instructions: v5 },
} as const;
export type InitialItineraryPromptId = keyof typeof initialItineraryPrompts;
export type InitialItineraryPromptVersion =
  (typeof initialItineraryPrompts)[InitialItineraryPromptId]["version"];
export const INITIAL_ITINERARY_PROMPT_VERSIONS = [
  v1Version,
  v2Version,
  v3Version,
  v4Version,
  v5Version,
] as const;

// Retain the #66 default until the candidate has live observations and human review.
export const INITIAL_ITINERARY_PROMPT_VERSION = v1Version;
export const initialItineraryPrompt = v1;

export function getInitialItineraryPrompt(id: InitialItineraryPromptId = "v1") {
  if (!Object.hasOwn(initialItineraryPrompts, id))
    throw new Error("Unknown initial itinerary prompt");
  return initialItineraryPrompts[id];
}
