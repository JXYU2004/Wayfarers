import { readFile } from "node:fs/promises";

export const owner = "11111111-1111-4111-8111-111111111111";
export const stranger = "22222222-2222-4222-8222-222222222222";
export const bootstrap = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users(id uuid primary key, created_at timestamptz not null default '2026-11-01Z', is_anonymous boolean not null default true);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to public;
  grant execute on function auth.uid() to public;
  insert into auth.users(id) values ('${owner}'), ('${stranger}');
`;
export const migrations = await Promise.all(
  [
    "20261201000000_create_trip_profiles.sql",
    "20261203000000_own_trip_profiles.sql",
    "20261203010000_single_owned_profile.sql",
    "20261204000000_form_schema.sql",
    "20261204010000_form_factories.sql",
    "20261204020000_form_components.sql",
    "20261205000000_profile_retention.sql",
    "20261205010000_form_activity.sql",
    "20261208000000_countries_trip_name.sql",
  ].map((name) =>
    readFile(new URL(`../../../supabase/migrations/${name}`, import.meta.url), "utf8"),
  ),
);

export function questionnaire(overrides = {}) {
  return {
    tripName: "Spring holiday",
    destinations: ["Japan", "Italy", "Indonesia"],
    departureDate: "2027-04-03",
    returnDate: "2027-04-10",
    travellers: 1,
    companions: "solo",
    startingLocation: "Kyoto Station, Japan",
    endingLocation: "Kansai International Airport, Japan",
    transport: "public",
    interests: {
      nature: 8,
      adventure: 2,
      culture: 9,
      food: 10,
      shopping: 1,
      photography: 7,
      relaxation: 5,
      hiddenGems: 6,
    },
    topInterests: ["culture", "food", "nature"],
    pace: "balanced",
    adventureLevel: "moderate",
    touristPreference: "mixture",
    dailySchedule: "flexible",
    freeTime: "some",
    styleNotes: "Keep a quiet afternoon.",
    budget: "midrange",
    accommodation: "hotels",
    dailyTravelTime: "1to2",
    walking: "moderate",
    visitedPlaces: "Tokyo; happy to revisit.",
    avoidActivities: "Theme parks",
    additionalInstructions: "Vegetarian meals",
    ...overrides,
  };
}

export const detailTables = [
  "interest",
  "trip",
  "destination",
  "travel_style",
  "practical_preference",
];
export const tables = ["form", ...detailTables, "country"];
