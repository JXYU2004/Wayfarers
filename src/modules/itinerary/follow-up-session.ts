import {
  itineraryChatResponseSchema,
  itineraryGenerationInputSchema,
  itinerarySchema,
  type Itinerary,
  type ItineraryGenerationInput,
} from "./contract";
import {
  FOLLOW_UP_SETTINGS,
  ItineraryFollowUpError,
  type FollowUpDiagnostics,
  type FollowUpErrorCode,
  type GenerateItineraryFollowUp,
} from "./follow-up-provider-contract";
import {
  measureFollowUpRequest,
  prepareFollowUpRequest,
  type ItineraryChatInput,
} from "./follow-up-request";

// A provisional experiment ceiling. Every submitted provider attempt, even a failure, counts.
export const MAX_EXPERIMENT_CALLS = 20;
export type FollowUpSessionResult =
  | { kind: "response"; response: ReturnType<typeof itineraryChatResponseSchema.parse> }
  | { kind: "failed"; code: FollowUpErrorCode }
  | { kind: "rejected"; reason: "closed" | "busy" | "blank-message" | "call-limit" };

export function createFollowUpSession(
  seed: ItineraryGenerationInput & { itinerary: Itinerary },
  options: {
    maxCalls: number;
    generate: GenerateItineraryFollowUp;
    onDiagnostics?: (diagnostics: FollowUpDiagnostics) => void;
  },
) {
  if (
    !Number.isInteger(options.maxCalls) ||
    options.maxCalls < 1 ||
    options.maxCalls > MAX_EXPERIMENT_CALLS
  )
    throw new Error(`Choose an experiment call limit from 1 to ${MAX_EXPERIMENT_CALLS}.`);
  const original = itineraryGenerationInputSchema.parse({
    recommendationForm: seed.recommendationForm,
    selectedPlaces: seed.selectedPlaces,
  });
  let itinerary = itinerarySchema.parse(seed.itinerary);
  const conversation: ItineraryChatInput["conversation"] = [];
  let attempts = 0;
  let busy = false;
  let closed = false;

  return {
    snapshot: () =>
      structuredClone({
        itinerary,
        conversation,
        attempts,
        remainingCalls: options.maxCalls - attempts,
        closed,
      }),
    close: () => {
      closed = true;
    },
    async submit(message: string): Promise<FollowUpSessionResult> {
      if (closed) return { kind: "rejected", reason: "closed" };
      if (busy) return { kind: "rejected", reason: "busy" };
      const text = message.trim();
      if (!text) return { kind: "rejected", reason: "blank-message" };
      if (attempts >= options.maxCalls) return { kind: "rejected", reason: "call-limit" };
      const input: ItineraryChatInput = structuredClone({
        ...original,
        kind: "chat",
        itinerary,
        conversation,
        message: text,
      });
      if (
        measureFollowUpRequest(prepareFollowUpRequest(input)).utf8Bytes >
        FOLLOW_UP_SETTINGS.maxInputBytes
      )
        return { kind: "failed", code: "context-limit" };
      attempts++;
      busy = true;
      try {
        const value = await options.generate(input, { onDiagnostics: options.onDiagnostics });
        const parsed = itineraryChatResponseSchema.safeParse(value);
        if (!parsed.success) throw new ItineraryFollowUpError("invalid-response");
        // Closing a session while a request finishes must not accept a late result.
        if (closed) return { kind: "rejected", reason: "closed" };
        if (parsed.data.itinerary !== null) itinerary = parsed.data.itinerary;
        conversation.push({ role: "user", text }, { role: "assistant", text: parsed.data.reply });
        return { kind: "response", response: structuredClone(parsed.data) };
      } catch (error) {
        return {
          kind: "failed",
          code: error instanceof ItineraryFollowUpError ? error.code : "provider",
        };
      } finally {
        busy = false;
      }
    },
  };
}
