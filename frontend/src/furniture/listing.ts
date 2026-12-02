/** Filtrado y ordenación de la lista de propuestas de diseño (lógica pura, sin React). */

export type ListRow = {
  id: string;
  name: string;
  proposal_name: string | null;
  furniture_type: string;
  status: string;
  assigned_to: string | null;
  created_at: string;
};

export type AssignFilter = 'all' | 'unassigned' | 'mine';
export type SortKey = 'recent' | 'oldest' | 'status' | 'name';

/** Orden del ciclo de vida de una petición. */
export const STATUS_ORDER = ['new', 'in_design', 'sketch_ready', 'contacted', 'quoted', 'won', 'lost'];

export const SORT_LABELS: Record<SortKey, string> = {
  recent: 'Más recientes',
  oldest: 'Más antiguas',
  status: 'Estado',
  name: 'Nombre',
};

/** Lo que se enseña como título: el nombre de la propuesta o, si no tiene, el del cliente. */
export const displayName = (r: ListRow) => (r.proposal_name?.trim() ? r.proposal_name.trim() : r.name);

export function filterRows(rows: ListRow[], assign: AssignFilter, status: string, userId: string | null): ListRow[] {
  return rows.filter(
    (r) =>
      (assign === 'unassigned' ? !r.assigned_to : assign === 'mine' ? r.assigned_to === userId : true) &&
      (status === 'all' || r.status === status)
  );
}

const rank = (s: string) => {
  const i = STATUS_ORDER.indexOf(s);
  return i === -1 ? STATUS_ORDER.length : i; // estados desconocidos, al final
};

export function sortRows(rows: ListRow[], key: SortKey): ListRow[] {
  const byDate = (a: ListRow, b: ListRow) => Date.parse(b.created_at) - Date.parse(a.created_at);
  const sorted = [...rows];
  sorted.sort((a, b) => {
    switch (key) {
      case 'oldest':
        return -byDate(a, b);
      case 'status':
        return rank(a.status) - rank(b.status) || byDate(a, b);
      case 'name':
        return displayName(a).localeCompare(displayName(b), 'es', { sensitivity: 'base' }) || byDate(a, b);
      default:
        return byDate(a, b);
    }
  });
  return sorted;
}

export function countByStatus(rows: ListRow[]): Record<string, number> {
  return rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {});
}
