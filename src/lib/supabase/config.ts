// Only explicitly public configuration belongs in browser and user-scoped clients.
export function getSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key?.startsWith("sb_publishable_") || url.includes("your-project")) return null;
  try {
    if (!["https:", "http:"].includes(new URL(url).protocol)) return null;
    return { url, key };
  } catch {
    return null;
  }
}
