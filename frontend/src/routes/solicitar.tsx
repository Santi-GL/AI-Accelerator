/**
 * Formulario público: el cliente pide un mueble a medida.
 * Escribe en `quote_requests` con la clave anónima (RLS solo permite insertar
 * peticiones nuevas y sin asignar).
 */

import { useEffect, useState, type FormEvent } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { supabase } from '@/data/supabase';
import { FURNITURE_TYPES, field } from '@/furniture/lib';

export const Route = createFileRoute('/solicitar')({
  component: RequestForm,
});

type Material = { id: string; name: string; category: 'wood' | 'metal' | 'plastic' };
type Finish = { id: string; name: string; applies_to: string[] };

const CATEGORY_LABELS: Record<string, string> = { wood: 'Madera', metal: 'Metal', plastic: 'Plástico' };

function RequestForm() {
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [finishes, setFinishes] = useState<Finish[]>([]);
  const [materialId, setMaterialId] = useState('');
  const [finishId, setFinishId] = useState('');

  useEffect(() => {
    Promise.all([
      supabase.from('materials').select('id,name,category').eq('is_active', true).order('category').order('name'),
      supabase.from('finishes').select('id,name,applies_to').eq('is_active', true).order('name'),
    ]).then(([m, f]) => {
      setMaterials((m.data ?? []) as Material[]);
      setFinishes((f.data ?? []) as Finish[]);
    });
  }, []);

  const material = materials.find((m) => m.id === materialId);
  const availableFinishes = material ? finishes.filter((f) => f.applies_to.includes(material.category)) : [];

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    if (form.get('website')) return; // señuelo anti-spam: una persona no lo rellena
    const value = (key: string) => String(form.get(key) ?? '').trim();
    const payload = {
      name: value('name'),
      email: value('email'),
      address: value('address'),
      furniture_type: value('furniture_type'),
      description: value('description'),
      material: material?.name ?? '',
      material_id: materialId || null,
      finish_id: finishId || null,
    };
    if (!payload.name || !payload.email || !payload.address || !payload.description)
      return setError('Rellena todos los campos.');
    if (!material) return setError('Elige un material.');
    if (!finishId) return setError('Elige un acabado.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(payload.email)) return setError('El email no es válido.');

    setBusy(true);
    setError(null);
    const { error: insertError } = await supabase.from('quote_requests').insert(payload);
    setBusy(false);
    if (insertError)
      return setError('No se pudo enviar la solicitud. Inténtalo de nuevo; lo escrito se conserva.');
    setSent(true);
  }

  if (sent)
    return (
      <section className="max-w-xl space-y-3">
        <h1 className="text-2xl font-semibold">¡Solicitud enviada!</h1>
        <p role="status">
          Hemos recibido tu petición. Nuestro equipo de diseño la revisará y te contactará por email.
        </p>
        <Link to="/" className="underline">
          Volver al inicio
        </Link>
      </section>
    );

  const label = 'mb-1 mt-4 block text-sm font-semibold';

  return (
    <section className="max-w-xl">
      <h1 className="text-2xl font-semibold">Solicita tu mueble a medida</h1>
      <p className="mt-1 text-muted-foreground">
        Cuéntanos qué necesitas y nuestro equipo de diseño preparará una propuesta.
      </p>
      <form onSubmit={onSubmit} noValidate>
        <label className={label} htmlFor="name">Nombre</label>
        <input className={field} id="name" name="name" maxLength={120} autoComplete="name" />

        <label className={label} htmlFor="email">Email</label>
        <input className={field} id="email" name="email" type="email" maxLength={254} autoComplete="email" />

        <label className={label} htmlFor="address">Dirección</label>
        <input className={field} id="address" name="address" maxLength={300} autoComplete="street-address" />

        <label className={label} htmlFor="furniture_type">Tipo de mueble</label>
        <select className={field} id="furniture_type" name="furniture_type" defaultValue="kitchen">
          {Object.entries(FURNITURE_TYPES).map(([key, text]) => (
            <option key={key} value={key}>{text}</option>
          ))}
        </select>

        <label className={label} htmlFor="material">Material</label>
        <select
          className={field}
          id="material"
          value={materialId}
          onChange={(e) => {
            setMaterialId(e.target.value);
            setFinishId('');
          }}
        >
          <option value="">Selecciona un material…</option>
          {(['wood', 'metal', 'plastic'] as const).map((category) => (
            <optgroup key={category} label={CATEGORY_LABELS[category]}>
              {materials
                .filter((m) => m.category === category)
                .map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
            </optgroup>
          ))}
        </select>

        <label className={label} htmlFor="finish">Acabado</label>
        <select
          className={field}
          id="finish"
          value={finishId}
          onChange={(e) => setFinishId(e.target.value)}
          disabled={!material}
        >
          <option value="">{material ? 'Selecciona un acabado…' : 'Primero elige un material'}</option>
          {availableFinishes.map((f) => (
            <option key={f.id} value={f.id}>{f.name}</option>
          ))}
        </select>

        <label className={label} htmlFor="description">Descripción del diseño</label>
        <textarea
          className={field}
          id="description"
          name="description"
          rows={6}
          maxLength={4000}
          placeholder="Medidas, distribución, estilo, para qué lo necesitas…"
        />

        {/* señuelo anti-spam: oculto para las personas */}
        <input
          name="website"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          style={{ position: 'absolute', left: '-9999px' }}
        />

        {error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        )}
        <p className="mt-4">
          <Button type="submit" disabled={busy}>
            {busy ? 'Enviando…' : 'Enviar solicitud'}
          </Button>
        </p>
      </form>
    </section>
  );
}
