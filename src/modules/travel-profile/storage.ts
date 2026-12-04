import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { savedProfileSchema } from "./contract";
import type { SavedProfile, TravelProfile } from "./contract";

export function isDatabaseConfigured() {
  return getSupabaseConfig() !== null;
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
  return savedProfileSchema.parse({
    id: data.user_id,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
    answers: data.json,
  });
}
