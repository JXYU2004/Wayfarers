import "server-only";
import { ApiError, FinishReason, GoogleGenAI } from "@google/genai";
import {
  providerApiKeyRejected,
  providerFailureDetails,
} from "@/modules/recommendations/provider-diagnostics";
import { itineraryChatResponseSchema } from "./contract";
import { itineraryUsageSchema, safeItineraryModel } from "./provider-contract";
import {
  FOLLOW_UP_SETTINGS as settings,
  ItineraryFollowUpError,
  type FollowUpDiagnostics,
  type GenerateItineraryFollowUp,
} from "./follow-up-provider-contract";
import {
  followUpResponseJsonSchema,
  measureFollowUpRequest,
  prepareFollowUpRequest,
  getFollowUpPromptVersion,
} from "./follow-up-request";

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

function safeError(error: unknown): ItineraryFollowUpError {
  if (error instanceof ItineraryFollowUpError) return new ItineraryFollowUpError(error.code);
  if (error instanceof ApiError) {
    if (
      [401, 403].includes(error.status) ||
      (error.status === 400 && providerApiKeyRejected(error))
    )
      return new ItineraryFollowUpError("authentication");
    if (error.status === 404) return new ItineraryFollowUpError("model-unavailable");
    if (error.status === 429) return new ItineraryFollowUpError("rate-limit");
    if ([408, 504].includes(error.status)) return new ItineraryFollowUpError("timeout");
  }
  if (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))
    return new ItineraryFollowUpError("timeout");
  if (error instanceof TypeError) return new ItineraryFollowUpError("network");
  return new ItineraryFollowUpError("provider");
}

/** One stateless follow-up attempt; callers own context retrieval, persistence and admission. */
export const generateItineraryFollowUp: GenerateItineraryFollowUp = async (input, options = {}) => {
  const started = performance.now();
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const rawModel = process.env.GEMINI_MODEL?.trim();
  const model = safeItineraryModel(rawModel, apiKey);
  let inputSize: FollowUpDiagnostics["inputSize"] = null;
  let usage: FollowUpDiagnostics["usage"] = null;
  let outcome: FollowUpDiagnostics["outcome"] = "success";
  let httpStatus: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const promptVersion = getFollowUpPromptVersion(input?.kind);
  const controller = new AbortController();
  try {
    let request: ReturnType<typeof prepareFollowUpRequest>;
    try {
      request = prepareFollowUpRequest(input);
    } catch {
      throw new ItineraryFollowUpError("invalid-input");
    }
    inputSize = measureFollowUpRequest(request);
    if (inputSize.utf8Bytes > settings.maxInputBytes)
      throw new ItineraryFollowUpError("context-limit");
    if (!apiKey) throw new ItineraryFollowUpError("missing-api-key");
    if (!rawModel) throw new ItineraryFollowUpError("missing-model");
    if (!model) throw new ItineraryFollowUpError("invalid-model");
    const client = new GoogleGenAI({
      apiKey,
      enterprise: false,
      httpOptions: { apiVersion: settings.apiVersion },
    });
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new ItineraryFollowUpError("timeout"));
      }, settings.timeoutMs);
    });
    const response = await Promise.race([
      client.models.generateContent({
        model,
        contents: [{ role: "user", parts: [{ text: request.input }] }],
        config: {
          systemInstruction: request.instructions,
          responseMimeType: "application/json",
          responseJsonSchema: followUpResponseJsonSchema,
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
    if (response?.usageMetadata) {
      const counts: Record<string, number> = {};
      for (const [key, value] of Object.entries(response.usageMetadata)) {
        if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
          counts[key] = value;
      }
      const parsed = itineraryUsageSchema.parse(counts);
      usage = Object.keys(parsed).length ? parsed : null;
    }
    const reason = response?.candidates?.[0]?.finishReason;
    const block = response?.promptFeedback?.blockReason;
    if (block && block !== "BLOCKED_REASON_UNSPECIFIED")
      throw new ItineraryFollowUpError("blocked-response");
    if (reason === FinishReason.MAX_TOKENS || reason === FinishReason.CONTINUATION)
      throw new ItineraryFollowUpError("truncated-response");
    if (!response?.candidates?.length) throw new ItineraryFollowUpError("empty-response");
    if (response.candidates.length !== 1) throw new ItineraryFollowUpError("invalid-response");
    if (reason && blockedReasons.has(reason)) throw new ItineraryFollowUpError("blocked-response");
    if (reason !== FinishReason.STOP) throw new ItineraryFollowUpError("incomplete-response");
    const text = response.text;
    if (!text?.trim()) throw new ItineraryFollowUpError("empty-response");
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new ItineraryFollowUpError("invalid-json");
    }
    const result = itineraryChatResponseSchema.safeParse(parsed);
    if (!result.success) throw new ItineraryFollowUpError("invalid-response");
    return result.data;
  } catch (error) {
    const safe = safeError(error);
    outcome = safe.code;
    httpStatus ??= providerFailureDetails(error).httpStatus ?? null;
    throw safe;
  } finally {
    clearTimeout(timer);
    try {
      options.onDiagnostics?.({
        model,
        promptVersion,
        inputSize,
        elapsedMs: Math.max(0, Math.round(performance.now() - started)),
        usage,
        outcome,
        httpStatus,
      });
    } catch {
      /* Observers cannot change the provider result. */
    }
  }
};
