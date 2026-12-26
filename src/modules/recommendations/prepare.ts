import "server-only";
import { loadTravelProfileForPreparation } from "@/modules/travel-profile/server";
import { findCurrentRecommendationRequest } from "./resolve";
import { loadHistoricalContext } from "./context";
import { preparedRecommendationSchema } from "./preparation-contract";
import type { HistoricalContextPreparationResult } from "./preparation-contract";

/**
 * Coordinates #46 preparation: resolve whether AI generation is required,
 * load the matching current Form, select and retrieve historical context, then recheck the request.
 * Validate and return the request ID, Form answers and optional context together; no AI call is made.
 */
export async function prepareHistoricalContext(): Promise<HistoricalContextPreparationResult> {
  const current = await findCurrentRecommendationRequest();
  if (current.kind !== "resolved") return current;
  if (current.resolution.kind !== "generation-required") {
    return { kind: "resolved", resolution: current.resolution };
  }

  const { requestId } = current.resolution;
  const loadAttempt = await loadTravelProfileForPreparation(requestId);
  if (loadAttempt.kind !== "loaded") return loadAttempt;
  if (!loadAttempt.profile) {
    return { kind: "resolved", resolution: { kind: "missing-profile" } } as const;
  }
  const profile = loadAttempt.profile.answers;
  const contextAttempt = await loadHistoricalContext(profile);
  if (contextAttempt.kind !== "loaded") return contextAttempt;

  // A save or another caller's work may have changed the request during preparation.
  // Stage 2.5.3 must independently recheck again when admitting AI work.
  const latest = await findCurrentRecommendationRequest();
  if (latest.kind !== "resolved") return latest;
  if (latest.resolution.kind === "missing-profile" || latest.resolution.requestId !== requestId) {
    return { kind: "request-changed" };
  }
  if (latest.resolution.kind !== "generation-required") {
    return { kind: "resolved", resolution: latest.resolution };
  }

  const handoff = preparedRecommendationSchema.safeParse({
    kind: "generation-required",
    requestId,
    profile,
    context: contextAttempt.context,
  });
  return handoff.success ? handoff.data : { kind: "storage-failed" };
}
