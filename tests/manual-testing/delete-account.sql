-- Run this ENTIRE file to delete the sole local Auth account and its owned data.
-- No accounts: return zero counts. Multiple accounts: require an explicit UUID.
-- For explicit selection, use the UI's Profile reference, not a Form ID.
create or replace function pg_temp.delete_local_account(p_user_id uuid default null)
returns table(forms_deleted bigint, archived_profiles_deleted bigint, accounts_deleted bigint)
language plpgsql security invoker set search_path = pg_catalog as $$
declare
  account_count bigint;
begin
  if session_user <> 'postgres' then
    raise exception 'Use the local PostgreSQL administrator connection for this manual helper';
  end if;
  if pg_catalog.inet_server_addr() is not null
     and not (pg_catalog.inet_server_addr() <<= '127.0.0.0/8'::pg_catalog.inet
              or pg_catalog.inet_server_addr() = '::1'::pg_catalog.inet) then
    raise exception 'Account deletion is restricted to a loopback database connection';
  end if;
  if p_user_id is null then
    select count(*), (array_agg(u.id))[1] into account_count, p_user_id from auth.users u;
    if account_count > 1 then
      raise exception 'Multiple local accounts exist; supply the Supabase user UUID shown by the UI as the function argument';
    elsif account_count = 0 then
      return query select 0::bigint, 0::bigint, 0::bigint;
      return;
    end if;
  end if;
  -- Lock only the selected account while removing its owned references.
  perform 1 from auth.users u where u.id = p_user_id for update;
  if not found then
    raise exception 'The specified local account does not exist';
  end if;

  -- Count the owned rows for the result, then delete just the account. Foreign
  -- keys perform all Form, answer-row and owned-archive deletion automatically.
  select count(*) into forms_deleted from public.form f where f.user_id = p_user_id;
  select count(*) into archived_profiles_deleted
    from wayfarers_legacy.trip_profiles p where p.user_id = p_user_id;
  delete from auth.users u where u.id = p_user_id;
  get diagnostics accounts_deleted = row_count;
  -- Existing FKs also cascade Auth session/identity rows. Shared
  -- Location entries and operational audit logs are deliberately retained.
  return next;
end;
$$;

revoke all on function pg_temp.delete_local_account(uuid) from public, anon, authenticated, service_role;

-- EXECUTE DELETION: automatically select the sole local account.
select * from pg_temp.delete_local_account();
