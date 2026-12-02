-- Core schema: staff profiles, finished-furniture catalogue, made-to-measure portfolio, quote requests.

create extension if not exists pgcrypto;

-- Shared updated_at trigger
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Staff profiles (one per auth user)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text,
  role text not null default 'staff' check (role in ('staff', 'admin')),
  created_at timestamptz not null default now()
);

-- Auto-create a profile for every new auth user
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', new.email))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Finished furniture catalogue (ready to sell)
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text,
  category text not null check (category in ('dining', 'living', 'bedroom', 'office', 'storage', 'kitchen', 'other')),
  materials text,
  width_cm int check (width_cm > 0),
  height_cm int check (height_cm > 0),
  depth_cm int check (depth_cm > 0),
  price numeric(10, 2) not null check (price >= 0),
  currency text not null default 'EUR',
  stock int not null default 0 check (stock >= 0),
  is_featured boolean not null default false,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists products_category_idx on public.products (category) where is_published;
create trigger products_set_updated_at before update on public.products
  for each row execute function public.set_updated_at();

create table if not exists public.product_images (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  image_url text not null,
  storage_path text,
  alt_text text,
  source text not null default 'Unsplash',
  position int not null default 0
);
create index if not exists product_images_product_idx on public.product_images (product_id, position);

-- Portfolio of made-to-measure work already delivered
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  furniture_type text not null check (furniture_type in ('kitchen', 'wardrobe', 'living', 'office', 'bedroom', 'other')),
  materials text,
  lead_time_weeks int check (lead_time_weeks > 0),
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger projects_set_updated_at before update on public.projects
  for each row execute function public.set_updated_at();

create table if not exists public.project_images (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  image_url text not null,
  storage_path text,
  alt_text text,
  source text not null default 'Unsplash',
  position int not null default 0
);
create index if not exists project_images_project_idx on public.project_images (project_id, position);

-- Quote requests (made-to-measure enquiries; later handled by an agent)
create table if not exists public.quote_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254),
  phone text check (phone is null or char_length(phone) <= 40),
  furniture_type text not null check (furniture_type in ('kitchen', 'wardrobe', 'living', 'office', 'bedroom', 'other')),
  description text not null check (char_length(description) between 1 and 4000),
  status text not null default 'new' check (status in ('new', 'contacted', 'quoted', 'won', 'lost')),
  internal_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists quote_requests_status_idx on public.quote_requests (status, created_at desc);
create trigger quote_requests_set_updated_at before update on public.quote_requests
  for each row execute function public.set_updated_at();
