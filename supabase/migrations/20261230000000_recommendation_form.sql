-- Stage 3.0: keep the complete form used for each completed recommendation.
begin;

-- Pre-3.0 results have no recoverable full form. Clear only recommendations;
-- request result links become NULL, and independent bookmarks and Forms survive.
-- This reset is deliberate: never backfill an old result from the latest Form.
delete from public.recommendation;

create function wayfarers_private.validate_recommendation_form(recommendation_form jsonb)
returns boolean
language plpgsql stable security invoker set search_path = pg_catalog, pg_temp as $$
declare
  answers jsonb := recommendation_form -> 'answers';
  field_name text;
  fields text[] := array[
    'tripName','destinations','departureDate','returnDate','travellers','companions',
    'startingLocation','endingLocation','transport','interests','topInterests',
    'pace','adventureLevel','touristPreference','dailySchedule','freeTime','styleNotes',
    'budget','accommodation','dailyTravelTime','walking','visitedPlaces',
    'avoidActivities','additionalInstructions'
  ];
begin
  if jsonb_typeof(recommendation_form) is distinct from 'object'
    or recommendation_form -> 'version' is distinct from '1'::jsonb
    or not (recommendation_form ?& array['version','answers'])
    or recommendation_form - array['version','answers'] <> '{}'::jsonb
    or jsonb_typeof(answers) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'A version 1 recommendation form is required';
  end if;
  if not (answers ?& fields) or answers - fields <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'Recommendation form must contain every Stage 1 form field';
  end if;
  foreach field_name in array fields loop
    -- Validate each field using Stage 1's existing SQL component checks.
    perform wayfarers_private.form_component_value(field_name, answers -> field_name);
  end loop;
  if (answers ->> 'returnDate')::date <= (answers ->> 'departureDate')::date
    or (answers ->> 'companions' = 'solo' and (answers ->> 'travellers')::numeric <> 1) then
    raise exception using errcode = '22023', message = 'Invalid recommendation form dates or solo traveller count';
  end if;
  if exists (select 1 from jsonb_array_elements_text(answers -> 'destinations') d(country)
    where not exists (select 1 from public.country c where c.country = d.country)) then
    raise exception using errcode = '23503', message = 'Recommendation form destinations must use catalogue countries';
  end if;
  return true;
end;
$$;
revoke all on function wayfarers_private.validate_recommendation_form(jsonb)
  from public, anon, authenticated, service_role;

