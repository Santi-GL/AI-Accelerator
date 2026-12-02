import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { DESIGNER, STAFF, anyMaterial, asUser, db, login, seedRequest, signInToken, userId } from './support';

/** Títulos visibles en la lista que pertenecen a esta prueba (la base de datos es compartida). */
async function titles(page: Page, prefix: string): Promise<string[]> {
  const all = await page.locator('a[href^="/designer/"] strong').allTextContents();
  return all.filter((t) => t.startsWith(prefix));
}

test.describe('Lista de propuestas: nombre, filtro por estado y orden', () => {
  const p = `LST${randomUUID().slice(0, 6)}`;
  const names = { A: `${p} Zeta`, B: `${p} Beta`, C: `${p} Alfa` };

  test.beforeAll(async () => {
    // A: con nombre de propuesta · B: sin nombre (se enseña el del cliente) · C: con nombre.
    // Estados y fechas elegidos para que los cuatro órdenes den secuencias distintas.
    await seedRequest({ name: `cliente A ${p}`, proposal_name: names.A, status: 'sketch_ready', created_at: '2026-01-02T10:00:00Z' });
    await seedRequest({ name: names.B, status: 'new', created_at: '2026-01-03T10:00:00Z' });
    await seedRequest({ name: `cliente C ${p}`, proposal_name: names.C, status: 'in_design', created_at: '2026-01-01T10:00:00Z' });
  });

  test('enseña el nombre de la propuesta y, si no lo tiene, el del cliente', async ({ page }) => {
    await login(page);
    await expect(page.getByText(names.A)).toBeVisible();
    await expect(page.getByText(`cliente: cliente A ${p}`)).toBeVisible(); // el cliente pasa a segundo plano
    await expect(page.getByText(names.B)).toBeVisible(); // sin nombre de propuesta: el del cliente
  });

  test('ordena por fecha, estado y nombre', async ({ page }) => {
    await login(page);
    const order = async (label: string) => {
      await page.getByLabel('Ordenar por').selectOption({ label });
      return titles(page, p);
    };
    expect(await order('Más recientes')).toEqual([names.B, names.A, names.C]);
    expect(await order('Más antiguas')).toEqual([names.C, names.A, names.B]);
    expect(await order('Estado')).toEqual([names.B, names.C, names.A]); // nueva → en diseño → propuesta lista
    expect(await order('Nombre')).toEqual([names.C, names.B, names.A]); // Alfa, Beta, Zeta
  });

  test('filtra por estado, muestra el recuento real y se pueden quitar los filtros', async ({ page }) => {
    await login(page);
    const select = page.getByRole('combobox', { name: 'Estado', exact: true });
    await select.selectOption('sketch_ready');
    expect(await titles(page, p)).toEqual([names.A]);

    // el recuento de la opción coincide con lo que hay en la base de datos
    const rows = await db.select('quote_requests?status=eq.sketch_ready&select=id');
    await expect(select.locator('option[value="sketch_ready"]')).toHaveText(`Propuesta lista (${rows.length})`);

    await select.selectOption('new');
    expect(await titles(page, p)).toEqual([names.B]);

    await page.getByRole('button', { name: 'Quitar filtros' }).click();
    expect((await titles(page, p)).sort()).toEqual(Object.values(names).sort());
    await expect(select).toHaveValue('all');
  });

  test('el filtro de estado se combina con el de asignación', async ({ page }) => {
    await login(page);
    await page.getByRole('combobox', { name: 'Estado', exact: true }).selectOption('sketch_ready');
    await page.getByRole('button', { name: 'Mías' }).click();
    expect(await titles(page, p)).toEqual([]); // la de esta prueba no está asignada a nadie
    await page.getByRole('button', { name: 'Sin asignar' }).click();
    expect(await titles(page, p)).toEqual([names.A]);
  });
});

