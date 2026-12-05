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
  const { data, error } = await supabase
    .from("form")
    .select("user_id,created_at,updated_at,json")
    .eq("user_id", verifiedUserId)
    .maybeSingle<Record<string, unknown>>();
  // Zero rows is an empty profile; duplicate rows and query errors must fail.
  if (error) throw new Error("Profile retrieval failed", { cause: error });
  return data === null ? null : savedProfileFromRow(data, verifiedUserId);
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
