export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { seedCountries } = await import("./lib/seed-countries");
    await seedCountries();
    // Single-instance deployment: the old process must stop before this one starts.
    const { clearInterruptedRecommendationWork } =
      await import("./modules/recommendations/generation-storage");
    await clearInterruptedRecommendationWork();
  }
}
