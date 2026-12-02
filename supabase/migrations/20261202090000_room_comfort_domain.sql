-- Room comfort domain (example from Guide_for_agents_using_supabase_template.md)
-- Order per guide §10.1: fact_types -> dim tables -> dimension rows. Entities and facts go in seed.sql.
-- Entity types used by this domain (lowercase snake_case, §10.3): 'building', 'room'.
-- Relationship types: 'room_in_building'.

-- 1. Metric / state / event definitions
insert into fact_types (key, label, description, unit) values
  ('room_temperature_c', 'Room Temperature (°C)', 'Temperature readings from room sensors', 'celsius'),
  ('room_comfort_score', 'Room Comfort Score', 'Derived comfort score 0-100', 'score'),
  ('room_state',         'Room Comfort State',  'Current comfort state code; meaning in dim_room_state', 'code')
on conflict (key) do nothing;

-- 2. Dimension table for the non-numeric meaning of room_state
create table if not exists dim_room_state (
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique,
  label       text not null,
  code        int  not null unique,   -- numeric value stored in entity_facts.value
  sort_order  int,
  description text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

drop trigger if exists trg_dim_room_state_updated_at on dim_room_state;
create trigger trg_dim_room_state_updated_at
  before update on dim_room_state
  for each row execute function update_updated_at();

-- 3. Dimension rows (stable reference data, §10.7: add new rows instead of editing meaning)
insert into dim_room_state (key, label, code, sort_order, description) values
  ('too_cold',    'Too cold',    0, 1, 'Below 19 °C'),
  ('comfortable', 'Comfortable', 1, 2, 'Between 19 °C and 24 °C'),
  ('too_warm',    'Too warm',    2, 3, 'Above 24 °C')
on conflict (key) do nothing;

-- 4. Security (§10.4): reference data is readable by clients, writable only by service_role
alter table dim_room_state enable row level security;
revoke all on dim_room_state from anon, authenticated;
grant select on dim_room_state to anon, authenticated;
grant all on dim_room_state to service_role;
drop policy if exists dim_room_state_read on dim_room_state;
create policy dim_room_state_read on dim_room_state for select to anon, authenticated using (true);
