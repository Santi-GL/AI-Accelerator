-- Designer role, request assignment and AI-generated sketches.

-- 1) Roles: staff | designer | admin
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('staff', 'designer', 'admin'));

create or replace function public.is_designer()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role in ('designer', 'admin'));
$$;

-- Any internal team member (staff, designer or admin)
create or replace function public.is_team()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role in ('staff', 'designer', 'admin'));
$$;

-- Nobody can change their own role (an admin must change someone else's)
create or replace function public.prevent_self_role_change()
returns trigger
language plpgsql
as $$
begin
  if new.role is distinct from old.role and auth.uid() is not null and auth.uid() = new.id then
    raise exception 'You cannot change your own role';
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_prevent_self_role_change on public.profiles;
create trigger profiles_prevent_self_role_change before update on public.profiles
  for each row execute function public.prevent_self_role_change();

-- 2) Quote requests: assignment + new statuses
alter table public.quote_requests add column if not exists assigned_to uuid references public.profiles (id) on delete set null;
alter table public.quote_requests drop constraint if exists quote_requests_status_check;
alter table public.quote_requests add constraint quote_requests_status_check
  check (status in ('new', 'in_design', 'sketch_ready', 'contacted', 'quoted', 'won', 'lost'));
create index if not exists quote_requests_assigned_idx on public.quote_requests (assigned_to);

-- Team members (staff, designer, admin) read and update requests
drop policy if exists "quote_requests_staff_select" on public.quote_requests;
drop policy if exists "quote_requests_staff_update" on public.quote_requests;
create policy "quote_requests_team_select" on public.quote_requests for select to authenticated
  using (public.is_team());
create policy "quote_requests_team_update" on public.quote_requests for update to authenticated
  using (public.is_team()) with check (public.is_team());

-- 3) Sketches (written by the generate-sketch Edge Function with the service role)
create table if not exists public.sketches (
  id uuid primary key default gen_random_uuid(),
  quote_request_id uuid not null references public.quote_requests (id) on delete cascade,
  version int not null check (version > 0),
  status text not null default 'running' check (status in ('running', 'ready', 'failed')),
  review_status text not null default 'pending' check (review_status in ('pending', 'approved', 'rejected')),
  instructions text check (instructions is null or char_length(instructions) <= 2000),
  review_comment text check (review_comment is null or char_length(review_comment) <= 2000),
  svg text,
  provider text,
  model text,
  error text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (quote_request_id, version)
);
create index if not exists sketches_request_idx on public.sketches (quote_request_id, version desc);
create trigger sketches_set_updated_at before update on public.sketches
  for each row execute function public.set_updated_at();

alter table public.sketches enable row level security;

create policy "sketches_team_select" on public.sketches for select to authenticated
  using (public.is_team());
create policy "sketches_designer_review" on public.sketches for update to authenticated
  using (public.is_designer()) with check (public.is_designer());

-- Only review fields may be changed from the client; everything else is written by the function
revoke all on public.sketches from anon, authenticated;
grant select on public.sketches to authenticated;
grant update (review_status, review_comment) on public.sketches to authenticated;
