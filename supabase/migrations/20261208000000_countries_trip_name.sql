-- Country catalogue and required Trip name. Existing migration history is unchanged.
begin;
lock table public.form, public.trip, public.location, public.destination in access exclusive mode;

-- Fixed ISO 3166-1-based snapshot; see docs/database/countries.md for provenance.
create function wayfarers_private.country_names()
returns table(country text)
language sql immutable set search_path = pg_catalog, pg_temp as $$
  values
    ('Afghanistan'),
    ('Åland Islands'),
    ('Albania'),
    ('Algeria'),
    ('American Samoa'),
    ('Andorra'),
    ('Angola'),
    ('Anguilla'),
    ('Antarctica'),
    ('Antigua and Barbuda'),
    ('Argentina'),
    ('Armenia'),
    ('Aruba'),
    ('Australia'),
    ('Austria'),
    ('Azerbaijan'),
    ('Bahamas'),
    ('Bahrain'),
    ('Bangladesh'),
    ('Barbados'),
    ('Belarus'),
    ('Belgium'),
    ('Belize'),
    ('Benin'),
    ('Bermuda'),
    ('Bhutan'),
    ('Bolivia, Plurinational State of'),
    ('Bonaire, Sint Eustatius and Saba'),
    ('Bosnia and Herzegovina'),
    ('Botswana'),
    ('Bouvet Island'),
    ('Brazil'),
    ('British Indian Ocean Territory'),
    ('Brunei Darussalam'),
    ('Bulgaria'),
    ('Burkina Faso'),
    ('Burundi'),
    ('Cabo Verde'),
    ('Cambodia'),
    ('Cameroon'),
    ('Canada'),
    ('Cayman Islands'),
    ('Central African Republic'),
    ('Chad'),
    ('Chile'),
    ('China'),
    ('Christmas Island'),
    ('Cocos (Keeling) Islands'),
    ('Colombia'),
    ('Comoros'),
    ('Congo'),
    ('Congo, The Democratic Republic of the'),
    ('Cook Islands'),
    ('Costa Rica'),
    ('Côte d''Ivoire'),
    ('Croatia'),
    ('Cuba'),
    ('Curaçao'),
    ('Cyprus'),
    ('Czechia'),
    ('Denmark'),
    ('Djibouti'),
    ('Dominica'),
    ('Dominican Republic'),
    ('Ecuador'),
    ('Egypt'),
    ('El Salvador'),
    ('Equatorial Guinea'),
    ('Eritrea'),
    ('Estonia'),
    ('Eswatini'),
    ('Ethiopia'),
    ('Falkland Islands (Malvinas)'),
    ('Faroe Islands'),
    ('Fiji'),
    ('Finland'),
    ('France'),
    ('French Guiana'),
    ('French Polynesia'),
    ('French Southern Territories'),
    ('Gabon'),
    ('Gambia'),
    ('Georgia'),
    ('Germany'),
    ('Ghana'),
    ('Gibraltar'),
    ('Greece'),
    ('Greenland'),
    ('Grenada'),
    ('Guadeloupe'),
    ('Guam'),
    ('Guatemala'),
    ('Guernsey'),
    ('Guinea'),
    ('Guinea-Bissau'),
    ('Guyana'),
    ('Haiti'),
    ('Heard Island and McDonald Islands'),
    ('Holy See (Vatican City State)'),
    ('Honduras'),
    ('Hong Kong'),
    ('Hungary'),
    ('Iceland'),
    ('India'),
    ('Indonesia'),
    ('Iran, Islamic Republic of'),
    ('Iraq'),
    ('Ireland'),
    ('Isle of Man'),
    ('Israel'),
    ('Italy'),
    ('Jamaica'),
    ('Japan'),
    ('Jersey'),
    ('Jordan'),
    ('Kazakhstan'),
    ('Kenya'),
    ('Kiribati'),
    ('Korea, Democratic People''s Republic of'),
    ('Korea, Republic of'),
    ('Kuwait'),
    ('Kyrgyzstan'),
    ('Lao People''s Democratic Republic'),
    ('Latvia'),
    ('Lebanon'),
    ('Lesotho'),
    ('Liberia'),
    ('Libya'),
    ('Liechtenstein'),
    ('Lithuania'),
    ('Luxembourg'),
    ('Macao'),
    ('Madagascar'),
    ('Malawi'),
    ('Malaysia'),
    ('Maldives'),
    ('Mali'),
    ('Malta'),
    ('Marshall Islands'),
    ('Martinique'),
    ('Mauritania'),
    ('Mauritius'),
    ('Mayotte'),
    ('Mexico'),
    ('Micronesia, Federated States of'),
    ('Moldova, Republic of'),
    ('Monaco'),
    ('Mongolia'),
    ('Montenegro'),
    ('Montserrat'),
    ('Morocco'),
    ('Mozambique'),
    ('Myanmar'),
    ('Namibia'),
    ('Nauru'),
    ('Nepal'),
    ('Netherlands'),
    ('New Caledonia'),
    ('New Zealand'),
    ('Nicaragua'),
    ('Niger'),
    ('Nigeria'),
    ('Niue'),
    ('Norfolk Island'),
    ('North Macedonia'),
    ('Northern Mariana Islands'),
    ('Norway'),
    ('Oman'),
    ('Pakistan'),
    ('Palau'),
    ('Palestine, State of'),
    ('Panama'),
    ('Papua New Guinea'),
    ('Paraguay'),
    ('Peru'),
    ('Philippines'),
    ('Pitcairn'),
    ('Poland'),
    ('Portugal'),
    ('Puerto Rico'),
    ('Qatar'),
    ('Réunion'),
    ('Romania'),
    ('Russian Federation'),
    ('Rwanda'),
    ('Saint Barthélemy'),
    ('Saint Helena, Ascension and Tristan da Cunha'),
    ('Saint Kitts and Nevis'),
    ('Saint Lucia'),
    ('Saint Martin (French part)'),
    ('Saint Pierre and Miquelon'),
    ('Saint Vincent and the Grenadines'),
    ('Samoa'),
    ('San Marino'),
    ('Sao Tome and Principe'),
    ('Saudi Arabia'),
    ('Senegal'),
    ('Serbia'),
    ('Seychelles'),
    ('Sierra Leone'),
    ('Singapore'),
    ('Sint Maarten (Dutch part)'),
    ('Slovakia'),
    ('Slovenia'),
    ('Solomon Islands'),
    ('Somalia'),
    ('South Africa'),
    ('South Georgia and the South Sandwich Islands'),
    ('South Sudan'),
    ('Spain'),
    ('Sri Lanka'),
    ('Sudan'),
    ('Suriname'),
    ('Svalbard and Jan Mayen'),
    ('Sweden'),
    ('Switzerland'),
    ('Syrian Arab Republic'),
    ('Taiwan, Province of China'),
    ('Tajikistan'),
    ('Tanzania, United Republic of'),
    ('Thailand'),
    ('Timor-Leste'),
    ('Togo'),
    ('Tokelau'),
    ('Tonga'),
    ('Trinidad and Tobago'),
    ('Tunisia'),
    ('Türkiye'),
    ('Turkmenistan'),
    ('Turks and Caicos Islands'),
    ('Tuvalu'),
    ('Uganda'),
    ('Ukraine'),
    ('United Arab Emirates'),
    ('United Kingdom'),
    ('United States'),
    ('United States Minor Outlying Islands'),
    ('Uruguay'),
    ('Uzbekistan'),
    ('Vanuatu'),
    ('Venezuela, Bolivarian Republic of'),
    ('Viet Nam'),
    ('Virgin Islands, British'),
    ('Virgin Islands, U.S.'),
    ('Wallis and Futuna'),
    ('Western Sahara'),
    ('Yemen'),
    ('Zambia'),
    ('Zimbabwe');
