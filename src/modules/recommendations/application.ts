import "server-only";
import { randomUUID } from "node:crypto";
import { loadTravelProfile } from "@/modules/travel-profile/server";
import { createRequestClient } from "@/lib/supabase/server";
import type { RecommendationResponse } from "./contract";
import { quotaSchema } from "./quota-contract";
import type { TokenQuota } from "./quota-contract";
import { createQuotaStore, QuotaUnavailableError } from "./quota";
import { generateRecommendations, RecommendationGenerationError } from "./server";

export type GenerationResult =
  | {
      kind: "generated";
      recommendations: RecommendationResponse;
      quota?: TokenQuota;
    }
  | { kind: "unauthenticated" | "profile-required" | "unavailable" }
  | { kind: "busy" | "exhausted"; quota: TokenQuota }
  | { kind: "failed"; message: string };

class AllowanceError extends Error {
  constructor(public readonly result: Extract<GenerationResult, { kind: "busy" | "exhausted" }>) {
    super(result.kind);
  }
}

export async function loadCurrentQuota(): Promise<TokenQuota | null> {
  try {
    const client = await createRequestClient();
    const { data, error } = await client.auth.getClaims();
    if (error || !data?.claims.sub) return null;
    const result = await client.rpc("load_my_ai_quota");
    if (result.error) return null;
    return quotaSchema.parse(result.data);
  } catch {
    return null;
  }
}

export async function generateForCurrentUser(): Promise<GenerationResult> {
  // This existing retrieval verifies the session and only returns its owner's profile.
  const saved = await loadTravelProfile();
  if (saved.kind === "unauthenticated") return { kind: "unauthenticated" };
  if (saved.kind !== "loaded") return { kind: "unavailable" };
  if (!saved.profile) return { kind: "profile-required" };

  try {
    const store = createQuotaStore();
    const userId = saved.profile.id;
    const requestId = randomUUID();
    let reserved = false;
    let quota: TokenQuota | undefined;
    const recommendations = await generateRecommendations(saved.profile.answers, {
      beforeGenerate: async (tokens) => {
        const result = await store.reserve(userId, requestId, tokens);
        if (result.kind !== "reserved")
          throw new AllowanceError({ kind: result.kind, quota: result });
        reserved = true;
      },
      onDiagnostics: async ({ usage }) => {
        if (!reserved) return;
        // Await settlement for both accepted and rejected provider responses.
        const result = await store.settle(userId, requestId, usage?.totalTokenCount);
        if (result.kind === "settled") quota = result;
      },
    });
    return { kind: "generated", recommendations, quota };
  } catch (error) {
    if (error instanceof AllowanceError) return error.result;
    if (error instanceof QuotaUnavailableError) return { kind: "unavailable" };
    if (error instanceof RecommendationGenerationError)
      return { kind: "failed", message: error.message };
    return { kind: "unavailable" };
  }
}
