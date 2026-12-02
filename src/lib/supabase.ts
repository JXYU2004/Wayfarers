import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { SavedProfile, TravelProfile } from "@/modules/travel-profile/contract";

export function isDatabaseConfigured() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || url.includes("your-project")) return false;
  try {
    return ["https:", "http:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

export async function saveTripProfile(
  profileId: string,
  sessionId: string,
  p: TravelProfile,
): Promise<SavedProfile> {
  const supabase = createClient(
    process.env.SUPABASE_URL!,
    (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)!,
    {
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
  const row = {
    id: profileId,
    session_id: sessionId,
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
  if (!error && data) return { id: data.id, createdAt: data.created_at };
  // A retry after an interrupted response must not create another profile.
  if (error?.code === "23505") {
    const { data: existing, error: lookupError } = await supabase
      .from("trip_profiles")
      .select("id, created_at")
      .eq("id", profileId)
      .eq("session_id", sessionId)
      .single();
    if (!lookupError && existing) return { id: existing.id, createdAt: existing.created_at };
  }
  throw new Error("Profile storage failed", { cause: error });
}
