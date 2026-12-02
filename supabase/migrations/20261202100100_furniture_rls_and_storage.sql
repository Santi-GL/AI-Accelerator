-- Row Level Security: public reads published catalogue; anonymous can only INSERT quote requests; staff manage everything.

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role in ('staff', 'admin'));
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

alter table public.profiles enable row level security;
alter table public.products enable row level security;
alter table public.product_images enable row level security;
alter table public.projects enable row level security;
alter table public.project_images enable row level security;
alter table public.quote_requests enable row level security;

-- profiles: own row readable; admins manage all
create policy "profiles_select_own" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
create policy "profiles_admin_all" on public.profiles for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- products
create policy "products_public_read" on public.products for select to anon, authenticated
  using (is_published or public.is_staff());
create policy "products_staff_write" on public.products for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

create policy "product_images_public_read" on public.product_images for select to anon, authenticated
  using (public.is_staff() or exists (select 1 from public.products p where p.id = product_id and p.is_published));
create policy "product_images_staff_write" on public.product_images for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

-- projects
create policy "projects_public_read" on public.projects for select to anon, authenticated
  using (is_published or public.is_staff());
create policy "projects_staff_write" on public.projects for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

create policy "project_images_public_read" on public.project_images for select to anon, authenticated
  using (public.is_staff() or exists (select 1 from public.projects p where p.id = project_id and p.is_published));
create policy "project_images_staff_write" on public.project_images for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

-- quote_requests: anonymous may only insert a fresh 'new' request; never read
create policy "quote_requests_public_insert" on public.quote_requests for insert to anon, authenticated
  with check (status = 'new' and internal_notes is null);
create policy "quote_requests_staff_select" on public.quote_requests for select to authenticated
  using (public.is_staff());
create policy "quote_requests_staff_update" on public.quote_requests for update to authenticated
  using (public.is_staff()) with check (public.is_staff());
create policy "quote_requests_staff_delete" on public.quote_requests for delete to authenticated
  using (public.is_admin());

-- Table privileges (RLS still applies on top)
revoke all on public.quote_requests, public.profiles from anon;
grant insert on public.quote_requests to anon;
grant select on public.products, public.product_images, public.projects, public.project_images to anon;

-- Storage bucket for images uploaded by staff (public read, staff write; 5 MB, images only)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('catalog-images', 'catalog-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "catalog_images_public_read" on storage.objects for select to anon, authenticated
  using (bucket_id = 'catalog-images');
create policy "catalog_images_staff_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'catalog-images' and public.is_staff());
create policy "catalog_images_staff_update" on storage.objects for update to authenticated
  using (bucket_id = 'catalog-images' and public.is_staff());
create policy "catalog_images_staff_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'catalog-images' and public.is_staff());
