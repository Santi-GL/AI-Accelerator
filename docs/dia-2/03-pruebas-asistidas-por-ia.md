# Día 2 · Punto 3 — Pruebas asistidas por IA

Funcionalidad probada: **diseñador de muebles** (rama `feature/disenador-muebles`).

## 1. Pirámide de pruebas (estado final)

| Nivel | Qué cubre | Dónde | Resultado |
|---|---|---|---|
| Unitarias + integración (backend) | lógica de presupuesto/herrajes, herramientas del agente con REST simulado, API (autorización, 401/403/404/409/429/503), autenticador Supabase, coerción de argumentos | `temporal/tests/` | **197 pasan** |
| E2E (Playwright, Chrome) | formulario del cliente, acceso y asignación del equipo, tarjeta de aprobación, aprobar/rechazar, errores, XSS, **RLS** | `e2e/tests/` | **27 pasan** |
| Evals con modelo real (DeepEval) | calidad del diseño y presupuesto de extremo a extremo | `evals/` | 62/74 (última ejecución completa, antes de los últimos cambios de código; ver §5) |

Ejecutar:

```powershell
# backend
docker compose run --rm -e AGENT_PROVIDER= -v "${PWD}/temporal:/app" --entrypoint python temporal-worker -m pytest tests -q
# E2E (con la pila levantada)
cd e2e; $env:E2E_BROWSER_CHANNEL='chrome'; node node_modules/playwright/cli.js test
```

Nota de entorno: la descarga de Chromium de Playwright quedó bloqueada al extraerse en esta máquina, así que
los E2E se ejecutaron con el Chrome instalado (`E2E_BROWSER_CHANNEL=chrome`). En CI se usa `chromium` por defecto.
No se dispone del conector «Chrome DevTools» en esta sesión; se usó Playwright (trazas, interceptación de red) y las
herramientas de consola/red del navegador integrado.

## 2. Informe de revisión de pruebas (segunda IA independiente)

Un segundo agente, sin ver el razonamiento del primero, revisó las pruebas buscando pruebas vanidosas, aserciones débiles,
aprobados por la razón equivocada y huecos de cobertura.

**Lo que señaló y lo que se hizo**

| Hallazgo | Decisión |
|---|---|
| La herramienta `propose_design` no comprobaba que hubiera una aprobación real; el test «guarda» pasaba sin ella | **Corregido** en código + tests (`test_nothing_is_saved_without_a_designer_approval`) |
| El mock de aprobaciones devolvía filas aunque se pidiera «rechazada» (pasaba por la razón equivocada) | **Reforzado**: el doble solo devuelve aprobadas si la consulta lo pide; test que fija la consulta |
| Escritura parcial: si fallaba el presupuesto quedaba un boceto huérfano | **Corregido** (borrado compensatorio) + test |
| Reintento tras fallo parcial devolvía versión equivocada | **Corregido** + test |
| Sin test de líneas de presupuesto absurdas (1e7 × 1e7) | **Añadido** límite `MAX_LINE_EUR` + test |
| API «fail-open»: run desconocido o Temporal caído dejaba ejecuciones huérfanas | **Corregido** (404, 503 + run marcado fallido) + tests |
| Autenticador real de Supabase sin ninguna prueba (solo un autenticador simulado) | **Añadidos** 13 tests (sin cabecera, sesión inválida, id malformado, roles) |
| Autorización: leer run ajeno, admin sobre run ajeno, run sin petición asociada | **Añadidos** tests |
| Agente protegido podía quedar sin protección con variable de entorno vacía | **Corregido** + test con recarga del módulo |
| Aserción vacía `toHaveCount(0)` sobre un texto que nunca existía (`marta.prueba`) | **Eliminada** |
| Totales de la UI calculados distinto que el servidor (imprevistos por defecto, redondeo por línea) | **Alineado** (`totalsOf`) |
| Registro abierto daba rol de equipo y datos de clientes expuestos (RLS) | **Corregido** en BD (migración `100700`) + `rls.spec.ts` |

**Lo que se mantuvo (decisión del equipo, a revisar)**: tests de rutas YAML del agente que reflejan constantes (se documenta que son
de contrato, no de lógica); la validación previa a la aprobación (B3) queda documentada y no implementada;
los tests de workflow con proveedor LLM guionizado quedan como deuda (ver §6).

## 3. Informe de pruebas exploratorias

Enfoque: intentar romper la funcionalidad más allá de los criterios de aceptación. Se probó contra la pila real:
registro abierto, acceso anónimo vía REST de Supabase, falsificación de `decided_by`, runs duplicados concurrentes, JSON como texto en los
argumentos del modelo, presupuestos sin tornillería o con importes enormes, SVG con scripts, HTML en la descripción.

