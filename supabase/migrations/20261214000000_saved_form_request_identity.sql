-- Integrate #45 request identity with the trip-name factory's canonical answers.
-- Preserve deployed migrations and the factory's existing name-selection policy.
begin;

create or replace function public.insert_or_update_form(p_json jsonb)
returns table(form_id text, user_id uuid, "json" jsonb, created_at timestamptz, updated_at timestamptz)
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  previous_form public.form;
  saved_form public.form;
  request_id uuid;
begin
  if owner_id is null then
    raise exception using errcode = '42501', message = 'Authenticated form owner required';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wayfarers.form:' || owner_id::text, 0));
  select f.* into previous_form from public.form f where f.user_id = owner_id;
  delete from public.form f where f.user_id = owner_id;
  saved_form := wayfarers_private.insert_form_helper(owner_id, p_json);
  -- The factory can change tripName. Identity must describe what was saved,
  -- otherwise a changed name can reuse completed work (or a no-op get a new ID).
  request_id := wayfarers_private.request_for_saved_answers(
    owner_id, previous_form.json, saved_form.json, previous_form.recommendation_request_id);
  update public.form f set recommendation_request_id = request_id
    where f.form_id = saved_form.form_id returning f.* into saved_form;
  return query select saved_form.form_id::text, saved_form.user_id, saved_form.json,
    saved_form.created_at, saved_form.updated_at;
end;
$$;

-- CREATE OR REPLACE preserves the existing authenticated-only execute grants.
commit;
