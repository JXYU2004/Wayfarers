-- Issue #12: schema/data cutover only. Deploy with #13/#14 in a write-maintenance
-- window: this retires the old write RPC; replacement factories follow separately.
begin;
lock table public.trip_profiles in access exclusive mode;

-- Keep original records (including unowned rows) intact, outside the Data API.
-- The old RPC's composite return type would otherwise retain an archive entry point.
drop function public.save_my_trip_profile(jsonb);
create schema wayfarers_legacy;
revoke all on schema wayfarers_legacy from public, anon, authenticated, service_role;
alter table public.trip_profiles set schema wayfarers_legacy;
revoke all on wayfarers_legacy.trip_profiles from public, anon, authenticated, service_role;
-- Account deletion removes that owner's archived records too; otherwise this
-- retained reference would block deleting a migrated Supabase account.
alter table wayfarers_legacy.trip_profiles
  drop constraint trip_profiles_user_id_fkey,
  add constraint trip_profiles_user_id_fkey foreign key (user_id)
    references auth.users(id) on delete cascade;

create type public.TRAVEL_INTERESTS as enum (
  'Nature & scenery', 'Adventure & outdoor activities', 'Cities & culture',
  'Food & local experiences', 'Shopping & entertainment', 'Photography & sightseeing',
  'Relaxation & leisure', 'Hidden gems & local discoveries'
);
create type public.TRAVEL_COMPANIONS as enum ('Solo', 'Friends', 'Family', 'Partner', 'Other');
create type public.TRANSPORT_PREFERENCE as enum ('Public transport', 'Rental car', 'Combination', 'Not decided yet');
create type public.TRAVEL_PACE as enum ('Relaxed', 'Balanced', 'Packed');
create type public.ADVENTURE_LEVEL as enum ('Easy-going', 'Moderate', 'Adventurous');
create type public.TOURIST_PREFERENCE as enum ('Iconic attractions', 'Local life & hidden gems', 'A mixture of both');
create type public.DAILY_SCHEDULE as enum ('Early starts', 'Flexible schedule', 'Late mornings');
create type public.FREE_TIME_PREFERENCE as enum ('A structured schedule', 'Some free time', 'Spontaneous exploring');
create type public.BUDGET_PREFERENCE as enum ('Budget', 'Mid-range', 'Premium', 'Luxury', 'Undecided');
create type public.ACCOMMODATION_PREFERENCE as enum ('Hostels', 'Hotels', 'Resorts', 'Flexible');
create type public.MAX_DAILY_TRAVEL_TIME as enum ('Less than 1 hour', '1–2 hours', '2–3 hours', '3–5 hours', 'Flexible');
create type public.WALKING_PREFERENCE as enum ('Minimal walking', 'Moderate walking', 'Extensive walking is fine');

