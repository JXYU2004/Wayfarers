import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isDeepStrictEqual } from "node:util";
import { getSupabaseConfig } from "@/lib/supabase/config";
import type { SavedProfile, TravelProfile } from "./contract";

export function isDatabaseConfigured() {
  return getSupabaseConfig() !== null;
}

export async function saveTripProfile(
  supabase: SupabaseClient,
  profileId: string,
  userId: string,
  p: TravelProfile,
): Promise<{ kind: "saved"; profile: SavedProfile } | { kind: "conflict" }> {
  const row = {
    id: profileId,
    user_id: userId,
    destinations: p.destinations,
    departure_date: p.departureDate,
    return_date: p.returnDate,
    travellers: p.travellers,
    companions: p.companions,
    starting_location: p.startingLocation,
    ending_location: p.endingLocation,
    transport: p.transport,
    interest_scores: p.interests,
    top_interests: p.topInterests,
    travel_pace: p.pace,
    adventure_level: p.adventureLevel,
    tourist_preference: p.touristPreference,
    daily_schedule: p.dailySchedule,
    free_time_preference: p.freeTime,
    style_notes: p.styleNotes,
    budget: p.budget,
    accommodation: p.accommodation,
    max_daily_travel_time: p.dailyTravelTime,
    walking: p.walking,
    visited_places: p.visitedPlaces,
    activities_to_avoid: p.avoidActivities,
    additional_instructions: p.additionalInstructions,
  };
  const { data, error } = await supabase
    .from("trip_profiles")
    .insert(row)
    .select("id, created_at")
    .single();
  if (!error && data)
    return { kind: "saved", profile: { id: data.id, createdAt: data.created_at } };
  // A retry after an interrupted response must not create another profile.
  if (error?.code === "23505") {
    const { data: existing, error: lookupError } = await supabase
      .from("trip_profiles")
      .select("*")
      .eq("id", profileId)
      .eq("user_id", userId)
      .single();
    if (!lookupError && existing) {
      const identical = Object.entries(row).every(([key, value]) =>
        isDeepStrictEqual(existing[key], value),
      );
      if (identical)
        return { kind: "saved", profile: { id: existing.id, createdAt: existing.created_at } };
      return { kind: "conflict" };
    }
  }
  throw new Error("Profile storage failed", { cause: error });
}
