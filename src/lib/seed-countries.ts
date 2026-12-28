import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "./supabase/config";
import { getSupabaseSecretKey } from "./supabase/private-config";

// The fixed, argument-free catalogue initializer uses a privileged client.
// Normal questionnaire reads/writes continue to use the visitor's session.
export async function seedCountries() {
  const config = getSupabaseConfig();
  const key = getSupabaseSecretKey();
  if (!config || !key) return; // The migration also seeds fresh/upgraded databases.
  const client = createClient(config.url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.rpc("seed_countries");
  if (error) throw new Error("Country catalogue initialization failed", { cause: error });
}
