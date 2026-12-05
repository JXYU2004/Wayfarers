-- Run as a database administrator against a disposable migrated database:
-- psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/trip_profiles_ownership.sql
-- All fixtures and temporary schema changes are rolled back.
begin;

create function pg_temp.assert_true(condition boolean, message text)
returns void language plpgsql as $$
begin
  if condition is distinct from true then raise exception 'Assertion failed: %', message; end if;
end;
$$;

create function pg_temp.expect_denied(command text, expected_state text default '42501')
returns void language plpgsql as $$
begin
  begin
    execute command;
  exception when others then
    if sqlstate = expected_state then return; end if;
    raise;
  end;
  raise exception 'Expected denial for: %', command;
end;
$$;

create function pg_temp.add_profile(profile_id uuid, owner_id uuid)
returns uuid language sql as $$
  insert into public.trip_profiles (
    id, user_id, destinations, departure_date, return_date, travellers, companions,
    starting_location, ending_location, transport, interest_scores, top_interests,
    travel_pace, adventure_level, tourist_preference, daily_schedule, free_time_preference,
    budget, accommodation, max_daily_travel_time, walking
  ) values (
    profile_id, owner_id, array['Kyoto'], '2027-04-03', '2027-04-10', 1, 'solo',
    'Kyoto', 'Osaka', 'public', '{"nature":8}', array['nature','culture','food'],
    'balanced', 'moderate', 'mixture', 'flexible', 'some',
    'midrange', 'hotels', '1to2', 'moderate'
  ) returning id;
$$;

insert into auth.users(id, is_anonymous) values
  ('11111111-1111-4111-8111-111111111111', true),
  ('22222222-2222-4222-8222-222222222222', true);

-- Simulate a row written before the ownership migration, without claiming it.
alter table public.trip_profiles drop constraint trip_profiles_require_owner;
select pg_temp.add_profile('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', null);
alter table public.trip_profiles add constraint trip_profiles_require_owner
  check (user_id is not null) not valid;

set local role anon;
select pg_temp.expect_denied('select * from public.trip_profiles');
select pg_temp.expect_denied($q$select public.save_my_trip_profile('{}')$q$);
select pg_temp.expect_denied($q$select pg_temp.add_profile('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '11111111-1111-4111-8111-111111111111')$q$);

set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
select pg_temp.assert_true(
  pg_temp.add_profile('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '11111111-1111-4111-8111-111111111111') = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'owner can insert and receive the created profile ID'
);
select pg_temp.assert_true(
  (select count(*) from public.trip_profiles where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') = 1,
  'owner can read their own profile'
);
select pg_temp.assert_true(
  (select count(*) from public.trip_profiles where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = 0,
  'legacy unowned profiles are invisible'
);
select pg_temp.expect_denied($q$select pg_temp.add_profile('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '22222222-2222-4222-8222-222222222222')$q$);
select pg_temp.expect_denied($q$select pg_temp.add_profile('cccccccc-cccc-4ccc-8ccc-cccccccccccc', null)$q$);
select pg_temp.expect_denied($q$update public.trip_profiles set user_id = '22222222-2222-4222-8222-222222222222' where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$q$);

set local request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
select pg_temp.assert_true(
  (select count(*) from public.trip_profiles where id in ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')) = 0,
  'another authenticated user sees neither the owner profile nor legacy data'
);

reset role;
set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
create temporary table before_save as
  select * from public.trip_profiles where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
select pg_temp.assert_true(
  (select id from public.save_my_trip_profile(
    (select to_jsonb(before_save) from before_save) ||
    '{"id":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","user_id":"22222222-2222-4222-8222-222222222222","created_at":"2000-01-01","budget":"premium"}'
  )) = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'save updates the existing row and ignores submitted identity'
);
select pg_temp.assert_true(
  (select p.budget = 'premium' and p.created_at = b.created_at
   from public.trip_profiles p join before_save b using (id)),
  'changed answers are saved while creation time stays unchanged'
);
select pg_temp.expect_denied($q$select pg_temp.add_profile('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '11111111-1111-4111-8111-111111111111')$q$, '23505');
set local request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
select pg_temp.assert_true(
  (select user_id = '22222222-2222-4222-8222-222222222222' and id <> 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
   from public.save_my_trip_profile((select to_jsonb(before_save) from before_save))),
  'another user saves their own row even when submitting the first owner metadata'
);
reset role;
select pg_temp.expect_denied($q$update public.trip_profiles set id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$q$);
select pg_temp.expect_denied($q$update public.trip_profiles set created_at = '2000-01-01' where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$q$);
select pg_temp.assert_true(
  (select user_id from public.trip_profiles where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') = '11111111-1111-4111-8111-111111111111',
  'denied ownership transfer left the original owner intact'
);
select pg_temp.expect_denied($q$select pg_temp.add_profile('cccccccc-cccc-4ccc-8ccc-cccccccccccc', null)$q$, '23514');
update public.trip_profiles set budget = 'luxury', updated_at = '2000-01-01'
where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
select pg_temp.assert_true(
  (select updated_at > '2000-01-01' from public.trip_profiles where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
  'updated_at is set by the database even if an update submits another value'
);
select pg_temp.assert_true(
  (select count(*) from public.trip_profiles where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and user_id is null) = 1,
  'legacy profile remains unclaimed'
);
rollback;
