import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { discoverRecommendations } from "@/modules/recommendations/discovery-server";
import type { DiscoveryState } from "@/modules/recommendations/discovery";

export const runtime = "nodejs";
export const maxDuration = 90;
const headers = { "Cache-Control": "no-store" };
function originAllowed(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return request.method === "GET";
  try {
    const source = new URL(origin);
    return (
      source.host === (request.headers.get("host") || request.nextUrl.host) &&
      source.protocol === request.nextUrl.protocol
    );
  } catch {
    return false;
  }
}
function respond(state: DiscoveryState) {
  const status =
    state.status === "pending"
      ? 202
      : state.status === "unauthenticated"
        ? 401
        : state.status === "missing-profile"
          ? 404
          : state.status === "failed"
            ? 502
            : state.status === "unavailable"
              ? 503
              : state.status === "rate-limited"
                ? 429
                : 200;
  return NextResponse.json(state, {
    status,
    headers: {
      ...headers,
      ...(state.status === "rate-limited" ? { "Retry-After": String(state.retryAfter) } : {}),
    },
  });
}
export async function GET(request: NextRequest) {
  if (!originAllowed(request))
    return NextResponse.json(
      { message: "Open recommendations from Wayfarers." },
      { status: 403, headers },
    );
  return respond(await discoverRecommendations());
}
export async function POST(request: NextRequest) {
  if (!originAllowed(request))
    return NextResponse.json(
      { message: "Open recommendations from Wayfarers." },
      { status: 403, headers },
    );
  if (!request.headers.get("content-type")?.includes("application/json"))
    return NextResponse.json({ message: "Send a JSON request." }, { status: 415, headers });
  let body;
  try {
    const text = await request.text();
    if (text.length > 512)
      return NextResponse.json({ message: "Request too large." }, { status: 413, headers });
    body = z.strictObject({ retry: z.boolean().optional() }).parse(JSON.parse(text));
  } catch {
    return NextResponse.json(
      { message: "Invalid recommendation request." },
      { status: 400, headers },
    );
  }
  return respond(await discoverRecommendations(true, body.retry === true));
}
