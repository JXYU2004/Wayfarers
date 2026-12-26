-- Issue #61: approved occurrence identity. Legacy saved copies remain unclassified.
begin;

alter table public.saved_places
  add column source_generation_id uuid,
  add column source_category text,
  add column source_index integer,
  add constraint saved_place_source_complete check (
    (source_generation_id is null and source_category is null and source_index is null)
    or (source_generation_id is not null and source_category is not null and source_index is not null
      and source_index >= 0 and source_category in (
        'nature_and_scenery', 'food_and_drinks', 'culture_and_heritage', 'attractions_and_sightseeing',
        'adventure_and_activities', 'shopping_and_entertainment', 'relaxation_and_leisure',
        'hidden_gems_and_local_experiences'
      ))
  );

-- Deliberately no FK to recommendation: eviction must not delete saved copies or their identity.
create unique index saved_place_occurrence_unique
  on public.saved_places(user_id, source_generation_id, source_category, source_index)
  where source_generation_id is not null;

-- Keep the existing two-argument writer compatible. This overload adds atomic,
-- authenticated provenance verification and idempotent occurrence saves.
create function public.save_my_place(
  p_country text, p_place jsonb, p_generation_id uuid, p_category text, p_index integer
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  existing_copy jsonb;
  source_row jsonb;
  saved_copy jsonb;
begin
  if owner_id is null then
    raise exception using errcode = '42501', message = 'Authenticated saved-place owner required';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = '25001', message = 'Recommendation storage requires READ COMMITTED isolation';
  end if;
  perform wayfarers_private.validate_recommendation_place(p_place);
  if p_generation_id is null or p_index is null or p_index < 0 or p_category is null
    or p_category not in (
      'nature_and_scenery', 'food_and_drinks', 'culture_and_heritage', 'attractions_and_sightseeing',
      'adventure_and_activities', 'shopping_and_entertainment', 'relaxation_and_leisure',
      'hidden_gems_and_local_experiences'
    ) then
    raise exception using errcode = '22023', message = 'A valid recommendation occurrence is required';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'wayfarers.recommendation:' || owner_id::text, 0
  ));

  -- Retry may arrive after a successful response was lost and its source evicted.
  -- Return the original saved copy; never mutate it using the retry's claims.
  select to_jsonb(s) into existing_copy from public.saved_places s
  where s.user_id = owner_id and s.source_generation_id = p_generation_id
    and s.source_category = p_category and s.source_index = p_index;
  if existing_copy is not null then return existing_copy; end if;

  select to_jsonb(r) into source_row from public.recommendation r
  where r.user_id = owner_id and r.id = p_generation_id;
  if source_row is null then
    raise exception using errcode = 'WF002', message = 'The recommendation is no longer retained';
  end if;
  if ((source_row -> p_category) -> p_index) is distinct from p_place then
    raise exception using errcode = '22023', message = 'The saved copy must match its recommendation occurrence';
  end if;

  -- The established writer validates/copies the four place fields and validates
  -- the explicitly chosen canonical country through the existing FK.
  saved_copy := public.save_my_place(p_country, p_place);
  update public.saved_places s
  set source_generation_id = p_generation_id, source_category = p_category, source_index = p_index
  where s.id = (saved_copy ->> 'id')::uuid and s.user_id = owner_id
  returning to_jsonb(s) into saved_copy;
  return saved_copy;
end;
$$;
revoke all on function public.save_my_place(text, jsonb, uuid, text, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.save_my_place(text, jsonb, uuid, text, integer) to authenticated;

commit;