-- Unquoted names intentionally follow the reference SQL: Form is public.form.
-- Supabase already owns the persistent identity. No additional profile table.
create table public.Form (
  form_id bigint generated always as identity primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  json jsonb not null check (jsonb_typeof(json) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.Interest (
  type public.TRAVEL_INTERESTS,
  score int not null check (score between 0 and 10),
  top_3 boolean not null,
  form_id bigint references public.Form(form_id) on delete cascade on update cascade,
  primary key (type, form_id)
);
create index interest_form_id_idx on public.Interest(form_id);
create table public.Trip (
  form_id bigint primary key references public.Form(form_id) on delete cascade on update cascade,
  departure_date date not null,
  return_date date not null,
  number_of_travellers int not null check (number_of_travellers between 1 and 50),
  travel_companions public.TRAVEL_COMPANIONS not null,
  starting_location text not null,
  ending_location text not null,
  transport_preference public.TRANSPORT_PREFERENCE not null,
  check (departure_date <= return_date),
  check (travel_companions <> 'Solo' or number_of_travellers = 1)
);
-- The user approved countries AND cities as destinations. This lookup deduplicates
-- supplied strings; it does not infer geography or assert canonical place identity.
create table public.Location (
  location varchar(120) primary key check (length(trim(location)) > 0)
);
create table public.Destination (
  location varchar(120) references public.Location(location),
  form_id bigint references public.Trip(form_id) on delete cascade on update cascade,
  primary key (location, form_id)
);
create index destination_form_id_idx on public.Destination(form_id);
create table public.Travel_Style (
  form_id bigint primary key references public.Form(form_id) on delete cascade on update cascade,
  travel_pace public.TRAVEL_PACE not null,
  adventure_level public.ADVENTURE_LEVEL not null,
  tourist_preference public.TOURIST_PREFERENCE not null,
  daily_schedule public.DAILY_SCHEDULE not null,
  free_time_preference public.FREE_TIME_PREFERENCE not null,
  additional_travel_instructions text
);
create table public.Practical_Preference (
  form_id bigint primary key references public.Form(form_id) on delete cascade on update cascade,
  budget_preference public.BUDGET_PREFERENCE not null,
  accommodation_preference public.ACCOMMODATION_PREFERENCE not null,
  max_daily_travel_time public.MAX_DAILY_TRAVEL_TIME not null,
  walking_preference public.WALKING_PREFERENCE not null,
  previously_visited_places text,
  activities_to_avoid text,
  additional_travel_instructions text
);

-- Explicit migration-only dictionary: no inferred geography or questionnaire values.
create temporary table form_interest_mapping (
  key text primary key, type public.TRAVEL_INTERESTS not null
) on commit drop;
insert into form_interest_mapping values
  ('nature', 'Nature & scenery'), ('adventure', 'Adventure & outdoor activities'),
  ('culture', 'Cities & culture'), ('food', 'Food & local experiences'),
  ('shopping', 'Shopping & entertainment'), ('photography', 'Photography & sightseeing'),
  ('relaxation', 'Relaxation & leisure'), ('hiddenGems', 'Hidden gems & local discoveries');

-- The old SQL checks were weaker than the questionnaire. Report incompatible owned
-- rows instead of coercing, deduplicating, dropping answers, or inventing defaults.
do $$
declare incompatible_ids text;
begin
  select string_agg(p.id::text, ', ' order by p.id) into incompatible_ids
  from wayfarers_legacy.trip_profiles p
  where p.user_id is not null and (
    exists (select 1 from unnest(p.destinations) d
            where d is null or length(trim(d)) = 0 or length(d) > 120)
    or cardinality(p.destinations) <> (select count(distinct d) from unnest(p.destinations) d)
    or exists (
      select 1 from jsonb_each(p.interest_scores) i
      left join form_interest_mapping m on m.key = i.key
      where m.key is null or not (case when jsonb_typeof(i.value) = 'number'
        then (i.value::text)::numeric between 0 and 10
          and (i.value::text)::numeric = trunc((i.value::text)::numeric)
        else false end)
    )
    or exists (select 1 from unnest(p.top_interests) t where not (p.interest_scores ? t))
  );
  if incompatible_ids is not null then
    raise exception using message = 'Form migration requires explicit data repair for owned profiles: ' || incompatible_ids,
      hint = 'Inspect destination length/duplicates and interest keys/scores/favourites. No changes are committed; original data is preserved. Unowned legacy rows are not converted.';
  end if;
end;
$$;

insert into public.Form(user_id, json, created_at, updated_at)
select user_id, jsonb_build_object(
  'destinations', destinations, 'departureDate', to_char(departure_date, 'YYYY-MM-DD'),
  'returnDate', to_char(return_date, 'YYYY-MM-DD'), 'travellers', travellers,
  'companions', companions, 'startingLocation', starting_location, 'endingLocation', ending_location,
  'transport', transport, 'interests', interest_scores, 'topInterests', top_interests,
  'pace', travel_pace, 'adventureLevel', adventure_level, 'touristPreference', tourist_preference,
  'dailySchedule', daily_schedule, 'freeTime', free_time_preference, 'styleNotes', style_notes,
  'budget', budget, 'accommodation', accommodation, 'dailyTravelTime', max_daily_travel_time,
  'walking', walking, 'visitedPlaces', visited_places, 'avoidActivities', activities_to_avoid,
  'additionalInstructions', additional_instructions
), created_at, updated_at from wayfarers_legacy.trip_profiles where user_id is not null;

insert into public.Interest(type, score, top_3, form_id)
select m.type, (i.value::text)::numeric::int, i.key = any(p.top_interests), f.form_id
from wayfarers_legacy.trip_profiles p join public.Form f on f.user_id = p.user_id
cross join lateral jsonb_each(p.interest_scores) i
join form_interest_mapping m on m.key = i.key;

insert into public.Trip
select f.form_id, p.departure_date, p.return_date, p.travellers,
  (case p.companions when 'solo' then 'Solo' when 'friends' then 'Friends'
    when 'family' then 'Family' when 'partner' then 'Partner' when 'other' then 'Other' end)::public.TRAVEL_COMPANIONS,
  p.starting_location, p.ending_location,
  (case p.transport when 'public' then 'Public transport' when 'car' then 'Rental car'
    when 'combination' then 'Combination' when 'undecided' then 'Not decided yet' end)::public.TRANSPORT_PREFERENCE
from wayfarers_legacy.trip_profiles p join public.Form f on f.user_id = p.user_id;

insert into public.Location(location)
select distinct d from wayfarers_legacy.trip_profiles p
join public.Form f on f.user_id = p.user_id cross join lateral unnest(p.destinations) d;
insert into public.Destination(location, form_id)
select d, f.form_id from wayfarers_legacy.trip_profiles p
join public.Form f on f.user_id = p.user_id cross join lateral unnest(p.destinations) d;

insert into public.Travel_Style
select f.form_id,
  (case p.travel_pace when 'relaxed' then 'Relaxed' when 'balanced' then 'Balanced' when 'packed' then 'Packed' end)::public.TRAVEL_PACE,
  (case p.adventure_level when 'easy' then 'Easy-going' when 'moderate' then 'Moderate' when 'adventurous' then 'Adventurous' end)::public.ADVENTURE_LEVEL,
  (case p.tourist_preference when 'iconic' then 'Iconic attractions' when 'local' then 'Local life & hidden gems' when 'mixture' then 'A mixture of both' end)::public.TOURIST_PREFERENCE,
  (case p.daily_schedule when 'early' then 'Early starts' when 'flexible' then 'Flexible schedule' when 'late' then 'Late mornings' end)::public.DAILY_SCHEDULE,
  (case p.free_time_preference when 'structured' then 'A structured schedule' when 'some' then 'Some free time' when 'spontaneous' then 'Spontaneous exploring' end)::public.FREE_TIME_PREFERENCE,
  p.style_notes
from wayfarers_legacy.trip_profiles p join public.Form f on f.user_id = p.user_id;

insert into public.Practical_Preference
select f.form_id,
  (case p.budget when 'budget' then 'Budget' when 'midrange' then 'Mid-range' when 'premium' then 'Premium' when 'luxury' then 'Luxury' when 'undecided' then 'Undecided' end)::public.BUDGET_PREFERENCE,
  (case p.accommodation when 'hostels' then 'Hostels' when 'hotels' then 'Hotels' when 'resorts' then 'Resorts' when 'flexible' then 'Flexible' end)::public.ACCOMMODATION_PREFERENCE,
  (case p.max_daily_travel_time when 'under1' then 'Less than 1 hour' when '1to2' then '1–2 hours' when '2to3' then '2–3 hours' when '3to5' then '3–5 hours' when 'flexible' then 'Flexible' end)::public.MAX_DAILY_TRAVEL_TIME,
  (case p.walking when 'minimal' then 'Minimal walking' when 'moderate' then 'Moderate walking' when 'extensive' then 'Extensive walking is fine' end)::public.WALKING_PREFERENCE,
  p.visited_places, p.activities_to_avoid, p.additional_instructions
from wayfarers_legacy.trip_profiles p join public.Form f on f.user_id = p.user_id;

-- Explicit SELECT policies only. #13 introduces the restricted write factories;
-- there is no independently writable old copy or permissive temporary write path.
do $$
declare table_name text;
begin
  foreach table_name in array array['form','interest','trip','location','destination','travel_style','practical_preference'] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', table_name);
    execute format('grant select on public.%I to authenticated', table_name);
  end loop;
  foreach table_name in array array['interest','trip','destination','travel_style','practical_preference'] loop
    execute format('create policy "Read own form details" on public.%I for select to authenticated using (exists (select 1 from public.form f where f.form_id = %I.form_id))', table_name, table_name);
  end loop;
end;
$$;
create policy "Read own form" on public.Form for select to authenticated
using ((select auth.uid()) = user_id);
create policy "Read shared locations" on public.Location for select to authenticated using (true);
revoke all on sequence public.form_form_id_seq from public, anon, authenticated, service_role;

comment on table public.Form is 'Replaceable saved questionnaire owned directly by auth.users. One current Form per Supabase user; JSON uses the existing application field names.';
comment on column public.Form.user_id is 'Existing verified Supabase owner. Form replacement retains this user; it does not create a separate profile identity.';
comment on column public.Form.form_id is 'Generated BIGINT form reference, distinct from the Supabase user UUID. Serialize as a decimal string across JavaScript APIs.';
comment on column public.Form.json is 'Authoritative questionnaire document. Reverse synchronization from relational rows is not implemented.';
comment on table public.Location is 'Shared exact-text destination lookup supporting both countries and cities. No geocoding, inferred country or canonical place identity.';
comment on table wayfarers_legacy.trip_profiles is 'Restricted pre-Form records, preserved without reassignment or deletion. No application writer or Data API access. Retention is a separate policy decision.';

-- Reverse synchronization (relational rows -> Form.json) is not implemented.
-- Supported write direction: JSON -> Form.json -> relational rows.
-- Keeping one direction simplifies validation and dependency handling.
-- RLS separately enforces ownership and access.
-- #15 adds the Form BEFORE UPDATE timestamp trigger with selective component writes.
commit;