alter table public.recommendation
  add column recommendation_form jsonb not null,
  add constraint recommendation_form_valid
    check (wayfarers_private.validate_recommendation_form(recommendation_form)),
  add constraint recommendation_form_name_matches
    check (recommendation_form #>> '{answers,tripName}' = trip_name);

-- Keep the existing comparison snapshot intact. The complete profile is additional input.
-- Remove the old signatures so no writer can create a result without its full profile.
drop function public.finalize_recommendation_generation(uuid, uuid, uuid, jsonb, jsonb);
drop function public.save_recommendation(uuid, jsonb, jsonb);

create function public.save_recommendation(p_user_id uuid, p_snapshot jsonb, p_response jsonb, p_recommendation_form jsonb)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  field_name text;
  interest_keys text[] := array['nature', 'adventure', 'culture', 'food', 'shopping', 'photography', 'relaxation', 'hiddenGems'];
  category_keys text[] := array[
    'nature_and_scenery', 'food_and_drinks', 'culture_and_heritage', 'attractions_and_sightseeing',
    'adventure_and_activities', 'shopping_and_entertainment', 'relaxation_and_leisure',
    'hidden_gems_and_local_experiences'
  ];
  saved_result jsonb;
begin
  -- Validate the complete saved recommendation form.
  perform wayfarers_private.validate_recommendation_form(p_recommendation_form);
  if p_snapshot is distinct from jsonb_build_object(
    'tripName', p_recommendation_form #> '{answers,tripName}',
    'departureDate', p_recommendation_form #> '{answers,departureDate}',
    'returnDate', p_recommendation_form #> '{answers,returnDate}',
    'destinations', p_recommendation_form #> '{answers,destinations}',
    'interests', p_recommendation_form #> '{answers,interests}'
  ) then
    raise exception using errcode = '22023', message = 'Comparison snapshot and recommendation form must match';
  end if;
  if p_user_id is null then
    raise exception using errcode = '22023', message = 'A verified owner is required';
  end if;
  if jsonb_typeof(p_snapshot) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'A comparison snapshot object is required';
  end if;
  if not (p_snapshot ?& array['tripName', 'departureDate', 'returnDate', 'destinations', 'interests'])
    or p_snapshot - array['tripName', 'departureDate', 'returnDate', 'destinations', 'interests'] <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'Snapshot fields must match snapshot version 1';
  end if;
  foreach field_name in array array['tripName', 'departureDate', 'returnDate'] loop
    if jsonb_typeof(p_snapshot -> field_name) is distinct from 'string' then
      raise exception using errcode = '22023', message = 'Snapshot name and dates must be strings';
    end if;
  end loop;
  if (p_snapshot ->> 'departureDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (p_snapshot ->> 'returnDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception using errcode = '22023', message = 'Snapshot dates must use YYYY-MM-DD';
  end if;
  if jsonb_typeof(p_snapshot -> 'destinations') is distinct from 'array'
    or jsonb_typeof(p_snapshot -> 'interests') is distinct from 'object' then
    raise exception using errcode = '22023', message = 'Snapshot destinations/interests have invalid types';
  end if;
  if exists (select 1 from jsonb_array_elements(p_snapshot -> 'destinations') d(value)
    where jsonb_typeof(d.value) <> 'string') then
    raise exception using errcode = '22023', message = 'Snapshot destinations must be strings';
  end if;
  if not ((p_snapshot -> 'interests') ?& interest_keys)
    or (p_snapshot -> 'interests') - interest_keys <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'Snapshot must contain exactly eight interest scores';
  end if;
  foreach field_name in array interest_keys loop
    if jsonb_typeof(p_snapshot -> 'interests' -> field_name) is distinct from 'number' then
      raise exception using errcode = '22023', message = 'Interest scores must be numbers';
    end if;
    if (p_snapshot -> 'interests' ->> field_name)::numeric not between 0 and 10
      or mod((p_snapshot -> 'interests' ->> field_name)::numeric, 1) <> 0 then
      raise exception using errcode = '22023', message = 'Interest scores must be integers from 0 to 10';
    end if;
  end loop;
  if jsonb_typeof(p_response) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'A completed response object is required';
  end if;
  if jsonb_typeof(p_response -> 'categories') is distinct from 'object'
    or p_response - 'categories' <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'Response fields must match the output contract';
  end if;
  if not ((p_response -> 'categories') ?& category_keys)
    or (p_response -> 'categories') - category_keys <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'Exactly eight output categories are required';
  end if;
  insert into public.recommendation as r (
    user_id, recommendation_form, trip_name, departure_date, return_date, destinations,
    nature_score, adventure_score, culture_score, food_score, shopping_score,
    photography_score, relaxation_score, hidden_gems_score,
    nature_and_scenery, food_and_drinks, culture_and_heritage, attractions_and_sightseeing,
    adventure_and_activities, shopping_and_entertainment, relaxation_and_leisure,
    hidden_gems_and_local_experiences
  ) values (
    p_user_id, p_recommendation_form, p_snapshot ->> 'tripName', (p_snapshot ->> 'departureDate')::date,
    (p_snapshot ->> 'returnDate')::date,
    array(select jsonb_array_elements_text(p_snapshot -> 'destinations')),
    (p_snapshot #>> '{interests,nature}')::numeric::smallint,
    (p_snapshot #>> '{interests,adventure}')::numeric::smallint,
    (p_snapshot #>> '{interests,culture}')::numeric::smallint,
    (p_snapshot #>> '{interests,food}')::numeric::smallint,
    (p_snapshot #>> '{interests,shopping}')::numeric::smallint,
    (p_snapshot #>> '{interests,photography}')::numeric::smallint,
    (p_snapshot #>> '{interests,relaxation}')::numeric::smallint,
    (p_snapshot #>> '{interests,hiddenGems}')::numeric::smallint,
    p_response #> '{categories,nature_and_scenery}', p_response #> '{categories,food_and_drinks}',
    p_response #> '{categories,culture_and_heritage}', p_response #> '{categories,attractions_and_sightseeing}',
    p_response #> '{categories,adventure_and_activities}', p_response #> '{categories,shopping_and_entertainment}',
    p_response #> '{categories,relaxation_and_leisure}', p_response #> '{categories,hidden_gems_and_local_experiences}'
  ) returning to_jsonb(r) into saved_result;
  return saved_result;
end;
$$;
create function public.finalize_recommendation_generation(
  p_user_id uuid, p_request_id uuid, p_work_id uuid,
  p_snapshot jsonb, p_response jsonb, p_recommendation_form jsonb
)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  current_request public.recommendation_request;
  saved jsonb;
begin
  if p_user_id is null or p_request_id is null or p_work_id is null then
    raise exception using errcode = '22023', message = 'Valid finalization inputs are required';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = '25001', message = 'Generation requires READ COMMITTED isolation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('wayfarers.form:' || p_user_id::text, 0));
  perform 1 from auth.users where id = p_user_id for key share;
  perform wayfarers_private.expire_recommendation_work(p_user_id, p_request_id, p_work_id);
  select * into current_request from public.recommendation_request
    where id = p_request_id and user_id = p_user_id for update;
  if not found or current_request.work_id is distinct from p_work_id
    or current_request.status <> 'in-progress' then
    return jsonb_build_object('kind', 'already-finalized');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('wayfarers.recommendation:' || p_user_id::text, 0));
  -- Roll back insertion/LRU eviction if the deadline passes while saving content.
  begin
    if current_request.work_expires_at <= clock_timestamp() then
      raise exception using errcode = 'WF002', message = 'Generation attempt expired';
    end if;
    if p_response is not null then
      saved := public.save_recommendation(p_user_id, p_snapshot, p_response, p_recommendation_form);
    end if;
    if current_request.work_expires_at <= clock_timestamp() then
      raise exception using errcode = 'WF002', message = 'Generation attempt expired';
    end if;
    update public.recommendation_request
      set status = case when saved is null then 'failed' else 'completed' end,
        result_id = (saved ->> 'id')::uuid
      where id = p_request_id;
  exception when sqlstate 'WF002' then
    perform wayfarers_private.expire_recommendation_work(p_user_id, p_request_id, p_work_id);
    -- Non-winning finalization must not reach the coordinator's refund step.
    return jsonb_build_object('kind', 'already-finalized');
  end;
  if saved is null then return jsonb_build_object('kind', 'failed'); end if;
  return jsonb_build_object('kind', 'completed', 'recommendation', jsonb_build_object(
    'id', saved -> 'id', 'createdAt', saved -> 'created_at',
    'tripName', saved -> 'trip_name', 'response', p_response));
end;
$$;

-- Renaming may change only the name inside the saved profile; other answers stay immutable.
create or replace function wayfarers_private.preserve_recommendation_snapshot()
returns trigger
language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
begin
  if (to_jsonb(new) - array['trip_name','last_accessed_at','recommendation_form']) is distinct from
     (to_jsonb(old) - array['trip_name','last_accessed_at','recommendation_form'])
    or (new.recommendation_form #- '{answers,tripName}') is distinct from
       (old.recommendation_form #- '{answers,tripName}') then
    raise exception using errcode = '22023', message = 'Recommendation snapshots and generated content are immutable';
  end if;
  return new;
end;
$$;

create or replace function public.update_recommendation_component(p_id uuid, p_component text, p_value jsonb)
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
  -- The only editable component is trip_name; update both copies in this statement.
  update public.recommendation r
    set trip_name = p_value #>> '{}',
        recommendation_form = jsonb_set(r.recommendation_form, '{answers,tripName}', p_value)
    where r.id = p_id and r.user_id = owner_id
    returning to_jsonb(r) into saved_result;
  return saved_result;
end;
$$;

-- Stage 3 reads one owned set's complete saved form without touching LRU recency.
-- Missing, evicted and other-owner IDs all return NULL; query failures remain errors.
create function public.read_my_recommendation_form(p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null then
    raise exception using errcode = '42501', message = 'Authenticated recommendation owner required';
  end if;
  return (
    select jsonb_build_object('ownerId', owner_id, 'recommendation', jsonb_build_object(
      'id', r.id, 'recommendationForm', r.recommendation_form
    ))
    from public.recommendation r where r.user_id = owner_id and r.id = p_id
  );
end;
$$;

revoke all on function public.save_recommendation(uuid, jsonb, jsonb, jsonb),
  public.finalize_recommendation_generation(uuid, uuid, uuid, jsonb, jsonb, jsonb),
  public.read_my_recommendation_form(uuid) from public, anon, authenticated, service_role;
grant execute on function public.save_recommendation(uuid, jsonb, jsonb, jsonb),
  public.finalize_recommendation_generation(uuid, uuid, uuid, jsonb, jsonb, jsonb) to service_role;
grant execute on function public.read_my_recommendation_form(uuid) to authenticated;

commit;
