import "server-only";
import { ApiError, FinishReason, GoogleGenAI } from "@google/genai";
import type { GenerateContentResponseUsageMetadata } from "@google/genai";
import { z } from "zod";
import type { TravelProfile } from "@/modules/travel-profile/contract";
import { recommendationResponseSchema } from "./contract";
import type { RecommendationResponse } from "./contract";
import { prepareRecommendationRequest } from "./request";
import type { RecommendationErrorCode } from "./provider-error-contract";

export type { RecommendationErrorCode } from "./provider-error-contract";

const TIMEOUT_MS = 60_000;
export const MAX_OUTPUT_TOKENS = 4_096;
// Convert once so token counting can reuse the same schema as generation.
const responseJsonSchema = z.toJSONSchema(recommendationResponseSchema);
const usageFields = [
  "promptTokenCount",
  "candidatesTokenCount",
  "thoughtsTokenCount",
  "cachedContentTokenCount",
  "totalTokenCount",
] as const;

export class RecommendationGenerationError extends Error {
  constructor(
    public readonly code: RecommendationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "RecommendationGenerationError";
  }
}

export interface GenerationDiagnostics {
  model: string;
  elapsedMs: number;
  outcome: "success" | RecommendationErrorCode;
  usage?: Partial<Record<(typeof usageFields)[number], number>>;
}

function configuration() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL?.trim();
  if (!apiKey)
    throw new RecommendationGenerationError(
      "missing-api-key",
      "Set GEMINI_API_KEY privately before generating recommendations.",
    );
  if (!model)
    throw new RecommendationGenerationError(
      "missing-model",
      "Set GEMINI_MODEL to a confirmed API model ID before generating recommendations.",
    );
  // Keep accidental credentials, URLs and arbitrary text out of model diagnostics.
  if (!/^gemini-[a-z0-9][a-z0-9._-]{0,119}$/.test(model) || model.includes(apiKey))
    throw new RecommendationGenerationError(
      "invalid-model",
      "GEMINI_MODEL must contain a Gemini API model ID, not credentials or a URL.",
    );
  return { apiKey, model };
}

function safeUsage(metadata: GenerateContentResponseUsageMetadata | undefined) {
  if (!metadata) return undefined;
  const usage: NonNullable<GenerationDiagnostics["usage"]> = {};
  for (const field of usageFields) {
    const value = metadata[field];
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
      usage[field] = value;
  }
  return Object.keys(usage).length ? usage : undefined;
}

function safeError(error: unknown): RecommendationGenerationError {
  if (error instanceof RecommendationGenerationError) return error;
  if (error instanceof ApiError) {
    if (
      error.status === 401 ||
      error.status === 403 ||
      (error.status === 400 && /api[_ -]?key|API_KEY_INVALID/i.test(error.message))
    )
      return new RecommendationGenerationError(
        "authentication",
        "Gemini rejected the credentials or project permissions. Check the key and project access privately.",
      );
    if (error.status === 404)
      return new RecommendationGenerationError(
        "model-unavailable",
        "The configured Gemini model was not found or is unavailable to this project.",
      );
    if (error.status === 429)
      return new RecommendationGenerationError(
        "rate-limit",
        "Gemini quota or rate limit reached. Check AI Studio limits before retrying manually.",
      );
    if (error.status === 408 || error.status === 504)
      return new RecommendationGenerationError(
        "timeout",
        "The Gemini request timed out. No automatic retry was made.",
      );
    return new RecommendationGenerationError(
      "provider",
      "Gemini rejected the request or its service is unavailable. Check model compatibility and service status before retrying.",
    );
  }
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError"))
    return new RecommendationGenerationError(
      "timeout",
      "The Gemini request timed out. No automatic retry was made.",
    );
  if (error instanceof TypeError)
    return new RecommendationGenerationError(
      "network",
      "Could not reach Gemini. Check the network connection before retrying manually.",
    );
  // Never retain raw SDK errors as causes: they can contain credentials or request data.
  return new RecommendationGenerationError(
    "provider",
    "The Gemini request failed. No automatic retry was made.",
  );
}

