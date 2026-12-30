import { afterEach, expect, it, vi } from "vitest";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { getSupabaseSecretKey } from "@/lib/supabase/private-config";

afterEach(() => vi.unstubAllEnvs());

it("prefers a trimmed modern private key and supports the legacy alternative", () => {
  vi.stubEnv("SUPABASE_SECRET_KEY", "  sb_secret_offline  ");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "legacy-test-credential");
  expect(getSupabaseSecretKey()).toBe("sb_secret_offline");
  vi.stubEnv("SUPABASE_SECRET_KEY", "  ");
  expect(getSupabaseSecretKey()).toBe("legacy-test-credential");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  expect(getSupabaseSecretKey()).toBeNull();
});

it("rejects a public publishable key in the privileged configuration", () => {
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_publishable_offline");
  expect(getSupabaseSecretKey()).toBeNull();
});

it("requires a modern publishable key and HTTPS for production Supabase access", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "legacy-anon-jwt");
  expect(getSupabaseConfig()).toBeNull();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", " sb_publishable_offline ");
  expect(getSupabaseConfig()?.key).toBe("sb_publishable_offline");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  expect(getSupabaseConfig()).toBeNull();
  vi.stubEnv("NODE_ENV", "development");
  expect(getSupabaseConfig()).not.toBeNull();
});
