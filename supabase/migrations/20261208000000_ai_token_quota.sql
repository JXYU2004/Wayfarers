begin;

create table public.ai_token_quota (
  user_id uuid primary key references auth.users(id) on delete cascade,
  weekly_limit integer not null default 30000 check (weekly_limit > 0),
  tokens_left integer not null default 30000 check (tokens_left >= 0 and tokens_left <= weekly_limit),
  -- NULL until the first admitted generation, rather than account creation.
  reset_at timestamptz,
  request_id uuid,
  reserved_tokens integer,
  reservation_expires_at timestamptz,
  check (
    (request_id is null and reserved_tokens is null and reservation_expires_at is null)
    or (request_id is not null and reserved_tokens is not null and reserved_tokens >= 4096 and reservation_expires_at is not null and reset_at is not null)
  )
);
alter table public.ai_token_quota enable row level security;
revoke all on public.ai_token_quota from public, anon, authenticated, service_role;
grant select (user_id, weekly_limit, tokens_left, reset_at) on public.ai_token_quota to authenticated;
create policy read_own_ai_quota on public.ai_token_quota for select to authenticated
  using (user_id = (select auth.uid()));

-- Only trusted server code may reserve or report provider usage. In particular,
-- an authenticated browser must never be able to manufacture a refund.
create function public.reserve_ai_tokens(p_user_id uuid, p_request_id uuid, p_tokens integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.ai_token_quota;
  current_time_utc timestamptz;
begin
  if p_user_id is null or p_request_id is null or p_tokens is null or p_tokens < 4096 then
    raise exception 'Invalid token reservation';
  end if;
  insert into public.ai_token_quota(user_id) values (p_user_id) on conflict (user_id) do nothing;
  select * into strict q from public.ai_token_quota where user_id = p_user_id for update;
  current_time_utc := clock_timestamp();

  if q.reset_at <= current_time_utc then
    -- Preserve the original 168-hour schedule, even after several missed weeks.
    q.reset_at := q.reset_at + (floor(extract(epoch from (current_time_utc - q.reset_at)) / 604800) + 1) * interval '168 hours';
    q.tokens_left := q.weekly_limit;
    q.request_id := null;
    q.reserved_tokens := null;
    q.reservation_expires_at := null;
  end if;
  if q.reservation_expires_at <= current_time_utc then
    -- A crashed caller may already have consumed its budget. Never refund it
    -- just because the lease expired. Late settlement is safely ignored.
    q.request_id := null;
    q.reserved_tokens := null;
    q.reservation_expires_at := null;
  end if;

  if q.request_id is not null then
    return jsonb_build_object('kind', 'busy', 'tokensLeft', q.tokens_left, 'resetAt', q.reset_at, 'weeklyLimit', q.weekly_limit);
  end if;

  if p_tokens <= q.tokens_left then
    q.reset_at := coalesce(q.reset_at, current_time_utc + interval '168 hours');
    q.tokens_left := q.tokens_left - p_tokens;
    q.request_id := p_request_id;
    q.reserved_tokens := p_tokens;
    q.reservation_expires_at := current_time_utc + interval '120 seconds';
  end if;
  update public.ai_token_quota set
    tokens_left = q.tokens_left, reset_at = q.reset_at,
    request_id = q.request_id, reserved_tokens = q.reserved_tokens,
    reservation_expires_at = q.reservation_expires_at
    where user_id = p_user_id;
  return jsonb_build_object(
    'kind', case when q.request_id is not null then 'reserved' else 'exhausted' end,
    'tokensLeft', q.tokens_left, 'resetAt', q.reset_at, 'weeklyLimit', q.weekly_limit
  );
end;
$$;

create function public.settle_ai_tokens(p_user_id uuid, p_request_id uuid, p_actual_tokens integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.ai_token_quota;
begin
  if p_actual_tokens < 0 then raise exception 'Invalid token usage'; end if;
  select * into q from public.ai_token_quota where user_id = p_user_id for update;
  if not found or q.request_id is distinct from p_request_id or p_request_id is null then
    return jsonb_build_object('kind', 'ignored');
  end if;
  if p_actual_tokens > q.reserved_tokens then
    raise exception 'Provider usage exceeded reserved budget';
  end if;
  -- Neither old-period completions nor expired leases may create new allowance.
  if q.reset_at > clock_timestamp() and q.reservation_expires_at > clock_timestamp() then
    q.tokens_left := q.tokens_left + q.reserved_tokens - coalesce(p_actual_tokens, q.reserved_tokens);
  end if;
  update public.ai_token_quota set tokens_left = q.tokens_left,
    request_id = null, reserved_tokens = null, reservation_expires_at = null
    where user_id = p_user_id;
  if q.reset_at <= clock_timestamp() then return jsonb_build_object('kind', 'ignored'); end if;
  return jsonb_build_object('kind', 'settled', 'tokensLeft', q.tokens_left, 'resetAt', q.reset_at, 'weeklyLimit', q.weekly_limit);
end;
$$;

revoke all on function public.reserve_ai_tokens(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.settle_ai_tokens(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.reserve_ai_tokens(uuid, uuid, integer) to service_role;
grant execute on function public.settle_ai_tokens(uuid, uuid, integer) to service_role;

-- Effective read balance without starting a cycle or requiring a scheduled job.
create function public.load_my_ai_quota()
returns jsonb language sql security definer set search_path = '' as $$
  select coalesce((select jsonb_build_object(
    'weeklyLimit', q.weekly_limit,
    'tokensLeft', case when q.reset_at <= now() then q.weekly_limit else q.tokens_left end,
    'resetAt', case when q.reset_at <= now() then
      q.reset_at + (floor(extract(epoch from (now() - q.reset_at)) / 604800) + 1) * interval '168 hours'
      else q.reset_at end
  ) from public.ai_token_quota q where q.user_id = auth.uid()),
  jsonb_build_object('weeklyLimit', 30000, 'tokensLeft', 30000, 'resetAt', null))
  where auth.uid() is not null;
$$;
revoke all on function public.load_my_ai_quota() from public, anon;
grant execute on function public.load_my_ai_quota() to authenticated;
commit;
