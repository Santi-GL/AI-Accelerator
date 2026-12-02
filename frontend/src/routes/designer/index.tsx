/**
 * Panel del diseñador: lista de propuestas de diseño (peticiones de clientes)
 * con nombre de la propuesta, filtros por asignación y estado, y ordenación.
 */

import { useEffect, useMemo, useState } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { supabase } from '@/data/supabase';
import { FURNITURE_TYPES, STATUS_LABELS, card, field, useAuth } from '@/furniture/lib';
import {
  SORT_LABELS,
  STATUS_ORDER,
  countByStatus,
  displayName,
  filterRows,
  sortRows,
  type AssignFilter,
  type ListRow,
  type SortKey,
} from '@/furniture/listing';

export const Route = createFileRoute('/designer/')({
  component: RequestList,
});

function RequestList() {
  const { userId, role, loading: authLoading } = useAuth();
  const [rows, setRows] = useState<ListRow[]>([]);
  const [assign, setAssign] = useState<AssignFilter>('all');
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState<SortKey>('recent');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    supabase
      .from('quote_requests')
      .select('id,name,proposal_name,furniture_type,status,assigned_to,created_at')
      .order('created_at', { ascending: false })
      .then(({ data, error: loadError }) => {
        if (loadError) setError(loadError.message);
        else setRows((data ?? []) as ListRow[]);
        setLoading(false);
      });
  }, [userId]);

  const counts = useMemo(() => countByStatus(rows), [rows]);
  const visible = useMemo(
    () => sortRows(filterRows(rows, assign, status, userId), sort),
    [rows, assign, status, sort, userId]
  );

  if (authLoading) return <p>Cargando…</p>;
  if (!userId)
    return (
      <p>
        Esta zona es para el equipo. <Link to="/login" className="underline">Inicia sesión</Link>.
      </p>
    );
  if (role !== 'designer' && role !== 'admin' && role !== 'staff')
    return <p role="alert">Tu usuario no tiene acceso al panel.</p>;

  const assignFilters: [AssignFilter, string][] = [
    ['all', 'Todas'],
    ['unassigned', 'Sin asignar'],
    ['mine', 'Mías'],
  ];
  const statuses = [...STATUS_ORDER, ...Object.keys(counts).filter((s) => !STATUS_ORDER.includes(s))];
  const filtered = assign !== 'all' || status !== 'all';

  return (
    <section>
      <h1 className="text-2xl font-semibold">Propuestas de diseño</h1>
      <div className="my-3 flex flex-wrap items-end gap-3">
        <nav className="flex gap-2" aria-label="Filtros">
          {assignFilters.map(([key, label]) => (
            <Button
              key={key}
              size="sm"
              variant={assign === key ? 'default' : 'outline'}
              aria-pressed={assign === key}
              onClick={() => setAssign(key)}
            >
              {label}
            </Button>
          ))}
        </nav>
        <label className="text-sm">
          <span className="mr-1.5 font-semibold">Estado</span>
          <select className={`${field} w-auto`} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="all">Todos los estados ({rows.length})</option>
            {statuses.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s] ?? s} ({counts[s] ?? 0})
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mr-1.5 font-semibold">Ordenar por</span>
          <select className={`${field} w-auto`} value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
            {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
              <option key={k} value={k}>
                {SORT_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        {filtered && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setAssign('all');
              setStatus('all');
            }}
          >
            Quitar filtros
          </Button>
        )}
      </div>
      {!loading && !error && (
        <p className="mb-2 text-sm text-muted-foreground" aria-live="polite">
          {visible.length} de {rows.length} propuestas
        </p>
      )}
      {loading && <p>Cargando…</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {!loading && !error && visible.length === 0 && <p>No hay propuestas con estos filtros.</p>}
      <div className="grid gap-2.5">
        {visible.map((r) => (
          <Link key={r.id} to="/designer/$id" params={{ id: r.id }} className={`${card} block hover:bg-muted`}>
            <strong>{displayName(r)}</strong>
            <span className="float-right">{STATUS_LABELS[r.status] ?? r.status}</span>
            <div className="text-sm text-muted-foreground">
              {FURNITURE_TYPES[r.furniture_type] ?? r.furniture_type}
              {r.proposal_name?.trim() ? ` · cliente: ${r.name}` : ''} ·{' '}
              {new Date(r.created_at).toLocaleDateString('es-ES')} ·{' '}
              {r.assigned_to ? (r.assigned_to === userId ? 'asignada a ti' : 'asignada') : 'sin asignar'}
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
