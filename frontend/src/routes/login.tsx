/**
 * Acceso del equipo (diseñadores y administración) con Supabase Auth.
 */

import { useState, type FormEvent } from 'react';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { supabase } from '@/data/supabase';
import { field } from '@/furniture/lib';

export const Route = createFileRoute('/login')({
  component: Login,
});

function Login() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: String(form.get('email') ?? '').trim(),
      password: String(form.get('password') ?? ''),
    });
    setBusy(false);
    if (signInError) return setError('Email o contraseña incorrectos.');
    navigate({ to: '/designer' });
  }

  const label = 'mb-1 mt-4 block text-sm font-semibold';

  return (
    <section className="max-w-sm">
      <h1 className="text-2xl font-semibold">Acceso del equipo</h1>
      <form onSubmit={onSubmit}>
        <label className={label} htmlFor="email">Email</label>
        <input className={field} id="email" name="email" type="email" autoComplete="username" required />
        <label className={label} htmlFor="password">Contraseña</label>
        <input className={field} id="password" name="password" type="password" autoComplete="current-password" required />
        {error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        )}
        <p className="mt-4">
          <Button type="submit" disabled={busy}>
            {busy ? 'Entrando…' : 'Entrar'}
          </Button>
        </p>
      </form>
    </section>
  );
}
