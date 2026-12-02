import "server-only";
import { submissionSchema, validationErrors } from "./contract";
import type { FieldErrors, SavedProfile } from "./contract";
import { isDatabaseConfigured, saveTripProfile } from "./storage";

export { isDatabaseConfigured };

export type SubmissionResult =
  | { kind: "saved"; profile: SavedProfile }
  | { kind: "invalid"; errors: FieldErrors }
  | { kind: "unavailable" }
  | { kind: "storage-failed" };

export async function submitTravelProfile(body: unknown): Promise<SubmissionResult> {
  const result = submissionSchema.safeParse(body);
  if (!result.success) {
    return { kind: "invalid", errors: validationErrors(result.error, "profile") };
  }
  if (!isDatabaseConfigured()) return { kind: "unavailable" };

  try {
    const { profileId, sessionId, profile } = result.data;
    const saved = await saveTripProfile(profileId, sessionId, profile);
    return { kind: "saved", profile: saved };
  } catch {
    return { kind: "storage-failed" };
  }
}
