import "server-only";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { createRequestClient } from "@/lib/supabase/server";
import { isLostSessionError } from "@/lib/supabase/errors";
import type { TravelProfile } from "@/modules/travel-profile/contract";
import type { RecommendationResponse } from "./contract";
import { admissionSchema, finalizationSchema } from "./generation-contract";
import type { AdmittedGeneration } from "./generation-contract";
import { recommendationGenerationVersion } from "./resolution-contract";
import type { RecommendationCancellationRequest } from "./cancellation-contract";

// Privileged access stays private to trusted generation/startup operations.
function generationClient() {
  const config = getSupabaseConfig();
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!config || !key) return null;
  return createClient(config.url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function admitRecommendationGeneration(
  requestId: string,
  reservedTokens: number,
  retryWorkId?: string,
) {
  if (!getSupabaseConfig()) return { kind: "unavailable" } as const;
  let ownerId;
  try {
    const client = await createRequestClient();
    const { data, error } = await client.auth.getClaims();
    if (error)
      return { kind: isLostSessionError(error) ? "unauthenticated" : "auth-unavailable" } as const;
    ownerId = data?.claims.sub;
    if (!ownerId) return { kind: "unauthenticated" } as const;
  } catch {
    return { kind: "auth-unavailable" } as const;
  }
  try {
    const client = generationClient();
    if (!client) return { kind: "unavailable" } as const;
    const { data, error } = await client.rpc("admit_recommendation_generation", {
      p_user_id: ownerId,
      p_request_id: requestId,
      p_reserved_tokens: reservedTokens,
      p_prompt_version: recommendationGenerationVersion.prompt,
      p_response_version: recommendationGenerationVersion.response,
      ...(retryWorkId ? { p_retry_work_id: retryWorkId } : {}),
    });
    if (error) return { kind: "storage-failed" } as const;
    const result = admissionSchema.parse(data);
    return result.kind === "admitted" ? { ...result, ownerId, requestId } : result;
  } catch {
    return { kind: "storage-failed" } as const;
  }
}

/** Cancel only the verified owner's exact attempt. SQL keeps its full token reservation. */
export async function cancelRecommendationGeneration(target: RecommendationCancellationRequest) {
  if (!getSupabaseConfig()) return { kind: "unavailable" } as const;
  let ownerId;
  try {
    const client = await createRequestClient();
    const { data, error } = await client.auth.getClaims();
    if (error)
      return { kind: isLostSessionError(error) ? "unauthenticated" : "auth-unavailable" } as const;
    ownerId = data?.claims.sub;
    if (!ownerId) return { kind: "unauthenticated" } as const;
  } catch {
    return { kind: "auth-unavailable" } as const;
  }
  try {
    const client = generationClient();
    if (!client) return { kind: "unavailable" } as const;
    const { data, error } = await client
      .rpc("cancel_recommendation_generation", {
        p_user_id: ownerId,
        p_request_id: target.requestId,
        p_work_id: target.workId,
      })
      .retry(false);
    if (error) return { kind: "storage-failed" } as const;
    return {
      ...target,
      ownerId,
      kind: z.boolean().parse(data) ? "cancelled" : "not-cancelled",
    } as const;
  } catch {
    return { kind: "storage-failed" } as const;
  }
}

/** Save/link a completed response or mark failure. This operation does not refund tokens. */
export async function finalizeRecommendationGeneration(
  attempt: AdmittedGeneration,
  profile: TravelProfile,
  response: RecommendationResponse | null,
) {
  const client = generationClient();
  if (!client) throw new Error("Generation storage is not configured");
  const { tripName, departureDate, returnDate, destinations, interests } = profile;
  const { data, error } = await client.rpc("finalize_recommendation_generation", {
    p_user_id: attempt.ownerId,
    p_request_id: attempt.requestId,
    p_work_id: attempt.workId,
    p_snapshot: { tripName, departureDate, returnDate, destinations, interests },
    p_response: response,
  });
  if (error) throw new Error("Generation finalization failed");
  return finalizationSchema.parse(data);
}

/** Apply the difference already calculated by TypeScript to the original quota period. */
export async function refundRecommendationTokens(
  attempt: AdmittedGeneration,
  refundTokens: number,
) {
  if (refundTokens === 0) return;
  const client = generationClient();
  if (!client) throw new Error("Generation storage is not configured");
  // Only the winning finalization reaches this call. Do not replay an ambiguous refund.
  const { error } = await client
    .rpc("refund_recommendation_tokens", {
      p_user_id: attempt.ownerId,
      p_period_end: attempt.resetAt,
      p_refund_tokens: refundTokens,
    })
    .retry(false);
  if (error) throw new Error("Recommendation token refund failed");
}

/** Single-instance startup: abandon unfinished attempts, retaining their full charges. */
export async function clearInterruptedRecommendationWork() {
  const client = generationClient();
  if (!client) return; // Without a private key this app cannot admit generation either.
  const { error } = await client.rpc("clear_interrupted_recommendation_work");
  if (error) throw new Error("Interrupted recommendation cleanup failed");
}
