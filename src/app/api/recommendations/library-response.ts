import { NextResponse } from "next/server";
import { recommendationFailureResponse } from "./read-response";

export const libraryHeaders = { "Cache-Control": "no-store" };
export function invalidLibraryRequest() {
  return NextResponse.json(
    { code: "INVALID_COLLECTION_REQUEST", message: "Please check your collection request." },
    { status: 400, headers: libraryHeaders },
  );
}
export function libraryResponse<T>(
  result:
    | { kind: "loaded"; data: T }
    | {
        kind: "unavailable" | "unauthenticated" | "auth-unavailable" | "storage-failed" | "evicted";
      },
) {
  if (result.kind === "loaded") return NextResponse.json(result.data, { headers: libraryHeaders });
  if (result.kind === "evicted")
    return NextResponse.json(
      {
        code: "RECOMMENDATION_EVICTED",
        message:
          "This recommendation is no longer retained. Refresh History and choose another collection.",
      },
      { status: 409, headers: libraryHeaders },
    );
  return recommendationFailureResponse(result.kind);
}
