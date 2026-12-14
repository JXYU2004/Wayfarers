import "server-only";
import { z } from "zod";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { createRequestClient } from "@/lib/supabase/server";
import { isLostSessionError } from "@/lib/supabase/errors";
import type { TravelProfile } from "@/modules/travel-profile/contract";
import { selectRecommendationContext } from "./comparison";
import { historicalContextSchema, recommendationSnapshotSchema } from "./preparation-contract";

const candidateSchema = recommendationSnapshotSchema.extend({ id: z.uuid(), user_id: z.uuid() });
const snapshotColumns = Object.keys(candidateSchema.shape).join(",");
const storedContextSchema = z.strictObject({
  ownerId: z.uuid(),
  context: historicalContextSchema,
});

/**
 * Load 0–3 owned snapshots, evaluate them with selectRecommendationContext(),
 * then retrieve the selected response through client.rpc(), without touching LRU.
 */
export async function loadHistoricalContext(profile: TravelProfile) {
  if (!getSupabaseConfig()) return { kind: "unavailable" } as const;
  let client;
  let ownerId;
  try {
    client = await createRequestClient();
    const { data, error } = await client.auth.getClaims();
    if (error) {
      return { kind: isLostSessionError(error) ? "unauthenticated" : "auth-unavailable" } as const;
    }
    ownerId = data?.claims.sub;
    if (!ownerId) return { kind: "unauthenticated" } as const;
  } catch {
    return { kind: "auth-unavailable" } as const;
  }

  try {
    // Each attempt fetches and compares the entire set of 0–3 snapshots, not one snapshot.
    // Retry only if the selected result was evicted before its RPC read; cap at three attempts.
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data, error } = await client
        .from("recommendation")
        .select(snapshotColumns)
        .eq("user_id", ownerId);
      if (error) return { kind: "storage-failed" } as const;
      const candidates = z.array(candidateSchema).parse(data);
      if (candidates.some((candidate) => candidate.user_id !== ownerId)) {
        return { kind: "storage-failed" } as const;
      }
      const selectedId = selectRecommendationContext(profile, candidates);
      if (selectedId === null) return { kind: "loaded", context: null } as const;

      const result = await client.rpc("read_my_recommendation_context", { p_id: selectedId });
      if (result.error) return { kind: "storage-failed" } as const;
      if (result.data === null) continue;
      const stored = storedContextSchema.parse(result.data);
      if (stored.ownerId !== ownerId || stored.context.generationId !== selectedId) {
        return { kind: "storage-failed" } as const;
      }
      return { kind: "loaded", context: stored.context } as const;
    }
    return { kind: "context-changed" } as const;
  } catch {
    return { kind: "storage-failed" } as const;
  }
}
