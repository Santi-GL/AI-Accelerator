-- Basic data of a made-to-measure design request: customer email, name, address, design description, material.
alter table public.quote_requests add column if not exists address text not null default '';
alter table public.quote_requests add column if not exists material text not null default '';

alter table public.quote_requests drop constraint if exists quote_requests_address_len;
alter table public.quote_requests add constraint quote_requests_address_len check (char_length(address) <= 300);
alter table public.quote_requests drop constraint if exists quote_requests_material_len;
alter table public.quote_requests add constraint quote_requests_material_len check (char_length(material) <= 200);

-- Anonymous inserts must now include address and material
drop policy if exists "quote_requests_public_insert" on public.quote_requests;
create policy "quote_requests_public_insert" on public.quote_requests for insert to anon, authenticated
  with check (
    status = 'new'
    and internal_notes is null
    and assigned_to is null
    and char_length(address) between 1 and 300
    and char_length(material) between 1 and 200
  );
