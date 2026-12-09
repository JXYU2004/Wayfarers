-- Stage 2.4: completed-result and bookmark storage; generation/quota and UI are separate work.
begin;

create table public.recommendation (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default clock_timestamp(),
  last_accessed_at timestamptz not null default clock_timestamp(),
  snapshot_version smallint not null default 1 check (snapshot_version = 1),
  trip_name text not null check (trip_name ~ '[^[:space:]]'),

  -- Comparison snapshot, independent of the replaceable Stage 1 Form.
  departure_date date not null,
  return_date date not null check (return_date > departure_date),
  destinations text[] not null check (
    array_ndims(destinations) = 1
    and cardinality(destinations) between 1 and 10
    and array_position(destinations, null) is null
    and not ('' = any(destinations))
  ),
  nature_score smallint not null check (nature_score between 0 and 10),
  adventure_score smallint not null check (adventure_score between 0 and 10),
  culture_score smallint not null check (culture_score between 0 and 10),
  food_score smallint not null check (food_score between 0 and 10),
  shopping_score smallint not null check (shopping_score between 0 and 10),
  photography_score smallint not null check (photography_score between 0 and 10),
  relaxation_score smallint not null check (relaxation_score between 0 and 10),
  hidden_gems_score smallint not null check (hidden_gems_score between 0 and 10),

  nature_and_scenery jsonb not null check (jsonb_typeof(nature_and_scenery) = 'array'),
  food_and_drinks jsonb not null check (jsonb_typeof(food_and_drinks) = 'array'),
  culture_and_heritage jsonb not null check (jsonb_typeof(culture_and_heritage) = 'array'),
  attractions_and_sightseeing jsonb not null check (jsonb_typeof(attractions_and_sightseeing) = 'array'),
  adventure_and_activities jsonb not null check (jsonb_typeof(adventure_and_activities) = 'array'),
  shopping_and_entertainment jsonb not null check (jsonb_typeof(shopping_and_entertainment) = 'array'),
  relaxation_and_leisure jsonb not null check (jsonb_typeof(relaxation_and_leisure) = 'array'),
  hidden_gems_and_local_experiences jsonb not null check (jsonb_typeof(hidden_gems_and_local_experiences) = 'array')
);

create table public.saved_places (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  country varchar(120) not null references public.country(country),
  -- Independent copy: recommendation replacement must not remove bookmarks.
  place jsonb not null check (jsonb_typeof(place) = 'object')
);

create index recommendation_user_idx on public.recommendation(user_id);
create index saved_places_user_country_idx on public.saved_places(user_id, country);

-- This table contains completed payloads only, never pending work or quota claims.
-- Lock before inserting; evict only after a valid row has been inserted. Both
-- steps run in the caller's transaction, so any failure restores the prior cache.
create function wayfarers_private.prepare_recommendation_insert()
returns trigger
language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = '25001', message = 'Recommendation storage requires READ COMMITTED isolation';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'wayfarers.recommendation:' || new.user_id::text, 0
  ));
  new.created_at := clock_timestamp();
  new.last_accessed_at := new.created_at;
  return new;
end;
$$;

-- Shared by completed responses and owner-saved place copies.
create function wayfarers_private.validate_recommendation_place(p_place jsonb)
returns void
language plpgsql immutable security invoker set search_path = pg_catalog, pg_temp as $$
declare
  field_name text;
