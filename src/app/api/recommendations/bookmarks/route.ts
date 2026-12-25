import { NextRequest } from "next/server";
import { listSavedPlaces, savePlace, deletePlace } from "@/modules/recommendations/library";
import {
  savePlaceRequestSchema,
  deletePlaceRequestSchema,
} from "@/modules/recommendations/library-contract";
import { invalidLibraryRequest, libraryResponse } from "../library-response";
import { recommendationFailureResponse, rejectRecommendationOrigin } from "../read-response";

export const runtime = "nodejs";
export async function GET(request: NextRequest) {
  const rejected = rejectRecommendationOrigin(request);
  if (rejected) return rejected;
  try {
    return libraryResponse(await listSavedPlaces());
  } catch {
    return recommendationFailureResponse("storage-failed");
  }
}
export async function POST(request: NextRequest) {
  const rejected = rejectRecommendationOrigin(request);
  if (rejected) return rejected;
  const input = savePlaceRequestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return invalidLibraryRequest();
  try {
    return libraryResponse(await savePlace(input.data));
  } catch {
    return recommendationFailureResponse("storage-failed");
  }
}
export async function DELETE(request: NextRequest) {
  const rejected = rejectRecommendationOrigin(request);
  if (rejected) return rejected;
  const input = deletePlaceRequestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return invalidLibraryRequest();
  try {
    return libraryResponse(await deletePlace(input.data.id));
  } catch {
    return recommendationFailureResponse("storage-failed");
  }
}
