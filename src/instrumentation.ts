export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { seedCountries } = await import("./lib/seed-countries");
    await seedCountries();
  }
}
