-- Initial department seed data for MAMO College Fine Arts Festival
insert into departments (code, name, display_order) values
  ('CS', 'Computer Science', 1),
  ('ENG', 'English', 2),
  ('COM', 'Commerce', 3),
  ('ECO', 'Economics', 4),
  ('MAL', 'Malayalam', 5),
  ('PHY', 'Physics', 6)
on conflict (code) do nothing;
