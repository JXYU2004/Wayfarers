import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createBrowserClient: vi.fn(),
  getSession: vi.fn(),
  signInAnonymously: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({ createBrowserClient: mocks.createBrowserClient }));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubGlobal("document", { cookie: "" });
  vi.stubGlobal("location", { protocol: "https:" });
  const values = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => values.get(key),
      setItem: (key: string, value: string) => values.set(key, value),
    },
  });
  vi.stubGlobal("navigator", { locks: { request: vi.fn((_name, callback) => callback()) } });
  mocks.createBrowserClient.mockReturnValue({ auth: mocks });
  mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
  mocks.signInAnonymously.mockResolvedValue({
    data: { session: { user: { id: "owner" } } },
    error: null,
  });
  mocks.signOut.mockResolvedValue({ error: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("browser anonymous session", () => {
  it("creates an identity only on demand and reuses an existing session", async () => {
    const { ensureAnonymousSession } = await import("@/lib/supabase/client");
    expect(mocks.signInAnonymously).not.toHaveBeenCalled();
    await ensureAnonymousSession();
    expect(mocks.signInAnonymously).toHaveBeenCalledOnce();
    mocks.getSession.mockResolvedValue({
      data: { session: { user: { id: "owner" } } },
      error: null,
    });
    await ensureAnonymousSession();
    expect(mocks.signInAnonymously).toHaveBeenCalledOnce();
    expect(window.localStorage.getItem("wayfarers:auth-used")).toBe("1");
  });
  it("deduplicates concurrent initialization", async () => {
    const { ensureAnonymousSession } = await import("@/lib/supabase/client");
    await Promise.all([
      ensureAnonymousSession(),
      ensureAnonymousSession(),
      ensureAnonymousSession(),
    ]);
    expect(mocks.signInAnonymously).toHaveBeenCalledOnce();
    expect(navigator.locks.request).toHaveBeenCalledOnce();
  });
  it.each([{ name: "AuthRetryableFetchError", status: 503 }, { code: "refresh_token_not_found" }])(
    "never replaces an identity after a failed session check: %o",
    async (error) => {
      mocks.getSession.mockResolvedValue({ data: { session: null }, error });
      const { ensureAnonymousSession } = await import("@/lib/supabase/client");
      await expect(ensureAnonymousSession()).rejects.toThrow();
      expect(mocks.signInAnonymously).not.toHaveBeenCalled();
    },
  );
  it("requires explicit acknowledgement before replacing a missing previous session", async () => {
    window.localStorage.setItem("wayfarers:auth-used", "1");
    const { ensureAnonymousSession } = await import("@/lib/supabase/client");
    await expect(ensureAnonymousSession()).rejects.toThrow("previous browser session");
    expect(mocks.signInAnonymously).not.toHaveBeenCalled();
    await ensureAnonymousSession(true);
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(mocks.signInAnonymously).toHaveBeenCalledOnce();
  });
  it("detects existing auth cookies even if localStorage is unavailable", async () => {
    document.cookie = "sb-example-auth-token.0=previous-session";
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => {
          throw new Error("blocked");
        },
      },
    });
    const { ensureAnonymousSession } = await import("@/lib/supabase/client");
    await expect(ensureAnonymousSession()).rejects.toThrow("previous browser session");
    expect(mocks.signInAnonymously).not.toHaveBeenCalled();
  });
  it("allows retry after a transient failure without signing out", async () => {
    mocks.getSession.mockRejectedValueOnce(new TypeError("network"));
    const { ensureAnonymousSession } = await import("@/lib/supabase/client");
    await expect(ensureAnonymousSession()).rejects.toThrow();
    mocks.getSession.mockResolvedValue({
      data: { session: { user: { id: "owner" } } },
      error: null,
    });
    await ensureAnonymousSession();
    expect(mocks.signInAnonymously).not.toHaveBeenCalled();
    expect(mocks.signOut).not.toHaveBeenCalled();
  });
});
