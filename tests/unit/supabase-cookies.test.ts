import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { CookieMethodsServer } from "@supabase/ssr";

const mocks = vi.hoisted(() => ({ createServerClient: vi.fn(), cookies: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.createServerClient }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
import { proxy } from "@/proxy";
import { createRequestClient } from "@/lib/supabase/server";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("authentication cookie propagation", () => {
  it("passes every refreshed cookie to the downstream request and browser with no-cache headers", async () => {
    const request = new NextRequest("http://localhost:3000/", {
      headers: { cookie: "sb-example-auth-token=old" },
    });
    mocks.createServerClient.mockImplementation(
      (_url, _key, { cookies }: { cookies: CookieMethodsServer }) => ({
        auth: {
          getClaims: async () => {
            expect(cookies.getAll()).toEqual([{ name: "sb-example-auth-token", value: "old" }]);
            await cookies.setAll!(
              [
                {
                  name: "sb-example-auth-token",
                  value: "new",
                  options: { path: "/", sameSite: "lax" },
                },
              ],
              { "Cache-Control": "private, no-store", Pragma: "no-cache" },
            );
            await cookies.setAll!(
              [{ name: "sb-example-extra", value: "second", options: { path: "/" } }],
              {},
            );
          },
        },
      }),
    );
    const response = await proxy(request);
    expect(request.cookies.get("sb-example-auth-token")?.value).toBe("new");
    expect(response.cookies.get("sb-example-auth-token")?.value).toBe("new");
    expect(response.cookies.get("sb-example-extra")?.value).toBe("second");
    expect(response.headers.get("x-middleware-request-cookie")).toContain(
      "sb-example-auth-token=new",
    );
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Pragma")).toBe("no-cache");
  });
  it("does not convert a proxy failure into a replacement identity or a redirect", async () => {
    mocks.createServerClient.mockReturnValue({
      auth: { getClaims: vi.fn().mockRejectedValue(new Error("network")) },
    });
    const response = await proxy(new NextRequest("http://localhost:3000/"));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.cookies.getAll()).toEqual([]);
  });
  it("uses a new client for each request and writes cookie changes through Next.js", async () => {
    const store = { getAll: () => [{ name: "session", value: "old" }], set: vi.fn() };
    mocks.cookies.mockResolvedValue(store);
    mocks.createServerClient.mockImplementation(
      (_url, _key, { cookies }: { cookies: CookieMethodsServer }) => {
        expect(cookies.getAll()).toEqual([{ name: "session", value: "old" }]);
        cookies.setAll!([{ name: "session", value: "new", options: { path: "/" } }], {});
        return { requestScoped: true };
      },
    );
    await createRequestClient();
    await createRequestClient();
    expect(mocks.createServerClient).toHaveBeenCalledTimes(2);
    expect(store.set).toHaveBeenCalledWith("session", "new", { path: "/" });
  });
});
