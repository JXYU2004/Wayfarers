import "server-only";
import { ApiError, FinishReason, GoogleGenAI } from "@google/genai";
import type { GenerateContentResponseUsageMetadata } from "@google/genai";
import { z } from "zod";
import type { TravelProfile } from "@/modules/travel-profile/contract";
import { recommendationResponseSchema } from "./contract";
import type { RecommendationResponse } from "./contract";
import { prepareRecommendationRequest } from "./request";

const TIMEOUT_MS = 60_000;
const MAX_OUTPUT_TOKENS = 4_096;
const usageFields = [
  "promptTokenCount",
  "candidatesTokenCount",
  "thoughtsTokenCount",
  "cachedContentTokenCount",
  "totalTokenCount",
] as const;

export type RecommendationErrorCode =
  | "missing-api-key"
  | "missing-model"
  | "invalid-model"
  | "authentication"
  | "model-unavailable"
  | "rate-limit"
  | "network"
  | "provider"
  | "timeout"
  | "empty-response"
  | "blocked-response"
  | "truncated-response"
  | "incomplete-response"
  | "invalid-json"
  | "invalid-response";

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

async function countFullRequest(
  apiKey: string,
  request: {
    model: string;
    contents: { role: string; parts: { text: string }[] }[];
    config: { systemInstruction: string; responseJsonSchema: unknown };
  },
) {
  try {
    // The SDK's Developer API countTokens interface cannot include generationConfig.
    // Use the documented REST generateContentRequest envelope to count the same
    // input, instructions and structured-output schema that generation will use.
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${request.model}:countTokens`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          generateContentRequest: {
            model: `models/${request.model}`,
            contents: request.contents,
            // Match the SDK's string-to-Content conversion, including its role.
            systemInstruction: {
              role: "user",
              parts: [{ text: request.config.systemInstruction }],
            },
            generationConfig: {
              responseMimeType: "application/json",
              responseJsonSchema: request.config.responseJsonSchema,
              candidateCount: 1,
              maxOutputTokens: MAX_OUTPUT_TOKENS,
            },
          },
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!response.ok) throw new Error("Token counting failed");
    const data: unknown = await response.json();
    const parsed = z
      .object({ totalTokens: z.number().int().nonnegative().max(1_000_000) })
      .parse(data);
    return parsed.totalTokens;
  } catch {
    // Never expose request headers, input, credentials or raw provider errors.
    throw new RecommendationGenerationError(
      "provider",
      "We couldn’t check the token budget. Please try again.",
    );
  }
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
  options: {
    beforeGenerate?: (reservationTokens: number) => Promise<void>;
    onDiagnostics?: (diagnostics: GenerationDiagnostics) => void | Promise<void>;
  } = {},
): Promise<RecommendationResponse> {
  const { apiKey, model } = configuration();
  const { instructions, input } = prepareRecommendationRequest(profile);
  const request = {
    model,
    contents: [{ role: "user", parts: [{ text: input }] }],
    config: {
      systemInstruction: instructions,
      responseMimeType: "application/json",
      responseJsonSchema: z.toJSONSchema(recommendationResponseSchema),
      candidateCount: 1,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      automaticContinuation: false,
    },
  };
  const client = new GoogleGenAI({ apiKey, enterprise: false });
  if (options.beforeGenerate)
    await options.beforeGenerate((await countFullRequest(apiKey, request)) + MAX_OUTPUT_TOKENS);
  const started = performance.now();
  let outcome: GenerationDiagnostics["outcome"] = "success";
  let usage: GenerationDiagnostics["usage"];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();

  try {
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
        ...request,
        config: {
          ...request.config,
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
    await options.onDiagnostics?.({
      model,
      elapsedMs: Math.round(performance.now() - started),
      outcome,
      usage,
    });
  }
}
