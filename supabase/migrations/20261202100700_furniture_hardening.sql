-- Endurecimiento tras la revisión independiente de las pruebas.
--
-- 1. Quien se registra con la clave anónima nacía con rol `staff`, y `staff` pertenece a
--    `is_team()`: podía leer los datos de todos los clientes. El alta pasa a rol `customer`,
--    que no está en ninguna política del equipo.
-- 2. Una petición ya asignada no la puede reasignar otra persona (solo administración), y
--    solo un diseñador puede asignarse una.
-- 3. A lo sumo una ejecución activa del agente diseñador por petición, garantizado por la base
--    (la comprobación de la API sola tiene una carrera entre dos clics).

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('customer', 'staff', 'designer', 'admin'));
alter table public.profiles alter column role set default 'customer';

create or replace function public.guard_quote_request_assignment()
returns trigger
language plpgsql
as $$
begin
  -- Rol de servicio (sin sesión) y administración: sin restricción.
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
  return new;
end;
$$;

drop trigger if exists quote_requests_guard_assignment on public.quote_requests;
create trigger quote_requests_guard_assignment before update on public.quote_requests
  for each row execute function public.guard_quote_request_assignment();

-- Ejecuciones activas duplicadas de antes de este índice: se dejan fallidas todas salvo la última.
update public.agent_runs r
set status = 'failed', error = coalesce(error, 'Cerrada automáticamente: había otra ejecución activa para la misma petición')
where agent = 'furniture_designer'
  and status in ('running', 'awaiting_approval')
  and exists (
    select 1 from public.agent_runs n
    where n.agent = 'furniture_designer' and n.quote_request_id = r.quote_request_id
      and n.status in ('running', 'awaiting_approval') and n.created_at > r.created_at
  );

create unique index if not exists agent_runs_one_active_per_request
  on public.agent_runs (quote_request_id)
  where agent = 'furniture_designer' and status in ('running', 'awaiting_approval');
