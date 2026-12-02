-- Furniture designer agent: link runs to quote requests, keep the approval
-- comment, make results agent-written only, and keep customer data out of the
-- anonymously readable agent tables.
-- See docs/specs/2026-12-02-disenador-muebles-agente.md and ADR-0001.

alter table public.agent_runs
  add column if not exists quote_request_id uuid references public.quote_requests (id) on delete set null;
create index if not exists agent_runs_quote_request_idx on public.agent_runs (quote_request_id);

-- A human's reason for rejecting a proposal; the agent reads it on the next round.
alter table public.agent_approvals add column if not exists comment text
  check (comment is null or char_length(comment) <= 2000);

-- Sketches are now written only by the agent's propose_design tool (service role)
-- after a human approval, so the old client-side review path is closed.
drop policy if exists "sketches_designer_review" on public.sketches;
revoke update on public.sketches from authenticated;

-- The template lets the anon key read every agent run. Furniture runs carry
-- customer email and address in their transcript, so those rows are readable by
-- the internal team only; every other agent keeps the template's behaviour.
drop policy if exists agent_runs_read on public.agent_runs;
drop policy if exists agent_messages_read on public.agent_messages;
drop policy if exists agent_approvals_read on public.agent_approvals;

create policy agent_runs_read on public.agent_runs for select to anon, authenticated
  using (agent <> 'furniture_designer' or public.is_team());
create policy agent_messages_read on public.agent_messages for select to anon, authenticated
  using (exists (
    select 1 from public.agent_runs r
    where r.id = agent_messages.run_id and (r.agent <> 'furniture_designer' or public.is_team())
  ));
create policy agent_approvals_read on public.agent_approvals for select to anon, authenticated
  using (exists (
    select 1 from public.agent_runs r
    where r.id = agent_approvals.run_id and (r.agent <> 'furniture_designer' or public.is_team())
  ));

notify pgrst, 'reload schema';
