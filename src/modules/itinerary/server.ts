import "server-only";
import {
  ApiError,
  FinishReason,
  GoogleGenAI,
  type GenerateContentResponseUsageMetadata,
} from "@google/genai";
import {
  providerApiKeyRejected,
  providerFailureDetails,
} from "@/modules/recommendations/provider-diagnostics";
import {
  itineraryGenerationInputSchema,
  itineraryGenerationResponseSchema,
  type Itinerary,
  type ItineraryGenerationInput,
} from "./contract";
import {
  INITIAL_ITINERARY_PROMPT_VERSION,
  initialItineraryPrompts,
  getInitialItineraryPrompt,
  type InitialItineraryPromptId,
  type InitialItineraryPromptVersion,
} from "./prompt";
import {
  INITIAL_ITINERARY_PROVIDER_SETTINGS as settings,
  ItineraryGenerationError,
  safeItineraryModel,
  type ItineraryProviderDiagnostics,
  type ItineraryUsage,
} from "./provider-contract";
import {
  initialItineraryResponseJsonSchema,
  measureInitialItineraryRequest,
  prepareInitialItineraryRequest,
} from "./request";

const blockedReasons = new Set([
  FinishReason.SAFETY,
  FinishReason.RECITATION,
  FinishReason.LANGUAGE,
  FinishReason.BLOCKLIST,
  FinishReason.PROHIBITED_CONTENT,
  FinishReason.SPII,
  FinishReason.ESCALATION,
  FinishReason.PUP_LIMITED_DISABLED,
  FinishReason.MODEL_ARMOR,
]);

function safeUsage(
  metadata: GenerateContentResponseUsageMetadata | undefined,
): ItineraryUsage | null {
  if (!metadata) return null;
  const usage: ItineraryUsage = {};
  for (const key of [
    "promptTokenCount",
    "candidatesTokenCount",
    "thoughtsTokenCount",
    "cachedContentTokenCount",
    "totalTokenCount",
  ] as const) {
    const value = metadata[key];
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) usage[key] = value;
  }
  return Object.keys(usage).length ? usage : null;
}

function safeError(error: unknown) {
  if (error instanceof ItineraryGenerationError) return new ItineraryGenerationError(error.code);
  if (error instanceof ApiError) {
    if (
      error.status === 401 ||
      error.status === 403 ||
      (error.status === 400 && providerApiKeyRejected(error))
    )
      return new ItineraryGenerationError("authentication");
    if (error.status === 404) return new ItineraryGenerationError("model-unavailable");
    if (error.status === 429) return new ItineraryGenerationError("rate-limit");
    if (error.status === 408 || error.status === 504)
      return new ItineraryGenerationError("timeout");
  }
  if (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))
    return new ItineraryGenerationError("timeout");
  if (error instanceof TypeError) return new ItineraryGenerationError("network");
  return new ItineraryGenerationError("provider");
}

/** One explicit provider attempt. The caller owns admission, persistence and retries. */
export async function generateInitialItinerary(
  input: ItineraryGenerationInput,
  options: {
    prompt?: InitialItineraryPromptId;
    onDiagnostics?: (diagnostics: ItineraryProviderDiagnostics) => void;
  } = {},
): Promise<Itinerary> {
  const started = performance.now();
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const rawModel = process.env.GEMINI_MODEL?.trim();
  const model = safeItineraryModel(rawModel, apiKey);
  let inputSize: ItineraryProviderDiagnostics["inputSize"] = null;
  let usage: ItineraryUsage | null = null;
  let httpStatus: number | null = null;
  let outcome: ItineraryProviderDiagnostics["outcome"] = "success";
  let promptVersion: InitialItineraryPromptVersion = INITIAL_ITINERARY_PROMPT_VERSION;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();
  try {
    const prompt = options.prompt ?? "v1";
    if (!Object.hasOwn(initialItineraryPrompts, prompt))
      throw new ItineraryGenerationError("invalid-input");
    promptVersion = getInitialItineraryPrompt(prompt).version;
    const validated = itineraryGenerationInputSchema.safeParse(input);
    if (!validated.success) throw new ItineraryGenerationError("invalid-input");
    const request = prepareInitialItineraryRequest(validated.data, prompt);
    inputSize = measureInitialItineraryRequest(request);
    if (!apiKey) throw new ItineraryGenerationError("missing-api-key");
    if (!rawModel) throw new ItineraryGenerationError("missing-model");
    if (!model) throw new ItineraryGenerationError("invalid-model");

    const client = new GoogleGenAI({
      apiKey,
      enterprise: false,
      httpOptions: { apiVersion: settings.apiVersion },
    });
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new ItineraryGenerationError("timeout"));
      }, settings.timeoutMs);
    });
    const response = await Promise.race([
      client.models.generateContent({
        model,
        contents: [{ role: "user", parts: [{ text: request.input }] }],
        config: {
          systemInstruction: request.instructions,
          responseMimeType: "application/json",
          responseJsonSchema: initialItineraryResponseJsonSchema,
          maxOutputTokens: settings.maxOutputTokens,
          automaticContinuation: false,
          abortSignal: controller.signal,
          httpOptions: {
            timeout: settings.timeoutMs,
            retryOptions: { attempts: settings.attempts },
          },
        },
      }),
      deadline,
    ]);
    httpStatus = 200;
    usage = safeUsage(response?.usageMetadata);
    const reason = response?.candidates?.[0]?.finishReason;
    const block = response?.promptFeedback?.blockReason;
    if ((block && block !== "BLOCKED_REASON_UNSPECIFIED") || (reason && blockedReasons.has(reason)))
      throw new ItineraryGenerationError("blocked-response");
    if (reason === FinishReason.MAX_TOKENS || reason === FinishReason.CONTINUATION)
      throw new ItineraryGenerationError("truncated-response");
    if (!response?.candidates?.length) throw new ItineraryGenerationError("empty-response");
    if (response.candidates.length !== 1) throw new ItineraryGenerationError("invalid-response");
    const text = response.text;
    if (!text?.trim()) throw new ItineraryGenerationError("empty-response");
    if (reason !== FinishReason.STOP) throw new ItineraryGenerationError("incomplete-response");
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new ItineraryGenerationError("invalid-json");
    }
    const result = itineraryGenerationResponseSchema.safeParse(parsed);
    if (!result.success) throw new ItineraryGenerationError("invalid-response");
    // Inclusion and feasibility are prompt/quality observations, not coverage gates.
    return result.data;
  } catch (error) {
    const sanitised = safeError(error);
    outcome = sanitised.code;
    httpStatus ??= providerFailureDetails(error).httpStatus ?? null;
    throw sanitised;
  } finally {
    clearTimeout(timer);
    const diagnostics: ItineraryProviderDiagnostics = {
      model,
      promptVersion,
      inputSize,
      elapsedMs: Math.max(0, Math.round(performance.now() - started)),
      usage,
      outcome,
      httpStatus,
    };
    try {
      options.onDiagnostics?.(diagnostics);
    } catch {
      /* An observer cannot alter generation's result. */
    }
  }
}
