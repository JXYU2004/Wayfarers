// Local protocol fixture: real Supabase SDK/cookies/JWT verification, fake external service.
// No production credentials or external network requests are used.
import http from "node:http";
import { generateKeyPairSync, randomUUID, sign, verify } from "node:crypto";
import recommendationExample from "../../docs/stage-2/recommendation-example.json" with { type: "json" };

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-key", alg: "RS256", use: "sig" };
const base = "http://127.0.0.1:54329";
let forms = [];
let users = [];
let nextFormId = 9007199254740993n;
const refreshTokens = new Map();
let attempts = 0;
let refreshes = 0;
let signupFailure = false;
let readFailure = false;
let userFailure = false;
let userUnavailable = false;
let recommendationFailure = false;
let recommendations = [];
let rpcCalls = [];
const resolutions = new Map();

function session(user, lifetime = 3600) {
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
      exp: now + lifetime,
      session_id: user.sessionId,
    }),
  ).toString("base64url");
  const unsigned = `${header}.${payload}`;
  const refreshToken = randomUUID();
  if (lifetime > 0) refreshTokens.set(refreshToken, user.id);
  return {
    access_token: `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url")}`,
    refresh_token: refreshToken,
    token_type: "bearer",
    expires_in: lifetime,
    expires_at: now + lifetime,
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
    return claims.exp > Date.now() / 1000 &&
      claims.iss === `${base}/auth/v1` &&
      claims.aud === "authenticated" &&
      claims.role === "authenticated" &&
      users.some((user) => user.id === claims.sub)
      ? claims.sub
      : null;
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
    forms = [];
    users = [];
    nextFormId = 9007199254740993n;
    refreshTokens.clear();
    attempts = 0;
    refreshes = 0;
    signupFailure = false;
    readFailure = false;
    userFailure = false;
    userUnavailable = false;
    recommendationFailure = false;
    recommendations = [];
    rpcCalls = [];
    resolutions.clear();
    return send(200, {});
  }
  if (url.pathname === "/__test/state")
    return send(200, { forms, users, attempts, refreshes, recommendations, rpcCalls });
  if (url.pathname === "/__test/recommendations") {
    recommendations = body.recommendations;
    return send(200, {});
  }
  if (url.pathname === "/__test/resolution") {
    // Explicit server classifications for handoff tests; no browser JSON comparison.
    resolutions.set(body.ownerId, body.resolution);
    return send(200, {});
  }
  if (url.pathname === "/__test/expired-session") {
    const user = users.find((u) => u.id === identity(request));
    return user ? send(200, session(user, -3600)) : send(401, { code: "bad_jwt" });
  }
  if (url.pathname === "/__test/failure") {
    if (body.signup !== undefined) signupFailure = body.signup;
    if (body.read !== undefined) readFailure = body.read;
    if (body.user !== undefined) userFailure = body.user;
    if (body.userUnavailable !== undefined) userUnavailable = body.userUnavailable;
    if (body.recommendations !== undefined) recommendationFailure = body.recommendations;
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
    const user = users.find((u) => u.id === refreshTokens.get(body.refresh_token));
    refreshTokens.delete(body.refresh_token);
    return user
      ? send(200, session(user))
      : send(400, { code: "refresh_token_not_found", msg: "Refresh token not found" });
  }
  if (url.pathname === "/auth/v1/logout") return send(204, null);
  if (url.pathname === "/auth/v1/user") {
    if (userUnavailable)
      return send(503, { code: "unexpected_failure", msg: "Temporarily unavailable" });
    if (userFailure)
      return send(401, {
        code: "user_not_found",
        error_code: "user_not_found",
        msg: "User not found",
      });
    const user = users.find((u) => u.id === identity(request));
    return user ? send(200, user) : send(401, { code: "bad_jwt", msg: "Invalid token" });
  }
  // Non-touching owner reads for the collection library. Legacy protocol scenarios
  // omit snapshot countries, so their synthetic rows have a fixed fixture value.
  if (url.pathname === "/rest/v1/recommendation" && request.method === "GET") {
    const userId = identity(request);
    if (!userId) return send(401, { code: "42501" });
    if (recommendationFailure) return send(503, { message: "Simulated recommendation failure" });
    return send(
      200,
      recommendations
        .filter((row) => row.user_id === userId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id))
        .slice(0, 3)
        .map((row) => ({
          user_id: row.user_id,
          id: row.id,
          created_at: row.created_at,
          trip_name: row.trip_name,
          destinations: row.destinations ?? ["Japan"],
        })),
    );
  }
  if (url.pathname === "/rest/v1/saved_places" && request.method === "GET") {
    if (!identity(request)) return send(401, { code: "42501" });
    return send(200, []);
  }
  if (url.pathname.startsWith("/rest/v1/rpc/"))
    rpcCalls.push({ name: url.pathname.split("/").at(-1), params: body });
  if (url.pathname === "/rest/v1/rpc/resolve_my_recommendation") {
    const userId = identity(request);
    if (!userId) return send(401, { code: "42501" });
    if (!forms.some((form) => form.user_id === userId))
      return send(200, { ownerId: userId, resolution: { kind: "missing-profile" } });
    if (!resolutions.has(userId))
      resolutions.set(userId, { kind: "generation-required", requestId: randomUUID() });
    const resolution = resolutions.get(userId);
    if (resolution.kind === "ready" && !body.p_load_content) {
      const { id, createdAt, tripName } = resolution.recommendation;
      return send(200, {
        ownerId: userId,
        resolution: { ...resolution, recommendation: { id, createdAt, tripName } },
      });
    }
    return send(200, { ownerId: userId, resolution });
  }
  if (url.pathname === "/rest/v1/rpc/read_my_latest_recommendation") {
    const userId = identity(request);
    if (!userId) return send(401, { code: "42501" });
    if (recommendationFailure) return send(503, { message: "Simulated recommendation failure" });
    const latest = recommendations
      .filter((row) => row.user_id === userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id))[0];
    if (!latest) return send(200, null);
    if (body.p_load_content) latest.last_accessed_at = new Date().toISOString();
    return send(200, {
      ownerId: userId,
      recommendation: {
        id: latest.id,
        createdAt: latest.created_at,
        tripName: latest.trip_name,
        ...(body.p_load_content ? { response: latest.response ?? recommendationExample } : {}),
      },
    });
  }
  if (url.pathname === "/rest/v1/form" && request.method === "GET") {
    const userId = identity(request);
    if (!userId) return send(401, { code: "42501" });
    if (readFailure) return send(503, { message: "Simulated private read failure" });
    const filter = url.searchParams.get("user_id");
    return send(
      200,
      forms.filter(
        (form) => form.user_id === userId && (!filter || filter === `eq.${form.user_id}`),
      ),
    );
  }
  if (url.pathname === "/rest/v1/rpc/load_my_form") {
    const userId = identity(request);
    if (!userId) return send(401, { code: "42501" });
    if (readFailure) return send(503, { message: "Simulated private read failure" });
    return send(200, forms.find((form) => form.user_id === userId) ?? null);
  }
  if (url.pathname === "/rest/v1/rpc/load_my_form_for_preparation") {
    const userId = identity(request);
    if (!userId) return send(401, { code: "42501" });
    if (readFailure) return send(503, { message: "Simulated private read failure" });
    if (!body.p_expected_request_id) return send(400, { code: "22023" });
    const form = forms.find((row) => row.user_id === userId);
    if (!form) return send(200, null);
    if (resolutions.get(userId)?.requestId !== body.p_expected_request_id)
      return send(409, { code: "40001" });
    return send(200, form);
  }
  if (url.pathname === "/rest/v1/rpc/insert_or_update_form") {
    const userId = identity(request);
    if (!userId) return send(401, { code: "42501" });
    const row = {
      form_id: String(nextFormId++),
      user_id: userId,
      json: body.p_json,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    forms = forms.filter((form) => form.user_id !== userId);
    forms.push(row);
    return send(200, row);
  }
  return send(404, { message: "Unknown fixture endpoint" });
});
server.listen(54329, "127.0.0.1");
