-- Run on the localhost database to delete all unreferenced Locations.
-- Referenced Locations remain. The result lists the rows actually deleted.
delete from public.location l
where not exists (
  select 1 from public.destination d where d.location = l.location
)
returning l.*;
