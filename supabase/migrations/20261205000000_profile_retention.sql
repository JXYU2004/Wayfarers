-- #11: activity is independent of replaceable Forms and saved-answer timestamps.
begin;
create table wayfarers_private.profile_activity (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_active_at timestamptz not null
);
alter table wayfarers_private.profile_activity enable row level security;
revoke all on wayfarers_private.profile_activity from public, anon, authenticated, service_role;

create function wayfarers_private.record_form_activity()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wayfarers.form:' || new.user_id::text, 0));
  insert into wayfarers_private.profile_activity(user_id, last_active_at)
  values (new.user_id, clock_timestamp())
  on conflict (user_id) do update set last_active_at = excluded.last_active_at;
  return new;
end;
$$;
create trigger record_form_activity after insert or update of json on public.form
for each row execute function wayfarers_private.record_form_activity();

-- Reading and recording activity share the same transaction/owner lock as saves
-- and cleanup. A successful no-profile load also keeps the identity active.
create function public.load_my_form()
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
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
  select jsonb_build_object('user_id', f.user_id, 'json', f.json,
    'created_at', f.created_at, 'updated_at', f.updated_at)
  into saved_form from public.form f where f.user_id = owner_id;
  insert into wayfarers_private.profile_activity(user_id, last_active_at)
  values (owner_id, clock_timestamp())
  on conflict (user_id) do update set last_active_at = excluded.last_active_at;
  return saved_form;
end;
$$;

-- No activity history is invented during migration. Each profile falls back to
-- creation time; an account with no profile falls back to Auth creation time.
create function wayfarers_private.anonymous_profile_expired(p_owner uuid, p_cutoff timestamptz)
returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from auth.users u
    left join public.form f on f.user_id = u.id
    left join wayfarers_private.profile_activity a on a.user_id = u.id
    where u.id = p_owner and u.is_anonymous is true
      and coalesce(a.last_active_at, f.created_at, u.created_at) <= p_cutoff
      and (f.user_id is null or f.created_at <= p_cutoff)
      and not exists (select 1 from wayfarers_legacy.trip_profiles p
        where p.user_id = u.id and p.created_at > p_cutoff)
  );
$$;

-- Admin/cron only. No public API or service-role execution grant.
create function wayfarers_private.cleanup_anonymous_profiles(
  p_dry_run boolean default true, p_batch_size integer default 100
)
returns jsonb language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  cutoff timestamptz := statement_timestamp() - interval '90 days';
  candidate record;
  examined integer := 0;
  eligible_users integer := 0;
  expired_profiles integer := 0;
  unowned_profiles integer := 0;
  deleted_users integer := 0;
  outcome jsonb;
begin
  if p_dry_run is null or p_batch_size is null or p_batch_size < 1 or p_batch_size > 1000 then
    raise exception 'Provide a dry-run flag and a batch size between 1 and 1000';
  end if;
  for candidate in
    select u.id from auth.users u
    where wayfarers_private.anonymous_profile_expired(u.id, cutoff)
    order by u.created_at, u.id limit p_batch_size
  loop
    examined := examined + 1;
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('wayfarers.form:' || candidate.id::text, 0)) then
      continue;
    end if;
    -- Prevent account conversion/deletion while checking and deleting. Skip busy
    -- users; fresh statements below see activity committed since candidate scan.
    perform 1 from auth.users where id = candidate.id for update skip locked;
    if not found then continue; end if;
    if not wayfarers_private.anonymous_profile_expired(candidate.id, cutoff) then continue; end if;
    eligible_users := eligible_users + 1;
    expired_profiles := expired_profiles + (select count(*) from public.form where user_id = candidate.id);
    if not p_dry_run then
      -- Existing FKs cascade Form details, activity and owned legacy archives.
      -- Shared Location dictionary entries are deliberately retained.
      delete from auth.users where id = candidate.id and is_anonymous is true;
      deleted_users := deleted_users + 1;
    end if;
  end loop;
  for candidate in
    select p.id from wayfarers_legacy.trip_profiles p
    where p.user_id is null and p.created_at <= cutoff
    order by p.created_at, p.id limit (p_batch_size - examined)
    for update skip locked
  loop
    unowned_profiles := unowned_profiles + 1;
    if not p_dry_run then
      delete from wayfarers_legacy.trip_profiles
      where id = candidate.id and user_id is null and created_at <= cutoff;
    end if;
  end loop;
  outcome := jsonb_build_object('dry_run', p_dry_run, 'examined_users', examined,
    'eligible_users', eligible_users, 'expired_profiles', expired_profiles,
    'deleted_users', deleted_users, 'unowned_profiles', unowned_profiles);
  raise log 'Wayfarers retention: %', outcome;
  return outcome;
end;
$$;

revoke all on function wayfarers_private.record_form_activity() from public, anon, authenticated, service_role;
revoke all on function wayfarers_private.anonymous_profile_expired(uuid,timestamptz) from public, anon, authenticated, service_role;
revoke all on function wayfarers_private.cleanup_anonymous_profiles(boolean,integer) from public, anon, authenticated, service_role;
revoke all on function public.load_my_form() from public, anon, authenticated, service_role;
grant execute on function public.load_my_form() to authenticated;
commit;