begin
  if jsonb_typeof(p_place) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'Recommendation places must be objects';
  end if;
  if not (p_place ?& array['place_name', 'description', 'personalised_reason', 'tags'])
    or p_place - array['place_name', 'description', 'personalised_reason', 'tags'] <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'Recommendation place fields must match the output contract';
  end if;
  foreach field_name in array array['place_name', 'description', 'personalised_reason'] loop
    if jsonb_typeof(p_place -> field_name) is distinct from 'string'
      or not ((p_place ->> field_name) ~ '[^[:space:]]') then
      raise exception using errcode = '22023', message = 'Recommendation text must be nonblank strings';
    end if;
  end loop;
  if jsonb_typeof(p_place -> 'tags') is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Recommendation tags must be arrays';
  end if;
  if exists (select 1 from jsonb_array_elements(p_place -> 'tags') t(value)
    where jsonb_typeof(t.value) <> 'string' or not ((t.value #>> '{}') ~ '[^[:space:]]')) then
    raise exception using errcode = '22023', message = 'Recommendation tags must be nonblank strings';
  end if;
end;
$$;

create function wayfarers_private.evict_recommendations()
returns trigger
language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
declare
  category text;
  place jsonb;
begin
  -- Validate the completed payload before evicting anything, including for
  -- administrator INSERTs. Keep this structural contract aligned with Zod.
  if exists (select 1 from unnest(new.destinations) d(country)
    where not exists (select 1 from public.country c where c.country = d.country)) then
    raise exception using errcode = '23503', message = 'Snapshot destinations must use catalogue countries';
  end if;
  if cardinality(new.destinations) <> (select count(distinct d) from unnest(new.destinations) d) then
    raise exception using errcode = '23514', message = 'Snapshot destinations must be distinct';
  end if;
  foreach category in array array[
    'nature_and_scenery', 'food_and_drinks', 'culture_and_heritage', 'attractions_and_sightseeing',
    'adventure_and_activities', 'shopping_and_entertainment', 'relaxation_and_leisure',
    'hidden_gems_and_local_experiences'
  ] loop
    for place in select value from jsonb_array_elements(to_jsonb(new) -> category) loop
      perform wayfarers_private.validate_recommendation_place(place);
    end loop;
  end loop;
  delete from public.recommendation r
  where r.user_id = new.user_id and r.id in (
    select cached.id from public.recommendation cached where cached.user_id = new.user_id
    order by cached.last_accessed_at desc, cached.created_at desc, cached.id desc
    offset 3
  );
  return new;
end;
$$;

create function wayfarers_private.preserve_recommendation_snapshot()
returns trigger
language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
begin
  if (to_jsonb(new) - 'last_accessed_at') is distinct from
     (to_jsonb(old) - 'last_accessed_at') then
    raise exception using errcode = '22023', message = 'Completed recommendation snapshots are immutable';
  end if;
  return new;
end;
$$;

revoke all on function wayfarers_private.prepare_recommendation_insert(),
  wayfarers_private.evict_recommendations(), wayfarers_private.preserve_recommendation_snapshot(),
  wayfarers_private.validate_recommendation_place(jsonb)
  from public, anon, authenticated, service_role;

create trigger prepare_recommendation_insert before insert on public.recommendation
  for each row execute function wayfarers_private.prepare_recommendation_insert();
create trigger evict_recommendations after insert on public.recommendation
  for each row execute function wayfarers_private.evict_recommendations();
create trigger preserve_recommendation_snapshot before update on public.recommendation
  for each row execute function wayfarers_private.preserve_recommendation_snapshot();

alter table public.recommendation enable row level security;
alter table public.saved_places enable row level security;
revoke all on public.recommendation, public.saved_places from public, anon, authenticated, service_role;

-- Match existing schema preparation: expose owner reads, no interim write path.
grant select on public.recommendation, public.saved_places to authenticated;
create policy read_own_recommendations on public.recommendation
  for select to authenticated using (user_id = (select auth.uid()));
create policy read_own_saved_places on public.saved_places
  for select to authenticated using (user_id = (select auth.uid()));

-- Table SELECTs inspect candidates without touching recency. Only explicitly
-- loading a chosen result touches it; a missing/evicted/other-owner ID returns NULL.
create function public.load_my_recommendation(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  saved_result jsonb;
begin
  if owner_id is null then
    raise exception using errcode = '42501', message = 'Authenticated recommendation owner required';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = '25001', message = 'Recommendation storage requires READ COMMITTED isolation';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'wayfarers.recommendation:' || owner_id::text, 0
  ));
  update public.recommendation r set last_accessed_at = clock_timestamp()
  where r.user_id = owner_id and r.id = p_id
  returning to_jsonb(r) into saved_result;
  return saved_result;
end;
$$;
revoke all on function public.load_my_recommendation(uuid) from public, anon, authenticated, service_role;
grant execute on function public.load_my_recommendation(uuid) to authenticated;

-- Trusted server only: Stage 2.5 must verify the owner and settle quota outside
-- this storage operation. Never grant this writer to browser roles.
create function public.save_recommendation(p_user_id uuid, p_snapshot jsonb, p_response jsonb)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  field_name text;
  interest_keys text[] := array['nature', 'adventure', 'culture', 'food', 'shopping', 'photography', 'relaxation', 'hiddenGems'];
  category_keys text[] := array[
    'nature_and_scenery', 'food_and_drinks', 'culture_and_heritage', 'attractions_and_sightseeing',
    'adventure_and_activities', 'shopping_and_entertainment', 'relaxation_and_leisure',
    'hidden_gems_and_local_experiences'
  ];
  saved_result jsonb;
begin
  if p_user_id is null then
    raise exception using errcode = '22023', message = 'A verified owner is required';
  end if;
  if jsonb_typeof(p_snapshot) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'A comparison snapshot object is required';
  end if;
  if not (p_snapshot ?& array['tripName', 'departureDate', 'returnDate', 'destinations', 'interests'])
    or p_snapshot - array['tripName', 'departureDate', 'returnDate', 'destinations', 'interests'] <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'Snapshot fields must match snapshot version 1';
  end if;
  foreach field_name in array array['tripName', 'departureDate', 'returnDate'] loop
    if jsonb_typeof(p_snapshot -> field_name) is distinct from 'string' then
      raise exception using errcode = '22023', message = 'Snapshot name and dates must be strings';
    end if;
  end loop;
  if (p_snapshot ->> 'departureDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (p_snapshot ->> 'returnDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception using errcode = '22023', message = 'Snapshot dates must use YYYY-MM-DD';
  end if;
  if jsonb_typeof(p_snapshot -> 'destinations') is distinct from 'array'
    or jsonb_typeof(p_snapshot -> 'interests') is distinct from 'object' then
    raise exception using errcode = '22023', message = 'Snapshot destinations/interests have invalid types';
  end if;
  if exists (select 1 from jsonb_array_elements(p_snapshot -> 'destinations') d(value)
    where jsonb_typeof(d.value) <> 'string') then
    raise exception using errcode = '22023', message = 'Snapshot destinations must be strings';
  end if;
  if not ((p_snapshot -> 'interests') ?& interest_keys)
    or (p_snapshot -> 'interests') - interest_keys <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'Snapshot must contain exactly eight interest scores';
  end if;
  foreach field_name in array interest_keys loop
    if jsonb_typeof(p_snapshot -> 'interests' -> field_name) is distinct from 'number' then
      raise exception using errcode = '22023', message = 'Interest scores must be numbers';
    end if;
    if (p_snapshot -> 'interests' ->> field_name)::numeric not between 0 and 10
      or mod((p_snapshot -> 'interests' ->> field_name)::numeric, 1) <> 0 then
      raise exception using errcode = '22023', message = 'Interest scores must be integers from 0 to 10';
    end if;
  end loop;
  if jsonb_typeof(p_response) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'A completed response object is required';
  end if;
  if jsonb_typeof(p_response -> 'categories') is distinct from 'object'
    or p_response - 'categories' <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'Response fields must match the output contract';
  end if;
  if not ((p_response -> 'categories') ?& category_keys)
    or (p_response -> 'categories') - category_keys <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'Exactly eight output categories are required';
  end if;
  insert into public.recommendation as r (
    user_id, trip_name, departure_date, return_date, destinations,
    nature_score, adventure_score, culture_score, food_score, shopping_score,
    photography_score, relaxation_score, hidden_gems_score,
    nature_and_scenery, food_and_drinks, culture_and_heritage, attractions_and_sightseeing,
    adventure_and_activities, shopping_and_entertainment, relaxation_and_leisure,
    hidden_gems_and_local_experiences
  ) values (
    p_user_id, p_snapshot ->> 'tripName', (p_snapshot ->> 'departureDate')::date,
    (p_snapshot ->> 'returnDate')::date,
    array(select jsonb_array_elements_text(p_snapshot -> 'destinations')),
    (p_snapshot #>> '{interests,nature}')::numeric::smallint,
    (p_snapshot #>> '{interests,adventure}')::numeric::smallint,
    (p_snapshot #>> '{interests,culture}')::numeric::smallint,
    (p_snapshot #>> '{interests,food}')::numeric::smallint,
    (p_snapshot #>> '{interests,shopping}')::numeric::smallint,
    (p_snapshot #>> '{interests,photography}')::numeric::smallint,
    (p_snapshot #>> '{interests,relaxation}')::numeric::smallint,
    (p_snapshot #>> '{interests,hiddenGems}')::numeric::smallint,
    p_response #> '{categories,nature_and_scenery}', p_response #> '{categories,food_and_drinks}',
    p_response #> '{categories,culture_and_heritage}', p_response #> '{categories,attractions_and_sightseeing}',
    p_response #> '{categories,adventure_and_activities}', p_response #> '{categories,shopping_and_entertainment}',
    p_response #> '{categories,relaxation_and_leisure}', p_response #> '{categories,hidden_gems_and_local_experiences}'
  ) returning to_jsonb(r) into saved_result;
  return saved_result;
end;
$$;
revoke all on function public.save_recommendation(uuid, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_recommendation(uuid, jsonb, jsonb) to service_role;

-- Bookmark identity and ownership come from the database/session, never JSON.
-- Copying the JSON makes this operation independent of later cache eviction.
create function public.save_my_place(p_country text, p_place jsonb)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  saved_result jsonb;
begin
  if owner_id is null then
    raise exception using errcode = '42501', message = 'Authenticated saved-place owner required';
  end if;
  perform wayfarers_private.validate_recommendation_place(p_place);
  insert into public.saved_places as s (user_id, country, place)
  values (owner_id, p_country, p_place)
  returning to_jsonb(s) into saved_result;
  return saved_result;
end;
$$;

create function public.delete_my_saved_place(p_id uuid)
returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null then
    raise exception using errcode = '42501', message = 'Authenticated saved-place owner required';
  end if;
  delete from public.saved_places where id = p_id and user_id = owner_id;
  return found;
end;
$$;
revoke all on function public.save_my_place(text, jsonb), public.delete_my_saved_place(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.save_my_place(text, jsonb), public.delete_my_saved_place(uuid)
  to authenticated;

commit;
