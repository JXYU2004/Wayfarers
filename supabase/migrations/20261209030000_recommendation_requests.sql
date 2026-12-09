-- #45: saved-change identity and resolution, without generation or quota claims.
begin;

create table public.recommendation_request (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'generation-required'
    check (status in ('generation-required', 'in-progress', 'completed', 'failed')),
  work_id uuid unique,
  result_id uuid unique references public.recommendation(id) on delete set null,
  prompt_version integer not null default 1 check (prompt_version > 0),
  response_version integer not null default 1 check (response_version > 0),
  created_at timestamptz not null default clock_timestamp(),
  unique (user_id, id),
  check (
    (status = 'generation-required' and work_id is null and result_id is null)
    or (status in ('in-progress', 'failed') and work_id is not null and result_id is null)
    -- An evicted completed payload is unlinked without deleting its request.
    or (status = 'completed' and work_id is not null)
  )
);

alter table public.form add column recommendation_request_id uuid;
alter table public.form add constraint form_recommendation_request_owner_fk
  foreign key (user_id, recommendation_request_id)
  references public.recommendation_request(user_id, id);

alter table public.recommendation_request enable row level security;
revoke all on public.recommendation_request from public, anon, authenticated, service_role;
grant select on public.recommendation_request to authenticated, service_role;
create policy read_own_recommendation_requests on public.recommendation_request
  for select to authenticated using (user_id = (select auth.uid()));
-- The trusted generation transaction will record admitted work here in 2.5.3.
-- This permission is not a generation claim or a token reservation.
grant update (status, work_id, result_id, prompt_version, response_version)
  on public.recommendation_request to service_role;

