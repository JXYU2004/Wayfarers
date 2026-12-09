import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ createClient: vi.fn(), rpc: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));
import { seedCountries } from "@/lib/seed-countries";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it("seeds through the fixed RPC with a server-only key, without creating an identity", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_test");
  mocks.createClient.mockReturnValue({ rpc: mocks.rpc });
  mocks.rpc.mockResolvedValue({ error: null });
  await seedCountries();
  expect(mocks.createClient).toHaveBeenCalledWith("https://example.supabase.co", "sb_secret_test", {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  expect(mocks.rpc).toHaveBeenCalledWith("seed_countries");
  mocks.rpc.mockResolvedValue({ error: new Error("Database unavailable") });
  await expect(seedCountries()).rejects.toThrow("Country catalogue initialization failed");
});

it("preserves unconfigured preview startup and never seeds using a publishable key", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  await seedCountries();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("SUPABASE_SECRET_KEY", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  await seedCountries();
  expect(mocks.createClient).not.toHaveBeenCalled();
});
