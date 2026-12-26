import type { NextRequest } from "next/server";
import { recommendationReadResponse } from "../../read-response";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  return recommendationReadResponse(request, true);
}
