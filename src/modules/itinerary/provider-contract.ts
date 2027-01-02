import { z } from "zod";
import { INITIAL_ITINERARY_PROMPT_VERSION } from "./prompt";

// Provisional bounded experiment settings; Stage 3.2.6 evaluates production limits.
export const INITIAL_ITINERARY_PROVIDER_SETTINGS = Object.freeze({
  apiVersion: "v1beta" as const,
  timeoutMs: 60_000,
  maxOutputTokens: 8_192,
  attempts: 1,
  automaticContinuation: false,
});

const errorCodes = [
  "invalid-input",
  "missing-api-key",
  "missing-model",
  "invalid-model",
  "authentication",
  "model-unavailable",
  "rate-limit",
  "network",
  "provider",
  "timeout",
  "empty-response",
  "blocked-response",
  "truncated-response",
  "incomplete-response",
  "invalid-json",
  "invalid-response",
] as const;
export const itineraryProviderErrorCodeSchema = z.enum(errorCodes);
export type ItineraryGenerationErrorCode = z.infer<typeof itineraryProviderErrorCodeSchema>;
const messages: Record<ItineraryGenerationErrorCode, string> = {
  "invalid-input": "Initial itinerary input failed the existing Stage 3.1 contract.",
  "missing-api-key": "Set GEMINI_API_KEY privately before live itinerary generation.",
  "missing-model": "Set GEMINI_MODEL to a confirmed API model ID before live itinerary generation.",
  "invalid-model": "GEMINI_MODEL must be a Gemini model ID, without credentials or a URL.",
  authentication: "Gemini rejected the credentials or project permissions.",
  "model-unavailable": "The configured Gemini model is unavailable to this project.",
  "rate-limit": "Gemini rejected the request because of its quota or rate limit.",
  network: "The itinerary provider could not reach Gemini.",
  provider: "The itinerary provider failed. Raw provider details are withheld.",
  timeout: "The itinerary request timed out. No automatic retry was made.",
  "empty-response": "Gemini returned no itinerary text.",
  "blocked-response": "Gemini blocked or refused the itinerary request.",
  "truncated-response": "Gemini did not finish within one response. No continuation was requested.",
  "incomplete-response": "Gemini did not report a complete itinerary response.",
  "invalid-json": "Gemini returned invalid JSON. No repair or retry was attempted.",
  "invalid-response": "Gemini output failed the existing Stage 3.1 itinerary contract.",
};

export class ItineraryGenerationError extends Error {
  constructor(public readonly code: ItineraryGenerationErrorCode) {
    super(messages[code]);
    this.name = "ItineraryGenerationError";
  }
}

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const itineraryUsageSchema = z.object({
  promptTokenCount: count.optional(),
  candidatesTokenCount: count.optional(),
  thoughtsTokenCount: count.optional(),
  cachedContentTokenCount: count.optional(),
  totalTokenCount: count.optional(),
});
export type ItineraryUsage = z.infer<typeof itineraryUsageSchema>;
export const itineraryInputSizeSchema = z.object({ characters: count, utf8Bytes: count });
export const itineraryProviderDiagnosticsSchema = z.object({
  model: z
    .string()
    .regex(/^gemini-[a-z0-9][a-z0-9._-]{0,119}$/)
    .nullable(),
  promptVersion: z.literal(INITIAL_ITINERARY_PROMPT_VERSION),
  inputSize: itineraryInputSizeSchema.nullable(),
  elapsedMs: count,
  usage: itineraryUsageSchema.nullable(),
  outcome: z.enum(["success", ...errorCodes]),
  httpStatus: z.number().int().min(100).max(599).nullable(),
});
export type ItineraryProviderDiagnostics = z.infer<typeof itineraryProviderDiagnosticsSchema>;

export function safeItineraryModel(value: unknown, apiKey?: string) {
  return typeof value === "string" &&
    /^gemini-[a-z0-9][a-z0-9._-]{0,119}$/.test(value) &&
    !(apiKey && value.includes(apiKey))
    ? value
    : null;
}