| # | Hallazgo (fuera de los criterios de aceptación) | Gravedad | Estado |
|---|---|---|---|
| 1 | Cualquiera podía registrarse y obtenía rol de equipo (default de `role`) → lectura de datos de clientes | Alta | Corregido (default `customer`) + `rls.spec` |
| 2 | Un anónimo podía crear peticiones ya asignadas o con estado avanzado | Media | Corregido (trigger `guard_quote_request_assignment`) + test |
| 3 | Dos ejecuciones simultáneas sobre la misma petición | Media | Corregido (índice único parcial + 409) |
| 4 | El modelo enviaba `budget` como cadena JSON y el guardado fallaba | Media | Corregido (`coerce_arguments`) + tests |
| 5 | Las indicaciones opcionales y los datos de aprobación no se guardaban | Media | Corregido (migración `100600`) |
| 6 | Presupuestos sin tornillería/herrajes | Baja | Regla de «línea de tornillería» obligatoria + prompt |
| 7 | Decisión sobre un run desconocido no estaba cubierta | Media | 404 + test |
| 8 | Un 404 de «run desconocido» precede al 401: permite saber si un id de run existe | Baja | **Abierto** (los ids son UUID; se acepta el riesgo, documentado) |

**Por qué no estaba en la especificación**: la especificación describía el camino feliz del flujo y de los roles, no la configuración
por defecto de la plataforma (registro abierto, políticas RLS por defecto), ni el comportamiento del modelo ante formatos inesperados, ni la
concurrencia. Son propiedades del sistema integrado, no de ninguna historia de usuario.

Limitación honesta: la exploración fue en gran parte guiada por la IA y por las pruebas de sondeo contra la API; no se ha hecho
fuzzing sistemático de la API ni pruebas de carga.

## 4. Hallazgos convertidos en pruebas permanentes

- `temporal/tests/test_furniture_hardening.py` (aprobación obligatoria, escritura parcial, 404/503/403, autenticador real).
- `temporal/tests/test_coerce_arguments.py`.
- `e2e/tests/rls.spec.ts` (5 tests: anónimo, registro abierto, API sin sesión).
- Tests de hardware/tornillería en `test_furniture_logic.py`.

## 5. Evals

Última ejecución completa: 62/74. Fallos restantes: puntuaciones del juez (Coherencia constructiva, Realismo, Alcance; el juez es
el mismo modelo, es ruidoso), `banco-plastico` (precio 116 vs 28 €/m² de referencia) y el caso `injection` (SVG sin cotas). No se han
reejecutado tras los últimos cambios de código; pendiente antes del PR.

## 6. Pendiente

- Tests del workflow con proveedor LLM guionizado (rechazo en bucle, allowlist, última ronda sin herramientas).
- `REQUIRE_TEMPORAL=1` para no omitir en silencio los tests de integración con Temporal.
- Reejecutar evals y revisar `evals/results/report.html`.

## 7. Descripción del PR (borrador local — no publicado)

**Título:** Diseñador de muebles: agente con aprobación humana, presupuesto con herrajes y pruebas en tres niveles

**Resumen**
- Frontend de solicitud para el cliente y panel de diseñador con aprobación/rechazo de la propuesta del agente.
- Workflow Temporal genérico con herramientas, aprobación humana antes de escribir y presupuesto con herrajes completos.
- Endurecimiento: RLS, rol por defecto, una ejecución activa por petición, API fail-closed.

**Cómo se probó**
- Backend: 197 pruebas unitarias/integración.
- E2E Playwright: 27 pruebas (cliente, equipo, agente, RLS) con el modelo interceptado.
- Evals DeepEval con modelo real (62/74; fallos del juez documentados).
- Revisión de pruebas por una segunda IA y exploración (ver este documento).

**Riesgos / pendiente**: ver §6 y el hallazgo 8.

## 8. Preguntas de reflexión

1. **Mayor brecha frente a un producto real.** Seguridad de la plataforma (registro, RLS, roles) y modelo en producción (Bedrock, costes, latencia).
   El flujo feliz estaba bien; la configuración por defecto no.
2. **Mejor escrito por la IA / convincente pero erróneo.** Mejor: tests unitarios de lógica pura. Convincente pero erróneo: tests de herramientas con un mock
   permisivo (pasaban aunque no hubiera aprobación) y los E2E con aserciones sobre texto inexistente.
3. **Qué cazó la segunda IA que ni yo ni la primera vimos.** La garantía «nada se guarda sin aprobación» solo estaba en el workflow, no en la herramienta;
   el mock de aprobaciones que mentía; los orfandades por fallos parciales.
4. **Qué encontró la exploración fuera de los criterios.** Registro abierto con rol de equipo, estados avanzados desde anónimo, concurrencia.
   No estaban en la especificación porque describía historias, no la configuración por defecto de la plataforma ni los modos de fallo.
