-- Issue #13. Deploy with the Form cutover and #14 application integration.
begin;

create schema wayfarers_private;
revoke all on schema wayfarers_private from public, anon, authenticated, service_role;

create function wayfarers_private.insert_form_helper(p_user_id uuid, p_json jsonb)
returns public.form
language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
declare
  saved_form public.form;
  field_name text;
  answers jsonb;
begin
  -- This helper is private even though the definer wrapper can execute it.
  if p_user_id is null or p_user_id is distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'Verified form ownership required';
  end if;

  if jsonb_typeof(p_json) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'Questionnaire must be a JSON object';
  end if;

  -- Only questionnaire keys enter the authoritative JSON. Submitted owner IDs,
  -- form IDs, timestamps and other envelope metadata have no effect.
  select jsonb_object_agg(j.key, j.value) into answers from jsonb_each(p_json) j
  where j.key = any(array[
    'destinations','departureDate','returnDate','travellers','companions',
    'startingLocation','endingLocation','transport','interests','topInterests',
    'pace','adventureLevel','touristPreference','dailySchedule','freeTime','styleNotes',
    'budget','accommodation','dailyTravelTime','walking','visitedPlaces',
    'avoidActivities','additionalInstructions'
  ]);

  -- Small decomposition guards prevent silently missing/coerced child values.
  -- Questionnaire validation (including bounded notes and stricter dates) stays
  -- in the application; existing relational constraints remain authoritative.
  foreach field_name in array array[
    'departureDate','returnDate','companions','startingLocation','endingLocation',
    'transport','pace','adventureLevel','touristPreference','dailySchedule','freeTime',
    'styleNotes','budget','accommodation','dailyTravelTime','walking','visitedPlaces',
    'avoidActivities','additionalInstructions'
  ] loop
    if jsonb_typeof(answers -> field_name) is distinct from 'string' then
      raise exception using errcode = '22023', message = 'Questionnaire string field missing or invalid: ' || field_name;
    end if;
  end loop;
  if jsonb_typeof(answers -> 'travellers') is distinct from 'number'
     or jsonb_typeof(answers -> 'destinations') is distinct from 'array'
     or jsonb_typeof(answers -> 'interests') is distinct from 'object'
     or jsonb_typeof(answers -> 'topInterests') is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Invalid questionnaire collection or traveller type';
  end if;
  if jsonb_array_length(answers -> 'destinations') not between 1 and 10
     or exists (select 1 from jsonb_array_elements(answers -> 'destinations') d(value)
                where jsonb_typeof(d.value) <> 'string')
     or (select count(*) from jsonb_each(answers -> 'interests')) <> 8
     or exists (select 1 from jsonb_each(answers -> 'interests') i
                where not (i.key = any(array['nature','adventure','culture','food','shopping','photography','relaxation','hiddenGems']))
                   or jsonb_typeof(i.value) <> 'number')
     or jsonb_array_length(answers -> 'topInterests') <> 3
     or (select count(distinct t.value) from jsonb_array_elements_text(answers -> 'topInterests') t(value)) <> 3
     or exists (select 1 from jsonb_array_elements(answers -> 'topInterests') t(value)
                where jsonb_typeof(t.value) <> 'string' or not (answers -> 'interests' ? (t.value #>> '{}'))) then
    raise exception using errcode = '22023', message = 'Incomplete or unmappable questionnaire collections';
  end if;

  insert into public.form(user_id, json) values (p_user_id, answers) returning * into saved_form;

  insert into public.interest(type, score, top_3, form_id)
  select m.type::public.travel_interests, (answers -> 'interests' ->> m.key)::int,
    answers -> 'topInterests' ? m.key, saved_form.form_id
  from (values
    ('nature','Nature & scenery'), ('adventure','Adventure & outdoor activities'),
    ('culture','Cities & culture'), ('food','Food & local experiences'),
    ('shopping','Shopping & entertainment'), ('photography','Photography & sightseeing'),
    ('relaxation','Relaxation & leisure'), ('hiddenGems','Hidden gems & local discoveries')
  ) m(key, type);

  insert into public.trip(form_id, departure_date, return_date, number_of_travellers,
    travel_companions, starting_location, ending_location, transport_preference)
  values (saved_form.form_id, (answers ->> 'departureDate')::date,
    (answers ->> 'returnDate')::date, (answers ->> 'travellers')::int,
    (case answers ->> 'companions' when 'solo' then 'Solo' when 'friends' then 'Friends'
      when 'family' then 'Family' when 'partner' then 'Partner' when 'other' then 'Other' end)::public.travel_companions,
    answers ->> 'startingLocation', answers ->> 'endingLocation',
    (case answers ->> 'transport' when 'public' then 'Public transport' when 'car' then 'Rental car'
      when 'combination' then 'Combination' when 'undecided' then 'Not decided yet' end)::public.transport_preference);

  -- Sort shared lookup inserts so different owners with overlapping destinations
  -- acquire unique-index locks in the same order. No geography is inferred.
  insert into public.location(location)
  select d.value from jsonb_array_elements_text(answers -> 'destinations') d(value)
  order by d.value on conflict (location) do nothing;
  insert into public.destination(location, form_id)
  select d.value, saved_form.form_id from jsonb_array_elements_text(answers -> 'destinations') d(value);

  insert into public.travel_style(form_id, travel_pace, adventure_level, tourist_preference,
    daily_schedule, free_time_preference, additional_travel_instructions)
  values (saved_form.form_id,
    (case answers ->> 'pace' when 'relaxed' then 'Relaxed' when 'balanced' then 'Balanced' when 'packed' then 'Packed' end)::public.travel_pace,
    (case answers ->> 'adventureLevel' when 'easy' then 'Easy-going' when 'moderate' then 'Moderate' when 'adventurous' then 'Adventurous' end)::public.adventure_level,
    (case answers ->> 'touristPreference' when 'iconic' then 'Iconic attractions' when 'local' then 'Local life & hidden gems' when 'mixture' then 'A mixture of both' end)::public.tourist_preference,
    (case answers ->> 'dailySchedule' when 'early' then 'Early starts' when 'flexible' then 'Flexible schedule' when 'late' then 'Late mornings' end)::public.daily_schedule,
    (case answers ->> 'freeTime' when 'structured' then 'A structured schedule' when 'some' then 'Some free time' when 'spontaneous' then 'Spontaneous exploring' end)::public.free_time_preference,
    answers ->> 'styleNotes');

  insert into public.practical_preference(form_id, budget_preference, accommodation_preference,
    max_daily_travel_time, walking_preference, previously_visited_places, activities_to_avoid,
    additional_travel_instructions)
  values (saved_form.form_id,
    (case answers ->> 'budget' when 'budget' then 'Budget' when 'midrange' then 'Mid-range' when 'premium' then 'Premium' when 'luxury' then 'Luxury' when 'undecided' then 'Undecided' end)::public.budget_preference,
    (case answers ->> 'accommodation' when 'hostels' then 'Hostels' when 'hotels' then 'Hotels' when 'resorts' then 'Resorts' when 'flexible' then 'Flexible' end)::public.accommodation_preference,
    (case answers ->> 'dailyTravelTime' when 'under1' then 'Less than 1 hour' when '1to2' then '1–2 hours' when '2to3' then '2–3 hours' when '3to5' then '3–5 hours' when 'flexible' then 'Flexible' end)::public.max_daily_travel_time,
    (case answers ->> 'walking' when 'minimal' then 'Minimal walking' when 'moderate' then 'Moderate walking' when 'extensive' then 'Extensive walking is fine' end)::public.walking_preference,
    answers ->> 'visitedPlaces', answers ->> 'avoidActivities', answers ->> 'additionalInstructions');
  return saved_form;
end;
$$;

create function public.insert_or_update_form(p_json jsonb)
returns table(form_id text, user_id uuid, "json" jsonb, created_at timestamptz, updated_at timestamptz)
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  saved_form public.form;
begin
  if owner_id is null then
    raise exception using errcode = '42501', message = 'Authenticated form owner required';
  end if;

  -- Lock the verified owner, not the replaceable Form: first saves serialize too.
  -- Hash collisions only serialize unrelated owners; ownership never uses the hash.
  -- READ COMMITTED (the RPC default) sees the previous writer after this wait.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wayfarers.form:' || owner_id::text, 0));
  delete from public.form f where f.user_id = owner_id;
  saved_form := wayfarers_private.insert_form_helper(owner_id, p_json);
  return query select saved_form.form_id::text, saved_form.user_id, saved_form.json,
    saved_form.created_at, saved_form.updated_at;
end;
$$;

-- Function creation and revocation are atomic: default PUBLIC EXECUTE is never
-- exposed. The helper runs as the wrapper's owner, without its own definer entry.
revoke all on function wayfarers_private.insert_form_helper(uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.insert_or_update_form(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.insert_or_update_form(jsonb) to authenticated;

-- Preserve #12 SELECT policies; no direct writer, sequence access or old RPC.
revoke insert, update, delete, truncate, references, trigger on
  public.form, public.interest, public.trip, public.destination, public.location,
  public.travel_style, public.practical_preference from public, anon, authenticated, service_role;
revoke all on sequence public.form_form_id_seq from public, anon, authenticated, service_role;

comment on function public.insert_or_update_form(jsonb) is
  'Authenticated atomic full replacement. One current Form per Supabase owner; last successful save wins. Returns form_id as decimal text. Does not change auth identity or archived profiles.';
comment on function wayfarers_private.insert_form_helper(uuid, jsonb) is
  'Private JSON-to-Form-to-relational insertion helper; callable only by the approved owner-scoped writer.';

-- Reverse synchronization (relational rows -> Form.json) is intentionally unimplemented.
-- Supported direction: JSON -> Form.json -> relational rows; RLS separately enforces access.
commit;
