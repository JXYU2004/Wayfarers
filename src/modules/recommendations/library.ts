import "server-only";
import { z } from "zod";
import { createRequestClient } from "@/lib/supabase/server";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { isLostSessionError } from "@/lib/supabase/errors";
import { recommendationPlaceSchema, recommendationResponseSchema } from "./contract";
import {
  bookmarkSourceSchema,
  countrySchema,
  historySummarySchema,
  historyContentSchema,
  type SavePlaceRequest,
} from "./library-contract";

type Failure = {
  kind: "unavailable" | "unauthenticated" | "auth-unavailable" | "storage-failed" | "evicted";
};
type Result<T> = Failure | { kind: "loaded"; data: T };

async function verifiedClient() {
  if (!getSupabaseConfig()) return { kind: "unavailable" } as const;
  try {
    const client = await createRequestClient();
    const { data, error } = await client.auth.getClaims();
    if (error)
      return { kind: isLostSessionError(error) ? "unauthenticated" : "auth-unavailable" } as const;
    const owner = z.uuid().safeParse(data?.claims.sub);
    if (!owner.success) return { kind: "unauthenticated" } as const;
    return { kind: "verified", client, ownerId: owner.data } as const;
  } catch {
    return { kind: "auth-unavailable" } as const;
  }
}

const storedSummarySchema = z.object({
  user_id: z.uuid(),
  id: z.uuid(),
  created_at: z.iso.datetime({ offset: true }),
  trip_name: z.string().trim().min(1),
  destinations: historySummarySchema.shape.destinations,
});
const storedContentSchema = storedSummarySchema.extend(
  recommendationResponseSchema.shape.categories.shape,
);
const storedPlaceSchema = z
  .object({
    id: z.uuid(),
    user_id: z.uuid(),
    country: countrySchema,
    place: recommendationPlaceSchema,
    source_generation_id: z.uuid().nullable(),
    source_category: bookmarkSourceSchema.shape.category.nullable(),
    source_index: bookmarkSourceSchema.shape.index.nullable(),
  })
  .superRefine((row, context) => {
    const values = [row.source_generation_id, row.source_category, row.source_index];
    if (values.some((value) => value === null) && values.some((value) => value !== null))
      context.addIssue({ code: "custom", message: "Incomplete bookmark provenance" });
  });

function summary(row: z.infer<typeof storedSummarySchema>) {
  return historySummarySchema.parse({
    id: row.id,
    createdAt: row.created_at,
    tripName: row.trip_name,
    destinations: row.destinations,
  });
}
function bookmark(value: unknown, ownerId: string) {
  const row = storedPlaceSchema.parse(value);
  if (row.user_id !== ownerId) throw new Error("Unverified bookmark owner");
  const source =
    row.source_generation_id === null
      ? null
      : bookmarkSourceSchema.parse({
          generationId: row.source_generation_id,
          category: row.source_category,
          index: row.source_index,
        });
  return { id: row.id, country: row.country, place: row.place, source };
}

export async function listRetainedHistory(): Promise<
  Result<{ ownerId: string; history: z.infer<typeof historySummarySchema>[] }>
> {
  const auth = await verifiedClient();
  if (auth.kind !== "verified") return auth;
  try {
    const { data, error } = await auth.client
      .from("recommendation")
      .select("user_id,id,created_at,trip_name,destinations")
      .eq("user_id", auth.ownerId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .limit(3);
    if (error) return { kind: "storage-failed" };
    const rows = z.array(storedSummarySchema).max(3).parse(data);
    if (rows.some((row) => row.user_id !== auth.ownerId)) return { kind: "storage-failed" };
    return { kind: "loaded", data: { ownerId: auth.ownerId, history: rows.map(summary) } };
  } catch {
    return { kind: "storage-failed" };
  }
}

export async function loadRetainedHistory(
  id: string,
): Promise<
  Result<{ ownerId: string; recommendation: z.infer<typeof historyContentSchema> | null }>
> {
  const auth = await verifiedClient();
  if (auth.kind !== "verified") return auth;
  try {
    const { data, error } = await auth.client.rpc("load_my_recommendation", { p_id: id });
    if (error) return { kind: "storage-failed" };
    if (data === null)
      return { kind: "loaded", data: { ownerId: auth.ownerId, recommendation: null } };
    const row = storedContentSchema.parse(data);
    if (row.user_id !== auth.ownerId || row.id !== id) return { kind: "storage-failed" };
    const { user_id, id: generationId, created_at, trip_name, destinations, ...categories } = row;
    void user_id;
    return {
      kind: "loaded",
      data: {
        ownerId: auth.ownerId,
        recommendation: historyContentSchema.parse({
          id: generationId,
          createdAt: created_at,
          tripName: trip_name,
          destinations,
          response: { categories },
        }),
      },
    };
  } catch {
    return { kind: "storage-failed" };
  }
}

export async function listSavedPlaces(): Promise<
  Result<{ ownerId: string; bookmarks: ReturnType<typeof bookmark>[] }>
> {
  const auth = await verifiedClient();
  if (auth.kind !== "verified") return auth;
  try {
    const bookmarks: ReturnType<typeof bookmark>[] = [];
    let cursor: string | null = null;
    for (;;) {
      let query = auth.client
        .from("saved_places")
        .select("id,user_id,country,place,source_generation_id,source_category,source_index")
        .eq("user_id", auth.ownerId)
        .order("id", { ascending: true })
        .limit(500);
      if (cursor) query = query.gt("id", cursor);
      const { data, error } = await query;
      if (error) return { kind: "storage-failed" };
      const rows = z.array(storedPlaceSchema).max(500).parse(data);
      if (rows.some((row, index) => row.id <= (index ? rows[index - 1].id : (cursor ?? ""))))
        return { kind: "storage-failed" };
      bookmarks.push(...rows.map((row) => bookmark(row, auth.ownerId)));
      if (rows.length < 500) break;
      cursor = rows[rows.length - 1].id;
    }
    return { kind: "loaded", data: { ownerId: auth.ownerId, bookmarks } };
  } catch {
    return { kind: "storage-failed" };
  }
}

export async function savePlace(
  input: SavePlaceRequest,
): Promise<Result<{ ownerId: string; bookmark: ReturnType<typeof bookmark> }>> {
  const auth = await verifiedClient();
  if (auth.kind !== "verified") return auth;
  try {
    const { data, error } = await auth.client.rpc("save_my_place", {
      p_country: input.country,
      p_place: input.place,
      p_generation_id: input.source.generationId,
      p_category: input.source.category,
      p_index: input.source.index,
    });
    if (error) return { kind: error.code === "WF002" ? "evicted" : "storage-failed" };
    const saved = bookmark(data, auth.ownerId);
    if (
      saved.source?.generationId !== input.source.generationId ||
      saved.source.category !== input.source.category ||
      saved.source.index !== input.source.index
    )
      return { kind: "storage-failed" };
    return { kind: "loaded", data: { ownerId: auth.ownerId, bookmark: saved } };
  } catch {
    return { kind: "storage-failed" };
  }
}

export async function deletePlace(
  id: string,
): Promise<Result<{ ownerId: string; id: string; removed: boolean }>> {
  const auth = await verifiedClient();
  if (auth.kind !== "verified") return auth;
  try {
    const { data, error } = await auth.client.rpc("delete_my_saved_place", { p_id: id });
    if (error || typeof data !== "boolean") return { kind: "storage-failed" };
    return { kind: "loaded", data: { ownerId: auth.ownerId, id, removed: data } };
  } catch {
    return { kind: "storage-failed" };
  }
}
