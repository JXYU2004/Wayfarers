-- Apply during a coordinated rollout: old writers cannot insert ownerless rows afterwards.
alter table public.trip_profiles
  add column user_id uuid references auth.users(id),
  add column updated_at timestamptz not null default now(),
  alter column session_id drop not null;

update public.trip_profiles set updated_at = created_at;
create index trip_profiles_user_id_idx on public.trip_profiles(user_id);

-- Existing legacy rows remain unowned and invisible to owner policies. NOT VALID
-- skips their initial scan but still requires ownership on every new/changed row.
alter table public.trip_profiles
  add constraint trip_profiles_require_owner check (user_id is not null) not valid;

create function public.set_trip_profile_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger trip_profiles_updated_at
before update on public.trip_profiles
for each row execute function public.set_trip_profile_updated_at();

alter table public.trip_profiles enable row level security;
revoke all on table public.trip_profiles from anon, authenticated;
grant select, insert on table public.trip_profiles to authenticated;

create policy "Read own trip profiles" on public.trip_profiles
for select to authenticated using ((select auth.uid()) = user_id);

create policy "Create own trip profiles" on public.trip_profiles
for insert to authenticated with check ((select auth.uid()) = user_id);

comment on column public.trip_profiles.session_id is 'Legacy draft grouping only; never proof of ownership. New writes omit this field.';
comment on column public.trip_profiles.user_id is 'Verified Supabase Auth owner. Legacy null owners are not claimable from browser IDs.';
comment on table public.trip_profiles is 'Travel profiles owned by authenticated users, including anonymous Supabase Auth users. Ordinary access uses owner-scoped RLS.';
