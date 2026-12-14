import { z } from "zod";
import type { RecommendationResolution } from "@/modules/recommendations/resolution-contract";

const nullableId = z.uuid().nullable();
export const recommendationRequestStateSchema = z
  .strictObject({
    version: z.literal(1),
    ownerId: z.uuid(),
    kind: z.enum(["checking", "missing-profile", "generation-required", "in-progress", "ready"]),
    currentRequestId: nullableId,
    completedRequestId: nullableId,
    resolvedGenerationId: nullableId,
  })
  .refine(
    (state) =>
      (state.completedRequestId === null) === (state.resolvedGenerationId === null) &&
      (["checking", "missing-profile"].includes(state.kind)
        ? state.currentRequestId === null
        : state.currentRequestId !== null) &&
      (state.kind !== "ready" ||
        (state.currentRequestId === state.completedRequestId &&
          state.resolvedGenerationId !== null)),
  );
export type RecommendationRequestState = z.infer<typeof recommendationRequestStateSchema>;
type RequestStorage = Pick<Storage, "getItem" | "setItem">;

export function recommendationRequestKey(ownerId: string) {
  return `wayfarers:recommendation-request:v1:${z.uuid().parse(ownerId)}`;
}

export function readRecommendationRequest(ownerId: string, storage?: RequestStorage) {
  try {
    const raw = (storage ?? window.localStorage).getItem(recommendationRequestKey(ownerId));
    const parsed = recommendationRequestStateSchema.safeParse(raw ? JSON.parse(raw) : null);
    return parsed.success && parsed.data.ownerId === ownerId ? parsed.data : null;
  } catch {
    return null;
  }
}

export function storeRecommendationRequest(
  state: RecommendationRequestState,
  storage?: RequestStorage,
) {
  try {
    (storage ?? window.localStorage).setItem(
      recommendationRequestKey(state.ownerId),
      JSON.stringify(state),
    );
  } catch {
    // Server resolution still works for this visit when local persistence is blocked.
  }
}

export function checkingRecommendationRequest(
  ownerId: string,
  previous: RecommendationRequestState | null,
) {
  const owned = previous?.ownerId === ownerId ? previous : null;
  return recommendationRequestStateSchema.parse({
    version: 1,
    ownerId,
    kind: "checking",
    currentRequestId: null,
    completedRequestId: owned?.completedRequestId ?? null,
    resolvedGenerationId: owned?.resolvedGenerationId ?? null,
  });
}

/** A confirmed save needs server classification; it does not prove answers changed. */
export function markRecommendationRequestForResolution(ownerId: string) {
  storeRecommendationRequest(
    checkingRecommendationRequest(ownerId, readRecommendationRequest(ownerId)),
  );
}

export function applyRecommendationResolution(
  ownerId: string,
  resolution: RecommendationResolution,
  previous: RecommendationRequestState | null,
): RecommendationRequestState {
  const state = checkingRecommendationRequest(ownerId, previous);
  if (resolution.kind === "missing-profile") return { ...state, kind: resolution.kind };
  if (resolution.kind === "ready")
    return {
      ...state,
      kind: "ready",
      currentRequestId: resolution.requestId,
      completedRequestId: resolution.requestId,
      resolvedGenerationId: resolution.recommendation.id,
    };
  return { ...state, kind: resolution.kind, currentRequestId: resolution.requestId };
}

/** Unknown during verification; historical completion never resolves current pending work. */
export function recommendationDirty(state: RecommendationRequestState): boolean | null {
  if (state.kind === "checking" || state.kind === "missing-profile") return null;
  return state.kind !== "ready";
}
