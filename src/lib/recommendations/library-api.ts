import { z } from "zod";
import {
  historyListSchema,
  historySelectionSchema,
  bookmarkListSchema,
  savedPlaceResponseSchema,
  deletedPlaceResponseSchema,
  type SavePlaceRequest,
} from "@/modules/recommendations/library-contract";
import { SessionLost, lostMessage, IdentityChanged, changedMessage } from "./client-api";

export class EvictedRecommendation extends Error {}
async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  ownerId: string,
  signal: AbortSignal,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch(path, {
    method,
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    ...(body
      ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : {}),
  });
  const data: unknown = await response.json().catch(() => null);
  if (response.status === 401) throw new SessionLost(lostMessage);
  if (
    response.status === 409 &&
    z.object({ code: z.literal("RECOMMENDATION_EVICTED") }).safeParse(data).success
  )
    throw new EvictedRecommendation(
      "This recommendation is no longer retained. Choose another collection from History.",
    );
  if (!response.ok) throw new Error("We couldn’t update your collection. Please try again.");
  const parsed = schema.parse(data);
  if (z.object({ ownerId: z.uuid() }).parse(parsed).ownerId !== ownerId)
    throw new IdentityChanged(changedMessage);
  return parsed;
}
export const readHistory = (owner: string, signal: AbortSignal) =>
  request("/api/recommendations/history", historyListSchema, owner, signal);
export const readSelectedHistory = (owner: string, id: string, signal: AbortSignal) =>
  request(
    "/api/recommendations/history?id=" + encodeURIComponent(id),
    historySelectionSchema,
    owner,
    signal,
  );
export const readBookmarks = (owner: string, signal: AbortSignal) =>
  request("/api/recommendations/bookmarks", bookmarkListSchema, owner, signal);
export const saveBookmark = (owner: string, input: SavePlaceRequest, signal: AbortSignal) =>
  request("/api/recommendations/bookmarks", savedPlaceResponseSchema, owner, signal, "POST", input);
export const removeBookmark = (owner: string, id: string, signal: AbortSignal) =>
  request("/api/recommendations/bookmarks", deletedPlaceResponseSchema, owner, signal, "DELETE", {
    id,
  });
