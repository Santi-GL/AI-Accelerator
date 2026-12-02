-- Las indicaciones opcionales del diseñador y la decisión de aprobación se guardaban solo
-- dentro del texto de la pregunta del agente (agent_runs.question) y `sketches.instructions`
-- quedaba siempre vacío. Ahora son datos estructurados y consultables:
--   agent_runs.instructions     indicaciones que escribió el diseñador al pedir la propuesta
--   sketches.instructions       copia en la propuesta guardada (ya existía, nunca se rellenaba)
--   sketches.agent_run_id       qué ejecución del agente produjo cada versión
--   sketches.review_comment     comentario del diseñador al aprobar (ya existía, nunca se rellenaba)
--   sketches.approved_by / _at  quién aprobó y cuándo

alter table public.agent_runs
  add column if not exists instructions text
  check (instructions is null or char_length(instructions) <= 2000);

alter table public.sketches
  add column if not exists agent_run_id uuid references public.agent_runs (id) on delete set null,
  add column if not exists approved_by uuid references public.profiles (id) on delete set null,
  add column if not exists approved_at timestamptz;

create index if not exists sketches_agent_run_idx on public.sketches (agent_run_id);

-- Rellena lo ya guardado: las indicaciones viven dentro de <designer_instructions> en la pregunta.
update public.agent_runs
set instructions = nullif(btrim(substring(question from '<designer_instructions>\s*(.*?)\s*</designer_instructions>')), '')
where instructions is null and question like '%<designer_instructions>%';

update public.sketches s
set agent_run_id = r.id, instructions = coalesce(s.instructions, r.instructions)
from public.agent_runs r
where s.agent_run_id is null
  and r.agent = 'furniture_designer'
  and r.quote_request_id = s.quote_request_id
  and r.created_at <= s.created_at
  and r.id = (
    select r2.id from public.agent_runs r2
    where r2.agent = 'furniture_designer' and r2.quote_request_id = s.quote_request_id and r2.created_at <= s.created_at
    order by r2.created_at desc limit 1
  );
