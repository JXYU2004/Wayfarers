-- Local pgAdmin preview: change the component/value below, then run the ENTIRE file.
-- Requires issue #15's migration and exactly one local Auth account with a Form.
-- ROLLBACK preserves your saved answers. Change it to COMMIT to keep the update.
begin;
do $$
declare
  account_count bigint;
  owner_id uuid;
begin
  if session_user <> 'postgres' then
    raise exception 'Use the local PostgreSQL administrator connection for this preview';
  end if;
  if inet_server_addr() is not null
     and not (inet_server_addr() <<= '127.0.0.0/8'::inet or inet_server_addr() = '::1'::inet) then
    raise exception 'Use the loopback localhost database connection';
  end if;
  select count(*), (array_agg(u.id))[1] into account_count, owner_id from auth.users u;
  if account_count <> 1 then
    raise exception 'This preview requires exactly one local Auth account';
  end if;
  -- Local admin impersonation for this transaction only; the app uses verified JWTs.
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
end;
$$;
set local role authenticated;

select * from public.update_form_component('interests.hiddenGems', '10'::jsonb);

rollback;
