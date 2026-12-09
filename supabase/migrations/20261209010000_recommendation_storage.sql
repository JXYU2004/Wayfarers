-- Stage 2.4: storage only; generation and bookmark writers are separate work.
begin;

create table public.recommendation (
  user_id uuid not null references auth.users(id) on delete cascade,
  id bigint not null check (id between 1 and 3),
  primary key (user_id, id),
  created_at timestamptz not null default now(),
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

create index saved_places_user_country_idx on public.saved_places(user_id, country);

-- Recommendation IDs are reusable per-user slots; bookmarks use UUIDs.
create function wayfarers_private.assign_recommendation_id()
returns trigger
language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
begin
  if new.id is null then
    -- Serialize automatic allocation for the same owner/table. Each SELECT
    -- after the lock sees committed competitors at READ COMMITTED isolation.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'wayfarers.recommendation:' || new.user_id::text, 0
    ));
    select slot into new.id from generate_series(1, 3) as slots(slot)
    where not exists (
      select 1 from public.recommendation r
      where r.user_id = new.user_id and r.id = slot
    ) order by slot limit 1;
    if new.id is null then
      raise exception using errcode = '23514',
        message = 'A user may have at most three recommendation sets';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function wayfarers_private.assign_recommendation_id()
  from public, anon, authenticated, service_role;

create trigger assign_recommendation_id before insert on public.recommendation
  for each row execute function wayfarers_private.assign_recommendation_id();

alter table public.recommendation enable row level security;
alter table public.saved_places enable row level security;
revoke all on public.recommendation, public.saved_places from public, anon, authenticated, service_role;

-- Match existing schema preparation: expose owner reads, no interim write path.
grant select on public.recommendation, public.saved_places to authenticated;
create policy read_own_recommendations on public.recommendation
  for select to authenticated using (user_id = (select auth.uid()));
create policy read_own_saved_places on public.saved_places
  for select to authenticated using (user_id = (select auth.uid()));

commit;
