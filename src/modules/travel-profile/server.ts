import "server-only";
import { submissionSchema, validationErrors } from "./contract";
import type { FieldErrors, SavedProfile } from "./contract";
import { isDatabaseConfigured, saveTripProfile } from "./storage";
import { createRequestClient } from "@/lib/supabase/server";
import { isLostSessionError } from "@/lib/supabase/errors";

export { isDatabaseConfigured };

export type SubmissionResult =
  | { kind: "saved"; profile: SavedProfile }
  | { kind: "invalid"; errors: FieldErrors }
  | { kind: "unavailable" }
  | { kind: "unauthenticated" }
  | { kind: "auth-unavailable" }
  | { kind: "conflict" }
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
    const { profileId, profile } = result.data;
    return await saveTripProfile(client, profileId, userId, profile);
  } catch {
    return { kind: "storage-failed" };
  }
}
