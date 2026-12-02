# Plan: agente diseñador de muebles a medida

Especificación: [`../specs/2026-12-02-disenador-muebles-agente.md`](../specs/2026-12-02-disenador-muebles-agente.md) · Decisiones: [ADR-0001](../adrs/0001-workflow-agente-y-alojamiento-del-modelo.md)

## 1. Estructura del workflow de Temporal

No se escribe un workflow nuevo: se reutiliza `AgentWorkflow` (bucle de agente genérico de la plantilla) y se le añaden un **agente** (`temporal/agents/furniture_designer.yaml`) y **herramientas de dominio**. El bucle no se edita salvo una ampliación mínima (sección 4).

```
AgentWorkflow.run(request_id, agente, pregunta)
 ├─ agent_load_spec                      actividad: lee y valida el YAML
 └─ repetir (máx. 8 rondas)
     ├─ agent_llm_decide                 ◀── ÚNICO PUNTO DE LLAMADA AL MODELO
     │                                       (adaptador litellm hoy, bedrock mañana)
     ├─ agent_persist_step               guarda el turno en agent_messages
     └─ por cada herramienta pedida:
         ├─ ¿está en la lista permitida? (si no: error al modelo)
         ├─ si requiere aprobación: agent_record_pending_approval
         │      └─ espera la señal submit_tool_decision (persiste a reinicios)
         │         └─ agent_record_decision
         └─ agent_run_tool               ejecuta la herramienta en el worker
```

**Secuencia esperada del agente** (la decide el modelo, el YAML solo limita qué puede llamar):

1. `get_quote_request` → petición, material y acabado elegidos.
2. `get_reference_catalog` → materiales y acabados con precio de referencia.
3. (diseña el mueble: SVG + modelo de cajas 3D)
4. `compute_quantities` → superficie de tablero, de acabado y peso, calculados por código.
5. `search_material_prices` (1–3 veces) → precios actuales con fuentes.
6. `propose_design` → **escritura con aprobación humana**: la ejecución se detiene hasta que el diseñador decide.
   - Aprueba: la herramienta guarda boceto + presupuesto y deja la petición en «Boceto listo».
   - Rechaza con comentario: el modelo recibe el comentario como error de herramienta y vuelve al paso 3.

El modelo se invoca exactamente en `agent_llm_decide`; ninguna herramienta ni el workflow llaman al modelo, salvo `search_material_prices` (ver ADR-0001, depende de la plataforma).

## 2. Herramientas del agente (`temporal/src/agent/furniture_tools.py`)

| Herramienta | Escribe | Qué hace |
|---|---|---|
| `get_quote_request(request_id)` | no | Lee la petición con su material y acabado |
| `get_reference_catalog()` | no | Materiales y acabados activos con precio de referencia |
| `compute_quantities(design)` | no | Calcula superficie de tablero, de acabado y peso a partir de las piezas |
| `search_material_prices(query)` | no | Busca precios en la web y devuelve resumen y fuentes; si no hay búsqueda configurada, lo dice y el agente usa precios de referencia «estimado» |
| `propose_design(request_id, svg, design, budget)` | **sí, con aprobación** | Sanea el SVG, valida el diseño, recalcula subtotal y total, y guarda boceto + presupuesto |

La lógica pura (saneado del SVG, validación del diseño, cantidades, totales) va en `temporal/src/agent/furniture_logic.py`, sin red, para probarla con pytest.

## 3. Base de datos (`supabase/migrations/`)

- `20261202100000_furniture_core_schema.sql`: `profiles` con rol, disparador de alta de usuario, `products`/`projects` (+ imágenes) y `quote_requests`.
- `20261202100100_furniture_rls_and_storage.sql`: RLS de esas tablas y bucket de imágenes del catálogo.
- `20261202100200_furniture_designer_and_sketches.sql`: rol `designer`, funciones `is_designer`/`is_team`, asignación de peticiones y tabla `sketches` (solo lectura para el equipo).
- `20261202100300_furniture_quote_request_fields.sql`: dirección y material en la petición, con RLS de inserción pública.
- `20261202100400_furniture_materials_finishes_budgets.sql`: `materials` (14), `finishes` (13), `material_id`/`finish_id`, `design_json` y `budgets`.
- `20261202100500_furniture_agent_runs.sql`: `agent_runs.quote_request_id`, `agent_approvals.comment` y RLS que oculta las ejecuciones del agente diseñador a quien no es del equipo.
- RLS: anónimo solo inserta peticiones y lee el catálogo; el equipo lee peticiones, bocetos y presupuestos; un usuario no cambia su propio rol.
- `seed.sql`: se añade el seed de muebles (usuarios de prueba diseñador y staff, catálogo, petición de ejemplo).

