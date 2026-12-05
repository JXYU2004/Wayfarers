-- Operator setup, after applying migrations and reviewing a cleanup preview.
-- Run as the database administrator in a hosted Supabase SQL session.
create extension if not exists pg_cron;
select cron.schedule(
  'wayfarers-profile-retention',
  '17 3 * * *',
  $$select wayfarers_private.cleanup_anonymous_profiles(false, 100);$$
);
