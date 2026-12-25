import { NextRequest } from "next/server";
import { z } from "zod";
import { listRetainedHistory, loadRetainedHistory } from "@/modules/recommendations/library";
import { invalidLibraryRequest, libraryResponse } from "../library-response";
import { recommendationFailureResponse, rejectRecommendationOrigin } from "../read-response";

export const runtime = "nodejs";
export async function GET(request: NextRequest) {
  const rejected = rejectRecommendationOrigin(request);
  if (rejected) return rejected;
  const id = request.nextUrl.searchParams.get("id");
  if (id !== null && !z.uuid().safeParse(id).success) return invalidLibraryRequest();
  try {
    return id === null
      ? libraryResponse(await listRetainedHistory())
      : libraryResponse(await loadRetainedHistory(id));
  } catch {
    return recommendationFailureResponse("storage-failed");
  }
}
