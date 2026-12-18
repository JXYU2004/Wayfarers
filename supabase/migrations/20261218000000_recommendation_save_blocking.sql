-- Block Form saves during generation; prepare cancellation for the later UI.
begin;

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
  update public.recommendation_request set status = 'failed'
    where user_id = p_user_id and id = p_request_id and work_id = p_work_id
      and status = 'in-progress';
  -- False means no matching attempt was cancelled. Late finalization uses its existing guard.
  return found;
end;
$$;

revoke all on function public.cancel_recommendation_generation(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.cancel_recommendation_generation(uuid, uuid, uuid) to service_role;

commit;
