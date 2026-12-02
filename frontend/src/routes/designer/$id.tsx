/**
 * Detalle de una petición: asignársela, pedir una propuesta al agente,
 * seguir su progreso y APROBAR o RECHAZAR lo que propone.
 *
 * Nada se guarda hasta que el diseñador aprueba: la propuesta pendiente vive en
 * `agent_approvals` (argumentos de `propose_design`) y solo al aprobar la guarda
 * el worker en `sketches` y `budgets`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { supabase } from '@/data/supabase';
import { decideToolCall, startFurnitureRun } from '@/data/agentApi';
import Proposal from '@/furniture/Proposal';
import {
  FURNITURE_TYPES,
  RUN_STATUS_LABELS,
  STATUS_LABELS,
  card,
  field,
  useAuth,
  type BudgetData,
  type Design,
  type SketchRow,
} from '@/furniture/lib';

export const Route = createFileRoute('/designer/$id')({
  component: RequestDetail,
});

type RequestRow = {
  id: string;
  name: string;
  email: string;
  address: string;
  proposal_name: string | null;
  material: string;
  furniture_type: string;
  description: string;
  status: string;
  assigned_to: string | null;
  materials: { name: string; color_hex: string } | null;
  finishes: { name: string; color_hex: string | null } | null;
};

type RunRow = { id: string; status: string; error: string | null; created_at: string };

type Approval = {
  tool_call_id: string;
  arguments: { svg?: string; design?: Design; budget?: BudgetData };
};

const TOOL_LABELS: Record<string, string> = {
  get_quote_request: 'Leyó la petición',
  get_reference_catalog: 'Consultó el catálogo de referencia',
  compute_quantities: 'Calculó cantidades',
  search_material_prices: 'Buscó precios en la web',
  propose_design: 'Preparó la propuesta',
};

const ACTIVE = ['running', 'awaiting_approval'];

function RequestDetail() {
  const { id } = Route.useParams();
  const { userId, token, role, loading: authLoading } = useAuth();

  const [req, setReq] = useState<RequestRow | null>(null);
  const [sketches, setSketches] = useState<SketchRow[]>([]);
  const [budgets, setBudgets] = useState<Record<string, BudgetData>>({});
  const [run, setRun] = useState<RunRow | null>(null);
  const [steps, setSteps] = useState<string[]>([]);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [instructions, setInstructions] = useState('');
  const [comment, setComment] = useState('');
  const [proposalName, setProposalName] = useState('');
  const [nameSaved, setNameSaved] = useState(false);
  const nameDirty = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const [r, s, runs] = await Promise.all([
      supabase
        .from('quote_requests')
        .select('*, materials(name,color_hex), finishes(name,color_hex)')
        .eq('id', id)
        .maybeSingle(),
      supabase.from('sketches').select('*').eq('quote_request_id', id).order('version', { ascending: false }),
      supabase
        .from('agent_runs')
        .select('id,status,error,created_at')
        .eq('quote_request_id', id)
        .order('created_at', { ascending: false })
        .limit(1),
    ]);
    const loaded = (r.data as unknown as RequestRow) ?? null;
    setReq(loaded);
    // no pisa lo que se está escribiendo mientras el agente refresca cada 3 s
    setProposalName((current) => (current === '' && !nameDirty.current ? loaded?.proposal_name ?? '' : current));

    const list = (s.data ?? []) as SketchRow[];
    setSketches(list);
    if (list.length) {
      const b = await supabase.from('budgets').select('*').in('sketch_id', list.map((x) => x.id));
      setBudgets(
        Object.fromEntries(((b.data ?? []) as (BudgetData & { sketch_id: string })[]).map((x) => [x.sketch_id, x]))
      );
    }

    const latest = ((runs.data ?? []) as RunRow[])[0] ?? null;
    setRun(latest);
    if (latest && ACTIVE.includes(latest.status)) {
      const [messages, pending] = await Promise.all([
        supabase
          .from('agent_messages')
          .select('tool_name,seq')
          .eq('run_id', latest.id)
          .eq('role', 'tool')
          .order('seq'),
        supabase
          .from('agent_approvals')
          .select('tool_call_id,arguments')
          .eq('run_id', latest.id)
          .eq('status', 'pending')
          .limit(1),
      ]);
      setSteps(((messages.data ?? []) as { tool_name: string | null }[]).map((m) => m.tool_name ?? ''));
      setApproval(((pending.data ?? []) as Approval[])[0] ?? null);
    } else {
      setSteps([]);
      setApproval(null);
    }
    setLoading(false);
  }, [id]);

  useEffect(() => {
    if (userId) load();
  }, [userId, load]);

  // Mientras el agente trabaja o espera, se consulta el estado cada 3 s.
  const active = run !== null && ACTIVE.includes(run.status);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, [active, load]);

  async function saveName() {
    setError(null);
    const name = proposalName.trim();
    const { error: updateError } = await supabase
      .from('quote_requests')
      .update({ proposal_name: name || null })
      .eq('id', id);
    if (updateError) setError(updateError.message);
    else {
      nameDirty.current = false;
      setNameSaved(true);
    }
    await load();
  }

  async function assignToMe() {
    setError(null);
    const { error: updateError } = await supabase
      .from('quote_requests')
      .update({ assigned_to: userId, status: 'in_design' })
      .eq('id', id);
    if (updateError) setError(updateError.message);
    await load();
  }

  async function generate() {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      await startFurnitureRun({ quote_request_id: id, instructions: instructions.trim() || undefined }, token);
      setInstructions('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
    setBusy(false);
    await load();
  }

  async function decide(approved: boolean) {
    if (!token || !run || !approval) return;
    setBusy(true);
    setError(null);
    try {
      await decideToolCall(
        run.id,
        { tool_call_id: approval.tool_call_id, approved, comment: comment.trim() || undefined },
        token
      );
      setComment('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
    setBusy(false);
    await load();
  }

  if (authLoading || (userId && loading)) return <p>Cargando…</p>;
  if (!userId)
    return (
      <p>
        Esta zona es para el equipo. <Link to="/login" className="underline">Inicia sesión</Link>.
      </p>
    );
  if (!req)
    return (
      <p>
        Petición no encontrada. <Link to="/designer" className="underline">Volver</Link>
      </p>
    );

  const mine = req.assigned_to === userId || role === 'admin';
  const color = req.finishes?.color_hex ?? req.materials?.color_hex ?? '#c8a27a';

  return (
    <section className="space-y-4">
      <p>
        <Link to="/designer" className="underline">← Todas las peticiones</Link>
      </p>
      <h1 className="text-2xl font-semibold">
        {req.proposal_name?.trim() ? req.proposal_name.trim() : `${FURNITURE_TYPES[req.furniture_type] ?? req.furniture_type}: ${req.name}`}
      </h1>
      {req.proposal_name?.trim() && (
        <p className="text-sm text-muted-foreground">
          {FURNITURE_TYPES[req.furniture_type] ?? req.furniture_type} · cliente: {req.name}
        </p>
      )}
      {mine && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void saveName();
          }}
        >
          <div className="min-w-[16rem] flex-1">
            <label className="mb-1 block text-sm font-semibold" htmlFor="proposal-name">
              Nombre de la propuesta
            </label>
            <input
              id="proposal-name"
              className={field}
              maxLength={120}
              placeholder="p. ej. Armario nórdico sala"
              value={proposalName}
              onChange={(e) => {
                nameDirty.current = true;
                setNameSaved(false);
                setProposalName(e.target.value);
              }}
            />
          </div>
          <Button type="submit" variant="outline">Guardar nombre</Button>
          {nameSaved && <span role="status" className="text-sm">Nombre guardado.</span>}
        </form>
      )}

      <div className={`${card} space-y-1.5 text-sm`}>
        <p><strong>Estado:</strong> {STATUS_LABELS[req.status] ?? req.status}</p>
        <p><strong>Email:</strong> {req.email}</p>
        <p><strong>Dirección:</strong> {req.address || '—'}</p>
        <p>
          <strong>Material:</strong> {req.material || '—'}
          {req.finishes ? ` · acabado ${req.finishes.name}` : ''}
        </p>
        <p className="whitespace-pre-wrap"><strong>Descripción:</strong> {req.description}</p>
      </div>

      {error && <p role="alert" className="text-destructive">{error}</p>}

      {!req.assigned_to && <Button onClick={assignToMe}>Asignármela</Button>}
      {req.assigned_to && !mine && <p>Asignada a otra persona.</p>}

      {mine && !active && (
        <div>
          <label className="mb-1 block text-sm font-semibold" htmlFor="instructions">
            Indicaciones para el agente (opcional)
          </label>
          <textarea
            id="instructions"
            className={field}
            rows={3}
            maxLength={2000}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Medidas, estilo, detalles a tener en cuenta…"
          />
          <p className="mt-2">
            <Button onClick={generate} disabled={busy}>
              {busy ? 'Iniciando…' : sketches.length ? 'Generar otra propuesta' : 'Generar propuesta'}
            </Button>
          </p>
        </div>
      )}

      {run && (
        <div className={card} aria-live="polite">
          <p className="font-semibold">
            Agente: {RUN_STATUS_LABELS[run.status] ?? run.status}
          </p>
          {run.status === 'running' && (
            <ul className="mt-1 text-sm text-muted-foreground">
              {steps.map((tool, i) => (
                <li key={i}>✓ {TOOL_LABELS[tool] ?? tool}</li>
              ))}
              <li>… trabajando (puede tardar uno o dos minutos)</li>
            </ul>
          )}
          {run.status === 'failed' && (
            <p role="alert" className="mt-1 text-sm text-destructive">
              {run.error ?? 'El agente no pudo terminar.'}
            </p>
          )}
        </div>
      )}

      {approval && mine && (
        <article className={`${card} border-2 border-primary`} aria-label="Propuesta pendiente de aprobación">
          <h2 className="text-lg font-semibold">Propuesta pendiente de tu aprobación</h2>
          <p className="text-sm text-muted-foreground">
            No se guarda nada hasta que apruebes. Si la rechazas, tu comentario le llega al agente
            para que la corrija.
          </p>
          <Proposal
            svg={approval.arguments.svg}
            design={approval.arguments.design}
            budget={approval.arguments.budget}
            color={color}
            title={`${FURNITURE_TYPES[req.furniture_type] ?? req.furniture_type} de ${req.name}`}
          />
          <label className="mb-1 mt-3 block text-sm font-semibold" htmlFor="comment">
            Comentario (opcional al aprobar, útil al rechazar)
          </label>
          <input
            id="comment"
            className={field}
            maxLength={2000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Ej.: el cajón es demasiado profundo"
          />
          <p className="mt-3 flex gap-2">
            <Button onClick={() => decide(true)} disabled={busy}>Aprobar y guardar</Button>
            <Button variant="outline" onClick={() => decide(false)} disabled={busy}>
              Rechazar y pedir cambios
            </Button>
          </p>
        </article>
      )}

      <h2 className="text-lg font-semibold">Propuestas guardadas</h2>
      {sketches.length === 0 && <p>Todavía no hay propuestas guardadas.</p>}
      <div className="grid gap-4">
        {sketches.map((s) => (
          <article key={s.id} className={card}>
            <strong>Versión {s.version}</strong> ·{' '}
            {s.review_status === 'approved' ? 'Aprobada' : s.review_status === 'rejected' ? 'Rechazada' : 'Pendiente'}
            {s.instructions && (
              <div className="text-sm text-muted-foreground">Indicaciones: {s.instructions}</div>
            )}
            {s.review_comment && (
              <div className="text-sm text-muted-foreground">Comentario al aprobar: {s.review_comment}</div>
            )}
            <Proposal
              svg={s.svg}
              design={s.design_json}
              budget={budgets[s.id]}
              color={color}
              title={`versión ${s.version}`}
            />
          </article>
        ))}
      </div>
    </section>
  );
}
