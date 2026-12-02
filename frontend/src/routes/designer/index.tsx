/**
 * Panel del diseñador: lista de peticiones de clientes con filtros.
 */

import { useEffect, useState } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { supabase } from '@/data/supabase';
import { FURNITURE_TYPES, STATUS_LABELS, card, useAuth } from '@/furniture/lib';

export const Route = createFileRoute('/designer/')({
  component: RequestList,
});

type Row = {
  id: string;
  name: string;
  furniture_type: string;
  status: string;
  assigned_to: string | null;
  created_at: string;
};

type Filter = 'all' | 'unassigned' | 'mine';

function RequestList() {
  const { userId, role, loading: authLoading } = useAuth();
  const [rows, setRows] = useState<Row[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    supabase
      .from('quote_requests')
      .select('id,name,furniture_type,status,assigned_to,created_at')
      .order('created_at', { ascending: false })
      .then(({ data, error: loadError }) => {
        if (loadError) setError(loadError.message);
        else setRows((data ?? []) as Row[]);
        setLoading(false);
      });
  }, [userId]);

  if (authLoading) return <p>Cargando…</p>;
  if (!userId)
    return (
      <p>
        Esta zona es para el equipo. <Link to="/login" className="underline">Inicia sesión</Link>.
      </p>
    );
  if (role !== 'designer' && role !== 'admin' && role !== 'staff')
    return <p role="alert">Tu usuario no tiene acceso al panel.</p>;

  const visible = rows.filter((r) =>
    filter === 'unassigned' ? !r.assigned_to : filter === 'mine' ? r.assigned_to === userId : true
  );
  const filters: [Filter, string][] = [
    ['all', 'Todas'],
    ['unassigned', 'Sin asignar'],
    ['mine', 'Mías'],
  ];

  return (
    <section>
      <h1 className="text-2xl font-semibold">Peticiones de clientes</h1>
      <nav className="my-3 flex gap-2" aria-label="Filtros">
        {filters.map(([key, label]) => (
          <Button
            key={key}
            size="sm"
            variant={filter === key ? 'default' : 'outline'}
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
          >
            {label}
          </Button>
        ))}
      </nav>
      {loading && <p>Cargando…</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {!loading && !error && visible.length === 0 && <p>No hay peticiones.</p>}
      <div className="grid gap-2.5">
        {visible.map((r) => (
          <Link key={r.id} to="/designer/$id" params={{ id: r.id }} className={`${card} block hover:bg-muted`}>
            <strong>{FURNITURE_TYPES[r.furniture_type] ?? r.furniture_type}</strong> · {r.name}
            <span className="float-right">{STATUS_LABELS[r.status] ?? r.status}</span>
            <div className="text-sm text-muted-foreground">
              {new Date(r.created_at).toLocaleDateString('es-ES')} ·{' '}
              {r.assigned_to ? (r.assigned_to === userId ? 'asignada a ti' : 'asignada') : 'sin asignar'}
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
