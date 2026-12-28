import { afterEach, beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SAVE_RATE_LIMIT_STORE", "memory");
  vi.stubEnv("SAVE_RATE_LIMIT_MAX", "10");
  vi.stubEnv("SAVE_RATE_LIMIT_WINDOW_SECONDS", "60");
  for (const name of [
    "SAVE_RATE_LIMIT_REDIS_URL",
    "SAVE_RATE_LIMIT_REDIS_TOKEN",
    "KV_REST_API_URL",
    "KV_REST_API_TOKEN",
    "KV_REST_API_READ_ONLY_TOKEN",
    "REDIS_URL",
  ])
    vi.stubEnv(name, "");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("admits ten concurrent attempts per owner and resets at the window boundary", async () => {
  vi.useFakeTimers();
  const { consumeSaveAttempt } = await import("@/lib/request-limit");
  const results = await Promise.all(Array.from({ length: 11 }, () => consumeSaveAttempt("owner")));
  expect(results.filter((result) => result.allowed)).toHaveLength(10);
  expect(results[10]).toEqual({ allowed: false, retryAfter: 60 });
  expect(await consumeSaveAttempt("other")).toEqual({ allowed: true });
  vi.advanceTimersByTime(59_001);
  expect(await consumeSaveAttempt("owner")).toEqual({ allowed: false, retryAfter: 1 });
  vi.advanceTimersByTime(999);
  expect(await consumeSaveAttempt("owner")).toEqual({ allowed: true });
});

it("honours configuration and rejects invalid configuration", async () => {
  vi.stubEnv("SAVE_RATE_LIMIT_MAX", "1");
  vi.stubEnv("SAVE_RATE_LIMIT_WINDOW_SECONDS", "5");
  const { consumeSaveAttempt } = await import("@/lib/request-limit");
  expect(await consumeSaveAttempt("owner")).toEqual({ allowed: true });
  expect(await consumeSaveAttempt("owner")).toEqual({ allowed: false, retryAfter: 5 });
  vi.stubEnv("SAVE_RATE_LIMIT_MAX", "0");
  await expect(consumeSaveAttempt("owner")).rejects.toThrow();
});

it("uses the shared counter's allowance and expiry and rejects storage failures", async () => {
  vi.stubEnv("SAVE_RATE_LIMIT_STORE", "redis");
  vi.stubEnv("SAVE_RATE_LIMIT_REDIS_URL", "https://redis.example");
  vi.stubEnv("SAVE_RATE_LIMIT_REDIS_TOKEN", "server-secret");
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ result: [10, 1200] }))
    .mockResolvedValueOnce(Response.json({ result: [11, 1200] }))
    .mockResolvedValueOnce(Response.json({ error: "unavailable" }, { status: 503 }));
  vi.stubGlobal("fetch", fetch);
  const { consumeSaveAttempt } = await import("@/lib/request-limit");
  expect(await consumeSaveAttempt("owner")).toEqual({ allowed: true });
  expect(await consumeSaveAttempt("owner")).toEqual({ allowed: false, retryAfter: 2 });
  const options = fetch.mock.calls[0][1];
  expect(options.headers.Authorization).toBe("Bearer server-secret");
  expect(JSON.parse(options.body)).toEqual([
    "EVAL",
    expect.any(String),
    "1",
    "wayfarers:save:owner",
    "60000",
  ]);
  await expect(consumeSaveAttempt("owner")).rejects.toThrow();
});

it("uses the existing provider REST pair without a duplicate custom pair", async () => {
  vi.stubEnv("SAVE_RATE_LIMIT_STORE", "redis");
  vi.stubEnv("KV_REST_API_URL", "https://provider.example");
  vi.stubEnv("KV_REST_API_TOKEN", "provider-write-token");
  vi.stubEnv("KV_REST_API_READ_ONLY_TOKEN", "never-use-read-only");
  vi.stubEnv("REDIS_URL", "redis://not-a-rest-endpoint");
  const fetch = vi.fn().mockResolvedValue(Response.json({ result: [1, 60000] }));
  vi.stubGlobal("fetch", fetch);
  const { consumeSaveAttempt } = await import("@/lib/request-limit");
  expect(await consumeSaveAttempt("owner")).toEqual({ allowed: true });
  expect(fetch).toHaveBeenCalledWith(
    "https://provider.example",
    expect.objectContaining({
      headers: { Authorization: "Bearer provider-write-token", "Content-Type": "application/json" },
    }),
  );
});

it("does not mix an incomplete custom pair with another provider's credentials", async () => {
  vi.stubEnv("SAVE_RATE_LIMIT_STORE", "redis");
  vi.stubEnv("SAVE_RATE_LIMIT_REDIS_URL", "https://custom.example");
  vi.stubEnv("KV_REST_API_URL", "https://provider.example");
  vi.stubEnv("KV_REST_API_TOKEN", "provider-write-token");
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const { consumeSaveAttempt } = await import("@/lib/request-limit");
  await expect(consumeSaveAttempt("owner")).rejects.toThrow("not configured");
  expect(fetch).not.toHaveBeenCalled();
});

it("does not substitute a read-only token or native Redis URL", async () => {
  vi.stubEnv("SAVE_RATE_LIMIT_STORE", "redis");
  vi.stubEnv("KV_REST_API_URL", "https://provider.example");
  vi.stubEnv("KV_REST_API_READ_ONLY_TOKEN", "read-only");
  vi.stubEnv("REDIS_URL", "redis://not-a-rest-endpoint");
  const { consumeSaveAttempt } = await import("@/lib/request-limit");
  await expect(consumeSaveAttempt("owner")).rejects.toThrow("not configured");
  vi.stubEnv("KV_REST_API_TOKEN", "write-token");
  vi.stubEnv("KV_REST_API_URL", "redis://not-a-rest-endpoint");
  await expect(consumeSaveAttempt("owner")).rejects.toThrow("HTTPS REST");
});

it("defaults production to shared storage and refuses explicit memory mode", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("SAVE_RATE_LIMIT_STORE", undefined);
  const { consumeSaveAttempt } = await import("@/lib/request-limit");
  await expect(consumeSaveAttempt("owner")).rejects.toThrow("not configured");
  vi.stubEnv("SAVE_RATE_LIMIT_STORE", "memory");
  await expect(consumeSaveAttempt("owner")).rejects.toThrow("Production saving requires");
});

it("fails closed on Redis authentication and network errors", async () => {
  vi.stubEnv("SAVE_RATE_LIMIT_STORE", "redis");
  vi.stubEnv("KV_REST_API_URL", "https://provider.example");
  vi.stubEnv("KV_REST_API_TOKEN", "write-token");
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ error: "Unauthorized" }, { status: 401 }))
    .mockRejectedValueOnce(new TypeError("offline"));
  vi.stubGlobal("fetch", fetch);
  const { consumeSaveAttempt } = await import("@/lib/request-limit");
  await expect(consumeSaveAttempt("owner")).rejects.toThrow("unavailable");
  await expect(consumeSaveAttempt("owner")).rejects.toThrow("offline");
  expect(fetch).toHaveBeenCalledTimes(2);
});
