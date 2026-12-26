-- Block Form saves during generation and preserve user cancellation until explicit retry.
begin;

-- Cancellation is a terminal attempt state, distinct from a generation failure.
alter table public.recommendation_request
  drop constraint recommendation_request_status_check,
  add constraint recommendation_request_status_check
    check (status in ('generation-required', 'in-progress', 'completed', 'failed', 'cancelled')),
  drop constraint recommendation_request_check,
  add constraint recommendation_request_check check (
    (status = 'generation-required' and work_id is null and result_id is null)
    or (status in ('in-progress', 'failed', 'cancelled') and work_id is not null and result_id is null)
    or (status = 'completed' and work_id is not null)
  );

create or replace function wayfarers_private.guard_recommendation_request()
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
  elsif new.status in ('completed', 'failed', 'cancelled') then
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

create or replace function wayfarers_private.request_for_saved_answers(
  p_owner uuid, p_previous jsonb, p_answers jsonb, p_request uuid
)
returns uuid language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
declare
  request_id uuid;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = '25001', message = 'Request tracking requires READ COMMITTED isolation';
  end if;
  -- Full saves and component updates already hold the generation owner's Form lock.
  -- Check before unchanged answers too. WF001 is the explicit save refusal, mapped to HTTP 409.
  if exists (select 1 from public.recommendation_request
    where user_id = p_owner and status = 'in-progress') then
    raise exception using errcode = 'WF001', message = 'Recommendation generation is in progress';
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

-- The trusted server supplies the verified owner and exact attempt being cancelled.
-- Cancellation keeps the entire reservation; it cannot guarantee Gemini itself stops.
create function public.cancel_recommendation_generation(
  p_user_id uuid, p_request_id uuid, p_work_id uuid
)
returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if p_user_id is null or p_request_id is null or p_work_id is null then
    raise exception using errcode = '22023', message = 'Valid cancellation inputs are required';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = '25001', message = 'Generation requires READ COMMITTED isolation';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'wayfarers.form:' || p_user_id::text, 0));
  update public.recommendation_request set status = 'cancelled'
    where user_id = p_user_id and id = p_request_id and work_id = p_work_id
      and status = 'in-progress';
  -- False means no matching attempt was cancelled. Late finalization uses its existing guard.
  return found;
end;
$$;

revoke all on function public.cancel_recommendation_generation(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.cancel_recommendation_generation(uuid, uuid, uuid) to service_role;

-- Keep resolution and admission authoritative across tabs and browsers.
create or replace function public.resolve_my_recommendation(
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
  -- User cancellation survives refresh, cache loss and generation-version changes.
  if current_request.status = 'cancelled' then
    return jsonb_build_object('ownerId', owner_id, 'resolution', jsonb_build_object(
      'kind', 'cancelled', 'requestId', current_request.id, 'workId', current_request.work_id));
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

-- Replace the old signature so every caller passes through the cancellation check.
-- The optional retry work ID keeps existing ordinary admission calls compatible.
drop function public.admit_recommendation_generation(uuid, uuid, bigint, integer, integer);

create function public.admit_recommendation_generation(
  p_user_id uuid, p_request_id uuid, p_reserved_tokens bigint,
  p_prompt_version integer, p_response_version integer, p_retry_work_id uuid default null
)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  current_request public.recommendation_request;
  quota public.ai_token_quota;
  current_pointer uuid;
  work uuid;
  admitted_at timestamptz;
begin
  if p_user_id is null or p_request_id is null or p_reserved_tokens is null or p_reserved_tokens < 4097
    or p_reserved_tokens > 9007199254740991 or p_prompt_version is null or p_prompt_version < 1
    or p_response_version is null or p_response_version < 1 then
    raise exception using errcode = '22023', message = 'Valid generation inputs are required';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = '25001', message = 'Generation requires READ COMMITTED isolation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('wayfarers.form:' || p_user_id::text, 0));
  perform 1 from auth.users where id = p_user_id for key share;
  if not found then return jsonb_build_object('kind', 'missing-profile'); end if;
  select f.recommendation_request_id into current_pointer from public.form f where f.user_id = p_user_id;
  if not found then return jsonb_build_object('kind', 'missing-profile'); end if;
  if current_pointer is distinct from p_request_id then
    return jsonb_build_object('kind', 'request-changed');
  end if;
  select * into strict current_request from public.recommendation_request
    where id = p_request_id and user_id = p_user_id for update;
  -- Automatic calls cannot restart cancellation, including stale preparation.
  -- Only an explicit retry targeting this cancelled work may continue to quota admission.
  if current_request.status = 'cancelled' and p_retry_work_id is distinct from current_request.work_id then
    return jsonb_build_object('kind', 'cancelled', 'requestId', current_request.id,
      'workId', current_request.work_id);
  end if;
  if p_prompt_version < current_request.prompt_version or p_response_version < current_request.response_version then
    return jsonb_build_object('kind', 'request-changed');
  end if;
  if current_request.status = 'in-progress' then
    if (p_prompt_version, p_response_version) <> (current_request.prompt_version, current_request.response_version) then
      return jsonb_build_object('kind', 'request-changed');
    end if;
    return jsonb_build_object('kind', 'existing-work');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('wayfarers.recommendation:' || p_user_id::text, 0));
  if current_request.status = 'completed'
    and (p_prompt_version, p_response_version) = (current_request.prompt_version, current_request.response_version)
    and exists (select 1 from public.recommendation where id = current_request.result_id and user_id = p_user_id) then
    return jsonb_build_object('kind', 'existing-work');
  end if;

  -- A delayed retry must not authorize a later failed/cancelled attempt.
  -- Matching pending/completed winners have already been reused above.
  if p_retry_work_id is not null and current_request.work_id is distinct from p_retry_work_id then
    return jsonb_build_object('kind', 'request-changed');
  end if;

  insert into public.ai_token_quota(user_id) values (p_user_id) on conflict do nothing;
  select * into strict quota from public.ai_token_quota where user_id = p_user_id for update;
  admitted_at := clock_timestamp();
  if quota.reset_at <= admitted_at then
    -- Advance from the original boundary, including any skipped 168-hour periods.
    quota.reset_at := quota.reset_at +
      (floor(extract(epoch from (admitted_at - quota.reset_at)) / 604800) + 1) * interval '168 hours';
    quota.tokens_left := quota.weekly_limit;
    update public.ai_token_quota set reset_at = quota.reset_at, tokens_left = quota.tokens_left
      where user_id = p_user_id;
  end if;
  if p_reserved_tokens > quota.tokens_left then
    -- NULL means no generation has ever been admitted, so no period has started.
    return jsonb_build_object('kind', 'allowance-exhausted', 'resetAt', quota.reset_at);
  end if;
  quota.reset_at := coalesce(quota.reset_at, admitted_at + interval '168 hours');
  work := gen_random_uuid();
  update public.ai_token_quota set tokens_left = tokens_left - p_reserved_tokens, reset_at = quota.reset_at
    where user_id = p_user_id;
  update public.recommendation_request set status = 'in-progress', work_id = work, result_id = null,
    prompt_version = p_prompt_version, response_version = p_response_version
    where id = p_request_id;
  return jsonb_build_object('kind', 'admitted', 'workId', work,
    'reservedTokens', p_reserved_tokens, 'resetAt', quota.reset_at);
end;
$$;

revoke all on function public.admit_recommendation_generation(uuid, uuid, bigint, integer, integer, uuid)
  from public, anon, authenticated;
grant execute on function public.admit_recommendation_generation(uuid, uuid, bigint, integer, integer, uuid)
  to service_role;

commit;
