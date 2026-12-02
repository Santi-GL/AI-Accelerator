import { expect, test } from '@playwright/test';
import { anyMaterial, asUser, db, seedRequest, seedRun, signUpToken } from './support';

/**
 * Seguridad a nivel de base de datos (RLS), sin navegador: lo que un visitante anónimo o un
 * usuario recién registrado puede leer o escribir directamente contra la API REST de Supabase.
 * Nace del informe de pruebas exploratorias: el registro abierto no debe dar acceso al equipo.
 */
test.describe('RLS: visitantes y usuarios sin rol de equipo', () => {
  test('un anónimo no puede leer peticiones, bocetos, presupuestos ni ejecuciones', async () => {
    const r = await seedRequest();
    await seedRun(r.id, 'completed');
    for (const table of ['quote_requests', 'sketches', 'budgets', 'agent_runs', 'agent_approvals']) {
      const res = await asUser(`${table}?select=id&limit=5`);
      // o se deniega (401/403) o la política devuelve cero filas; nunca datos
      expect(res.status === 200 ? res.body : [], table).toEqual([]);
    }
  });

  test('un anónimo solo puede crear peticiones nuevas y sin asignar', async () => {
    const { material, finish } = await anyMaterial();
    const base = {
      name: 'Anon', email: 'anon@example.com', address: 'Calle 1', furniture_type: 'wardrobe',
      description: 'Mesa', material: material.name, material_id: material.id, finish_id: finish.id,
    };
    const ok = await asUser('quote_requests', { method: 'POST', body: { ...base }, prefer: 'return=minimal' });
    expect(ok.status).toBeLessThan(300);

    const assigned = await asUser('quote_requests', {
      method: 'POST',
      body: { ...base, assigned_to: '00000000-0000-0000-0000-000000000001' },
      prefer: 'return=minimal',
    });
    expect(assigned.status).toBeGreaterThanOrEqual(400);

    const advanced = await asUser('quote_requests', { method: 'POST', body: { ...base, status: 'sketch_ready' }, prefer: 'return=minimal' });
    expect(advanced.status).toBeGreaterThanOrEqual(400);
  });

  test('un usuario recién registrado es cliente: no ve peticiones ni puede modificarlas', async () => {
    const token = await signUpToken();
    expect(token).toBeTruthy();
    const r = await seedRequest();

    const read = await asUser('quote_requests?select=id', { token });
    expect(read.body ?? []).toEqual([]);

    const update = await asUser(`quote_requests?id=eq.${r.id}`, {
      method: 'PATCH', token, body: { assigned_to: '00000000-0000-0000-0000-000000000001', status: 'in_design' },
    });
    expect(update.body ?? []).toEqual([]); // 0 filas afectadas
    const [row] = await db.select(`quote_requests?id=eq.${r.id}&select=status,assigned_to`);
    expect(row).toEqual({ status: 'new', assigned_to: null });
  });

  test('un usuario recién registrado no puede lanzar al agente en la API', async () => {
    const token = await signUpToken();
    const r = await seedRequest();
    const res = await fetch(`${process.env.AGENT_API_URL ?? 'http://localhost:8000'}/furniture/runs`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ quote_request_id: r.id }),
    });
    expect(res.status).toBe(403);
  });

  test('sin sesión la API del agente responde 401 en lanzar, decidir y leer', async () => {
    const base = process.env.AGENT_API_URL ?? 'http://localhost:8000';
    const r = await seedRequest();
    const id = await seedRun(r.id, 'awaiting_approval'); // un run protegido real
    const post = (path: string, body: unknown) =>
      fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect((await post('/furniture/runs', { quote_request_id: r.id })).status).toBe(401);
    expect((await post(`/agent/runs/${id}/decisions`, { tool_call_id: 't', approved: true })).status).toBe(401);
    expect((await fetch(`${base}/agent/runs/${id}`)).status).toBe(401);
  });
});
