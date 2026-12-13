-- Trusted generation operations; reservation details stay in the running backend.
begin;

-- Assign a work ID, mark the request in-progress, and deduct input tokens + 4,096.
-- Commit these database changes before calling Gemini.
create function public.admit_recommendation_generation(
  p_user_id uuid, p_request_id uuid, p_reserved_tokens bigint,
  p_prompt_version integer, p_response_version integer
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

-- Save/link the result and finalize status. No token balance changes happen here.
-- Only the winning finalization returns completed/failed; repeats return already-finalized.
create function public.finalize_recommendation_generation(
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
  select * into current_request from public.recommendation_request
    where id = p_request_id and user_id = p_user_id for update;
  if not found or current_request.work_id is distinct from p_work_id
    or current_request.status <> 'in-progress' then
    return jsonb_build_object('kind', 'already-finalized');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('wayfarers.recommendation:' || p_user_id::text, 0));
  if p_response is not null then
    saved := public.save_recommendation(p_user_id, p_snapshot, p_response);
  end if;
  update public.recommendation_request
    set status = case when saved is null then 'failed' else 'completed' end,
      result_id = (saved ->> 'id')::uuid
    where id = p_request_id;
  if saved is null then return jsonb_build_object('kind', 'failed'); end if;
  return jsonb_build_object('kind', 'completed', 'recommendation', jsonb_build_object(
    'id', saved -> 'id', 'createdAt', saved -> 'created_at',
    'tripName', saved -> 'trip_name', 'response', p_response));
end;
$$;

-- TypeScript calculates how many unused tokens to refund.
-- This function only refunds that amount; it does not save results or change request status.
create function public.refund_recommendation_tokens(
  p_user_id uuid, p_period_end timestamptz, p_refund_tokens integer
)
returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if p_user_id is null or p_period_end is null or p_refund_tokens is null or p_refund_tokens < 0 then
    raise exception using errcode = '22023', message = 'Valid refund inputs are required';
  end if;
  update public.ai_token_quota
    -- Keep the old balance if the full refund would exceed the weekly limit.
    set tokens_left = case
      when tokens_left::bigint + p_refund_tokens <= weekly_limit
        then tokens_left::bigint + p_refund_tokens
      else tokens_left
    end
    where user_id = p_user_id and reset_at = p_period_end and reset_at > clock_timestamp();
end;
$$;

-- Single-instance startup only, after the old process stops and before accepting traffic.
-- Failed means our attempt did not complete; the provider's outcome may be unknown.
create function public.clear_interrupted_recommendation_work()
returns bigint
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  affected bigint;
begin
  update public.recommendation_request set status = 'failed' where status = 'in-progress';
  get diagnostics affected = row_count;
  return affected;
end;
$$;

revoke all on function public.admit_recommendation_generation(uuid, uuid, bigint, integer, integer),
  public.finalize_recommendation_generation(uuid, uuid, uuid, jsonb, jsonb),
  public.refund_recommendation_tokens(uuid, timestamptz, integer),
  public.clear_interrupted_recommendation_work() from public, anon, authenticated;
grant execute on function public.admit_recommendation_generation(uuid, uuid, bigint, integer, integer),
  public.finalize_recommendation_generation(uuid, uuid, uuid, jsonb, jsonb),
  public.refund_recommendation_tokens(uuid, timestamptz, integer),
  public.clear_interrupted_recommendation_work() to service_role;

commit;
