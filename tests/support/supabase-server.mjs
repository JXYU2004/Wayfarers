// Local protocol fixture: real Supabase SDK/cookies/JWT verification, fake external service.
// No production credentials or external network requests are used.
import http from "node:http";
import { generateKeyPairSync, randomUUID, sign, verify } from "node:crypto";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-key", alg: "RS256", use: "sig" };
const base = "http://127.0.0.1:54329";
let profiles = [];
let users = [];
let attempts = 0;
let refreshes = 0;
let signupFailure = false;

function session(user) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid: jwk.kid })).toString(
    "base64url",
  );
  const payload = Buffer.from(
    JSON.stringify({
      iss: `${base}/auth/v1`,
      aud: "authenticated",
      sub: user.id,
      role: "authenticated",
      is_anonymous: true,
      iat: now,
      exp: now + 3600,
      session_id: user.sessionId,
    }),
  ).toString("base64url");
  const unsigned = `${header}.${payload}`;
  return {
    access_token: `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url")}`,
    refresh_token: user.id,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: now + 3600,
    user,
  };
}

function identity(request) {
  try {
    const token = request.headers.authorization?.replace(/^Bearer /, "");
    const [header, payload, signature] = token.split(".");
    if (
      !verify(
        "RSA-SHA256",
        Buffer.from(`${header}.${payload}`),
        publicKey,
        Buffer.from(signature, "base64url"),
      )
    )
      return null;
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    return claims.exp > Date.now() / 1000 ? claims.sub : null;
  } catch {
    return null;
  }
}

const server = http.createServer(async (request, response) => {
  response.setHeader("Access-Control-Allow-Origin", request.headers.origin || "*");
  response.setHeader(
    "Access-Control-Allow-Headers",
    "authorization, apikey, content-type, x-client-info, x-supabase-api-version, prefer",
  );
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  response.setHeader("Content-Type", "application/json");
  if (request.method === "OPTIONS") {
    response.end();
    return;
  }
  const url = new URL(request.url, base);
  let raw = "";
  for await (const chunk of request) raw += chunk;
  const body = raw ? JSON.parse(raw) : {};
  const send = (status, data) => {
    response.statusCode = status;
    response.end(JSON.stringify(data));
  };
  if (url.pathname === "/__test/reset") {
    profiles = [];
    users = [];
    attempts = 0;
    refreshes = 0;
    signupFailure = false;
    return send(200, {});
  }
  if (url.pathname === "/__test/state") return send(200, { profiles, users, attempts, refreshes });
  if (url.pathname === "/__test/failure") {
    signupFailure = body.signup;
    return send(200, {});
  }
  if (url.pathname.endsWith("/.well-known/jwks.json")) return send(200, { keys: [jwk] });
  if (url.pathname === "/auth/v1/signup") {
    attempts++;
    if (signupFailure)
      return send(503, { code: "unexpected_failure", msg: "Temporarily unavailable" });
    const user = {
      id: randomUUID(),
      sessionId: randomUUID(),
      aud: "authenticated",
      role: "authenticated",
      is_anonymous: true,
      app_metadata: {},
      user_metadata: {},
      created_at: new Date().toISOString(),
    };
    users.push(user);
    return send(200, session(user));
  }
  if (url.pathname === "/auth/v1/token") {
    refreshes++;
    const user = users.find((u) => u.id === body.refresh_token);
    return user
      ? send(200, session(user))
      : send(400, { code: "refresh_token_not_found", msg: "Refresh token not found" });
  }
  if (url.pathname === "/auth/v1/logout") return send(204, null);
  if (url.pathname === "/auth/v1/user") {
    const user = users.find((u) => u.id === identity(request));
    return user ? send(200, user) : send(401, { code: "bad_jwt", msg: "Invalid token" });
  }
  if (url.pathname === "/rest/v1/trip_profiles") {
    const userId = identity(request);
    if (!userId) return send(401, { code: "42501" });
    if (request.method === "POST") {
      if (body.user_id !== userId) return send(403, { code: "42501" });
      if (profiles.some((p) => p.id === body.id)) return send(409, { code: "23505" });
      const row = { ...body, created_at: new Date().toISOString() };
      profiles.push(row);
      return send(201, { id: row.id, created_at: row.created_at });
    }
    const row = profiles.find(
      (p) =>
        p.id === url.searchParams.get("id")?.slice(3) &&
        p.user_id === userId &&
        p.user_id === url.searchParams.get("user_id")?.slice(3),
    );
    return row ? send(200, row) : send(406, { code: "PGRST116" });
  }
  return send(404, { message: "Unknown fixture endpoint" });
});
server.listen(54329, "127.0.0.1");
