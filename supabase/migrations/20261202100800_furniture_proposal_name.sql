-- Nombre de la propuesta de diseño: lo pone el diseñador asignado (o un admin).
-- Se aplica en la base de datos, no solo en la interfaz.

alter table public.quote_requests
  add column if not exists proposal_name text
  check (proposal_name is null or char_length(btrim(proposal_name)) between 1 and 120);

-- Quien edita el nombre: solo el diseñador asignado o un admin (el rol de servicio no tiene restricción).
create or replace function public.guard_quote_request_assignment()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if new.assigned_to is distinct from old.assigned_to then
    if old.assigned_to is not null then
      raise exception 'Esta petición ya está asignada a otra persona';
    end if;
    if new.assigned_to is distinct from auth.uid() or not public.is_designer() then
      raise exception 'Solo un diseñador puede asignarse una petición';
    end if;
  end if;
  if new.proposal_name is distinct from old.proposal_name
     and old.assigned_to is distinct from auth.uid() then
    raise exception 'Solo el diseñador asignado puede poner nombre a la propuesta';
  end if;
  return new;
end;
$$;

-- Un visitante anónimo (el formulario del cliente) nunca fija el nombre de la propuesta.
create or replace function public.clear_anon_proposal_name()
returns trigger
language plpgsql
as $$
begin
  if auth.role() = 'anon' then
    new.proposal_name := null;
  end if;
  return new;
end;
$$;

drop trigger if exists quote_requests_clear_proposal_name on public.quote_requests;
create trigger quote_requests_clear_proposal_name before insert on public.quote_requests
  for each row execute function public.clear_anon_proposal_name();
