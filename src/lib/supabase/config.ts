// Only explicitly public configuration belongs in browser and user-scoped clients.
export function getSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !key?.startsWith("sb_publishable_") || url.includes("your-project")) return null;
  try {
    const endpoint = new URL(url);
    if (!["https:", "http:"].includes(endpoint.protocol)) return null;
    if (process.env.NODE_ENV === "production" && endpoint.protocol !== "https:") return null;
    return { url, key };
  } catch {
    return null;
  }
}
