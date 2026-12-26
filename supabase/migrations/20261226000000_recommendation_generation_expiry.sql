-- #59: durable owner-scoped recovery; instance startup must not invalidate live work.
begin;

alter table public.recommendation_request add column work_expires_at timestamptz;

-- Private policy: 180-second declared route budget plus 60 seconds of recovery margin.
-- Never accept a browser deadline. Revisit this interval if execution budgets change.
create function wayfarers_private.recommendation_work_lifetime()
returns interval language sql immutable set search_path = pg_catalog, pg_temp as $$
  select interval '240 seconds';
$$;

-- Called only by authorized RPCs/triggers. Use the same owner lock as admission/saves.
create function wayfarers_private.expire_recommendation_work(
  p_owner uuid, p_request uuid default null, p_work uuid default null
)
returns bigint language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
declare
  request_id uuid;
  changed bigint;
  total bigint := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('wayfarers.form:' || p_owner::text, 0));
  for request_id in
    select r.id from public.recommendation_request r
      where r.user_id = p_owner and r.status = 'in-progress'
        and (p_request is null or r.id = p_request)
        and (p_work is null or r.work_id = p_work)
      order by r.id for update
  loop
    -- Wall clock after lock waits; transaction-start time could be stale.
    update public.recommendation_request set status = 'failed'
      where id = request_id and user_id = p_owner and status = 'in-progress'
        and work_expires_at <= clock_timestamp();
    get diagnostics changed = row_count;
    total := total + changed;
  end loop;
  return total;
end;
$$;

revoke all on function wayfarers_private.recommendation_work_lifetime(),
  wayfarers_private.expire_recommendation_work(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

-- Old attempts have no trustworthy start time. Give them one full grace interval.
-- ALTER TABLE holds the table lock until commit; the guard is disabled only here.
alter table public.recommendation_request disable trigger guard_recommendation_request;
update public.recommendation_request
  set work_expires_at = clock_timestamp() + wayfarers_private.recommendation_work_lifetime()
  where status = 'in-progress';
alter table public.recommendation_request enable trigger guard_recommendation_request;
alter table public.recommendation_request add constraint recommendation_request_expiry_check
  check (status <> 'in-progress' or work_expires_at is not null);

-- Older deployed instances may still call this signature. Keep it harmless.
create or replace function public.clear_interrupted_recommendation_work()
returns bigint language sql security definer set search_path = pg_catalog, pg_temp as $$
  select 0::bigint;
$$;

create or replace function wayfarers_private.guard_recommendation_request()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if (to_jsonb(new) - array['status','work_id','result_id','prompt_version','response_version','work_expires_at']) is distinct from
     (to_jsonb(old) - array['status','work_id','result_id','prompt_version','response_version','work_expires_at']) then
    raise exception using errcode = '22023', message = 'Request identity is immutable';
  end if;
  if new is not distinct from old then return new; end if;
  -- Allow FK eviction to unlink content without changing lifecycle/accounting.
  if new.result_id is null and old.result_id is not null and
    (to_jsonb(new) - 'result_id') = (to_jsonb(old) - 'result_id') then return new; end if;

  if new.work_expires_at is distinct from old.work_expires_at
    and not (new.status = 'in-progress' and new.work_id is distinct from old.work_id) then
    raise exception using errcode = '22023', message = 'Attempt expiry is immutable';
  end if;
  if new.status = 'in-progress' then
    if new.work_expires_at is null or new.work_expires_at <= clock_timestamp() then
      raise exception using errcode = '22023', message = 'A future attempt expiry is required';
    end if;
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
    if new.status = 'completed' and old.work_expires_at <= clock_timestamp() then
      raise exception using errcode = 'WF002', message = 'Generation attempt expired';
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
  perform wayfarers_private.expire_recommendation_work(p_owner);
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
  perform wayfarers_private.expire_recommendation_work(owner_id, current_form.recommendation_request_id);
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

create or replace function public.admit_recommendation_generation(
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
  perform wayfarers_private.expire_recommendation_work(p_user_id);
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
    work_expires_at = clock_timestamp() + wayfarers_private.recommendation_work_lifetime(),
    prompt_version = p_prompt_version, response_version = p_response_version
    where id = p_request_id;
  return jsonb_build_object('kind', 'admitted', 'workId', work,
    'reservedTokens', p_reserved_tokens, 'resetAt', quota.reset_at);
end;
$$;

create or replace function public.finalize_recommendation_generation(
  p_user_id uuid, p_request_id uuid, p_work_id uuid,
  p_snapshot jsonb, p_response jsonb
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
      saved := public.save_recommendation(p_user_id, p_snapshot, p_response);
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

create or replace function public.cancel_recommendation_generation(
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
  perform wayfarers_private.expire_recommendation_work(p_user_id, p_request_id, p_work_id);
  update public.recommendation_request set status = 'cancelled'
    where user_id = p_user_id and id = p_request_id and work_id = p_work_id
      and status = 'in-progress' and work_expires_at > clock_timestamp();
  -- False means no matching attempt was cancelled. Late finalization uses its existing guard.
  if found then return true; end if;
  perform wayfarers_private.expire_recommendation_work(p_user_id, p_request_id, p_work_id);
  return false;
end;
$$;

commit;
