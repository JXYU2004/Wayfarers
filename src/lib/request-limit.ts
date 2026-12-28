import "server-only";

export type LimitResult = { allowed: true } | { allowed: false; retryAfter: number };
type Counter = { attempts: number; expiresAt: number };
const counters = new Map<string, Counter>();

function redisConfiguration() {
  const customUrl = process.env.SAVE_RATE_LIMIT_REDIS_URL?.trim();
  const customToken = process.env.SAVE_RATE_LIMIT_REDIS_TOKEN?.trim();
  // Select a complete provider pair; never combine credentials from two stores.
  const custom = Boolean(customUrl || customToken);
  const url = custom ? customUrl : process.env.KV_REST_API_URL?.trim();
  const token = custom ? customToken : process.env.KV_REST_API_TOKEN?.trim();
  if (!url || !token) throw new Error("Shared save limiter is not configured");
  try {
    const endpoint = new URL(url);
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password) throw new Error();
  } catch {
    throw new Error("Shared save limiter requires an HTTPS REST endpoint");
  }
  return { url, token };
}

function positiveInteger(value: string | undefined, fallback: number) {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > 86_400)
    throw new Error("Invalid save limit configuration");
  return number;
}

// Increment and expiry must be one atomic operation across application instances.
const increment = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('PTTL', KEYS[1])}
`;

export async function consumeSaveAttempt(userId: string): Promise<LimitResult> {
  const limit = positiveInteger(process.env.SAVE_RATE_LIMIT_MAX, 10);
  const windowMs = positiveInteger(process.env.SAVE_RATE_LIMIT_WINDOW_SECONDS, 60) * 1000;
  const store =
    process.env.SAVE_RATE_LIMIT_STORE ??
    (process.env.NODE_ENV === "production" ? "redis" : "memory");
  let attempts: number;
  let remainingMs: number;

  if (store === "memory") {
    if (process.env.NODE_ENV === "production")
      throw new Error("Production saving requires the shared Redis limiter");
    const now = Date.now();
    for (const [key, counter] of counters) if (counter.expiresAt <= now) counters.delete(key);
    let counter = counters.get(userId);
    if (!counter) {
      // Bound process memory. Reject safely rather than evicting active allowances.
      if (counters.size >= 10_000) throw new Error("Save limiter capacity reached");
      counter = { attempts: 0, expiresAt: now + windowMs };
      counters.set(userId, counter);
    }
    attempts = ++counter.attempts;
    remainingMs = counter.expiresAt - now;
  } else if (store === "redis") {
    const { url, token } = redisConfiguration();
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(["EVAL", increment, "1", `wayfarers:save:${userId}`, String(windowMs)]),
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    const data = await response.json();
    if (!response.ok || data.error || !Array.isArray(data.result) || data.result.length !== 2)
      throw new Error("Shared save limiter unavailable");
    [attempts, remainingMs] = data.result;
    if (
      !Number.isSafeInteger(attempts) ||
      attempts < 1 ||
      !Number.isSafeInteger(remainingMs) ||
      remainingMs < 0
    )
      throw new Error("Invalid shared save counter");
  } else {
    throw new Error("Unknown save limiter store");
  }

  return attempts <= limit
    ? { allowed: true }
    : { allowed: false, retryAfter: Math.max(1, Math.ceil(remainingMs / 1000)) };
}
