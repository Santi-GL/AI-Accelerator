/**
 * Piezas comunes de la parte "muebles a medida": autenticación con rol,
 * etiquetas en español y tipos de la propuesta del agente.
 */

import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/data/supabase';

export type Role = 'staff' | 'designer' | 'admin';

export function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (!data.session) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      if (!next) {
        setRole(null);
        setLoading(false);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) return;
    supabase
      .from('profiles')
      .select('role')
      .eq('id', userId)
      .maybeSingle()
      .then(({ data }) => {
        setRole((data?.role as Role) ?? null);
        setLoading(false);
      });
  }, [userId]);

  return { session, role, loading, userId, token: session?.access_token };
}

export const FURNITURE_TYPES: Record<string, string> = {
  kitchen: 'Cocina',
  wardrobe: 'Armario / vestidor',
  living: 'Salón',
  office: 'Oficina',
  bedroom: 'Dormitorio',
  other: 'Otro',
};

export const STATUS_LABELS: Record<string, string> = {
  new: 'Nueva',
  in_design: 'En diseño',
  sketch_ready: 'Propuesta lista',
  contacted: 'Contactado',
  quoted: 'Presupuestado',
  won: 'Ganada',
  lost: 'Perdida',
};

export const RUN_STATUS_LABELS: Record<string, string> = {
  running: 'El agente está trabajando…',
  awaiting_approval: 'Esperando tu aprobación',
  completed: 'Terminado',
  failed: 'Falló',
};

export type Design = {
  overall: { width_cm: number; height_cm: number; depth_cm: number };
  parts: { name: string; group: string; size_cm: number[]; position_cm: number[] }[];
};

export type BudgetItem = {
  concept: string;
  quantity: number;
  unit: string;
  unit_price: number;
  source_url: string | null;
  estimated: boolean;
  note?: string;
};

export type BudgetData = {
  currency?: string;
  items: BudgetItem[] | null;
  subtotal?: number | null;
  contingency_pct: number | null;
  total?: number | null;
  assumptions: string[] | null;
  sources: { url: string; title: string }[] | null;
  confidence: 'low' | 'medium' | 'high' | null;
};

export type SketchRow = {
  id: string;
  version: number;
  status: string;
  review_status: string;
  review_comment: string | null;
  instructions: string | null;
  svg: string | null;
  design_json: Design | null;
};

export function svgSrc(svg: string) {
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

export const eur = (n: number | null | undefined, currency = 'EUR') =>
  n === null || n === undefined
    ? '—'
    : Number(n).toLocaleString('es-ES', { style: 'currency', currency });

/** Campo de formulario con el aspecto del tema. */
export const field =
  'w-full rounded-md border border-input bg-background px-3 py-2 text-sm ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export const card = 'rounded-lg border bg-card p-4';
