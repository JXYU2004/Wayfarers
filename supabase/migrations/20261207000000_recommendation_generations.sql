-- Generations belong to the Auth owner, independent of replaceable Form IDs.
begin;
create table public.recommendation_generations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  input_hash text not null,
  profile_input jsonb not null check (jsonb_typeof(profile_input) = 'object'),
  status text not null check (status in ('pending','ready','failed')),
  response jsonb check (response is null or (jsonb_typeof(response) = 'object' and octet_length(response::text) <= 262144)),
  lease_token uuid not null,
  lease_expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz,
  error_code text,
  unique (user_id, input_hash),
  check ((status = 'ready') = (response is not null))
);
alter table public.recommendation_generations enable row level security;
revoke all on public.recommendation_generations from public, anon, authenticated, service_role;
grant select on public.recommendation_generations to authenticated;
create policy "Read own recommendation generations" on public.recommendation_generations
for select to authenticated using (user_id = (select auth.uid()));

create table wayfarers_private.recommendation_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  attempted_at timestamptz not null default clock_timestamp()
);
create index recommendation_attempts_owner_time on wayfarers_private.recommendation_attempts(user_id, attempted_at);
revoke all on wayfarers_private.recommendation_attempts from public, anon, authenticated, service_role;

create function public.load_my_recommendations()
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  saved_input jsonb;
  generation public.recommendation_generations;
begin
  if owner_id is null then raise exception using errcode='42501', message='Authenticated owner required'; end if;
  perform pg_advisory_xact_lock(hashtextextended('wayfarers.form:' || owner_id::text, 0));
  select f.json into saved_input from public.form f where f.user_id=owner_id;
  if not found then return jsonb_build_object('status','missing-profile'); end if;
  select * into generation from public.recommendation_generations
  where user_id=owner_id and input_hash=md5('recommendations-v1:' || saved_input::text);
  if not found then return jsonb_build_object('status','missing'); end if;
  return jsonb_strip_nulls(jsonb_build_object(
    'status',case when generation.status='pending' and generation.lease_expires_at <= clock_timestamp() then 'failed' else generation.status end,
    'generationId',generation.id,'input',generation.profile_input,'response',generation.response));
end;
$$;

create function public.claim_my_recommendations(p_retry boolean default false)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  saved_input jsonb;
  fingerprint text;
  generation public.recommendation_generations;
  earliest timestamptz;
  attempts integer;
begin
  if owner_id is null then raise exception using errcode='42501', message='Authenticated owner required'; end if;
  -- Same lock as save/load/retention: claims, input snapshots and limits are atomic.
  perform pg_advisory_xact_lock(hashtextextended('wayfarers.form:' || owner_id::text, 0));
  perform 1 from auth.users where id=owner_id for key share;
  if not found then raise exception using errcode='42501', message='Authenticated owner required'; end if;
  select f.json into saved_input from public.form f where f.user_id=owner_id;
  if not found then return jsonb_build_object('status','missing-profile'); end if;
  fingerprint := md5('recommendations-v1:' || saved_input::text);
  select * into generation from public.recommendation_generations where user_id=owner_id and input_hash=fingerprint;
  if found then
    if generation.status='ready' then return public.load_my_recommendations(); end if;
    if generation.status='pending' and generation.lease_expires_at > clock_timestamp() then
      return jsonb_build_object('status','pending');
    end if;
    -- Refreshing a failed/abandoned request must not silently spend another call.
    if p_retry is not true then return jsonb_build_object('status','failed'); end if;
  end if;
  delete from wayfarers_private.recommendation_attempts where user_id=owner_id and attempted_at < clock_timestamp()-interval '1 day';
  select count(*),min(attempted_at) into attempts,earliest
  from wayfarers_private.recommendation_attempts
  where user_id=owner_id and attempted_at > clock_timestamp()-interval '10 minutes';
  if attempts >= 3 then
    return jsonb_build_object('status','rate-limited','retryAfter',greatest(1,ceil(extract(epoch from earliest+interval '10 minutes'-clock_timestamp()))::integer));
  end if;
  insert into wayfarers_private.recommendation_attempts(user_id) values(owner_id);
  insert into public.recommendation_generations(user_id,input_hash,profile_input,status,lease_token,lease_expires_at)
  values(owner_id,fingerprint,saved_input,'pending',gen_random_uuid(),clock_timestamp()+interval '2 minutes')
  on conflict(user_id,input_hash) do update set status='pending',response=null,error_code=null,
    lease_token=excluded.lease_token,lease_expires_at=excluded.lease_expires_at,completed_at=null
  returning * into generation;
  return jsonb_build_object('status','claimed','generationId',generation.id,'input',generation.profile_input,'leaseToken',generation.lease_token);
end;
$$;

create function public.finish_my_recommendations(p_generation_id uuid,p_lease_token uuid,p_response jsonb default null,p_error_code text default null)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  changed integer;
begin
  if owner_id is null then raise exception using errcode='42501', message='Authenticated owner required'; end if;
  if p_response is null and (p_error_code is null or p_error_code !~ '^[a-z-]{1,40}$') then
    raise exception 'A response or a safe error code is required';
  end if;
  update public.recommendation_generations set
    status=case when p_response is null then 'failed' else 'ready' end,
    response=p_response,error_code=case when p_response is null then p_error_code else null end,
    completed_at=clock_timestamp()
  where id=p_generation_id and user_id=owner_id and lease_token=p_lease_token
    and status='pending' and lease_expires_at > clock_timestamp();
  get diagnostics changed = row_count;
  return changed=1;
end;
$$;

revoke all on function public.load_my_recommendations() from public, anon, authenticated, service_role;
revoke all on function public.claim_my_recommendations(boolean) from public, anon, authenticated, service_role;
revoke all on function public.finish_my_recommendations(uuid,uuid,jsonb,text) from public, anon, authenticated, service_role;
grant execute on function public.load_my_recommendations() to authenticated;
grant execute on function public.claim_my_recommendations(boolean) to authenticated;
grant execute on function public.finish_my_recommendations(uuid,uuid,jsonb,text) to authenticated;
commit;
