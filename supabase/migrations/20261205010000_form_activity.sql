-- #11 simplification: activity belongs to the current Form. Accounts without a
-- Form expire by Auth creation time, even after a successful empty-profile load.
begin;
alter table public.form add column last_active_at timestamptz;

-- Replace the broad UPDATE trigger before backfilling so neither the migration
-- nor activity-only loads change saved-answer timestamps.
drop trigger set_form_updated_at on public.form;
drop trigger record_form_activity on public.form;
drop function wayfarers_private.record_form_activity();

create or replace function wayfarers_private.set_form_updated_at()
returns trigger
language plpgsql security invoker set search_path = pg_catalog, pg_temp as $$
begin
  new.updated_at := clock_timestamp();
  new.last_active_at := new.updated_at;
  return new;
end;
$$;
create trigger set_form_updated_at before update of json on public.form
for each row execute function wayfarers_private.set_form_updated_at();

update public.form f
set last_active_at = coalesce(
  (select a.last_active_at from wayfarers_private.profile_activity a where a.user_id = f.user_id),
  f.created_at
);
alter table public.form
  alter column last_active_at set default clock_timestamp(),
  alter column last_active_at set not null;
comment on column public.form.last_active_at is
  'Server-recorded successful profile load/save time. Independent of saved-answer updated_at; existing rows fall back to creation time.';

-- Keep the existing owner-scoped interface and its grants. Reads, writes and
-- cleanup continue to serialize on the same stable owner, including replacements.
create or replace function public.load_my_form()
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
  update public.form f set last_active_at = clock_timestamp()
  where f.user_id = owner_id
  returning jsonb_build_object('user_id', f.user_id, 'json', f.json,
    'created_at', f.created_at, 'updated_at', f.updated_at) into saved_form;
  return saved_form;
end;
$$;

create or replace function wayfarers_private.anonymous_profile_expired(p_owner uuid, p_cutoff timestamptz)
returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from auth.users u
    left join public.form f on f.user_id = u.id
    where u.id = p_owner and u.is_anonymous is true
      and coalesce(f.last_active_at, f.created_at, u.created_at) <= p_cutoff
      and (f.user_id is null or f.created_at <= p_cutoff)
      and not exists (select 1 from wayfarers_legacy.trip_profiles p
        where p.user_id = u.id and p.created_at > p_cutoff)
  );
$$;

-- No CASCADE: unexpected dependencies must fail and roll the migration back.
drop table wayfarers_private.profile_activity;
commit;
