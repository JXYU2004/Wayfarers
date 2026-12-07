import "server-only";
import { z } from "zod";
import { loadTravelProfile } from "@/modules/travel-profile/server";
import { profileSchema } from "@/modules/travel-profile/contract";
import { createRequestClient } from "@/lib/supabase/server";
import { recommendationResponseSchema } from "./contract";
import { generateRecommendations, RecommendationGenerationError } from "./server";
import { discoveryStateSchema, type DiscoveryState } from "./discovery";

const failed = {
  status: "failed",
  message:
    "We couldn’t create your recommendations. Your travel profile is saved. Please try again.",
} as const;
const unavailable = {
  status: "unavailable",
  message:
    "Recommendations are temporarily unavailable. Your travel profile is safe. Please try again shortly.",
} as const;
const storedState = z.object({
  status: z.enum([
    "ready",
    "pending",
    "missing",
    "missing-profile",
    "failed",
    "claimed",
    "rate-limited",
  ]),
  generationId: z.uuid().optional(),
  input: profileSchema.optional(),
  response: recommendationResponseSchema.optional(),
  leaseToken: z.uuid().optional(),
  retryAfter: z.number().int().positive().optional(),
});
type StoredState = z.infer<typeof storedState>;

function publicState(state: StoredState): DiscoveryState {
  if (state.status === "failed") return failed;
  if (state.status === "rate-limited")
    return {
      status: "rate-limited",
      retryAfter: state.retryAfter ?? 600,
      message:
        "Please wait a few minutes before requesting more recommendations. Your profile is saved.",
    };
  return discoveryStateSchema.parse(state);
}

/** Read never starts an AI request. POST owns the separate generation lifecycle. */
export async function discoverRecommendations(
  generate = false,
  retry = false,
): Promise<DiscoveryState> {
  try {
    const profile = await loadTravelProfile();
    if (profile.kind === "unauthenticated") return { status: "unauthenticated" };
    if (profile.kind !== "loaded") return unavailable;
    if (!profile.profile) return { status: "missing-profile" };
    const client = await createRequestClient();
    const result = generate
      ? await client.rpc("claim_my_recommendations", { p_retry: retry })
      : await client.rpc("load_my_recommendations");
    if (result.error) return unavailable;
    const state = storedState.parse(result.data);
    if (!generate && state.status === "claimed") return unavailable;
    if (state.status !== "claimed") return publicState(state);
    if (!state.input || !state.generationId || !state.leaseToken) return unavailable;
    let response;
    try {
      response = recommendationResponseSchema.parse(await generateRecommendations(state.input));
    } catch (error) {
      const code = error instanceof RecommendationGenerationError ? error.code : "provider";
      const recorded = await client.rpc("finish_my_recommendations", {
        p_generation_id: state.generationId,
        p_lease_token: state.leaseToken,
        p_error_code: code,
      });
      return recorded.error ? unavailable : failed;
    }
    const finished = await client.rpc("finish_my_recommendations", {
      p_generation_id: state.generationId,
      p_lease_token: state.leaseToken,
      p_response: response,
    });
    if (finished.error || finished.data !== true) return unavailable;
    // A concurrent profile edit must never display the previous input's results.
    const current = await client.rpc("load_my_recommendations");
    if (current.error) return unavailable;
    return publicState(storedState.parse(current.data));
  } catch {
    return unavailable;
  }
}