test.describe('Nombre de la propuesta: se guarda en la base de datos', () => {
  async function mine(over: Record<string, unknown> = {}) {
    return seedRequest({ assigned_to: await userId(DESIGNER), status: 'in_design', ...over });
  }
  const stored = async (id: string) => (await db.select(`quote_requests?id=eq.${id}&select=proposal_name`))[0].proposal_name;

  test('el diseñador asignado lo guarda, queda en la base y sobrevive a recargar', async ({ page }) => {
    const r = await mine();
    expect(await stored(r.id)).toBeNull();
    await login(page);
    await page.getByText(r.name).click();

    const unique = `Sala nórdica ${randomUUID().slice(0, 5)}`;
    await page.getByLabel('Nombre de la propuesta').fill(`  ${unique}  `);
    await page.getByRole('button', { name: 'Guardar nombre' }).click();
    await expect(page.getByRole('status')).toHaveText('Nombre guardado.');

    expect(await stored(r.id)).toBe(unique); // en la base de datos, sin espacios sobrantes
    await page.reload();
    await expect(page.getByLabel('Nombre de la propuesta')).toHaveValue(unique);
    await expect(page.locator('section h1')).toHaveText(unique);

    await page.goto('/designer');
    await expect(page.getByText(unique)).toBeVisible();
  });

  test('vaciar el campo quita el nombre (null en la base de datos)', async ({ page }) => {
    const temp = `Temporal ${randomUUID().slice(0, 5)}`;
    const r = await mine({ proposal_name: temp });
    await login(page);
    await page.getByText(temp).click();
    await page.getByLabel('Nombre de la propuesta').fill('');
    await page.getByRole('button', { name: 'Guardar nombre' }).click();
    await expect(page.getByRole('status')).toBeVisible();
    expect(await stored(r.id)).toBeNull();
  });

  test('una petición asignada a otra persona no muestra el campo', async ({ page }) => {
    const r = await seedRequest({ assigned_to: await userId(STAFF), status: 'in_design' });
    await login(page);
    await page.getByText(r.name).click();
    await expect(page.getByText('Asignada a otra persona.')).toBeVisible();
    await expect(page.getByLabel('Nombre de la propuesta')).toHaveCount(0);
  });

  test('la base de datos impide poner nombre a quien no es el diseñador asignado', async () => {
    const r = await seedRequest({ assigned_to: await userId(STAFF), status: 'in_design' });
    const token = await signInToken(DESIGNER);
    const res = await asUser(`quote_requests?id=eq.${r.id}`, { method: 'PATCH', token, body: { proposal_name: 'Intruso' } });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await stored(r.id)).toBeNull();
  });

  test('la base de datos rechaza nombres vacíos o de más de 120 caracteres', async () => {
    const r = await mine();
    const token = await signInToken(DESIGNER);
    const patch = (proposal_name: string) =>
      asUser(`quote_requests?id=eq.${r.id}`, { method: 'PATCH', token, body: { proposal_name } });
    expect((await patch('   ')).status).toBeGreaterThanOrEqual(400);
    expect((await patch('x'.repeat(121))).status).toBeGreaterThanOrEqual(400);
    expect((await patch('x'.repeat(120))).status).toBeLessThan(300); // el límite exacto sí vale
    expect(await stored(r.id)).toBe('x'.repeat(120));
  });

  test('un visitante anónimo no puede fijar el nombre al crear la petición', async () => {
    const { material, finish } = await anyMaterial();
    const name = `Anon ${randomUUID().slice(0, 6)}`;
    const res = await asUser('quote_requests', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        name, email: 'anon@example.com', address: 'Calle 1', furniture_type: 'wardrobe', description: 'Armario',
        material: material.name, material_id: material.id, finish_id: finish.id, proposal_name: 'Nombre colado',
      },
    });
    expect(res.status).toBeLessThan(300); // la petición se crea…
    const [row] = await db.select(`quote_requests?name=eq.${encodeURIComponent(name)}&select=proposal_name`);
    expect(row.proposal_name).toBeNull(); // …pero sin el nombre
  });
});
