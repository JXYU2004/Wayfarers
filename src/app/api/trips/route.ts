import { NextRequest, NextResponse } from "next/server";
import { isDatabaseConfigured, saveTripProfile } from "@/lib/supabase";
import { submissionSchema, validationErrors } from "@/modules/travel-profile/contract";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (origin) {
    // Next.js can use an internal hostname in request.url. Compare the browser's
    // origin against the public Host header, which the browser cannot override.
    let sameOrigin = false;
    try {
      const source = new URL(origin);
      const target = new URL(request.url);
      sameOrigin =
        source.host === (request.headers.get("host") || target.host) &&
        source.protocol === target.protocol;
    } catch {
      /* A malformed Origin is rejected below. */
    }
    if (!sameOrigin)
      return NextResponse.json(
        { message: "Please submit your profile from Wayfarers." },
        { status: 403, headers },
      );
  }
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return NextResponse.json(
      { message: "Send your travel profile as JSON." },
      { status: 415, headers },
    );
  }
  let body: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > 32_768)
      return NextResponse.json(
        { message: "This profile is too large. Please shorten your notes." },
        { status: 413, headers },
      );
    body = JSON.parse(text);
  } catch {
    return NextResponse.json(
      { message: "We couldn’t read your profile. Please try again." },
      { status: 400, headers },
    );
  }
  const result = submissionSchema.safeParse(body);
  if (!result.success) {
    return NextResponse.json(
      {
        message: "Please check the highlighted details before continuing.",
        errors: validationErrors(result.error, "profile"),
      },
      { status: 422, headers },
    );
  }
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      {
        code: "DATABASE_NOT_CONFIGURED",
        message:
          "Development preview: Supabase is not configured. Your profile has not been saved to a database. Your draft is still available in this browser.",
      },
      { status: 503, headers },
    );
  }
  try {
    const { profileId, sessionId, profile } = result.data;
    const saved = await saveTripProfile(profileId, sessionId, profile);
    return NextResponse.json({ profile: saved }, { status: 201, headers });
  } catch {
    return NextResponse.json(
      {
        message:
          "We couldn’t save your profile right now. Your draft is safe in this browser. Please try again in a moment.",
      },
      { status: 502, headers },
    );
  }
}
