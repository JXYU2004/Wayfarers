import { afterEach, beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("SAVE_RATE_LIMIT_STORE", "memory");
  vi.stubEnv("SAVE_RATE_LIMIT_MAX", "10");
  vi.stubEnv("SAVE_RATE_LIMIT_WINDOW_SECONDS", "60");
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
  expect(JSON.parse(options.body)).toEqual([
    "EVAL",
    expect.any(String),
    "1",
    "wayfarers:save:owner",
    "60000",
  ]);
  await expect(consumeSaveAttempt("owner")).rejects.toThrow();
});
