-- Initial department seed data for MAMO College Fine Arts Festival
insert into departments (code, name, display_order) values
  ('CS', 'Computer Science', 1),
  ('ENG', 'English', 2),
  ('COM', 'Commerce', 3),
  ('ECO', 'Economics', 4),
  ('MAL', 'Malayalam', 5),
  ('PHY', 'Physics', 6)
on conflict (code) do nothing;

-- Schedule from data/schedule.json. Links event_id when events.code matches; otherwise leaves it null.
insert into schedule_items (
  event_id,
  external_source_id,
  title,
  event_date,
  start_time,
  end_time,
  venue,
  status,
  display_order
)
select
  e.id,
  v.external_source_id,
  v.title,
  v.event_date::date,
  v.start_time::time,
  v.end_time::time,
  v.venue,
  v.status::event_status,
  v.display_order
from (
  values
    ('SCH-001', 'ON-CLS-DAN', 'Classical Dance (Solo)', '2027-01-14', '09:30', '11:30', 'Main Auditorium', 'completed', 1),
    ('SCH-002', 'ON-GRP-DAN', 'Group Dance', '2027-01-14', '12:00', '14:00', 'Main Auditorium', 'completed', 2),
    ('SCH-003', 'ON-LIGHT-MUS', 'Light Music (Solo)', '2027-01-14', '14:30', '16:30', 'Seminar Hall A', 'ongoing', 3),
    ('SCH-005', 'ON-OPPANA', 'Oppana', '2027-01-15', '13:30', '16:00', 'Open Air Stage', 'delayed', 5)
) as v(external_source_id, event_code, title, event_date, start_time, end_time, venue, status, display_order)
left join events e on e.code = v.event_code
on conflict (external_source_id) do update set
  event_id = excluded.event_id,
  title = excluded.title,
  event_date = excluded.event_date,
  start_time = excluded.start_time,
  end_time = excluded.end_time,
  venue = excluded.venue,
  status = excluded.status,
  display_order = excluded.display_order;
