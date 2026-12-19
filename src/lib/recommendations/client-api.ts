import { z } from "zod";
import {
  recommendationCancellationOutcomeSchema,
  type RecommendationCancellationRequest,
} from "@/modules/recommendations/cancellation-contract";
import { savedProfileSchema } from "@/modules/travel-profile/contract";
import { completedRecommendationSchema } from "@/modules/recommendations/read-contract";
import { ownedRecommendationStatusSchema } from "@/modules/recommendations/resolution-contract";
import {
  recommendationGenerationHttpResponseSchema,
  recommendationGenerationHttpStatus,
  recommendationGenerationRequestTimeoutMs,
  type RecommendationRetryTarget,
} from "@/modules/recommendations/generation-http-contract";

const profileSchema = z.object({ profile: savedProfileSchema.nullable() });
const contentSchema = z.object({ recommendation: completedRecommendationSchema.nullable() });
const errorSchema = z.object({ code: z.string() });
export const lostMessage =
  "Your browser session could not be verified. Return to Trip preferences to check your session, or try again.";
export const changedMessage =
  "Your browser identity changed. Retry to open your current profile, or return to Trip preferences.";
export class SessionLost extends Error {}
export class IdentityChanged extends Error {}

async function read(path: string, parent: AbortSignal) {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(20_000)]);
  const response = await fetch(path, { cache: "no-store", signal });
  const data: unknown = await response.json().catch(() => null);
  signal.throwIfAborted();
  if (response.status === 401) throw new SessionLost(lostMessage);
  return { response, data };
}
export async function readProfile(signal: AbortSignal) {
  const { response, data } = await read("/api/trips", signal);
  if (!response.ok) {
    const error = errorSchema.safeParse(data);
    throw new Error(
      error.success && error.data.code === "DATABASE_NOT_CONFIGURED"
        ? "Saved profiles are unavailable because the database is not configured."
        : error.success && error.data.code === "AUTH_UNAVAILABLE"
          ? "We couldn’t verify your browser session right now. Please try again."
          : "We couldn’t load your saved profile. Please try again.",
    );
  }
  const parsed = profileSchema.safeParse(data);
  if (!parsed.success) throw new Error("We couldn’t confirm your saved profile. Please try again.");
  return parsed.data.profile;
}
export async function readStatus(signal: AbortSignal) {
  const { response, data } = await read("/api/recommendations/resolve", signal);
  if (!response.ok)
    throw new Error("We couldn’t check your saved recommendations. Please try again.");
  const parsed = ownedRecommendationStatusSchema.safeParse(data);
  if (!parsed.success)
    throw new Error("We couldn’t confirm your saved recommendations. Please try again.");
  return parsed.data;
}
export async function readContent(signal: AbortSignal) {
  const { response, data } = await read("/api/recommendations/latest/content", signal);
  if (!response.ok)
    throw new Error("We couldn’t load your saved recommendations. Please try again.");
  const parsed = contentSchema.safeParse(data);
  if (!parsed.success)
    throw new Error("We couldn’t confirm your saved recommendation collection. Please try again.");
  return parsed.data.recommendation;
}

// An admitted server operation cannot be undone by leaving the page. Keep one POST
// promise per active request across effect restarts; only its long deadline aborts it.
export async function requestGeneration(retry?: RecommendationRetryTarget) {
  const signal = AbortSignal.timeout(recommendationGenerationRequestTimeoutMs);
  const response = await fetch("/api/recommendations/generate", {
    method: "POST",
    cache: "no-store",
    signal,
    ...(retry
      ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ retry }) }
      : {}),
  });
  const data: unknown = await response.json().catch(() => null);
  signal.throwIfAborted();
  if (response.status === 401) throw new SessionLost(lostMessage);
  const parsed = recommendationGenerationHttpResponseSchema.safeParse(data);
  if (
    !parsed.success ||
    ("kind" in parsed.data &&
      response.status !== recommendationGenerationHttpStatus[parsed.data.kind]) ||
    ("code" in parsed.data && response.ok)
  )
    throw new Error(
      "We couldn’t confirm the generation response. Check its status before trying again.",
    );
  return parsed.data;
}

export async function requestCancellation(target: RecommendationCancellationRequest) {
  const response = await fetch("/api/recommendations/cancel", {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(target),
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 401) throw new SessionLost(lostMessage);
  const parsed = recommendationCancellationOutcomeSchema.safeParse(
    await response.json().catch(() => null),
  );
  if (!parsed.success || response.status !== (parsed.data.kind === "cancelled" ? 200 : 409))
    throw new Error(
      "We couldn’t confirm cancellation. Check recommendation status before trying again.",
    );
  return parsed.data;
}
