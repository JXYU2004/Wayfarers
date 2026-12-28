export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { seedCountries } = await import("./lib/seed-countries");
    try {
      await seedCountries();
    } catch {
      // Migrations seed the catalogue. Optional initialization must not take down
      // every cold start; protected requests still validate their own access.
      console.error(
        "Country catalogue initialization failed. Check Supabase server configuration and migrations.",
      );
    }
  }
}
