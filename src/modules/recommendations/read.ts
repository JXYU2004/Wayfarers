import "server-only";
import { z } from "zod";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { createRequestClient } from "@/lib/supabase/server";
import { isLostSessionError } from "@/lib/supabase/errors";
import {
  completedRecommendationSchema,
  recommendationSummarySchema,
  recommendationRetrievedFormSchema,
} from "./read-contract";
import type { RecommendationReadResult, RecommendationRetrievedForm } from "./read-contract";

async function readLatest<T>(
  schema: z.ZodType<T>,
  loadContent: boolean,
): Promise<RecommendationReadResult<T>> {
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
    const { data, error } = await client.rpc("read_my_latest_recommendation", {
      p_load_content: loadContent,
    });
    if (error) return { kind: "storage-failed" };
    if (data === null) return { kind: "loaded", recommendation: null };
    const stored = z.strictObject({ ownerId: z.uuid(), recommendation: schema }).parse(data);
    if (stored.ownerId !== ownerId) return { kind: "storage-failed" };
    return { kind: "loaded", recommendation: stored.recommendation };
  } catch {
    return { kind: "storage-failed" };
  }
}

/** Entry probe: does not update LRU recency. Route Handlers only. */
export function findLatestRecommendation() {
  return readLatest(recommendationSummarySchema, false);
}

/** Display read: selects and touches the newest set under the owner lock. */
export function loadLatestRecommendation() {
  return readLatest(completedRecommendationSchema, true);
}

/** Read the chosen set's saved form for Stage 3 without changing its LRU access time. */
export async function loadRecommendationForm(
  id: string,
): Promise<RecommendationReadResult<RecommendationRetrievedForm>> {
  if (!z.uuid().safeParse(id).success) {
    return { kind: "storage-failed" };
  }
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
    const { data, error } = await client.rpc("read_my_recommendation_form", { p_id: id });
    if (error) return { kind: "storage-failed" };
    if (data === null) return { kind: "loaded", recommendation: null };
    const stored = z
      .strictObject({
        ownerId: z.uuid(),
        recommendation: recommendationRetrievedFormSchema,
      })
      .parse(data);
    if (stored.ownerId !== ownerId || stored.recommendation.id !== id) {
      return { kind: "storage-failed" };
    }
    return { kind: "loaded", recommendation: stored.recommendation };
  } catch {
    return { kind: "storage-failed" };
  }
}
