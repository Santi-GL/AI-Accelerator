import { expect, test } from '@playwright/test';
import { db } from './support';

test.describe('Cliente: solicitar un mueble a medida', () => {
  test('envía una petición completa y queda guardada como nueva', async ({ page }) => {
    const name = `Cliente E2E ${Date.now()}`;
    await page.goto('/solicitar');
    await page.getByLabel('Nombre').fill(name);
    await page.getByLabel('Email').fill('cliente.e2e@example.com');
    await page.getByLabel('Dirección').fill('Calle Falsa 123, Madrid');
    await page.getByLabel('Tipo de mueble').selectOption('wardrobe');
    await page.getByLabel('Material').selectOption({ label: 'Roble macizo' });
    await page.getByLabel('Acabado').selectOption({ label: 'Barniz mate' });
    await page.getByLabel('Descripción del diseño').fill('Armario de 200 cm de ancho con dos puertas.');
    await page.getByRole('button', { name: 'Enviar solicitud' }).click();

    await expect(page.getByRole('heading', { name: '¡Solicitud enviada!' })).toBeVisible();
    const rows = await db.select(
      `quote_requests?name=eq.${encodeURIComponent(name)}&select=status,assigned_to,material,material_id,finish_id,furniture_type`
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'new', assigned_to: null, material: 'Roble macizo', furniture_type: 'wardrobe' });
    expect(rows[0].material_id).toBeTruthy();
    expect(rows[0].finish_id).toBeTruthy();
  });

  test('pide rellenar los campos y valida el email sin enviar nada', async ({ page }) => {
    const before = (await db.select('quote_requests?select=id')).length;
    await page.goto('/solicitar');
    await page.getByRole('button', { name: 'Enviar solicitud' }).click();
    await expect(page.getByRole('alert')).toHaveText('Rellena todos los campos.');

    await page.getByLabel('Nombre').fill('Ana');
    await page.getByLabel('Email').fill('no-es-un-email');
    await page.getByLabel('Dirección').fill('Calle 1');
    await page.getByLabel('Descripción del diseño').fill('Algo');
    await page.getByRole('button', { name: 'Enviar solicitud' }).click();
    await expect(page.getByRole('alert')).toHaveText('Elige un material.');

    await page.getByLabel('Material').selectOption({ label: 'Roble macizo' });
    await page.getByRole('button', { name: 'Enviar solicitud' }).click();
    await expect(page.getByRole('alert')).toHaveText('Elige un acabado.');

    await page.getByLabel('Acabado').selectOption({ label: 'Barniz mate' });
    await page.getByRole('button', { name: 'Enviar solicitud' }).click();
    await expect(page.getByRole('alert')).toHaveText('El email no es válido.');

    expect((await db.select('quote_requests?select=id')).length).toBe(before);
  });

  test('el acabado depende del material: el barniz no se ofrece para un metal', async ({ page }) => {
    await page.goto('/solicitar');
    const finish = page.getByLabel('Acabado');
    await expect(finish).toBeDisabled();

    await page.getByLabel('Material').selectOption({ label: 'Roble macizo' });
    await expect(finish.locator('option', { hasText: 'Barniz mate' })).toHaveCount(1);

    await page.getByLabel('Material').selectOption({ label: 'Aluminio' });
    await expect(finish.locator('option', { hasText: 'Barniz mate' })).toHaveCount(0);
    await expect(finish.locator('option', { hasText: 'Anodizado natural' })).toHaveCount(1);
  });

  test('al cambiar de material se borra el acabado elegido', async ({ page }) => {
    await page.goto('/solicitar');
    await page.getByLabel('Material').selectOption({ label: 'Roble macizo' });
    await page.getByLabel('Acabado').selectOption({ label: 'Barniz mate' });
    await page.getByLabel('Material').selectOption({ label: 'Aluminio' });
    await expect(page.getByLabel('Acabado')).toHaveValue('');
  });

  test('el campo señuelo anti-spam descarta el envío sin guardar nada', async ({ page }) => {
    const name = `Bot ${Date.now()}`;
    await page.goto('/solicitar');
    await page.getByLabel('Nombre').fill(name);
    await page.getByLabel('Email').fill('bot@example.com');
    await page.getByLabel('Dirección').fill('Calle 1');
    await page.getByLabel('Material').selectOption({ label: 'Roble macizo' });
    await page.getByLabel('Acabado').selectOption({ label: 'Barniz mate' });
    await page.getByLabel('Descripción del diseño').fill('spam');
    await page.locator('input[name="website"]').fill('http://spam.example');
    await page.getByRole('button', { name: 'Enviar solicitud' }).click();
    await expect(page.getByRole('heading', { name: '¡Solicitud enviada!' })).toHaveCount(0);
    expect(await db.select(`quote_requests?name=eq.${encodeURIComponent(name)}&select=id`)).toHaveLength(0);
  });

  test('un texto con HTML en la descripción se guarda tal cual y no se ejecuta', async ({ page }) => {
    const dialogs: string[] = [];
    page.on('dialog', (d) => {
      dialogs.push(d.message());
      void d.dismiss();
    });
    const name = `XSS ${Date.now()}`;
    await page.goto('/solicitar');
    await page.getByLabel('Nombre').fill(name);
    await page.getByLabel('Email').fill('xss@example.com');
    await page.getByLabel('Dirección').fill('Calle 1');
    await page.getByLabel('Material').selectOption({ label: 'Roble macizo' });
    await page.getByLabel('Acabado').selectOption({ label: 'Barniz mate' });
    await page.getByLabel('Descripción del diseño').fill('<img src=x onerror=alert(1)> <script>alert(2)</script>');
    await page.getByRole('button', { name: 'Enviar solicitud' }).click();
    await expect(page.getByRole('heading', { name: '¡Solicitud enviada!' })).toBeVisible();
    expect(dialogs).toEqual([]);
  });
});
