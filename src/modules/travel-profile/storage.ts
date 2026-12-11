import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { savedProfileSchema } from "./contract";
import type { SavedProfile, TravelProfile } from "./contract";

export function isDatabaseConfigured() {
  return getSupabaseConfig() !== null;
}

function savedProfileFromRow(row: Record<string, unknown>, verifiedUserId: string): SavedProfile {
  if (row.user_id !== verifiedUserId) throw new Error("Profile ownership mismatch");
  return savedProfileSchema.parse({
    id: row.user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    answers: row.json,
  });
}

export async function readTripProfile(
  supabase: SupabaseClient,
  verifiedUserId: string,
): Promise<SavedProfile | null> {
  // The owner-scoped RPC reads and records activity under the cleanup/save lock.
  const { data, error } = await supabase.rpc("load_my_form");
  if (error) throw new Error("Profile retrieval failed", { cause: error });
  return data === null ? null : savedProfileFromRow(data, verifiedUserId);
}

export async function readTripProfileForPreparation(
  supabase: SupabaseClient,
  verifiedUserId: string,
  expectedRequestId: string,
) {
  const { data, error } = await supabase.rpc("load_my_form_for_preparation", {
    p_expected_request_id: expectedRequestId,
  });
  if (error?.code === "40001") return { kind: "request-changed" } as const;
  if (error) throw new Error("Profile retrieval failed", { cause: error });
  return {
    kind: "loaded" as const,
    profile: data === null ? null : savedProfileFromRow(data, verifiedUserId),
  };
}

export async function saveTripProfile(
  supabase: SupabaseClient,
  p: TravelProfile,
  verifiedUserId: string,
): Promise<SavedProfile> {
  // SQL derives auth.uid(), replaces the owner's Form atomically, and decomposes
  // the complete questionnaire. The verified UUID is only a response check.
  const { data, error } = await supabase
    .rpc("insert_or_update_form", { p_json: p })
    .single<Record<string, unknown>>();
  if (error || !data || data.user_id !== verifiedUserId)
    throw new Error("Profile storage failed", { cause: error });
  return savedProfileFromRow(data, verifiedUserId);
}
