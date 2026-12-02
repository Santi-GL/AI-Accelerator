import { expect, test } from '@playwright/test';
import { DESIGNER, STAFF, db, login, seedRequest, userId } from './support';

test.describe('Equipo: acceso y asignación', () => {
  test('sin sesión el panel no muestra peticiones y ofrece iniciar sesión', async ({ page }) => {
    const r = await seedRequest();
    await page.goto('/designer');
    await expect(page.getByText('Esta zona es para el equipo')).toBeVisible();
    await expect(page.getByText(r.name)).toHaveCount(0);

    await page.goto(`/designer/${r.id}`);
    await expect(page.getByText('Esta zona es para el equipo')).toBeVisible();
  });

  test('una contraseña incorrecta se rechaza con un mensaje claro', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(DESIGNER.email);
    await page.getByLabel('Contraseña').fill('incorrecta');
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page.getByRole('alert')).toHaveText('Email o contraseña incorrectos.');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('el diseñador entra, ve la lista, filtra y cierra sesión', async ({ page }) => {
    const r = await seedRequest();
    await login(page);
    await expect(page.getByText(r.name)).toBeVisible();

    await page.getByRole('button', { name: 'Mías' }).click();
    await expect(page.getByText(r.name)).toHaveCount(0); // sin asignar: no es mía
    await page.getByRole('button', { name: 'Sin asignar' }).click();
    await expect(page.getByText(r.name)).toBeVisible();

    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await page.goto('/designer');
    await expect(page.getByText('Esta zona es para el equipo')).toBeVisible();
  });

  test('asignarse una petición la pasa a «En diseño» y habilita al agente', async ({ page }) => {
    const r = await seedRequest();
    await login(page);
    await page.getByText(r.name).click();
    await expect(page.getByRole('button', { name: 'Generar propuesta' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Asignármela' }).click();
    await expect(page.getByRole('button', { name: 'Generar propuesta' })).toBeVisible();
    const [row] = await db.select(`quote_requests?id=eq.${r.id}&select=status,assigned_to`);
    expect(row).toMatchObject({ status: 'in_design', assigned_to: await userId(DESIGNER) });
  });

  test('una petición asignada a otra persona no deja lanzar al agente', async ({ page }) => {
    const other = await userId(STAFF);
    const r = await seedRequest({ assigned_to: other, status: 'in_design' });
    await login(page);
    await page.getByText(r.name).click();
    await expect(page.getByText('Asignada a otra persona.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Generar propuesta' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Asignármela' })).toHaveCount(0);
  });
});
