-- #46: verify current Form inputs and read historical context without touching LRU.
begin;

-- Shared helper: authenticate, lock and read the Form with its current request ID.
create function wayfarers_private.load_form_helper()
returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  saved_form jsonb;
begin
  if owner_id is null then
    raise exception using errcode = '42501', message = 'Authenticated form owner required';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wayfarers.form:' || owner_id::text, 0));
  perform 1 from auth.users where id = owner_id for key share;
  if not found then
    raise exception using errcode = '42501', message = 'Authenticated form owner required';
  end if;
  update public.form f set last_active_at = clock_timestamp()
  where f.user_id = owner_id
  returning jsonb_build_object(
    'user_id', f.user_id, 'json', f.json,
    'created_at', f.created_at, 'updated_at', f.updated_at,
    'recommendation_request_id', f.recommendation_request_id
  ) into saved_form;
  return saved_form;
end;
$$;

-- Form UI wrapper: preserve the existing RPC signature, response and grants.
create or replace function public.load_my_form()
returns jsonb
language sql security definer set search_path = pg_catalog, pg_temp as $$
  select wayfarers_private.load_form_helper() - 'recommendation_request_id';
$$;

-- AI preparation wrapper: require the expected request before returning the Form.
create function public.load_my_form_for_preparation(p_expected_request_id uuid)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  saved_form jsonb;
begin
  if p_expected_request_id is null then
    raise exception using errcode = '22023', message = 'Expected recommendation request ID required';
  end if;
  saved_form := wayfarers_private.load_form_helper();
  if saved_form is null then
    return null;
  end if;
  -- The helper's transaction-level lock remains held through this check.
  if (saved_form ->> 'recommendation_request_id')::uuid is distinct from p_expected_request_id then
    raise exception using errcode = '40001', message = 'Saved Form changed; retry recommendation preparation';
  end if;
  return saved_form - 'recommendation_request_id';
end;
$$;

revoke all on function wayfarers_private.load_form_helper() from public, anon, authenticated, service_role;
revoke all on function public.load_my_form_for_preparation(uuid) from public, anon, authenticated, service_role;
grant execute on function public.load_my_form_for_preparation(uuid) to authenticated;

-- Context RPC: reconstruct one owned result; a missing/evicted result returns NULL.
create function public.read_my_recommendation_context(p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  saved_context jsonb;
begin
  if owner_id is null then
    raise exception using errcode = '42501', message = 'Authenticated recommendation owner required';
  end if;
  select jsonb_build_object(
    'ownerId', owner_id,
    'context', jsonb_build_object(
      'generationId', r.id,
      'snapshot', jsonb_build_object(
        'snapshot_version', r.snapshot_version,
        'destinations', r.destinations,
        'departure_date', r.departure_date, 'return_date', r.return_date,
        'nature_score', r.nature_score, 'adventure_score', r.adventure_score,
        'culture_score', r.culture_score, 'food_score', r.food_score,
        'shopping_score', r.shopping_score, 'photography_score', r.photography_score,
        'relaxation_score', r.relaxation_score, 'hidden_gems_score', r.hidden_gems_score
      ),
      'response', jsonb_build_object('categories', jsonb_build_object(
        'nature_and_scenery', r.nature_and_scenery,
        'food_and_drinks', r.food_and_drinks,
        'culture_and_heritage', r.culture_and_heritage,
        'attractions_and_sightseeing', r.attractions_and_sightseeing,
        'adventure_and_activities', r.adventure_and_activities,
        'shopping_and_entertainment', r.shopping_and_entertainment,
        'relaxation_and_leisure', r.relaxation_and_leisure,
        'hidden_gems_and_local_experiences', r.hidden_gems_and_local_experiences
      ))
    )
  ) into saved_context
  from public.recommendation r where r.user_id = owner_id and r.id = p_id;
  return saved_context;
end;
$$;

revoke all on function public.read_my_recommendation_context(uuid) from public, anon, authenticated, service_role;
grant execute on function public.read_my_recommendation_context(uuid) to authenticated;

commit;