/** Count a prepared request before admission; no generation or quota mutation. */
export async function countRecommendationInputTokens(
  request: ReturnType<typeof prepareRecommendationRequest>,
): Promise<number> {
  const { apiKey, model } = configuration();
  try {
    // Google's countTokens is free and does not generate output or spend the user's allowance.
    // REST accepts the full request; the installed Developer API SDK counter rejects
    // system instructions and generation config. Include the same schema as generation.
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:countTokens`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        body: JSON.stringify({
          generateContentRequest: {
            model: `models/${model}`,
            contents: [{ role: "user", parts: [{ text: request.input }] }],
            systemInstruction: { parts: [{ text: request.instructions }] },
            generationConfig: {
              responseMimeType: "application/json",
              responseJsonSchema,
              candidateCount: 1,
              maxOutputTokens: MAX_OUTPUT_TOKENS,
            },
          },
        }),
      },
    );
    if (!response.ok) {
      // Inspect only to classify; never retain or return the provider's raw body.
      let invalidKey = false;
      if (response.status === 400) {
        const body: unknown = await response.json().catch(() => null);
        const parsed = z
          .object({
            error: z.object({
              message: z.string().optional(),
              details: z.array(z.object({ reason: z.string().optional() })).optional(),
            }),
          })
          .safeParse(body);
        if (parsed.success) {
          invalidKey =
            /api[_ -]?key|API_KEY_INVALID/i.test(parsed.data.error.message ?? "") ||
            (parsed.data.error.details?.some((detail) => detail.reason?.startsWith("API_KEY_")) ??
              false);
        }
      }
      throw new ApiError({
        status: response.status,
        message: invalidKey ? "API_KEY_INVALID" : "Token counting failed",
      });
    }
    const count = z
      .object({ totalTokens: z.number().int().positive() })
      .safeParse(await response.json());
    if (!count.success)
      throw new RecommendationGenerationError(
        "invalid-token-count",
        "Gemini did not return a valid input-token count. Generation cannot proceed.",
      );
    return count.data.totalTokens;
  } catch (error) {
    throw safeError(error);
  }
}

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

/** Accept a validated TravelProfile; return only the existing Stage 2.1 response. */
export async function generateRecommendations(
  profile: TravelProfile,
  options: { onDiagnostics?: (diagnostics: GenerationDiagnostics) => void } = {},
): Promise<RecommendationResponse> {
  const { apiKey, model } = configuration();
  const started = performance.now();
  let outcome: GenerationDiagnostics["outcome"] = "success";
  let usage: GenerationDiagnostics["usage"];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();

  try {
    const { instructions, input } = prepareRecommendationRequest(profile);
    // Client construction is deferred until configuration is valid and generation is requested.
    const client = new GoogleGenAI({ apiKey, enterprise: false });
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(
          new RecommendationGenerationError(
            "timeout",
            "The Gemini request exceeded 60 seconds. No automatic retry was made.",
          ),
        );
      }, TIMEOUT_MS);
    });
    const response = await Promise.race([
      client.models.generateContent({
        model,
        contents: [{ role: "user", parts: [{ text: input }] }],
        config: {
          systemInstruction: instructions,
          responseMimeType: "application/json",
          responseJsonSchema,
          candidateCount: 1,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          automaticContinuation: false,
          abortSignal: controller.signal,
          httpOptions: { timeout: TIMEOUT_MS, retryOptions: { attempts: 1 } },
        },
      }),
      deadline,
    ]);
    usage = safeUsage(response?.usageMetadata);
    const reason = response?.candidates?.[0]?.finishReason;
    const block = response?.promptFeedback?.blockReason;
    if ((block && block !== "BLOCKED_REASON_UNSPECIFIED") || (reason && blockedReasons.has(reason)))
      throw new RecommendationGenerationError(
        "blocked-response",
        "Gemini blocked or refused this request. No recommendations were accepted.",
      );
    if (reason === FinishReason.MAX_TOKENS || reason === FinishReason.CONTINUATION)
      throw new RecommendationGenerationError(
        "truncated-response",
        "Gemini did not finish within one response. Review the output limit before retrying; no continuation was requested.",
      );
    if (!response?.candidates?.length || !response.text?.trim())
      throw new RecommendationGenerationError(
        "empty-response",
        "Gemini returned no recommendation text.",
      );
    if (reason !== FinishReason.STOP)
      throw new RecommendationGenerationError(
        "incomplete-response",
        "Gemini did not report a complete response. No recommendations were accepted.",
      );

    let parsed: unknown;
    try {
      parsed = JSON.parse(response.text);
    } catch {
      throw new RecommendationGenerationError(
        "invalid-json",
        "Gemini returned invalid JSON. No repair or retry was attempted.",
      );
    }
    const validated = recommendationResponseSchema.safeParse(parsed);
    if (!validated.success)
      throw new RecommendationGenerationError(
        "invalid-response",
        "Gemini JSON failed the existing Stage 2.1 response schema. No recommendations were accepted.",
      );
    return validated.data;
  } catch (error) {
    const sanitised = safeError(error);
    outcome = sanitised.code;
    throw sanitised;
  } finally {
    clearTimeout(timer);
    options.onDiagnostics?.({
      model,
      elapsedMs: Math.round(performance.now() - started),
      outcome,
      usage,
    });
  }
}
