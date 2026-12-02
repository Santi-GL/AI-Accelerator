-- Seed data: room comfort example (Guide_for_agents_using_supabase_template.md §8).
-- Runs after migrations on `supabase db reset`. Idempotent via source_record_id.

-- Entities
insert into entities (entity_type, source_record_id) values
  ('building', 'bcn-hq'),
  ('room', 'bcn-hq-room-a'),
  ('room', 'bcn-hq-room-b'),
  ('room', 'bcn-hq-room-c')
on conflict (entity_type, source_record_id) do nothing;

-- Configuration snapshots (SCD2, version 1)
insert into entity_versions (entity_id, version_number, data)
select e.id, 1, v.data
from entities e
join (values
  ('bcn-hq',        jsonb_build_object('name','Barcelona HQ','city','Barcelona')),
  ('bcn-hq-room-a', jsonb_build_object('name','Room A','capacity',10,'location','1st Floor')),
  ('bcn-hq-room-b', jsonb_build_object('name','Room B','capacity',6,'location','1st Floor')),
  ('bcn-hq-room-c', jsonb_build_object('name','Room C','capacity',20,'location','2nd Floor'))
) as v(src, data) on v.src = e.source_record_id
on conflict (entity_id, version_number) do nothing;

-- Relationships: room_in_building
insert into relationships_v2 (relationship_type, parent_id, child_id, metadata)
select 'room_in_building', b.id, r.id, jsonb_build_object('level', r.data->>'location')
from entities b
join (select e.id, ev.data from entities e join entity_versions ev on ev.entity_id = e.id and ev.is_current
      where e.entity_type = 'room') r on true
where b.source_record_id = 'bcn-hq'
  and not exists (select 1 from relationships_v2 x
                  where x.relationship_type = 'room_in_building' and x.parent_id = b.id and x.child_id = r.id and x.is_current);

-- Time-series: temperature readings (last hour, every 15 min)
insert into time_series_points (entity_id, fact_type_id, observed_at, data_payload, source_id)
select e.id, ft.id, now() - (m || ' minutes')::interval,
       jsonb_build_object('value', round(t.base + m / 60.0, 2), 'unit', 'celsius'),
       'sensor-' || e.source_record_id
from entities e
join (values ('bcn-hq-room-a', 21.0), ('bcn-hq-room-b', 25.0), ('bcn-hq-room-c', 17.5)) t(src, base) on t.src = e.source_record_id
cross join generate_series(0, 60, 15) m
join fact_types ft on ft.key = 'room_temperature_c'
where not exists (select 1 from time_series_points p where p.entity_id = e.id and p.fact_type_id = ft.id);

-- Current facts derived from the latest reading
with latest as (
  select distinct on (p.entity_id) p.entity_id, (p.data_payload->>'value')::numeric as temp, p.observed_at
  from time_series_points p join fact_types ft on ft.id = p.fact_type_id and ft.key = 'room_temperature_c'
  order by p.entity_id, p.observed_at desc
), derived as (
  select l.*,
         case when temp < 19 then 'too_cold' when temp > 24 then 'too_warm' else 'comfortable' end as state_key,
         greatest(0, 100 - abs(temp - 21.5) * 15) as score
  from latest l
)
insert into entity_facts (entity_id, fact_type_id, value, dimension_type, dimension_id, source_id, metadata)
select d.entity_id, ft.id,
       case ft.key when 'room_temperature_c' then d.temp when 'room_comfort_score' then round(d.score, 1) else s.code end,
       case when ft.key = 'room_state' then 'room_state' end,
       case when ft.key = 'room_state' then s.id end,
       'comfort-service-v1',
       jsonb_build_object('observed_at', d.observed_at)
from derived d
join dim_room_state s on s.key = d.state_key
join fact_types ft on ft.key in ('room_temperature_c', 'room_comfort_score', 'room_state')
on conflict (entity_id, fact_type_id, dimension_id) do update
  set value = excluded.value, metadata = excluded.metadata, updated_at = now();
