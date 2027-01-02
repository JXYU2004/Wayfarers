import { z } from "zod";
import type { ItineraryChatResponse, ItineraryFollowUpInput } from "./contract";
import {
  itineraryInputSizeSchema,
  itineraryProviderErrorCodeSchema,
  itineraryUsageSchema,
} from "./provider-contract";
import { FOLLOW_UP_PROMPT_VERSION } from "./follow-up-prompt";
import { RESELECTION_PROMPT_VERSION } from "./reselection-prompt";

// Provisional experiment bounds, not measured production allowances. Revisit in 3.2.6.
export const FOLLOW_UP_SETTINGS = Object.freeze({
  apiVersion: "v1beta" as const,
  timeoutMs: 60_000,
  maxOutputTokens: 8_192,
  maxInputBytes: 65_536,
  attempts: 1,
  automaticContinuation: false,
});

const errorCodeSchema = z.union([itineraryProviderErrorCodeSchema, z.literal("context-limit")]);
export type FollowUpErrorCode = z.infer<typeof errorCodeSchema>;
export class ItineraryFollowUpError extends Error {
  constructor(public readonly code: FollowUpErrorCode) {
    super(`Itinerary follow-up failed (${code}). No automatic retry was made.`);
    this.name = "ItineraryFollowUpError";
  }
}

export const followUpDiagnosticsSchema = z.object({
  model: z
    .string()
    .regex(/^gemini-[a-z0-9][a-z0-9._-]{0,119}$/)
    .nullable(),
  promptVersion: z.enum([FOLLOW_UP_PROMPT_VERSION, RESELECTION_PROMPT_VERSION]),
  inputSize: itineraryInputSizeSchema.nullable(),
  elapsedMs: z.number().int().nonnegative(),
  usage: itineraryUsageSchema.nullable(),
  outcome: z.union([z.literal("success"), errorCodeSchema]),
  httpStatus: z.number().int().min(100).max(599).nullable(),
});
export type FollowUpDiagnostics = z.infer<typeof followUpDiagnosticsSchema>;
export type GenerateItineraryFollowUp = (
  input: ItineraryFollowUpInput,
  options?: { onDiagnostics?: (diagnostics: FollowUpDiagnostics) => void },
) => Promise<ItineraryChatResponse>;
