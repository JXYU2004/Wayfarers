import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { submissionSchema, validationErrors } from "./contract";
import type { FieldErrors, SavedProfile } from "./contract";
import {
  isDatabaseConfigured,
  readTripProfile,
  readTripProfileForPreparation,
  saveTripProfile,
} from "./storage";
import { createRequestClient } from "@/lib/supabase/server";
import { isLostSessionError } from "@/lib/supabase/errors";
import { consumeSaveAttempt } from "@/lib/request-limit";

export { isDatabaseConfigured };

export type RetrievalResult =
  | { kind: "loaded"; profile: SavedProfile | null }
  | { kind: "unavailable" }
  | { kind: "unauthenticated" }
  | { kind: "auth-unavailable" }
  | { kind: "storage-failed" };

// Both loading paths use the same verified-owner authentication and error handling.
async function load_form_helper<T>(
  read: (client: SupabaseClient, userId: string) => Promise<T>,
): Promise<T | Exclude<RetrievalResult, { kind: "loaded" }>> {
  if (!isDatabaseConfigured()) return { kind: "unavailable" };
  let client;
  let userId;
  try {
    client = await createRequestClient();
    const { data, error } = await client.auth.getClaims();
    if (error) return { kind: isLostSessionError(error) ? "unauthenticated" : "auth-unavailable" };
    userId = data?.claims.sub;
    if (!userId) return { kind: "unauthenticated" };
  } catch {
    return { kind: "auth-unavailable" };
  }
  try {
    return await read(client, userId);
  } catch {
    return { kind: "storage-failed" };
  }
}

export function loadTravelProfile(): Promise<RetrievalResult> {
  return load_form_helper(async (client, userId) => ({
    kind: "loaded" as const,
    profile: await readTripProfile(client, userId),
  }));
}

/** Load answers only if they still belong to the resolved saved-change request. */
export function loadTravelProfileForPreparation(expectedRequestId: string) {
  return load_form_helper((client, userId) =>
    readTripProfileForPreparation(client, userId, expectedRequestId),
  );
}

export type SubmissionResult =
  | { kind: "rate-limited"; retryAfter: number }
  | { kind: "limiter-unavailable" }
  | { kind: "generation-in-progress" }
  | { kind: "saved"; profile: SavedProfile }
  | { kind: "invalid"; errors: FieldErrors }
  | { kind: "unavailable" }
  | { kind: "unauthenticated" }
  | { kind: "auth-unavailable" }
  | { kind: "storage-failed" };

export async function submitTravelProfile(body: unknown): Promise<SubmissionResult> {
  const result = submissionSchema.safeParse(body);
  if (!result.success) {
    return { kind: "invalid", errors: validationErrors(result.error, "profile") };
  }
  if (!isDatabaseConfigured()) return { kind: "unavailable" };

  let client;
  let userId;
  try {
    client = await createRequestClient();
    const { data, error } = await client.auth.getClaims();
    if (error) return { kind: isLostSessionError(error) ? "unauthenticated" : "auth-unavailable" };
    userId = data?.claims.sub;
    if (!userId) return { kind: "unauthenticated" };
  } catch {
    return { kind: "auth-unavailable" };
  }
  try {
    const allowance = await consumeSaveAttempt(userId);
    if (!allowance.allowed) return { kind: "rate-limited", retryAfter: allowance.retryAfter };
  } catch {
    return { kind: "limiter-unavailable" };
  }
  try {
    const profile = await saveTripProfile(client, result.data.profile, userId);
    return { kind: "saved", profile };
  } catch (error) {
    // Storage preserves the DB error as its cause; distinguish a busy save from a failed write.
    const cause = error instanceof Error ? error.cause : null;
    if (cause && typeof cause === "object" && "code" in cause && cause.code === "WF001")
      return { kind: "generation-in-progress" };
    return { kind: "storage-failed" };
  }
}