$$;
revoke all on function wayfarers_private.country_names() from public, anon, authenticated, service_role;

-- Do not guess countries from legacy city/free-text destinations. A failure rolls
-- back the entire migration, preserving the original schema and all answers.
do $$
declare unsupported text;
begin
  select string_agg(distinct d.location, ', ' order by d.location) into unsupported
  from public.destination d
  where not exists (select 1 from wayfarers_private.country_names() c where c.country = d.location);
  if unsupported is not null then
    raise exception using errcode = '22023',
      message = 'Unsupported existing destinations: ' || unsupported,
      hint = 'Map these destinations to catalogue countries in BOTH Destination and Form.json, deduplicate per Form, then retry. No migration changes are committed.';
  end if;
end;
$$;

alter table public.location rename to country;
alter table public.country rename column location to country;
alter table public.destination rename column location to country;
alter table public.country rename constraint location_pkey to country_pkey;
alter table public.country rename constraint location_location_check to country_country_check;
alter table public.destination rename constraint destination_location_fkey to destination_country_fkey;
alter policy "Read shared locations" on public.country rename to "Read countries";
comment on table public.country is 'Predefined country/territory catalogue. Profile writers only reference existing countries.';
-- Remove only unreferenced strings outside the catalogue. No destination is lost.
delete from public.country c
where not exists (select 1 from wayfarers_private.country_names() n where n.country = c.country);

-- No arguments: trusted startup may restore only this fixed catalogue.
create function public.seed_countries()
returns void language sql security definer set search_path = pg_catalog, pg_temp as $$
  insert into public.country(country)
  select country from wayfarers_private.country_names() order by country
  on conflict (country) do nothing;
$$;
revoke all on function public.seed_countries() from public, anon, authenticated, service_role;
grant execute on function public.seed_countries() to service_role;
select public.seed_countries();

alter table public.trip add column trip_name text;
-- Backfill only existing saved answers. New submissions must supply a name.
-- Preserve saved-answer/activity timestamps during this data-only backfill.
alter table public.form disable trigger set_form_updated_at;
update public.form set json = json || jsonb_build_object('tripName', 'Untitled trip');
update public.trip t set trip_name = f.json ->> 'tripName'
from public.form f where f.form_id = t.form_id;
alter table public.form enable trigger set_form_updated_at;
alter table public.trip alter column trip_name set not null;
alter table public.trip add constraint trip_name_not_blank check (trip_name ~ '[^[:space:]]');
comment on column public.trip.trip_name is 'Required user-supplied trip name; also retained as tripName in Form.json.';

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

create or replace function wayfarers_private.form_component_value(p_component text, p_value jsonb)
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
    'tripName','destinations','departureDate','returnDate','travellers','companions',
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
  elsif p_component = 'tripName' then
    if value_text !~ '[^[:space:]]' then
      raise exception using errcode = '22023', message = 'Trip name must not be blank';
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

commit;
