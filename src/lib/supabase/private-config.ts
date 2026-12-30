import "server-only";

// Prefer the modern secret key. The legacy service-role alternative stays private.
export function getSupabaseSecretKey() {
  const key =
    process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  // A public application key cannot authorize trusted generation/quota RPCs.
  return key && !key.startsWith("sb_publishable_") ? key : null;
}
