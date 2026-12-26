import "server-only";
import { z } from "zod";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { createRequestClient } from "@/lib/supabase/server";
import { isLostSessionError } from "@/lib/supabase/errors";
import {
  recommendationGenerationVersion,
  recommendationResolutionSchema,
  recommendationStatusSchema,
} from "./resolution-contract";
import type { RecommendationResolutionResult } from "./resolution-contract";
type OwnedResolutionResult<T> =
  | Exclude<RecommendationResolutionResult<T>, { kind: "resolved" }>
  | { kind: "resolved"; ownerId: string; resolution: T };

async function resolve<T>(
  schema: z.ZodType<T>,
  loadContent: boolean,
): Promise<OwnedResolutionResult<T>> {
  if (!getSupabaseConfig()) return { kind: "unavailable" };
  let client;
  let ownerId;
  try {
    client = await createRequestClient();
    const { data, error } = await client.auth.getClaims();
    if (error) return { kind: isLostSessionError(error) ? "unauthenticated" : "auth-unavailable" };
    ownerId = data?.claims.sub;
    if (!ownerId) return { kind: "unauthenticated" };
  } catch {
    return { kind: "auth-unavailable" };
  }
  try {
    const { data, error } = await client.rpc("resolve_my_recommendation", {
      p_prompt_version: recommendationGenerationVersion.prompt,
      p_response_version: recommendationGenerationVersion.response,
      p_load_content: loadContent,
    });
    if (error) return { kind: "storage-failed" };
    const stored = z.strictObject({ ownerId: z.uuid(), resolution: schema }).parse(data);
    if (stored.ownerId !== ownerId) return { kind: "storage-failed" };
    return { kind: "resolved", ownerId, resolution: stored.resolution };
  } catch {
    return { kind: "storage-failed" };
  }
}

/** May assign the initial request ID; does not mark recommendations as viewed. */
export async function findCurrentRecommendationRequest() {
  const result = await resolve(recommendationStatusSchema, false);
  return withoutOwner(result);
}

/** Resolve the saved change and load its completed result for display, if ready. */
export async function resolveRecommendation() {
  const result = await resolve(recommendationResolutionSchema, true);
  return withoutOwner(result);
}

function withoutOwner<T>(result: OwnedResolutionResult<T>): RecommendationResolutionResult<T> {
  return result.kind === "resolved" ? { kind: "resolved", resolution: result.resolution } : result;
}

/** Current owner/request proof for the browser; no content or LRU touch. */
export function findCurrentRecommendationState() {
  return resolve(recommendationStatusSchema, false);
}
