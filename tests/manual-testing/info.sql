-- Load in pgAdmin Query Tool, then call pg_temp.info() in the same connection.
-- Drop the old session-local signature so reloading also replaces the JSON version.
drop function if exists pg_temp.info();
create function pg_temp.info()
returns table("TABLE" text, "PRIMARY KEY" text, "FOREIGN KEYS" text, "PURPOSE" text)
language sql stable security invoker set search_path = pg_catalog as $$
  with app_tables as (
    select c.oid, n.nspname, c.relname,
      case when n.nspname = 'public' then
        case c.relname
          when 'form' then 'Form'
          when 'interest' then 'Interest'
          when 'trip' then 'Trip'
          when 'destination' then 'Destination'
          when 'travel_style' then 'Travel_Style'
          when 'practical_preference' then 'Practical_Preference'
          when 'country' then 'Country'
          else c.relname
        end
      else n.nspname || '.' || c.relname end as display_name,
      case n.nspname || '.' || c.relname
        when 'auth.users' then 'Supabase Authentication-based identification of users, including anonymous users.'
        when 'public.form' then 'Contains JSON and timestamp information for a user.'
        when 'public.interest' then 'Contains scores and top-3 choices for a Form.'
        when 'public.trip' then 'Contains trip dates, travellers, endpoints and transport preferences for a Form.'
        when 'public.country' then 'Predefined country and territory catalogue, independent of Destination.'
        when 'public.destination' then 'Relationship set between Trip and Country.'
        when 'public.travel_style' then 'Contains pace, schedule, adventure level and travel-style notes for a Form.'
        when 'public.practical_preference' then 'Contains budget, accommodation, travel limits and practical instructions for a Form.'
        when 'public.recommendation' then 'Contains generated category JSON arrays and the trip comparison snapshot for an owner.'
        when 'public.saved_places' then 'Independent bookmarked place JSON with owner and catalogue country; survives recommendation deletion.'
        when 'wayfarers_legacy.trip_profiles' then 'Legacy entity that retains restricted original profiles pre-migration to Form-based database.'
        else coalesce(pg_catalog.obj_description(c.oid, 'pg_class'), 'Application table.')
      end as purpose
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p')
      and (n.nspname in ('public', 'wayfarers_legacy')
           or (n.nspname = 'auth' and c.relname = 'users'))
  )
  select t.display_name,
    coalesce((
      select string_agg(a.attname, ', ' order by u.ordinal_position)
      from pg_catalog.pg_constraint k
      cross join lateral unnest(k.conkey) with ordinality u(attnum, ordinal_position)
      join pg_catalog.pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.attnum
      where k.conrelid = t.oid and k.contype = 'p'
    ), 'None'),
    coalesce((
      select string_agg(
        case when cardinality(k.conkey) > 1 then '(' else '' end ||
        (select string_agg(a.attname, ', ' order by u.ordinal_position)
         from unnest(k.conkey) with ordinality u(attnum, ordinal_position)
         join pg_catalog.pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.attnum) ||
        case when cardinality(k.conkey) > 1 then ')' else '' end ||
        ' REFERENCES ' || coalesce(rt.display_name, rn.nspname || '.' || rc.relname) || '(' ||
        (select string_agg(a.attname, ', ' order by u.ordinal_position)
         from unnest(k.confkey) with ordinality u(attnum, ordinal_position)
         join pg_catalog.pg_attribute a on a.attrelid = k.confrelid and a.attnum = u.attnum) || ')',
        ', ' order by k.conname
      )
      from pg_catalog.pg_constraint k
      join pg_catalog.pg_class rc on rc.oid = k.confrelid
      join pg_catalog.pg_namespace rn on rn.oid = rc.relnamespace
      left join app_tables rt on rt.oid = k.confrelid
      where k.conrelid = t.oid and k.contype = 'f'
    ), 'None'),
    t.purpose
  from app_tables t
  order by case t.nspname || '.' || t.relname
    when 'auth.users' then 1
    when 'public.form' then 2
    when 'public.interest' then 3
    when 'public.trip' then 4
    when 'public.country' then 5
    when 'public.destination' then 6
    when 'public.travel_style' then 7
    when 'public.practical_preference' then 8
    when 'wayfarers_legacy.trip_profiles' then 9
    else 10
  end, t.nspname, t.relname;
$$;

select * from pg_temp.info();
