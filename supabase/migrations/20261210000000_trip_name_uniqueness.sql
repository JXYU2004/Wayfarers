-- Trip-name uniqueness and Form name resolution against completed recommendations.
begin;

alter table public.recommendation
  add constraint recommendation_user_trip_name_unique unique (user_id, trip_name);
drop index public.recommendation_user_idx;

-- Name selection only; callers retain responsibility for ownership and writes.
create function wayfarers_private.available_trip_name(
  p_user_id uuid, p_name text, p_exclude_id uuid default null
)
returns text
language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
declare
  candidate text := p_name;
  suffix integer := 2;
begin
  while exists (select 1 from public.recommendation r
    where r.user_id = p_user_id and r.trip_name = candidate
      and (p_exclude_id is null or r.id <> p_exclude_id)) loop
    candidate := p_name || ' (' || suffix || ')';
    suffix := suffix + 1;
  end loop;
  return candidate;
end;
$$;
revoke all on function wayfarers_private.available_trip_name(uuid, text, uuid)
  from public, anon, authenticated, service_role;

-- Replace the existing functions without changing earlier migrations.
create or replace function wayfarers_private.insert_form_helper(p_user_id uuid, p_json jsonb)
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
    'tripName','destinations','departureDate','returnDate','travellers','companions',
    'startingLocation','endingLocation','transport','interests','topInterests',
    'pace','adventureLevel','touristPreference','dailySchedule','freeTime','styleNotes',
    'budget','accommodation','dailyTravelTime','walking','visitedPlaces',
    'avoidActivities','additionalInstructions'
  ]);

  -- Small decomposition guards prevent silently missing/coerced child values.
  -- Questionnaire validation (including bounded notes and stricter dates) stays
  -- in the application; existing relational constraints remain authoritative.
  foreach field_name in array array[
    'tripName','departureDate','returnDate','companions','startingLocation','endingLocation',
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

  -- All retained recommendations count; no name is reserved for pending AI work.
  answers := jsonb_set(answers, '{tripName}', to_jsonb(
    wayfarers_private.available_trip_name(p_user_id, answers ->> 'tripName')
  ));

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

  insert into public.trip(form_id, trip_name, departure_date, return_date, number_of_travellers,
    travel_companions, starting_location, ending_location, transport_preference)
  values (saved_form.form_id, answers ->> 'tripName', (answers ->> 'departureDate')::date,
    (answers ->> 'returnDate')::date, (answers ->> 'travellers')::int,
    (case answers ->> 'companions' when 'solo' then 'Solo' when 'friends' then 'Friends'
      when 'family' then 'Family' when 'partner' then 'Partner' when 'other' then 'Other' end)::public.travel_companions,
    answers ->> 'startingLocation', answers ->> 'endingLocation',
    (case answers ->> 'transport' when 'public' then 'Public transport' when 'car' then 'Rental car'
      when 'combination' then 'Combination' when 'undecided' then 'Not decided yet' end)::public.transport_preference);

  -- Country is a catalogue, never populated by questionnaire submissions.
  insert into public.destination(country, form_id)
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

create or replace function public.update_form_component(p_component text, p_value jsonb)
returns table(form_id text, user_id uuid, "json" jsonb, created_at timestamptz, updated_at timestamptz)
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  saved_form public.form;
  answers jsonb;
  component_path text[];
  column_value text;
  interest_type public.travel_interests;
  affected_rows bigint;
  expected_rows bigint := 1;
begin
  if owner_id is null then
    raise exception using errcode = '42501', message = 'Authenticated form owner required';
  end if;
  -- Identical protection to full replacement. Read only AFTER acquiring it.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wayfarers.form:' || owner_id::text, 0));
  select f.* into saved_form from public.form f where f.user_id = owner_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'No saved Form exists for the authenticated user';
  end if;
  column_value := wayfarers_private.form_component_value(p_component, p_value);
  component_path := string_to_array(p_component, '.');
  if saved_form.json #> component_path is null then
    raise exception using errcode = '22023', message = 'Saved questionnaire component is missing';
  end if;
  if p_component = 'tripName' then
    column_value := wayfarers_private.available_trip_name(owner_id, column_value);
    p_value := to_jsonb(column_value);
  end if;
  answers := jsonb_set(saved_form.json, component_path, p_value, false);
  if p_component in ('departureDate','returnDate')
     and (answers ->> 'returnDate')::date <= (answers ->> 'departureDate')::date then
    raise exception using errcode = '22023', message = 'Return date must be after departure date';
  end if;
  if p_component in ('travellers','companions')
     and answers ->> 'companions' = 'solo' and (answers ->> 'travellers')::int <> 1 then
    raise exception using errcode = '22023', message = 'Solo trips must have one traveller';
  end if;

  -- The trigger maintains updated_at. No Form insert/delete or metadata patch.
  update public.form f set json = answers where f.form_id = saved_form.form_id returning f.* into saved_form;

  if p_component = 'destinations' then
    if not exists (select 1 from public.trip t where t.form_id = saved_form.form_id) then
      raise exception using errcode = 'P0002', message = 'Saved Trip is missing';
    end if;
    delete from public.destination d where d.form_id = saved_form.form_id
      and not (p_value ? d.country);
    insert into public.destination(country, form_id)
    select a.v, saved_form.form_id from jsonb_array_elements_text(p_value) a(v)
    where not exists (select 1 from public.destination d
      where d.form_id = saved_form.form_id and d.country = a.v);
    expected_rows := null;
  elsif p_component = 'interests' or p_component = 'topInterests' or left(p_component, 10) = 'interests.' then
    if left(p_component, 10) = 'interests.' then
      select m.label::public.travel_interests into interest_type from (values
        ('nature','Nature & scenery'), ('adventure','Adventure & outdoor activities'),
        ('culture','Cities & culture'), ('food','Food & local experiences'),
        ('shopping','Shopping & entertainment'), ('photography','Photography & sightseeing'),
        ('relaxation','Relaxation & leisure'), ('hiddenGems','Hidden gems & local discoveries')
      ) m(key, label) where m.key = split_part(p_component, '.', 2);
      update public.interest i set score = column_value::int
      where i.form_id = saved_form.form_id and i.type = interest_type;
    else
      if p_component = 'interests' then
        update public.interest i set score = (p_value ->> m.key)::int
        from (values
          ('nature','Nature & scenery'), ('adventure','Adventure & outdoor activities'),
          ('culture','Cities & culture'), ('food','Food & local experiences'),
          ('shopping','Shopping & entertainment'), ('photography','Photography & sightseeing'),
          ('relaxation','Relaxation & leisure'), ('hiddenGems','Hidden gems & local discoveries')
        ) m(key, label)
        where i.form_id = saved_form.form_id and i.type = m.label::public.travel_interests;
      else
        update public.interest i set top_3 = p_value ? m.key
        from (values
          ('nature','Nature & scenery'), ('adventure','Adventure & outdoor activities'),
          ('culture','Cities & culture'), ('food','Food & local experiences'),
          ('shopping','Shopping & entertainment'), ('photography','Photography & sightseeing'),
          ('relaxation','Relaxation & leisure'), ('hiddenGems','Hidden gems & local discoveries')
        ) m(key, label)
        where i.form_id = saved_form.form_id and i.type = m.label::public.travel_interests;
      end if;
      expected_rows := 8;
    end if;
    get diagnostics affected_rows = row_count;
  else
    case p_component
      when 'tripName' then update public.trip t set trip_name = column_value where t.form_id = saved_form.form_id;
      when 'departureDate' then update public.trip t set departure_date = column_value::date where t.form_id = saved_form.form_id;
      when 'returnDate' then update public.trip t set return_date = column_value::date where t.form_id = saved_form.form_id;
      when 'travellers' then update public.trip t set number_of_travellers = column_value::int where t.form_id = saved_form.form_id;
      when 'companions' then update public.trip t set travel_companions = column_value::public.travel_companions where t.form_id = saved_form.form_id;
      when 'startingLocation' then update public.trip t set starting_location = column_value where t.form_id = saved_form.form_id;
      when 'endingLocation' then update public.trip t set ending_location = column_value where t.form_id = saved_form.form_id;
      when 'transport' then update public.trip t set transport_preference = column_value::public.transport_preference where t.form_id = saved_form.form_id;
      when 'pace' then update public.travel_style s set travel_pace = column_value::public.travel_pace where s.form_id = saved_form.form_id;
      when 'adventureLevel' then update public.travel_style s set adventure_level = column_value::public.adventure_level where s.form_id = saved_form.form_id;
      when 'touristPreference' then update public.travel_style s set tourist_preference = column_value::public.tourist_preference where s.form_id = saved_form.form_id;
      when 'dailySchedule' then update public.travel_style s set daily_schedule = column_value::public.daily_schedule where s.form_id = saved_form.form_id;
      when 'freeTime' then update public.travel_style s set free_time_preference = column_value::public.free_time_preference where s.form_id = saved_form.form_id;
      when 'styleNotes' then update public.travel_style s set additional_travel_instructions = column_value where s.form_id = saved_form.form_id;
      when 'budget' then update public.practical_preference p set budget_preference = column_value::public.budget_preference where p.form_id = saved_form.form_id;
      when 'accommodation' then update public.practical_preference p set accommodation_preference = column_value::public.accommodation_preference where p.form_id = saved_form.form_id;
      when 'dailyTravelTime' then update public.practical_preference p set max_daily_travel_time = column_value::public.max_daily_travel_time where p.form_id = saved_form.form_id;
      when 'walking' then update public.practical_preference p set walking_preference = column_value::public.walking_preference where p.form_id = saved_form.form_id;
      when 'visitedPlaces' then update public.practical_preference p set previously_visited_places = column_value where p.form_id = saved_form.form_id;
      when 'avoidActivities' then update public.practical_preference p set activities_to_avoid = column_value where p.form_id = saved_form.form_id;
      when 'additionalInstructions' then update public.practical_preference p set additional_travel_instructions = column_value where p.form_id = saved_form.form_id;
      else raise exception using errcode = '22023', message = 'Unsupported questionnaire component';
    end case;
    get diagnostics affected_rows = row_count;
  end if;
  if expected_rows is not null and affected_rows <> expected_rows then
    raise exception using errcode = 'P0002', message = 'Saved component rows are incomplete';
  end if;
  return query select saved_form.form_id::text, saved_form.user_id, saved_form.json,
    saved_form.created_at, saved_form.updated_at;
end;
$$;

-- Component validation follows the Form mutator pattern; no table write grants.
create function wayfarers_private.recommendation_component_value(p_component text, p_value jsonb)
returns jsonb
language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
declare
  interest_key text;
  place jsonb;
begin
  if p_component in ('trip_name', 'departure_date', 'return_date', 'destinations') then
    perform wayfarers_private.form_component_value(
      case p_component when 'trip_name' then 'tripName' when 'departure_date' then 'departureDate'
        when 'return_date' then 'returnDate' else 'destinations' end, p_value);
    if p_component = 'destinations' and exists (
      select 1 from jsonb_array_elements_text(p_value) d(country)
      where not exists (select 1 from public.country c where c.country = d.country)
    ) then
      raise exception using errcode = '23503', message = 'Snapshot destinations must use catalogue countries';
    end if;
  elsif p_component = any(array[
    'nature_score','adventure_score','culture_score','food_score','shopping_score',
    'photography_score','relaxation_score','hidden_gems_score'
  ]) then
    interest_key := case p_component when 'hidden_gems_score' then 'hiddenGems'
      else replace(p_component, '_score', '') end;
    return to_jsonb(wayfarers_private.form_component_value('interests.' || interest_key, p_value)::int);
  elsif p_component = any(array[
    'nature_and_scenery','food_and_drinks','culture_and_heritage','attractions_and_sightseeing',
    'adventure_and_activities','shopping_and_entertainment','relaxation_and_leisure',
    'hidden_gems_and_local_experiences'
  ]) then
    if jsonb_typeof(p_value) is distinct from 'array' then
      raise exception using errcode = '22023', message = 'Recommendation categories must be arrays';
    end if;
    for place in select value from jsonb_array_elements(p_value) loop
      perform wayfarers_private.validate_recommendation_place(place);
    end loop;
  else
    raise exception using errcode = '22023', message = 'Unsupported recommendation component';
  end if;
  return p_value;
end;
$$;

create function wayfarers_private.saved_place_component_value(p_component text, p_value jsonb)
returns jsonb
language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
begin
  if p_component = 'country' then
    if jsonb_typeof(p_value) is distinct from 'string' then
      raise exception using errcode = '22023', message = 'Country must be a string';
    end if;
    -- Catalogue membership is enforced by the existing foreign key.
  elsif p_component = 'place' then
    perform wayfarers_private.validate_recommendation_place(p_value);
  else
    raise exception using errcode = '22023', message = 'Unsupported saved-place component';
  end if;
  return p_value;
end;
$$;

-- Content edits are now supported; identity and creation metadata remain protected.
create or replace function wayfarers_private.preserve_recommendation_snapshot()
returns trigger
language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
begin
  if row(new.id, new.user_id, new.created_at, new.snapshot_version) is distinct from
     row(old.id, old.user_id, old.created_at, old.snapshot_version) then
    raise exception using errcode = '22023', message = 'Recommendation identity and creation metadata are immutable';
  end if;
  return new;
end;
$$;

create function public.update_recommendation_component(p_id uuid, p_component text, p_value jsonb)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  saved_result jsonb;
begin
  if owner_id is null then
    raise exception using errcode = '42501', message = 'Authenticated recommendation owner required';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = '25001', message = 'Recommendation storage requires READ COMMITTED isolation';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'wayfarers.recommendation:' || owner_id::text, 0
  ));
  perform 1 from public.recommendation r where r.id = p_id and r.user_id = owner_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'No recommendation exists for the authenticated owner';
  end if;
  p_value := wayfarers_private.recommendation_component_value(p_component, p_value);
  if p_component = 'trip_name' then
    p_value := to_jsonb(wayfarers_private.available_trip_name(owner_id, p_value #>> '{}', p_id));
  end if;
  -- The helper allowlists the column; %I quotes it, and values stay parameterized.
  execute format('update public.recommendation r set %1$I =
    (jsonb_populate_record(null::public.recommendation, jsonb_build_object($1, $2))).%1$I
    where r.id = $3 and r.user_id = $4 returning to_jsonb(r)', p_component)
    into saved_result using p_component, p_value, p_id, owner_id;
  return saved_result;
end;
$$;

create function public.update_saved_place_component(p_id uuid, p_component text, p_value jsonb)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  saved_result jsonb;
begin
  if owner_id is null then
    raise exception using errcode = '42501', message = 'Authenticated saved-place owner required';
  end if;
  p_value := wayfarers_private.saved_place_component_value(p_component, p_value);
  execute format('update public.saved_places s set %1$I =
    (jsonb_populate_record(null::public.saved_places, jsonb_build_object($1, $2))).%1$I
    where s.id = $3 and s.user_id = $4 returning to_jsonb(s)', p_component)
    into saved_result using p_component, p_value, p_id, owner_id;
  if saved_result is null then
    raise exception using errcode = 'P0002', message = 'No saved place exists for the authenticated owner';
  end if;
  return saved_result;
end;
$$;

revoke all on function wayfarers_private.recommendation_component_value(text, jsonb),
  wayfarers_private.saved_place_component_value(text, jsonb),
  public.update_recommendation_component(uuid, text, jsonb),
  public.update_saved_place_component(uuid, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.update_recommendation_component(uuid, text, jsonb),
  public.update_saved_place_component(uuid, text, jsonb) to authenticated;

commit;