## 4. Cambios en el framework (mínimos y retrocompatibles)

1. **Comentario en el rechazo.** `ToolDecision`, `DecisionBody`, `DecisionArgs` ganan `comment: str | None = None`. El workflow lo añade al mensaje de rechazo que ve el modelo; `record_decision` lo guarda en `agent_approvals.comment`.
2. **Autenticación de agentes protegidos.** `api.py` valida el JWT de Supabase y el rol (diseñador/admin) para los agentes listados en `AGENT_API_PROTECTED_AGENTS` (`furniture_designer`), tanto al arrancar como al decidir. Además un endpoint `POST /furniture/runs` recibe `quote_request_id` e instrucciones, comprueba la asignación, guarda `quote_request_id` en el run y arranca el workflow.
3. El resto de endpoints genéricos y la página `/agent` de la plantilla no cambian.

## 5. Frontend (React + TanStack Router, en `frontend/src/routes/`)

- Rutas: `/` catálogo, `/solicitar` formulario del cliente (desplegables de material y acabado), `/login`, `/designer` lista de peticiones, `/designer/$id` detalle.
- Detalle: asignarse la petición, indicaciones, botón «Generar propuesta», progreso del run (lectura de `agent_runs`/`agent_messages`), y **tarjeta de aprobación** con el SVG, el visor 3D (three.js, carga diferida) y la ficha de presupuesto, más campo de comentario y botones Aprobar / Rechazar que llaman a la API con el JWT.
- Nueva dependencia: `three`. Textos en español.

## 6. Pruebas y verificación

| Qué | Cómo |
|---|---|
| Lógica pura (SVG, diseño, cantidades, totales) | pytest sin red |
| Herramientas y registro del agente | pytest; el YAML carga y respeta las reglas del framework |
| Workflow completo | pytest con proveedor `fake`: pausa en la aprobación, rechazo con comentario, reanudación |
| API protegida | pytest: sin JWT 401, rol incorrecto 403, asignación 403 |
| Flujo real | Ejecución con el modelo real: formulario → asignar → proponer → aprobar; comprobar datos en Supabase |
| Calidad del agente | Suite DeepEval adaptada (arranca el run por la API, espera la aprobación, evalúa los argumentos de `propose_design`, aprueba) con informe HTML en español |

## 7. Orden de trabajo (cada fase termina en verde antes de seguir)

1. **Datos**: migraciones y seed; comprobar con `supabase db reset`.
2. **Lógica y herramientas**: `furniture_logic.py` y `furniture_tools.py` con sus pruebas.
3. **Agente y framework**: YAML, comentario de rechazo, API protegida; pruebas del workflow con `fake`.
4. **Frontend**: rutas y tarjeta de aprobación.
5. **Flujo real** con el modelo y comprobación en el navegador.
6. **DeepEval** y corrección de lo que muestre.
7. **Documentación y PR**: guía de usuario, runbook, descripción de la PR enlazando el ADR; revisión por un compañero.

## 8. Riesgos y decisiones abiertas

- **Búsqueda de precios**: depende del proxy; con Bedrock hará falta una API de búsqueda (ADR-0001).
- **Tamaño de la propuesta**: una sola llamada de herramienta con SVG, modelo 3D y presupuesto; se sube `max_tokens` a 16000 y se valida en servidor.
- **Respuesta final**: por LiteLLM el modelo no respeta el esquema JSON estricto; el resultado real va por `propose_design`, no por la respuesta final.
- **Datos del prototipo anterior** (`10x-application-stack`): no se migran; el seed los recrea.
