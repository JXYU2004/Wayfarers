import "server-only";
import { ApiError } from "@google/genai";
import { recommendationProviderErrorCodeSchema } from "./provider-error-contract";
import type { RecommendationErrorCode } from "./provider-error-contract";

const statuses = new Set([
  "INVALID_ARGUMENT",
  "FAILED_PRECONDITION",
  "OUT_OF_RANGE",
  "UNAUTHENTICATED",
  "PERMISSION_DENIED",
  "NOT_FOUND",
  "ALREADY_EXISTS",
  "RESOURCE_EXHAUSTED",
  "CANCELLED",
  "ABORTED",
  "INTERNAL",
  "UNKNOWN",
  "UNAVAILABLE",
  "DEADLINE_EXCEEDED",
  "UNIMPLEMENTED",
  "DATA_LOSS",
]);
const reasons = new Set([
  "API_KEY_INVALID",
  "API_KEY_EXPIRED",
  "API_KEY_SERVICE_BLOCKED",
  "API_KEY_HTTP_REFERRER_BLOCKED",
  "API_KEY_IP_ADDRESS_BLOCKED",
  "SERVICE_DISABLED",
  "BILLING_DISABLED",
  "RATE_LIMIT_EXCEEDED",
  "QUOTA_EXCEEDED",
]);
const transportCodes = new Set([
  "ENOTFOUND",
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET",
]);
const sources = new Set(["configuration", "http", "network", "deadline", "response", "sdk"]);
type FailureSource = "configuration" | "http" | "network" | "deadline" | "response" | "sdk";

export interface ProviderFailureDetails {
  httpStatus?: number;
  providerStatus?: string;
  providerReason?: string;
  transportCode?: string;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : undefined;
}
const allowed = (value: unknown, values: Set<string>) =>
  typeof value === "string" && values.has(value) ? value : undefined;
const httpStatus = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599
    ? value
    : undefined;

// The provider body can contain echoed credentials or prompts. Project only
// exact, low-cardinality enum values; never retain messages, headers or metadata.
export function providerErrorDetails(body: unknown): ProviderFailureDetails {
  const error = record(record(body)?.error);
  const details = Array.isArray(error?.details) ? error.details : [];
  return {
    providerStatus: allowed(error?.status, statuses),
    providerReason: details.map((detail) => allowed(record(detail)?.reason, reasons)).find(Boolean),
  };
}

export function providerApiKeyRejected(value: unknown): boolean {
  let body = value;
  if (value instanceof ApiError) {
    try {
      body = JSON.parse(value.message);
    } catch {
      body = { error: { message: value.message } };
    }
  }
  const error = record(record(body)?.error);
  const reason = providerErrorDetails(body).providerReason;
  if (reason?.startsWith("API_KEY_")) return true;
  // Inspect only the error's message, not arbitrary metadata or echoed request
  // fields. Merely mentioning an API key is not an authentication diagnosis.
  return (
    typeof error?.message === "string" &&
    /\bAPI_KEY_(?:INVALID|EXPIRED|SERVICE_BLOCKED|HTTP_REFERRER_BLOCKED|IP_ADDRESS_BLOCKED)\b|\bAPI[ _-]?key\s+(?:is\s+)?(?:not valid|invalid|expired|not found|blocked)\b/i.test(
      error.message,
    )
  );
}

export function providerFailureDetails(error: unknown): ProviderFailureDetails {
  let body: unknown;
  if (error instanceof ApiError && error.message.length <= 65_536) {
    try {
      body = JSON.parse(error.message);
    } catch {
      /* Not a structured provider error. */
    }
  }
  const status = error instanceof ApiError ? httpStatus(error.status) : undefined;
  const transportCode =
    allowed(record(error)?.code, transportCodes) ??
    allowed(record(record(error)?.cause)?.code, transportCodes);
  return {
    ...providerErrorDetails(body),
    ...(status === undefined ? {} : { httpStatus: status }),
    ...(transportCode === undefined ? {} : { transportCode }),
  };
}

export function providerFailureSource(
  code: RecommendationErrorCode,
  details: ProviderFailureDetails,
): FailureSource {
  if (["missing-api-key", "missing-model", "invalid-model"].includes(code)) return "configuration";
  if (details.httpStatus !== undefined && details.httpStatus >= 400) return "http";
  if (code === "timeout") return "deadline";
  if (code === "network" || details.transportCode) return "network";
  if (
    [
      "invalid-token-count",
      "empty-response",
      "blocked-response",
      "truncated-response",
      "incomplete-response",
      "invalid-json",
      "invalid-response",
    ].includes(code)
  )
    return "response";
  return "sdk";
}

export function reportProviderDiagnostics(
  diagnostics: ProviderFailureDetails & {
    operation: "count-tokens" | "generate-content";
    model?: string;
    elapsedMs: number;
    outcome: "success" | RecommendationErrorCode;
    apiVersion?: "v1beta";
    failureSource?: FailureSource;
  },
) {
  // Re-project even typed inputs. Logging must never serialize arbitrary extras,
  // Error objects, usage payloads, provider bodies or callback-supplied fields.
  const event = {
    event: "recommendation-provider",
    apiVersion: diagnostics.apiVersion === "v1beta" ? "v1beta" : undefined,
    operation: diagnostics.operation === "count-tokens" ? "count-tokens" : "generate-content",
    model:
      diagnostics.model && /^gemini-[a-z0-9][a-z0-9._-]{0,119}$/.test(diagnostics.model)
        ? diagnostics.model
        : undefined,
    elapsedMs: Number.isFinite(diagnostics.elapsedMs)
      ? Math.max(0, Math.round(diagnostics.elapsedMs))
      : 0,
    outcome:
      diagnostics.outcome === "success"
        ? "success"
        : (recommendationProviderErrorCodeSchema.safeParse(diagnostics.outcome).data ?? "provider"),
    httpStatus: httpStatus(diagnostics.httpStatus),
    providerStatus: allowed(diagnostics.providerStatus, statuses),
    providerReason: allowed(diagnostics.providerReason, reasons),
    transportCode: allowed(diagnostics.transportCode, transportCodes),
    failureSource: allowed(diagnostics.failureSource, sources),
  };
  try {
    console.info(JSON.stringify(event));
  } catch {
    // An observability failure cannot change generation, finalization or refunds.
  }
}
