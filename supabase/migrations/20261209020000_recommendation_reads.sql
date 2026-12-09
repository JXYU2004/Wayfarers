-- Stage 2.5.2 (#44): probe the newest completed set, or load it for display.
begin;

create function public.read_my_latest_recommendation(p_load_content boolean default false)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  saved_result jsonb;
  recommendation jsonb;
begin
  if owner_id is null then
    raise exception using errcode = '42501', message = 'Authenticated recommendation owner required';
  end if;
  if p_load_content is null then
    raise exception using errcode = '22023', message = 'Content mode must be specified';
  end if;
  if p_load_content then
    if current_setting('transaction_isolation') <> 'read committed' then
      raise exception using errcode = '25001', message = 'Recommendation storage requires READ COMMITTED isolation';
    end if;
    -- Select after taking the same lock used by saves/eviction and owner loads.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'wayfarers.recommendation:' || owner_id::text, 0
    ));
  end if;

  select to_jsonb(r) into saved_result from public.recommendation r
  where r.user_id = owner_id
  order by r.created_at desc, r.id asc limit 1;
  if saved_result is null then return null; end if;

  if p_load_content then
    saved_result := public.load_my_recommendation((saved_result ->> 'id')::uuid);
    if saved_result is null then return null; end if;
  end if;
  recommendation := jsonb_build_object(
    'id', saved_result -> 'id',
    'createdAt', saved_result -> 'created_at',
    'tripName', saved_result -> 'trip_name'
  );
  if p_load_content then
    recommendation := recommendation || jsonb_build_object('response', jsonb_build_object(
      'categories', jsonb_build_object(
        'nature_and_scenery', saved_result -> 'nature_and_scenery',
        'food_and_drinks', saved_result -> 'food_and_drinks',
        'culture_and_heritage', saved_result -> 'culture_and_heritage',
        'attractions_and_sightseeing', saved_result -> 'attractions_and_sightseeing',
        'adventure_and_activities', saved_result -> 'adventure_and_activities',
        'shopping_and_entertainment', saved_result -> 'shopping_and_entertainment',
        'relaxation_and_leisure', saved_result -> 'relaxation_and_leisure',
        'hidden_gems_and_local_experiences', saved_result -> 'hidden_gems_and_local_experiences'
      )
    ));
  end if;
  return jsonb_build_object('ownerId', owner_id, 'recommendation', recommendation);
end;
$$;

revoke all on function public.read_my_latest_recommendation(boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.read_my_latest_recommendation(boolean) to authenticated;

commit;
