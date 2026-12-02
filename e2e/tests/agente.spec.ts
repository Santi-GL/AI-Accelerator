import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  BUDGET, DESIGN, DESIGNER, SVG,
  db, login, seedPendingApproval, seedRequest, seedRun, userId,
} from './support';

/**
 * El modelo no interviene aquí: se siembran en Supabase las filas que dejaría el agente
 * (ejecución, aprobación pendiente) y se intercepta la llamada a la API del agente para
 * comprobar QUÉ envía la pantalla. La ejecución real con el modelo se cubre en evals/.
 */
async function assignedRequest(over: Record<string, unknown> = {}) {
  return seedRequest({ assigned_to: await userId(DESIGNER), status: 'in_design', ...over });
}

test.describe('Diseñador: pedir una propuesta al agente', () => {
  test('«Generar propuesta» llama a la API con la sesión, la petición y las indicaciones', async ({ page }) => {
    const r = await assignedRequest();
    let sent: { body: Record<string, unknown>; auth: string | undefined } | null = null;
    await page.route('**/furniture/runs', async (route) => {
      sent = { body: route.request().postDataJSON(), auth: route.request().headers()['authorization'] };
      await route.fulfill({ status: 202, json: { run_id: randomUUID(), workflow_id: 'agent-x' } });
    });

    await login(page);
    await page.getByText(r.name).click();
    await page.getByLabel('Indicaciones para el agente (opcional)').fill('Más ancho, estilo nórdico');
    await page.getByRole('button', { name: 'Generar propuesta' }).click();

    await expect.poll(() => sent).not.toBeNull();
    expect(sent!.body).toEqual({ quote_request_id: r.id, instructions: 'Más ancho, estilo nórdico' });
    expect(sent!.auth).toMatch(/^Bearer ey/); // el token de Supabase, no uno inventado
  });

  test('un error de la API (p. ej. ya hay una ejecución activa) se muestra al diseñador', async ({ page }) => {
    const r = await assignedRequest();
    await page.route('**/furniture/runs', (route) =>
      route.fulfill({ status: 409, json: { detail: 'The agent is already working on this request.' } })
    );
    await login(page);
    await page.getByText(r.name).click();
    await page.getByRole('button', { name: 'Generar propuesta' }).click();
    await expect(page.getByRole('alert')).toContainText('already working');
  });

  test('una ejecución en marcha muestra el progreso y oculta el botón de generar', async ({ page }) => {
    const r = await assignedRequest();
    const run = await seedRun(r.id, 'running');
    await db.insert('agent_messages', { run_id: run, seq: 0, role: 'user', content: 'x' });
    await db.insert('agent_messages', { run_id: run, seq: 1, role: 'tool', tool_name: 'get_quote_request', content: 'x' });
    await db.insert('agent_messages', { run_id: run, seq: 2, role: 'tool', tool_name: 'search_material_prices', content: 'x' });

    await login(page);
    await page.getByText(r.name).click();
    await expect(page.getByText('El agente está trabajando')).toBeVisible();
    await expect(page.getByText('Leyó la petición')).toBeVisible();
    await expect(page.getByText('Buscó precios en la web')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Generar propuesta' })).toHaveCount(0);
  });

  test('una ejecución fallida enseña el motivo y deja volver a intentarlo', async ({ page }) => {
    const r = await assignedRequest();
    await seedRun(r.id, 'failed', { error: 'El modelo no respondió' });
    await login(page);
    await page.getByText(r.name).click();
    await expect(page.getByRole('alert')).toContainText('El modelo no respondió');
    await expect(page.getByRole('button', { name: 'Generar propuesta' })).toBeVisible();
  });
});

test.describe('Diseñador: revisar y decidir la propuesta pendiente', () => {
  async function pendingProposal(over: Record<string, unknown> = {}) {
    const r = await assignedRequest();
    const run = await seedRun(r.id, 'awaiting_approval');
    const toolCallId = await seedPendingApproval(run, r.id, over);
    return { r, run, toolCallId };
  }

  test('la tarjeta enseña boceto, vista 3D y presupuesto con los totales calculados', async ({ page }) => {
    const { r } = await pendingProposal();
    await login(page);
    await page.getByText(r.name).click();

    const card = page.getByRole('article', { name: 'Propuesta pendiente de aprobación' });
    await expect(card).toBeVisible();
    await expect(card.getByRole('img', { name: /Boceto/ })).toBeVisible();

    await card.getByRole('button', { name: 'Vista 3D' }).click();
    await expect(card.getByRole('img', { name: 'Vista 3D del diseño' })).toBeVisible();
    await expect(card.getByText('200×220×60 cm')).toBeVisible();

    await card.getByRole('button', { name: 'Presupuesto' }).click();
    // 10×85 + 6×4,3 + 15 = 890,80 ; +10 % imprevistos = 979,88
    await expect(card.getByText('890,80')).toBeVisible();
    await expect(card.getByText('979,88')).toBeVisible();
    await expect(card.getByText('estimado').first()).toBeVisible();
    await expect(card.getByRole('link', { name: 'enlace' })).toHaveAttribute('href', 'https://shop.example/roble');
  });

  test('aprobar envía la decisión con la llamada de herramienta, el comentario y la sesión', async ({ page }) => {
    const { r, run, toolCallId } = await pendingProposal();
    let sent: { url: string; body: Record<string, unknown>; auth: string | undefined } | null = null;
    await page.route('**/agent/runs/*/decisions', async (route) => {
      sent = { url: route.request().url(), body: route.request().postDataJSON(), auth: route.request().headers()['authorization'] };
      await route.fulfill({ status: 204 });
    });

    await login(page);
    await page.getByText(r.name).click();
    await page.getByLabel(/Comentario/).fill('Perfecto, adelante');
    await page.getByRole('button', { name: 'Aprobar y guardar' }).click();

    await expect.poll(() => sent).not.toBeNull();
    expect(sent!.url).toContain(`/agent/runs/${run}/decisions`);
    expect(sent!.body).toMatchObject({ tool_call_id: toolCallId, approved: true, comment: 'Perfecto, adelante' });
    expect(sent!.auth).toMatch(/^Bearer ey/);
  });

  test('rechazar envía approved=false con el comentario para el agente', async ({ page }) => {
    const { r, toolCallId } = await pendingProposal();
    let body: Record<string, unknown> | null = null;
    await page.route('**/agent/runs/*/decisions', async (route) => {
      body = route.request().postDataJSON();
      await route.fulfill({ status: 204 });
    });

    await login(page);
    await page.getByText(r.name).click();
    await page.getByLabel(/Comentario/).fill('Añade una balda');
    await page.getByRole('button', { name: 'Rechazar y pedir cambios' }).click();

    await expect.poll(() => body).not.toBeNull();
    expect(body).toMatchObject({ tool_call_id: toolCallId, approved: false, comment: 'Añade una balda' });
  });

  test('si la API rechaza la decisión, el error se ve y la propuesta sigue pendiente', async ({ page }) => {
    const { r } = await pendingProposal();
    await page.route('**/agent/runs/*/decisions', (route) =>
      route.fulfill({ status: 403, json: { detail: 'This request is not assigned to you.' } })
    );
    await login(page);
    await page.getByText(r.name).click();
    await page.getByRole('button', { name: 'Aprobar y guardar' }).click();
    await expect(page.getByRole('alert')).toContainText('not assigned');
    await expect(page.getByRole('article', { name: 'Propuesta pendiente de aprobación' })).toBeVisible();
  });

  test('un boceto con scripts no se ejecuta: se muestra como imagen', async ({ page }) => {
    const dialogs: string[] = [];
    page.on('dialog', (d) => {
      dialogs.push(d.message());
      void d.dismiss();
    });
    const evil = SVG.replace('</svg>', '<script>alert("svg")</script><rect onload="alert(1)"/></svg>');
    const { r } = await pendingProposal({ svg: evil });
    await login(page);
    await page.getByText(r.name).click();
    await expect(page.getByRole('img', { name: /Boceto/ })).toBeVisible();
    await page.waitForTimeout(500);
    expect(dialogs).toEqual([]);
  });

  test('un presupuesto malformado no rompe la pantalla', async ({ page }) => {
    const { r } = await pendingProposal({ budget: { items: [] }, design: { overall: DESIGN.overall, parts: [] } });
    await login(page);
    await page.getByText(r.name).click();
    const card = page.getByRole('article', { name: 'Propuesta pendiente de aprobación' });
    await card.getByRole('button', { name: 'Presupuesto' }).click();
    await expect(card.getByText('no incluye presupuesto')).toBeVisible();
  });
});

test.describe('Diseñador: propuestas guardadas', () => {
  test('muestra la versión con las indicaciones y el comentario de aprobación', async ({ page }) => {
    const r = await assignedRequest({ status: 'sketch_ready' });
    const run = await seedRun(r.id, 'completed', { instructions: 'Estilo nórdico' });
    const sketchId = randomUUID();
    await db.insert('sketches', {
      id: sketchId, quote_request_id: r.id, version: 1, status: 'ready', review_status: 'approved',
      svg: SVG, design_json: DESIGN, instructions: 'Estilo nórdico', review_comment: 'Buen trabajo',
      agent_run_id: run, approved_by: await userId(DESIGNER), approved_at: new Date().toISOString(),
    });
    await db.insert('budgets', { sketch_id: sketchId, status: 'ready', ...BUDGET, subtotal: 890.8, total: 979.88 });

    await login(page);
    await page.getByText(r.name).click();
    await expect(page.getByText('Versión 1')).toBeVisible();
    await expect(page.getByText('Aprobada')).toBeVisible();
    await expect(page.getByText('Indicaciones: Estilo nórdico')).toBeVisible();
    await expect(page.getByText('Comentario al aprobar: Buen trabajo')).toBeVisible();
  });
});
