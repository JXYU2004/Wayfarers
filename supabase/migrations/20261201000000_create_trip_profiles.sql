-- Run this migration using the Supabase SQL editor or `supabase db push`.
create table public.trip_profiles (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  destinations text[] not null check (cardinality(destinations) between 1 and 10),
  departure_date date not null,
  return_date date not null check (return_date > departure_date),
  travellers smallint not null check (travellers between 1 and 50),
  companions text not null check (companions in ('solo', 'friends', 'family', 'partner', 'other')),
  starting_location text not null check (length(trim(starting_location)) between 1 and 120),
  ending_location text not null check (length(trim(ending_location)) between 1 and 120),
  transport text not null check (transport in ('public', 'car', 'combination', 'undecided')),
  interest_scores jsonb not null check (jsonb_typeof(interest_scores) = 'object'),
  top_interests text[] not null check (
    cardinality(top_interests) = 3 and
    top_interests <@ array['nature', 'adventure', 'culture', 'food', 'shopping', 'photography', 'relaxation', 'hiddenGems']::text[] and
    top_interests[1] <> top_interests[2] and top_interests[1] <> top_interests[3] and top_interests[2] <> top_interests[3]
  ),
  travel_pace text not null check (travel_pace in ('relaxed', 'balanced', 'packed')),
  adventure_level text not null check (adventure_level in ('easy', 'moderate', 'adventurous')),
  tourist_preference text not null check (tourist_preference in ('iconic', 'local', 'mixture')),
  daily_schedule text not null check (daily_schedule in ('early', 'flexible', 'late')),
  free_time_preference text not null check (free_time_preference in ('structured', 'some', 'spontaneous')),
  style_notes text not null default '' check (length(style_notes) <= 2000),
  budget text not null check (budget in ('budget', 'midrange', 'premium', 'luxury', 'undecided')),
  accommodation text not null check (accommodation in ('hostels', 'hotels', 'resorts', 'flexible')),
  max_daily_travel_time text not null check (max_daily_travel_time in ('under1', '1to2', '2to3', '3to5', 'flexible')),
  walking text not null check (walking in ('minimal', 'moderate', 'extensive')),
  visited_places text not null default '' check (length(visited_places) <= 2000),
  activities_to_avoid text not null default '' check (length(activities_to_avoid) <= 2000),
  additional_instructions text not null default '' check (length(additional_instructions) <= 2000),
  created_at timestamptz not null default now(),
  constraint solo_traveller check (companions <> 'solo' or travellers = 1)
);

create index trip_profiles_session_id_idx on public.trip_profiles (session_id);

-- No public read/write policies: all access goes through the validated server endpoint.
alter table public.trip_profiles enable row level security;
revoke all on table public.trip_profiles from anon, authenticated;
grant select, insert on table public.trip_profiles to service_role;

comment on table public.trip_profiles is 'Anonymous Stage 1 travel profiles. Session IDs group drafts; they are not authentication credentials.';
