-- List shared Locations that no Destination references.
select l.*
from public.location l
left outer join public.destination d on l.location = d.location
where d.location is null
order by l.location;
