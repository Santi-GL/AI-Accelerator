-- Materials, finishes, 3D design data and web-researched budgets.

-- ---------- Materials ----------
create table if not exists public.materials (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  category text not null check (category in ('wood', 'metal', 'plastic')),
  unit text not null check (unit in ('m2', 'kg')),       -- unit of the reference price
  ref_price_eur numeric(10, 2) not null check (ref_price_eur >= 0), -- reference price, fallback for the budget agent
  density_kg_m3 int check (density_kg_m3 > 0),
  color_hex text not null default '#c8a27a' check (color_hex ~ '^#[0-9a-fA-F]{6}$'),
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- Finishes ----------
create table if not exists public.finishes (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  kind text not null check (kind in ('varnish', 'oil', 'paint', 'anodized', 'natural')),
  sheen text check (sheen in ('matt', 'satin', 'gloss')),
  color_hex text check (color_hex is null or color_hex ~ '^#[0-9a-fA-F]{6}$'), -- null = keeps the material colour
  applies_to text[] not null default '{wood,metal,plastic}',
  ref_price_eur_m2 numeric(10, 2) not null default 0 check (ref_price_eur_m2 >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- Request: chosen material / finish ----------
alter table public.quote_requests add column if not exists material_id uuid references public.materials (id) on delete set null;
alter table public.quote_requests add column if not exists finish_id uuid references public.finishes (id) on delete set null;

-- ---------- Sketch: structured 3D model ----------
alter table public.sketches add column if not exists design_json jsonb;

-- ---------- Budgets (written by the generate-budget function) ----------
create table if not exists public.budgets (
  id uuid primary key default gen_random_uuid(),
  sketch_id uuid not null unique references public.sketches (id) on delete cascade,
  status text not null default 'running' check (status in ('running', 'ready', 'failed')),
  currency text not null default 'EUR',
  items jsonb,            -- [{concept, quantity, unit, unit_price, subtotal, source_url, estimated, note}]
  subtotal numeric(12, 2),
  contingency_pct numeric(5, 2),
  total numeric(12, 2),
  assumptions jsonb,      -- [text]
  sources jsonb,          -- [{url, title}] found by the web search
  confidence text check (confidence in ('low', 'medium', 'high')),
  provider text,
  model text,
  error text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger budgets_set_updated_at before update on public.budgets
  for each row execute function public.set_updated_at();

-- ---------- RLS ----------
alter table public.materials enable row level security;
alter table public.finishes enable row level security;
alter table public.budgets enable row level security;

create policy "materials_public_read" on public.materials for select to anon, authenticated
  using (is_active or public.is_staff());
create policy "materials_staff_write" on public.materials for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

create policy "finishes_public_read" on public.finishes for select to anon, authenticated
  using (is_active or public.is_staff());
create policy "finishes_staff_write" on public.finishes for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

create policy "budgets_team_select" on public.budgets for select to authenticated
  using (public.is_team());

grant select on public.materials, public.finishes to anon;
revoke all on public.budgets from anon, authenticated;
grant select on public.budgets to authenticated;

-- Anonymous visitors may reference only active materials/finishes when requesting a quote
-- (the FK already guarantees existence; this keeps the earlier insert rules intact).

-- ---------- Reference data ----------
insert into public.materials (slug, name, category, unit, ref_price_eur, density_kg_m3, color_hex, description) values
('roble',        'Roble macizo',          'wood',    'm2', 120.00,  720, '#b98a57', 'Madera dura, veta marcada. Precio de referencia: tablero macizo ~20 mm.'),
('nogal',        'Nogal macizo',          'wood',    'm2', 150.00,  650, '#5c3d2a', 'Madera noble de tono oscuro. Tablero macizo ~20 mm.'),
('haya',         'Haya',                  'wood',    'm2',  75.00,  710, '#d2a679', 'Madera clara y uniforme. Tablero macizo ~20 mm.'),
('pino',         'Pino',                  'wood',    'm2',  40.00,  500, '#e3c08f', 'Madera blanda económica. Tablero macizo ~20 mm.'),
('contrachapado-abedul', 'Contrachapado de abedul', 'wood', 'm2', 38.00, 680, '#e6cfa3', 'Tablero contrachapado 18 mm, estable y ligero.'),
('mdf',          'MDF',                   'wood',    'm2',  16.00,  750, '#c9ad85', 'Tablero de fibras 19 mm, ideal para lacar.'),
('acero-inox',   'Acero inoxidable',      'metal',   'kg',   6.50, 7900, '#c4c7cc', 'Acero inoxidable 304, resistente a la humedad.'),
('acero-negro',  'Acero (hierro negro)',  'metal',   'kg',   2.20, 7850, '#2b2b2e', 'Perfil y chapa de acero al carbono.'),
('aluminio',     'Aluminio',              'metal',   'kg',   4.50, 2700, '#b9bec5', 'Ligero y resistente a la corrosión.'),
('laton',        'Latón',                 'metal',   'kg',  11.00, 8500, '#c9a24d', 'Aleación de cobre y zinc, para detalles.'),
('pvc',          'PVC rígido',            'plastic', 'm2',  22.00, 1400, '#e8e8ea', 'Placa de PVC 10 mm, apta para humedad.'),
('metacrilato',  'Metacrilato (PMMA)',    'plastic', 'm2',  55.00, 1180, '#cfe6f2', 'Placa transparente de 5 mm.'),
('polipropileno','Polipropileno',         'plastic', 'm2',  28.00,  900, '#dcdcdc', 'Placa técnica ligera, reciclable.'),
('hpl',          'Laminado HPL',          'plastic', 'm2',  45.00, 1400, '#d9d4cc', 'Laminado de alta presión 0,8 mm sobre soporte.')
on conflict (slug) do nothing;

insert into public.finishes (slug, name, kind, sheen, color_hex, applies_to, ref_price_eur_m2) values
('barniz-mate',      'Barniz mate',              'varnish', 'matt',  null,      '{wood}',               9.00),
('barniz-satinado',  'Barniz satinado',          'varnish', 'satin', null,      '{wood}',               9.50),
('barniz-brillo',    'Barniz brillante',         'varnish', 'gloss', null,      '{wood}',              10.00),
('aceite-natural',   'Aceite natural',           'oil',     'matt',  null,      '{wood}',               8.00),
('lacado-blanco',    'Lacado blanco mate',       'paint',   'matt',  '#f4f4f2', '{wood,plastic}',      14.00),
('lacado-negro',     'Lacado negro mate',        'paint',   'matt',  '#1c1c1e', '{wood,metal,plastic}', 14.00),
('lacado-gris',      'Lacado gris perla',        'paint',   'satin', '#a9adb1', '{wood,metal,plastic}', 14.00),
('lacado-verde',     'Lacado verde salvia',      'paint',   'matt',  '#8aa38b', '{wood,plastic}',      15.00),
('lacado-azul',      'Lacado azul petróleo',     'paint',   'satin', '#2f5d6e', '{wood,metal,plastic}', 15.00),
('lacado-terracota', 'Lacado terracota',         'paint',   'matt',  '#b5603f', '{wood,plastic}',      15.00),
('pintura-metal-negro', 'Pintura epoxi negra',   'paint',   'matt',  '#161618', '{metal}',             12.00),
('anodizado-natural','Anodizado natural',        'anodized','satin', null,      '{metal}',             18.00),
('sin-acabado',      'Sin acabado (natural)',    'natural', null,    null,      '{wood,metal,plastic}',  0.00)
on conflict (slug) do nothing;
