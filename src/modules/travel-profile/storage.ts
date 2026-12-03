import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { savedProfileSchema } from "./contract";
import type { SavedProfile, TravelProfile } from "./contract";

export function isDatabaseConfigured() {
  return getSupabaseConfig() !== null;
}

export async function saveTripProfile(
  supabase: SupabaseClient,
  p: TravelProfile,
): Promise<SavedProfile> {
  const row = {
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
  // The invoker-scoped database function derives auth.uid() and performs one
  // atomic INSERT ... ON CONFLICT(user_id) DO UPDATE of answer columns only.
  const { data, error } = await supabase
    .rpc("save_my_trip_profile", { p_answers: row })
    .single<Record<string, unknown>>();
  if (error || !data) throw new Error("Profile storage failed", { cause: error });
  return savedProfileSchema.parse({
    id: data.id,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
    answers: {
      destinations: data.destinations,
      departureDate: data.departure_date,
      returnDate: data.return_date,
      travellers: data.travellers,
      companions: data.companions,
      startingLocation: data.starting_location,
      endingLocation: data.ending_location,
      transport: data.transport,
      interests: data.interest_scores,
      topInterests: data.top_interests,
      pace: data.travel_pace,
      adventureLevel: data.adventure_level,
      touristPreference: data.tourist_preference,
      dailySchedule: data.daily_schedule,
      freeTime: data.free_time_preference,
      styleNotes: data.style_notes,
      budget: data.budget,
      accommodation: data.accommodation,
      dailyTravelTime: data.max_daily_travel_time,
      walking: data.walking,
      visitedPlaces: data.visited_places,
      avoidActivities: data.activities_to_avoid,
      additionalInstructions: data.additional_instructions,
    },
  });
}
