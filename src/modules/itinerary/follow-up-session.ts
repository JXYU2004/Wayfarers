import {
  itineraryChatResponseSchema,
  itineraryGenerationInputSchema,
  itinerarySchema,
  type Itinerary,
  type ItineraryGenerationInput,
  type ItineraryFollowUpInput,
  type ItinerarySelection,
} from "./contract";
import {
  reselectionSourceSchema,
  resolveReselectionPlaces,
  type ReselectionSource,
} from "./reselection-source";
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
  itineraryChatInputSchema,
} from "./follow-up-request";

// A provisional experiment ceiling. Every submitted provider attempt, even a failure, counts.
export const MAX_EXPERIMENT_CALLS = 20;
export type FollowUpSessionResult =
  | { kind: "response"; response: ReturnType<typeof itineraryChatResponseSchema.parse> }
  | { kind: "failed"; code: FollowUpErrorCode }
  | {
      kind: "rejected";
      reason:
        | "closed"
        | "busy"
        | "blank-message"
        | "call-limit"
        | "source-unavailable"
        | "invalid-selection";
    };

export function createFollowUpSession(
  seed: ItineraryGenerationInput & {
    itinerary: Itinerary;
    conversation?: ItineraryChatInput["conversation"];
  },
  options: {
    maxCalls: number;
    generate: GenerateItineraryFollowUp;
    onDiagnostics?: (diagnostics: FollowUpDiagnostics) => void;
    selectionSource?: ReselectionSource;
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
  const conversation = itineraryChatInputSchema.shape.conversation.parse(seed.conversation ?? []);
  let selectedPlaces = original.selectedPlaces;
  const source = options.selectionSource
    ? reselectionSourceSchema.parse(options.selectionSource)
    : null;
  if (source) {
    const resolved = resolveReselectionPlaces(source, {
      recommendationId: source.recommendationId,
      selectedPlaces: selectedPlaces.map((item) => item.reference),
    });
    if (JSON.stringify(resolved) !== JSON.stringify(selectedPlaces))
      throw new Error("Initial selection does not match the bound source");
  }
  let attempts = 0;
  let busy = false;
  let closed = false;

  async function execute(value: ItineraryFollowUpInput): Promise<FollowUpSessionResult> {
    const action = structuredClone(value);
    if (
      measureFollowUpRequest(prepareFollowUpRequest(action)).utf8Bytes >
      FOLLOW_UP_SETTINGS.maxInputBytes
    )
      return { kind: "failed", code: "context-limit" };
    attempts++;
    busy = true;
    try {
      const value = await options.generate(structuredClone(action), {
        onDiagnostics: options.onDiagnostics,
      });
      const parsed = itineraryChatResponseSchema.safeParse(value);
      if (!parsed.success) throw new ItineraryFollowUpError("invalid-response");
      if (closed) return { kind: "rejected", reason: "closed" };
      if (parsed.data.itinerary !== null) {
        itinerary = parsed.data.itinerary;
        if (action.kind === "reselection") selectedPlaces = action.selectedPlaces;
      }
      if (action.kind === "chat") conversation.push({ role: "user", text: action.message });
      // Reselection is a structured action, never a fabricated user utterance.
      conversation.push({ role: "assistant", text: parsed.data.reply });
      return { kind: "response", response: structuredClone(parsed.data) };
    } catch (error) {
      return {
        kind: "failed",
        code: error instanceof ItineraryFollowUpError ? error.code : "provider",
      };
    } finally {
      busy = false;
    }
  }

  return {
    snapshot: () =>
      structuredClone({
        itinerary,
        selectedPlaces,
        recommendationId: source?.recommendationId ?? null,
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
        recommendationForm: original.recommendationForm,
        selectedPlaces,
        kind: "chat",
        itinerary,
        conversation,
        message: text,
      });
      return execute(input);
    },
    async reselect(selection: ItinerarySelection): Promise<FollowUpSessionResult> {
      if (closed) return { kind: "rejected", reason: "closed" };
      if (busy) return { kind: "rejected", reason: "busy" };
      if (attempts >= options.maxCalls) return { kind: "rejected", reason: "call-limit" };
      if (!source) return { kind: "rejected", reason: "source-unavailable" };
      let replacement: ItineraryGenerationInput["selectedPlaces"];
      try {
        replacement = resolveReselectionPlaces(source, selection);
      } catch {
        return { kind: "rejected", reason: "invalid-selection" };
      }
      return execute({
        recommendationForm: original.recommendationForm,
        selectedPlaces: replacement,
        itinerary,
        conversation,
        kind: "reselection",
        message: null,
      });
    },
  };
}
