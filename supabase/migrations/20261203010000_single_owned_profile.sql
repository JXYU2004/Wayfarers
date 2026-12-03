-- Apply after the ownership migration, in a coordinated deployment.
-- This migration never chooses or deletes an owner's existing profiles.
begin;
lock table public.trip_profiles in share row exclusive mode;
do $$
declare duplicate_owners text;
begin
  select string_agg(user_id::text || ' (' || profiles || ' profiles)', ', ' order by user_id)
  into duplicate_owners
  from (select user_id, count(*) as profiles from public.trip_profiles
        where user_id is not null group by user_id having count(*) > 1) duplicates;
  if duplicate_owners is not null then
    raise exception using message = 'Multiple profiles exist for these owners: ' || duplicate_owners,
      hint = 'Resolve the duplicates explicitly before retrying this migration. No profiles were modified.';
  end if;
end;
$$;

alter table public.trip_profiles add constraint trip_profiles_one_per_owner unique(user_id);

create function public.guard_trip_profile_identity()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.id is distinct from old.id or new.user_id is distinct from old.user_id
     or new.created_at is distinct from old.created_at then
    raise exception using errcode = '42501', message = 'Profile identity and ownership cannot be changed';
  end if;
  return new;
end;
$$;
create trigger trip_profiles_identity before update on public.trip_profiles
for each row execute function public.guard_trip_profile_identity();

grant update (destinations, departure_date, return_date, travellers, companions, starting_location, ending_location, transport, interest_scores, top_interests, travel_pace, adventure_level, tourist_preference, daily_schedule, free_time_preference, style_notes, budget, accommodation, max_daily_travel_time, walking, visited_places, activities_to_avoid, additional_instructions)
on public.trip_profiles to authenticated;

create policy "Update own trip profile" on public.trip_profiles
for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

-- SECURITY INVOKER keeps authenticated grants and owner RLS in effect, including
-- direct RPC requests. Metadata supplied in p_answers is never used.
create function public.save_my_trip_profile(p_answers jsonb)
returns setof public.trip_profiles
language sql security invoker set search_path = '' as $$
  insert into public.trip_profiles (user_id, destinations, departure_date, return_date, travellers, companions, starting_location, ending_location, transport, interest_scores, top_interests, travel_pace, adventure_level, tourist_preference, daily_schedule, free_time_preference, style_notes, budget, accommodation, max_daily_travel_time, walking, visited_places, activities_to_avoid, additional_instructions)
  select auth.uid(), answers.destinations, answers.departure_date, answers.return_date, answers.travellers, answers.companions, answers.starting_location, answers.ending_location, answers.transport, answers.interest_scores, answers.top_interests, answers.travel_pace, answers.adventure_level, answers.tourist_preference, answers.daily_schedule, answers.free_time_preference, answers.style_notes, answers.budget, answers.accommodation, answers.max_daily_travel_time, answers.walking, answers.visited_places, answers.activities_to_avoid, answers.additional_instructions
  from jsonb_populate_record(null::public.trip_profiles, p_answers) as answers
  on conflict (user_id) do update set
    destinations = excluded.destinations,
    departure_date = excluded.departure_date,
    return_date = excluded.return_date,
    travellers = excluded.travellers,
    companions = excluded.companions,
    starting_location = excluded.starting_location,
    ending_location = excluded.ending_location,
    transport = excluded.transport,
    interest_scores = excluded.interest_scores,
    top_interests = excluded.top_interests,
    travel_pace = excluded.travel_pace,
    adventure_level = excluded.adventure_level,
    tourist_preference = excluded.tourist_preference,
    daily_schedule = excluded.daily_schedule,
    free_time_preference = excluded.free_time_preference,
    style_notes = excluded.style_notes,
    budget = excluded.budget,
    accommodation = excluded.accommodation,
    max_daily_travel_time = excluded.max_daily_travel_time,
    walking = excluded.walking,
    visited_places = excluded.visited_places,
    activities_to_avoid = excluded.activities_to_avoid,
    additional_instructions = excluded.additional_instructions
  returning *;
$$;

revoke all on function public.save_my_trip_profile(jsonb) from public, anon;
grant execute on function public.save_my_trip_profile(jsonb) to authenticated;
comment on function public.save_my_trip_profile(jsonb) is 'Atomic save of the current owner profile. Last successful save wins; ID, owner and creation time remain stable.';
commit;
