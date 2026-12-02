import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';

/** Claves del Supabase local: variables de entorno o `supabase status -o env`. */
function localKeys(): { url: string; anon: string; service: string } {
  let env: Record<string, string> = {};
  if (!process.env.SUPABASE_ANON_KEY || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    const out = execSync('supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    for (const line of out.split(/\r?\n/)) {
      const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
      if (m) env[m[1]] = m[2];
    }
  }
  return {
    url: process.env.SUPABASE_URL ?? 'http://localhost:54321',
    anon: process.env.SUPABASE_ANON_KEY ?? env.ANON_KEY,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY ?? env.SERVICE_ROLE_KEY,
  };
}

const keys = localKeys();

export const DESIGNER = { email: 'designer@muebles.local', password: 'Designer-Local-2026!' }; // usuario semilla, solo local
export const STAFF = { email: 'staff@muebles.local', password: 'Staff-Local-2026!' };

async function rest(path: string, init: { method?: string; body?: unknown; key?: string; prefer?: string } = {}) {
  const key = init.key ?? keys.service;
  const res = await fetch(`${keys.url}/rest/v1/${path}`, {
    method: init.method ?? 'GET',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: init.prefer ?? 'return=representation',
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} -> ${res.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

export const db = {
  select: (path: string) => rest(path),
  insert: (table: string, body: unknown) => rest(table, { method: 'POST', body }),
};

/** Llamada REST como un visitante anónimo o con el token de un usuario (para probar RLS). */
export async function asUser(path: string, init: { method?: string; body?: unknown; token?: string; prefer?: string } = {}) {
  const res = await fetch(`${keys.url}/rest/v1/${path}`, {
    method: init.method ?? 'GET',
    headers: {
      apikey: keys.anon,
      Authorization: `Bearer ${init.token ?? keys.anon}`,
      'Content-Type': 'application/json',
      Prefer: init.prefer ?? 'return=representation',
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/** Registra un usuario nuevo (rol por defecto: cliente) y devuelve su token. */
export async function signUpToken(): Promise<string> {
  const res = await fetch(`${keys.url}/auth/v1/signup`, {
    method: 'POST',
    headers: { apikey: keys.anon, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `rls-${randomUUID().slice(0, 8)}@example.com`, password: 'Rls-Test-2026!' }),
  });
  return (await res.json()).access_token;
}

export async function userId(account: { email: string; password: string }): Promise<string> {
  const res = await fetch(`${keys.url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: keys.anon, 'Content-Type': 'application/json' },
    body: JSON.stringify(account),
  });
  return (await res.json()).user.id;
}

/** Token de un usuario existente (p. ej. el diseñador semilla), para probar RLS con su sesión. */
export async function signInToken(account: { email: string; password: string }): Promise<string> {
  const res = await fetch(`${keys.url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: keys.anon, 'Content-Type': 'application/json' },
    body: JSON.stringify(account),
  });
  return (await res.json()).access_token;
}

export async function anyMaterial(category = 'wood') {
  const [m] = await db.select(`materials?category=eq.${category}&select=id,name&limit=1`);
  const [f] = await db.select('finishes?slug=eq.sin-acabado&select=id,name');
  return { material: m, finish: f };
}

/** Una petición de cliente ya en la base (como si la hubiera enviado el formulario). */
export async function seedRequest(over: Record<string, unknown> = {}) {
  const { material, finish } = await anyMaterial();
  const [row] = await db.insert('quote_requests', {
    id: randomUUID(),
    name: `E2E ${randomUUID().slice(0, 6)}`,
    email: 'e2e@example.com',
    address: 'Calle de prueba 1, Barcelona',
    furniture_type: 'wardrobe',
    description: 'Armario de 200x220x60 con dos puertas.',
    material: material.name,
    material_id: material.id,
    finish_id: finish.id,
    ...over,
  });
  return row as { id: string; name: string };
}

export async function seedRun(requestId: string, status: string, extra: Record<string, unknown> = {}) {
  const id = randomUUID();
  await db.insert('agent_runs', {
    id,
    agent: 'furniture_designer',
    question: `Prepare a design proposal for quote request ${requestId}.`,
    status,
    workflow_id: `agent-${id}`,
    quote_request_id: requestId,
    ...extra,
  });
  return id;
}

export const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600"><rect width="800" height="600" fill="#fff"/>' +
  '<text x="20" y="30">Armario 200 cm</text></svg>';

export const DESIGN = {
  overall: { width_cm: 200, height_cm: 220, depth_cm: 60 },
  parts: [
    { name: 'Lateral izquierdo', group: 'carcass', size_cm: [2, 220, 60], position_cm: [-99, 110, 0] },
    { name: 'Lateral derecho', group: 'carcass', size_cm: [2, 220, 60], position_cm: [99, 110, 0] },
    { name: 'Techo', group: 'carcass', size_cm: [196, 2, 60], position_cm: [0, 219, 0] },
  ],
};

export const BUDGET = {
  items: [
    { concept: 'Tablero de roble', quantity: 10, unit: 'm2', unit_price: 85, source_url: 'https://shop.example/roble', estimated: false },
    { concept: 'Bisagras', quantity: 6, unit: 'ud', unit_price: 4.3, source_url: null, estimated: true },
    { concept: 'Tornillería de montaje', quantity: 1, unit: 'lote', unit_price: 15, source_url: null, estimated: true },
  ],
  contingency_pct: 10,
  assumptions: ['Merma del 15 %'],
  confidence: 'medium',
  sources: [{ url: 'https://shop.example/roble', title: 'Tienda de ejemplo' }],
};

export async function seedPendingApproval(runId: string, requestId: string, over: Record<string, unknown> = {}) {
  const toolCallId = `tooluse_${randomUUID().slice(0, 12)}`;
  await db.insert('agent_approvals', {
    run_id: runId,
    tool_call_id: toolCallId,
    tool_name: 'propose_design',
    arguments: { request_id: requestId, svg: SVG, design: DESIGN, budget: BUDGET, ...over },
    status: 'pending',
  });
  return toolCallId;
}

export async function login(page: Page, account = DESIGNER) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Contraseña').fill(account.password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Propuestas de diseño'})).toBeVisible();
}
