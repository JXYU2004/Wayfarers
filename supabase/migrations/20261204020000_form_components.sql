-- Issue #15: selective JSON -> Form -> relational updates. Full Save is unchanged.
begin;

-- Validate one allowlisted path and return its SQL column representation where
-- applicable. JSON retains the supplied machine codes, never the display labels.
create function wayfarers_private.form_component_value(p_component text, p_value jsonb)
returns text
language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
declare
  interest_keys text[] := array['nature','adventure','culture','food','shopping','photography','relaxation','hiddenGems'];
  item record;
  value_text text;
  mapped_value text;
  number_value numeric;
begin
  if p_component is null or not (p_component = any(array[
    'destinations','departureDate','returnDate','travellers','companions',
    'startingLocation','endingLocation','transport','interests','topInterests',
    'pace','adventureLevel','touristPreference','dailySchedule','freeTime','styleNotes',
    'budget','accommodation','dailyTravelTime','walking','visitedPlaces',
    'avoidActivities','additionalInstructions'
  ]) or p_component = any(array(select 'interests.' || k from unnest(interest_keys) k))) then
    raise exception using errcode = '22023', message = 'Unsupported questionnaire component';
  end if;
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    raise exception using errcode = '22023', message = 'Component value must not be null';
  end if;

  if p_component = 'interests' then
    if jsonb_typeof(p_value) <> 'object' then
      raise exception using errcode = '22023', message = 'Interests must be an object';
    end if;
    if (select count(*) from jsonb_each(p_value)) <> 8 then
      raise exception using errcode = '22023', message = 'Supply exactly eight known interest scores';
    end if;
    for item in select * from jsonb_each(p_value) loop
      perform wayfarers_private.form_component_value('interests.' || item.key, item.value);
    end loop;
    return null;
  elsif p_component in ('destinations', 'topInterests') then
    if jsonb_typeof(p_value) <> 'array' then
      raise exception using errcode = '22023', message = 'Component must be an array';
    end if;
    if (p_component = 'destinations' and jsonb_array_length(p_value) not between 1 and 10)
       or (p_component = 'topInterests' and jsonb_array_length(p_value) <> 3)
       or exists (select 1 from jsonb_array_elements(p_value) a(v) where jsonb_typeof(a.v) <> 'string') then
      raise exception using errcode = '22023', message = 'Invalid component array length or element type';
    end if;
    if (select count(distinct a.v) from jsonb_array_elements_text(p_value) a(v)) <> jsonb_array_length(p_value)
       or exists (select 1 from jsonb_array_elements_text(p_value) a(v)
         where (p_component = 'destinations' and (a.v !~ '[^[:space:]]' or length(a.v) > 120))
            or (p_component = 'topInterests' and not (a.v = any(interest_keys)))) then
      raise exception using errcode = '22023', message = 'Invalid or duplicate component array value';
    end if;
    return null;
  elsif p_component = 'travellers' or left(p_component, 10) = 'interests.' then
    if jsonb_typeof(p_value) <> 'number' then
      raise exception using errcode = '22023', message = 'Component must be an integer';
    end if;
    number_value := (p_value #>> '{}')::numeric;
    if number_value <> trunc(number_value)
       or (p_component = 'travellers' and number_value not between 1 and 50)
       or (p_component <> 'travellers' and number_value not between 0 and 10) then
      raise exception using errcode = '22023', message = 'Component integer is out of range';
    end if;
    return number_value::int::text;
  end if;

  if jsonb_typeof(p_value) <> 'string' then
    raise exception using errcode = '22023', message = 'Component must be a string';
  end if;
  value_text := p_value #>> '{}';
  if p_component in ('departureDate','returnDate') then
    if value_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception using errcode = '22023', message = 'Date must use YYYY-MM-DD';
    end if;
    -- Casting rejects impossible dates; the round trip excludes noncanonical dates.
    if to_char(value_text::date, 'YYYY-MM-DD') <> value_text then
      raise exception using errcode = '22023', message = 'Invalid component date';
    end if;
    return value_text;
  elsif p_component in ('startingLocation','endingLocation') then
    if value_text !~ '[^[:space:]]' or length(value_text) > 120 then
      raise exception using errcode = '22023', message = 'Endpoint must contain 1 to 120 characters';
    end if;
    return value_text;
  elsif p_component in ('styleNotes','visitedPlaces','avoidActivities','additionalInstructions') then
    if length(value_text) > 2000 then
      raise exception using errcode = '22023', message = 'Notes must not exceed 2000 characters';
    end if;
    return value_text;
  end if;

  select m.label into mapped_value from (values
    ('companions','solo','Solo'), ('companions','friends','Friends'),
    ('companions','family','Family'), ('companions','partner','Partner'), ('companions','other','Other'),
    ('transport','public','Public transport'), ('transport','car','Rental car'),
    ('transport','combination','Combination'), ('transport','undecided','Not decided yet'),
    ('pace','relaxed','Relaxed'), ('pace','balanced','Balanced'), ('pace','packed','Packed'),
    ('adventureLevel','easy','Easy-going'), ('adventureLevel','moderate','Moderate'), ('adventureLevel','adventurous','Adventurous'),
    ('touristPreference','iconic','Iconic attractions'), ('touristPreference','local','Local life & hidden gems'), ('touristPreference','mixture','A mixture of both'),
    ('dailySchedule','early','Early starts'), ('dailySchedule','flexible','Flexible schedule'), ('dailySchedule','late','Late mornings'),
    ('freeTime','structured','A structured schedule'), ('freeTime','some','Some free time'), ('freeTime','spontaneous','Spontaneous exploring'),
    ('budget','budget','Budget'), ('budget','midrange','Mid-range'), ('budget','premium','Premium'), ('budget','luxury','Luxury'), ('budget','undecided','Undecided'),
    ('accommodation','hostels','Hostels'), ('accommodation','hotels','Hotels'), ('accommodation','resorts','Resorts'), ('accommodation','flexible','Flexible'),
    ('dailyTravelTime','under1','Less than 1 hour'), ('dailyTravelTime','1to2','1–2 hours'), ('dailyTravelTime','2to3','2–3 hours'), ('dailyTravelTime','3to5','3–5 hours'), ('dailyTravelTime','flexible','Flexible'),
    ('walking','minimal','Minimal walking'), ('walking','moderate','Moderate walking'), ('walking','extensive','Extensive walking is fine')
  ) m(component, code, label) where m.component = p_component and m.code = value_text;
  if not found then
    raise exception using errcode = '22023', message = 'Invalid component option';
  end if;
  return mapped_value;
end;
$$;

create function wayfarers_private.set_form_updated_at()
returns trigger
language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
begin
  -- Use the actual update time, including time spent waiting for the owner lock.
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
create trigger set_form_updated_at before update on public.form
for each row execute function wayfarers_private.set_form_updated_at();

create function public.update_form_component(p_component text, p_value jsonb)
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
    insert into public.location(location)
    select a.v from jsonb_array_elements_text(p_value) a(v) order by a.v
    on conflict (location) do nothing;
    delete from public.destination d where d.form_id = saved_form.form_id
      and not (p_value ? d.location);
    insert into public.destination(location, form_id)
    select a.v, saved_form.form_id from jsonb_array_elements_text(p_value) a(v)
    where not exists (select 1 from public.destination d
      where d.form_id = saved_form.form_id and d.location = a.v);
    -- Shared and newly unused Locations are retained for the separate manual cleanup.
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

revoke all on function wayfarers_private.form_component_value(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function wayfarers_private.set_form_updated_at() from public, anon, authenticated, service_role;
revoke all on function public.update_form_component(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.update_form_component(text, jsonb) to authenticated;

comment on function public.update_form_component(text, jsonb) is
  'Authenticated in-place questionnaire update. Accepts all top-level questionnaire keys and interests.<key>. Preserves Form identity and unrelated data; shares the full-save owner lock.';
comment on function wayfarers_private.form_component_value(text, jsonb) is
  'Private allowlist, component validation and machine-code to SQL-value mapping for selective updates.';
comment on function wayfarers_private.set_form_updated_at() is
  'BEFORE UPDATE timestamp maintenance. Insertions keep their existing defaults.';
-- Reverse synchronization (relational rows -> Form.json) is intentionally unimplemented.
-- Supported direction: component JSON -> Form.json and only affected relational rows.
commit;
