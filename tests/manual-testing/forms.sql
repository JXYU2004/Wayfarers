-- One row per Form x Interest x Destination combination (normally 8 x destinations).
-- Explicit joins avoid comparing the two additional_travel_instructions columns.
select
  f.form_id, f.user_id, f.created_at, f.updated_at, f.json,
  i.type as interest, i.score, i.top_3,
  t.trip_name, t.departure_date, t.return_date, t.number_of_travellers, t.travel_companions,
  t.starting_location, t.ending_location, t.transport_preference,
  d.country,
  s.travel_pace, s.adventure_level, s.tourist_preference, s.daily_schedule,
  s.free_time_preference, s.additional_travel_instructions as style_notes,
  p.budget_preference, p.accommodation_preference, p.max_daily_travel_time,
  p.walking_preference, p.previously_visited_places, p.activities_to_avoid,
  p.additional_travel_instructions as practical_instructions
from public.form f
left join public.interest i using (form_id)
left join public.trip t using (form_id)
left join public.destination d using (form_id)
left join public.travel_style s using (form_id)
left join public.practical_preference p using (form_id)
-- To inspect one account, uncomment and replace its UUID:
-- where f.user_id = 'YOUR-SUPABASE-USER-UUID'::uuid
order by f.form_id, i.type, d.country;