create function wayfarers_private.normalize_recommendation_answers(p_answers jsonb)
returns jsonb language sql immutable set search_path = pg_catalog, pg_temp as $$
  select jsonb_object_agg(j.key, case
    when j.key = any(array['tripName','startingLocation','endingLocation','styleNotes',
      'visitedPlaces','avoidActivities','additionalInstructions']) and jsonb_typeof(j.value) = 'string'
      then to_jsonb(btrim(j.value #>> '{}',
        U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'))
    when j.key = 'destinations' and jsonb_typeof(j.value) = 'array' then
      (select coalesce(jsonb_agg(case when jsonb_typeof(a.value) = 'string'
        then to_jsonb(btrim(a.value #>> '{}',
          U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'))
        else a.value end order by a.ordinality), '[]'::jsonb)
       from jsonb_array_elements(j.value) with ordinality a)
    when j.key = 'interests' and jsonb_typeof(j.value) = 'object' then
      (select jsonb_object_agg(i.key, i.value) from jsonb_each(j.value) i
       where i.key = any(array['nature','adventure','culture','food','shopping','photography','relaxation','hiddenGems']))
    else j.value end)
  from jsonb_each(p_answers) j where j.key = any(array[
    'tripName','destinations','departureDate','returnDate','travellers','companions',
    'startingLocation','endingLocation','transport','interests','topInterests',
    'pace','adventureLevel','touristPreference','dailySchedule','freeTime','styleNotes',
    'budget','accommodation','dailyTravelTime','walking','visitedPlaces',
    'avoidActivities','additionalInstructions'
  ]);
$$;

create function wayfarers_private.request_for_saved_answers(
  p_owner uuid, p_previous jsonb, p_answers jsonb, p_request uuid
)
returns uuid language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
declare
  request_id uuid;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = '25001', message = 'Request tracking requires READ COMMITTED isolation';
  end if;
  if p_previous is not null and
    wayfarers_private.normalize_recommendation_answers(p_previous) is not distinct from
    wayfarers_private.normalize_recommendation_answers(p_answers) then
    return p_request;
  end if;
  insert into public.recommendation_request(user_id) values (p_owner) returning id into request_id;
  return request_id;
end;
$$;

create or replace function public.insert_or_update_form(p_json jsonb)
returns table(form_id text, user_id uuid, "json" jsonb, created_at timestamptz, updated_at timestamptz)
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  previous_form public.form;
  saved_form public.form;
  request_id uuid;
begin
  if owner_id is null then
    raise exception using errcode = '42501', message = 'Authenticated form owner required';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wayfarers.form:' || owner_id::text, 0));
  select f.* into previous_form from public.form f where f.user_id = owner_id;
  request_id := wayfarers_private.request_for_saved_answers(
    owner_id, previous_form.json, p_json, previous_form.recommendation_request_id);
  delete from public.form f where f.user_id = owner_id;
  saved_form := wayfarers_private.insert_form_helper(owner_id, p_json);
  update public.form f set recommendation_request_id = request_id
  where f.form_id = saved_form.form_id returning f.* into saved_form;
  return query select saved_form.form_id::text, saved_form.user_id, saved_form.json,
    saved_form.created_at, saved_form.updated_at;
end;
$$;

create function wayfarers_private.track_form_recommendation_request()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception using errcode = '22023', message = 'Form owner is immutable';
  end if;
  -- Supported component writers already take this lock before reading/updating.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wayfarers.form:' || old.user_id::text, 0));
  new.recommendation_request_id := wayfarers_private.request_for_saved_answers(
    old.user_id, old.json, new.json, old.recommendation_request_id);
  return new;
end;
$$;
create trigger track_form_recommendation_request before update of json on public.form
  for each row execute function wayfarers_private.track_form_recommendation_request();

create function wayfarers_private.guard_recommendation_request()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if (to_jsonb(new) - array['status','work_id','result_id','prompt_version','response_version']) is distinct from
     (to_jsonb(old) - array['status','work_id','result_id','prompt_version','response_version']) then
    raise exception using errcode = '22023', message = 'Request identity is immutable';
  end if;
  if new is not distinct from old then return new; end if;
  -- Allow FK eviction to unlink content without changing lifecycle/accounting.
  if new.result_id is null and old.result_id is not null and
    (to_jsonb(new) - 'result_id') = (to_jsonb(old) - 'result_id') then return new; end if;

  if new.status = 'in-progress' then
    if old.status = 'in-progress' or new.work_id is not distinct from old.work_id
      or (old.status = 'completed' and old.result_id is not null and
        (new.prompt_version, new.response_version) = (old.prompt_version, old.response_version)) then
      raise exception using errcode = '22023', message = 'Request already has work or a compatible result';
    end if;
    if not exists (select 1 from public.form f where f.user_id = new.user_id
      and f.recommendation_request_id = new.id) then
      raise exception using errcode = '22023', message = 'Only the current request can start new work';
    end if;
  elsif new.status in ('completed', 'failed') then
    if old.status <> 'in-progress' or new.work_id is distinct from old.work_id
      or (new.prompt_version, new.response_version) is distinct from (old.prompt_version, old.response_version) then
      raise exception using errcode = '22023', message = 'Completion must match its in-progress work';
    end if;
    if new.status = 'completed' and not exists (
      select 1 from public.recommendation r where r.id = new.result_id
        and r.user_id = new.user_id and r.created_at >= new.created_at
    ) then
      raise exception using errcode = '22023', message = 'Completed result must belong to this owner and request period';
    end if;
  else
    raise exception using errcode = '22023', message = 'Invalid request transition';
  end if;
  return new;
end;
$$;
create trigger guard_recommendation_request before update on public.recommendation_request
  for each row execute function wayfarers_private.guard_recommendation_request();

create function public.resolve_my_recommendation(
  p_prompt_version integer, p_response_version integer, p_load_content boolean default false
)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  current_form public.form;
  current_request public.recommendation_request;
  result_row jsonb;
  result_summary jsonb;
  resolution jsonb;
begin
  if owner_id is null then
    raise exception using errcode = '42501', message = 'Authenticated recommendation owner required';
  end if;
  if p_prompt_version is null or p_prompt_version < 1 or p_response_version is null
    or p_response_version < 1 or p_load_content is null then
    raise exception using errcode = '22023', message = 'Valid generation versions and content mode required';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = '25001', message = 'Request tracking requires READ COMMITTED isolation';
  end if;
  -- Shared lock order for future admission/settlement: Form owner, then recommendation owner.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wayfarers.form:' || owner_id::text, 0));
  perform 1 from auth.users where id = owner_id for key share;
  if not found then
    raise exception using errcode = '42501', message = 'Authenticated recommendation owner required';
  end if;
  select f.* into current_form from public.form f where f.user_id = owner_id;
  if not found then
    return jsonb_build_object('ownerId', owner_id, 'resolution', jsonb_build_object('kind', 'missing-profile'));
  end if;
  if current_form.recommendation_request_id is null then
    insert into public.recommendation_request(user_id) values (owner_id) returning * into current_request;
    -- Metadata-only update leaves saved-answer timestamps and survey JSON alone.
    update public.form f set recommendation_request_id = current_request.id
      where f.form_id = current_form.form_id;
  else
    select r.* into strict current_request from public.recommendation_request r
      where r.user_id = owner_id and r.id = current_form.recommendation_request_id;
  end if;
  resolution := jsonb_build_object('kind', 'generation-required', 'requestId', current_request.id);
  if (current_request.prompt_version, current_request.response_version) = (p_prompt_version, p_response_version) then
    if current_request.status = 'in-progress' then
      resolution := jsonb_build_object('kind', 'in-progress', 'requestId', current_request.id,
        'workId', current_request.work_id);
    elsif current_request.status = 'completed' and current_request.result_id is not null then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wayfarers.recommendation:' || owner_id::text, 0));
      if p_load_content then
        result_row := public.load_my_recommendation(current_request.result_id);
      else
        select to_jsonb(r) into result_row from public.recommendation r
          where r.user_id = owner_id and r.id = current_request.result_id;
      end if;
      if result_row is not null then
        result_summary := jsonb_build_object('id', result_row -> 'id',
          'createdAt', result_row -> 'created_at', 'tripName', result_row -> 'trip_name');
        if p_load_content then
          result_summary := result_summary || jsonb_build_object('response', jsonb_build_object(
            'categories', jsonb_build_object(
              'nature_and_scenery', result_row -> 'nature_and_scenery',
              'food_and_drinks', result_row -> 'food_and_drinks',
              'culture_and_heritage', result_row -> 'culture_and_heritage',
              'attractions_and_sightseeing', result_row -> 'attractions_and_sightseeing',
              'adventure_and_activities', result_row -> 'adventure_and_activities',
              'shopping_and_entertainment', result_row -> 'shopping_and_entertainment',
              'relaxation_and_leisure', result_row -> 'relaxation_and_leisure',
              'hidden_gems_and_local_experiences', result_row -> 'hidden_gems_and_local_experiences'
            )));
        end if;
        resolution := jsonb_build_object('kind', 'ready', 'requestId', current_request.id,
          'recommendation', result_summary);
      end if;
    end if;
  end if;
  return jsonb_build_object('ownerId', owner_id, 'resolution', resolution);
end;
$$;

revoke all on function wayfarers_private.normalize_recommendation_answers(jsonb),
  wayfarers_private.request_for_saved_answers(uuid, jsonb, jsonb, uuid),
  wayfarers_private.track_form_recommendation_request(), wayfarers_private.guard_recommendation_request()
  from public, anon, authenticated, service_role;
revoke all on function public.resolve_my_recommendation(integer, integer, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.resolve_my_recommendation(integer, integer, boolean) to authenticated;

commit;
