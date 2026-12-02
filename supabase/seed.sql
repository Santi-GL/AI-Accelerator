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

-- ============================================================
-- Furniture designer domain (users, catalogue, sample request)
-- ============================================================
-- Local development seed. NOT for production.
-- Images are hotlinked from Unsplash (free licence, https://unsplash.com/license).
-- Local staff user: staff@muebles.local / Staff-Local-2026!  (role: admin, local only)

-- ---------- Staff test user ----------
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
) values (
  '00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111',
  'authenticated', 'authenticated', 'staff@muebles.local',
  crypt('Staff-Local-2026!', gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Equipo Local"}', now(), now(),
  '', '', '', ''
) on conflict (id) do nothing;

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
values (
  gen_random_uuid(), '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111',
  '{"sub":"11111111-1111-1111-1111-111111111111","email":"staff@muebles.local","email_verified":true}',
  'email', now(), now(), now()
) on conflict do nothing;

update public.profiles set role = 'admin' where id = '11111111-1111-1111-1111-111111111111';

-- ---------- Finished furniture ----------
insert into public.products (slug, name, description, category, materials, width_cm, height_cm, depth_cm, price, stock, is_featured, is_published) values
('mesa-comedor-roble-6', 'Mesa de comedor Roble 6 plazas', 'Mesa de comedor de roble macizo con acabado mate, pensada para seis comensales.', 'dining', 'Roble macizo, aceite natural', 180, 76, 90, 1290.00, 4, true, true),
('mesa-madera-nogal', 'Mesa de madera Nogal', 'Mesa versátil de nogal para comedor o despacho, con líneas limpias.', 'dining', 'Nogal macizo, barniz satinado', 160, 75, 80, 980.00, 3, false, true),
('mesa-centro-rustica', 'Mesa de centro Rústica', 'Mesa de centro de madera envejecida con balda inferior para libros.', 'living', 'Pino reciclado, cera', 110, 42, 60, 340.00, 8, true, true),
('conjunto-mesa-sillas-marron', 'Conjunto mesa y sillas Castaño', 'Mesa con cuatro sillas a juego, ideal para cocinas y comedores pequeños.', 'dining', 'Castaño, acabado natural', 140, 76, 80, 1150.00, 2, false, true),
('cajonera-madera-5', 'Cajonera de madera 5 cajones', 'Cajonera clásica con cinco cajones de guías suaves.', 'storage', 'Madera de pino, lacado marrón', 80, 110, 45, 420.00, 6, false, true),
('comoda-blanca-espejo', 'Cómoda blanca con espejo', 'Cómoda lacada en blanco con espejo, perfecta para dormitorio o recibidor.', 'bedroom', 'MDF lacado, espejo', 120, 160, 42, 560.00, 5, true, true),
('aparador-blanco-madera', 'Aparador blanco y madera', 'Aparador bajo con puertas blancas y estructura en madera natural.', 'storage', 'Roble y MDF lacado', 160, 80, 40, 690.00, 4, false, true),
('estanteria-madera-libros', 'Estantería de madera Biblioteca', 'Estantería abierta de cinco baldas para libros y decoración.', 'storage', 'Pino macizo, aceite natural', 90, 200, 32, 380.00, 10, true, true),
('estanteria-blanca-ventana', 'Estantería blanca Nórdica', 'Estantería lacada en blanco, ligera y modular.', 'storage', 'MDF lacado', 100, 180, 30, 310.00, 7, false, true),
('escritorio-minimalista', 'Escritorio Minimalista', 'Escritorio de madera clara con cajón, para teletrabajo.', 'office', 'Roble claro, estructura metálica', 140, 75, 65, 450.00, 9, true, true),
('escritorio-despacho-pro', 'Escritorio Despacho Pro', 'Escritorio amplio con estanterías integradas para despacho.', 'office', 'Nogal chapado', 180, 76, 80, 890.00, 3, false, true),
('sofa-verde-3p', 'Sofá verde bosque 3 plazas', 'Sofá de tres plazas tapizado en tejido texturizado verde.', 'living', 'Tejido textura, estructura de haya', 210, 85, 95, 1190.00, 3, true, true),
('sofa-gris-claro', 'Sofá gris claro', 'Sofá gris claro de líneas modernas con asiento profundo.', 'living', 'Tejido antimanchas, estructura de pino', 220, 82, 92, 1050.00, 4, false, true),
('cama-cabecero-capitone', 'Cama con cabecero acolchado', 'Cama de matrimonio con cabecero acolchado y base de lamas.', 'bedroom', 'Tapizado gris, haya', 160, 110, 210, 890.00, 3, true, true),
('dormitorio-moderno-set', 'Dormitorio Moderno (cama + mesitas)', 'Conjunto de cama y dos mesitas flotantes, estilo minimalista.', 'bedroom', 'Roble, tapizado beige', 160, 100, 210, 1390.00, 2, false, true),
('armario-vestidor-espejo', 'Vestidor con espejo y taburete', 'Vestidor compacto con espejo y taburete a juego.', 'bedroom', 'DM lacado, espejo', 100, 190, 40, 640.00, 5, false, true);

insert into public.product_images (product_id, image_url, alt_text, position)
select p.id, 'https://images.unsplash.com/photo-' || v.photo || '?auto=format&fit=crop&w=1200&q=80', v.alt, 0
from (values
  ('mesa-comedor-roble-6', '1758977404039-6e834be8eca8', 'Mesa de comedor de madera con seis sillas tapizadas'),
  ('mesa-madera-nogal', '1611486212355-d276af4581c0', 'Mesa de madera marrón sobre fondo blanco'),
  ('mesa-centro-rustica', '1777513538143-8525eb3943f6', 'Mesa de centro rústica de madera con libros y jarrón'),
  ('conjunto-mesa-sillas-marron', '1611269154421-4e27233ac5c7', 'Mesa y sillas de madera marrón'),
  ('cajonera-madera-5', '1544691560-fc2053d97726', 'Cajonera de madera marrón'),
  ('comoda-blanca-espejo', '1556020685-ae41abfc9365', 'Cómoda de madera blanca con espejo'),
  ('aparador-blanco-madera', '1532588213355-52317771cce6', 'Aparador de madera blanco y marrón'),
  ('estanteria-madera-libros', '1588580000645-4562a6d2c839', 'Estantería de madera marrón con libros'),
  ('estanteria-blanca-ventana', '1780672823738-2a8d15d79aaf', 'Estanterías blancas con libros y objetos decorativos'),
  ('escritorio-minimalista', '1784012980517-005c26585344', 'Escritorio minimalista con planta y ventana'),
  ('escritorio-despacho-pro', '1772475385529-92037713a057', 'Despacho moderno con escritorio de madera y estanterías'),
  ('sofa-verde-3p', '1590251024078-8a6d9f90b02d', 'Sofá verde oscuro con cojines a rayas'),
  ('sofa-gris-claro', '1759722665629-29df6ee4f9a5', 'Sofá gris claro en sala de estar moderna'),
  ('cama-cabecero-capitone', '1505693416388-ac5ce068fe85', 'Cama con cabecero acolchado y ropa de cama gris'),
  ('dormitorio-moderno-set', '1779903726446-6f796d533d47', 'Dormitorio moderno con cama beige y mesita flotante'),
  ('armario-vestidor-espejo', '1672137233327-37b0c1049e77', 'Vestidor con espejo y taburete')
) as v(slug, photo, alt)
join public.products p on p.slug = v.slug;

-- ---------- Made-to-measure portfolio (delivered projects) ----------
insert into public.projects (id, title, description, furniture_type, materials, lead_time_weeks, is_published) values
('22222222-0000-0000-0000-000000000001', 'Cocina con isla en madera clara', 'Cocina completa a medida con isla central y armarios hasta el techo.', 'kitchen', 'Roble claro, encimera de cuarzo', 8, true),
('22222222-0000-0000-0000-000000000002', 'Cocina gris con tres luces colgantes', 'Cocina moderna con isla blanca y frentes grises mate.', 'kitchen', 'Laminado grey mate, encimera blanca', 7, true),
('22222222-0000-0000-0000-000000000003', 'Cocina blanca y madera', 'Cocina compacta con muebles altos blancos y base de madera.', 'kitchen', 'Lacado blanco, madera de haya', 6, true),
('22222222-0000-0000-0000-000000000004', 'Vestidor moderno organizado', 'Vestidor a medida con estantes, barras y zapatero integrado.', 'wardrobe', 'Melamina blanca, iluminación LED', 5, true),
('22222222-0000-0000-0000-000000000005', 'Despacho con estanterías iluminadas', 'Despacho a medida con escritorio integrado y estanterías con luz.', 'office', 'Nogal chapado, LED', 6, true),
('22222222-0000-0000-0000-000000000006', 'Salón con mueble modular', 'Mueble de salón modular a medida con zona TV y vitrinas.', 'living', 'Roble y lacado mate', 7, true);

insert into public.project_images (project_id, image_url, alt_text, position)
select v.project_id::uuid, 'https://images.unsplash.com/photo-' || v.photo || '?auto=format&fit=crop&w=1200&q=80', v.alt, 0
from (values
  ('22222222-0000-0000-0000-000000000001', '1771888703722-ee7ad9143a67', 'Cocina moderna con armarios de madera clara e isla'),
  ('22222222-0000-0000-0000-000000000002', '1602028915047-37269d1a73f7', 'Cocina con armarios grises, isla blanca y luces colgantes'),
  ('22222222-0000-0000-0000-000000000003', '1600489000022-c2086d79f9d4', 'Mueble de cocina blanco y marrón'),
  ('22222222-0000-0000-0000-000000000004', '1778731660303-1fa5ede75477', 'Vestidor moderno con ropa organizada y estanterías'),
  ('22222222-0000-0000-0000-000000000005', '1772475385529-92037713a057', 'Despacho moderno con escritorio de madera y estanterías iluminadas'),
  ('22222222-0000-0000-0000-000000000006', '1771287490608-adf31ca18f6e', 'Salón moderno con sofá modular y mesa de centro')
) as v(project_id, photo, alt);

-- ---------- Sample quote request ----------
insert into public.quote_requests (name, email, address, material, furniture_type, description) values
('Cliente de ejemplo', 'cliente@example.com', 'Calle Mayor 12, 08001 Barcelona', 'Roble claro', 'kitchen', 'Quiero una cocina a medida de 3,2 m con isla. Me gustaría un acabado en madera clara.');

-- ---------- Designer test user ----------
-- Local designer: designer@muebles.local / Designer-Local-2026!  (role: designer, local only)
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
) values (
  '00000000-0000-0000-0000-000000000000', '33333333-3333-3333-3333-333333333333',
  'authenticated', 'authenticated', 'designer@muebles.local',
  crypt('Designer-Local-2026!', gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Diseñadora Local"}', now(), now(),
  '', '', '', ''
) on conflict (id) do nothing;

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
values (
  gen_random_uuid(), '33333333-3333-3333-3333-333333333333', '33333333-3333-3333-3333-333333333333',
  '{"sub":"33333333-3333-3333-3333-333333333333","email":"designer@muebles.local","email_verified":true}',
  'email', now(), now(), now()
) on conflict do nothing;

update public.profiles set role = 'designer' where id = '33333333-3333-3333-3333-333333333333';

-- Assign the sample request to the designer
update public.quote_requests set assigned_to = '33333333-3333-3333-3333-333333333333', status = 'in_design'
where email = 'cliente@example.com';

-- Link the sample request to a material and finish
update public.quote_requests set material_id = (select id from public.materials where slug = 'roble'), finish_id = (select id from public.finishes where slug = 'barniz-satinado'), material = 'Roble macizo' where email = 'cliente@example.com';
