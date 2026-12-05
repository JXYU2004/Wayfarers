import "server-only";
import { submissionSchema, validationErrors } from "./contract";
import type { FieldErrors, SavedProfile } from "./contract";
import { isDatabaseConfigured, readTripProfile, saveTripProfile } from "./storage";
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

export async function loadTravelProfile(): Promise<RetrievalResult> {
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
    return { kind: "loaded", profile: await readTripProfile(client, userId) };
  } catch {
    return { kind: "storage-failed" };
  }
}

export type SubmissionResult =
  | { kind: "rate-limited"; retryAfter: number }
  | { kind: "limiter-unavailable" }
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
  } catch {
    return { kind: "storage-failed" };
  }
}
