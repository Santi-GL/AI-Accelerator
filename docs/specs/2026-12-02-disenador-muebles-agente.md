# Agente diseñador de muebles a medida

## Overview

Un cliente de una carpintería pide un mueble a medida desde la web. Un diseñador entra con su usuario, abre la petición y pulsa un botón: un agente (workflow de Temporal + Claude) prepara una **propuesta** con boceto 2D, vista 3D y presupuesto de materiales con precios buscados en la web. El diseñador revisa la propuesta completa y la aprueba o la rechaza con un comentario; si la rechaza, el agente la rehace teniendo en cuenta ese comentario.

## Metadata

- **Feature Name**: Agente diseñador de muebles a medida
- **Status**: Draft
- **Priority**: P1 - High
- **Owner**: Santiago Gil
- **Created**: 2026-12-02
- **Last Updated**: 2026-12-02
- **Depende de**: [`2026-09-08-agentic-feature.md`](./2026-09-08-agentic-feature.md) (bucle de agente, aprobación humana, proveedores)
- **Decisiones**: ADR-0001 (workflow y alojamiento del modelo)

## Problem Statement

### User Problem

Preparar un boceto y un presupuesto de materiales para cada petición lleva horas de trabajo manual al diseñador, y el cliente espera días para saber si su idea es viable y cuánto cuesta aproximadamente.

### Current State

El diseñador lee la petición por correo, dibuja a mano y busca precios de materiales uno a uno.

### Desired State

El diseñador obtiene en menos de un minuto una propuesta coherente con lo pedido. Solo tiene que revisarla, aprobarla o pedir cambios.

## Goals and Non-Goals

### Goals

- El cliente solicita un mueble a medida con un formulario público (nombre, correo, dirección, tipo de mueble, material y acabado en desplegables, descripción).
- El diseñador entra con usuario y contraseña, ve las peticiones, se asigna una y lanza el agente.
- La lógica del agente corre en un workflow de Temporal; la única llamada al modelo es una actividad del workflow.
- Ningún dato se guarda como resultado hasta que una persona aprueba la propuesta.
- Cada ejecución queda trazada: pasos, herramientas usadas, tokens y decisión humana.

### Non-Goals

- Que el cliente vea o apruebe el boceto (versión posterior).
- Incluir mano de obra, transporte o IVA en el presupuesto.
- Renders realistas; el 3D es un modelo de cajas orientativo.
- Notificaciones por correo.

### Success Metrics

- Una propuesta llega a revisión en menos de 60 s en el 90 % de las ejecuciones.
- El 100 % de las propuestas guardadas pasa el saneado del SVG.
- Ninguna propuesta se guarda sin aprobación humana.

## User Stories

### Pedir un mueble a medida

```
Como cliente,
quiero describir el mueble que necesito y elegir material y acabado,
para recibir una propuesta sin tener que visitar el taller.
```

**Acceptance Criteria:**
- [ ] Veo un formulario con nombre, correo, dirección, tipo de mueble, material, acabado y descripción.
- [ ] El material y el acabado se eligen en desplegables; el acabado solo ofrece opciones compatibles con el material elegido.
- [ ] Si olvido un campo obligatorio, el formulario me lo indica y no se envía.
- [ ] Al enviar, veo un mensaje de confirmación.

### Revisar peticiones y lanzar el agente

```
Como diseñador,
quiero ver las peticiones y activar al agente sobre una de ellas,
para ahorrar el trabajo de preparar el boceto y el presupuesto.
```

**Acceptance Criteria:**
- [ ] Solo entro al panel con mi usuario y contraseña de diseñador.
- [ ] Veo las peticiones con tipo de mueble, estado y a quién están asignadas; puedo filtrarlas.
- [ ] Puedo asignarme una petición libre y añadir indicaciones (medidas, estilo) antes de lanzar al agente.
- [ ] Mientras el agente trabaja veo en qué paso va.
- [ ] Si el agente falla, veo un mensaje claro y puedo reintentar.

### Aprobar o rechazar la propuesta

```
Como diseñador,
quiero revisar el boceto, la vista 3D y el presupuesto juntos y decidir,
para no entregar nada que no haya validado.
```

**Acceptance Criteria:**
- [ ] Cuando el agente termina, el run queda esperando mi decisión y veo la propuesta completa: boceto 2D, vista 3D giratoria y ficha de presupuesto.
- [ ] La ficha muestra cada partida con cantidad, precio y enlace a la fuente o la marca «estimado», más imprevistos, total y fiabilidad.
- [ ] Si apruebo, la propuesta queda guardada y la petición pasa a «Boceto listo».
- [ ] Si rechazo con un comentario, el agente prepara una nueva propuesta que responde a mi comentario.
- [ ] Una propuesta rechazada no se guarda como resultado, pero su intento queda en el historial.

## Requirements

### Must Have (P0)

- Workflow de Temporal con actividades para: cargar la petición, llamar al modelo, ejecutar herramientas, esperar la decisión humana y guardar el resultado.
- Herramientas del agente: leer petición, consultar materiales y acabados de referencia, calcular cantidades, buscar precios en la web, proponer (escritura con aprobación).
- Login de diseñador con Supabase Auth; el resto de usuarios no puede lanzar ni aprobar.
- SVG saneado en servidor y mostrado como imagen, nunca inline.
- Los totales del presupuesto los calcula el código, no el modelo.

### Should Have (P1)

- Reintento por actividad con plazos explícitos.
- Suite de evaluación (DeepEval) que ejecute el flujo completo y puntúe boceto y presupuesto.

### Non-Functional Requirements

- **Seguridad**: clave del modelo solo en el worker; el navegador solo tiene la clave anónima; el texto del cliente se trata como datos, no como instrucciones.
- **Fiabilidad**: el run sobrevive al reinicio del worker mientras espera la decisión.
- **Usabilidad**: panel y formulario en español.

### Constraints

- Backend Supabase local, orquestación Temporal, frontend JavaScript (React) del repositorio.
- Modelo accesible por el proxy LiteLLM del equipo ahora y por Amazon Bedrock cuando haya credenciales (ver ADR-0001).

## Technical Design

### Architecture

```
cliente ──▶ formulario ──▶ Supabase (quote_requests)
diseñador ──▶ panel ──POST /furniture/runs (JWT)──▶ agent-api ──▶ Temporal: AgentWorkflow
                                                        │ llm_decide  (llamada al modelo)
                                                        │ run_tool    (petición, materiales, cantidades, búsqueda de precios)
                                                        │ espera decisión humana (señal)
                                                        └ run_tool propose_design ──▶ Supabase (sketches, budgets)
panel ◀── lee agent_runs / agent_approvals / sketches / budgets (Supabase)
```

Se reutiliza el agente genérico de la plantilla: se añade un agente `furniture_designer` (YAML) y herramientas de dominio. El bucle no se modifica.

### Database Schema

Tablas de dominio: `profiles` (rol), `quote_requests`, `materials`, `finishes`, `sketches`, `budgets`, catálogo (`products`, `projects` e imágenes). Los resultados los escribe solo el worker (rol de servicio); el navegador lee con RLS según rol. `agent_runs` recibe una referencia opcional a la petición.

### Security Considerations

- La herramienta de escritura exige aprobación (regla del framework); ninguna escritura ocurre sin una persona.
- La API valida el JWT de Supabase y el rol de diseñador antes de arrancar un run.
- Reglas de RLS: anónimo solo inserta peticiones; solo el equipo lee peticiones, bocetos y presupuestos.

## Testing Strategy

- Pruebas de las herramientas (saneado del SVG, cálculo de cantidades y totales) sin red.
- Prueba del workflow con el proveedor `fake`: ejecución completa, pausa en la aprobación, rechazo con comentario y reanudación.
- Evaluación DeepEval sobre casos reales (mesa, estantería, escritorio de metal, armario, banco de plástico y un caso de inyección de instrucciones).

## Risks and Mitigations

| Risk | Impact | Probability | Mitigation |
|------|--------|-------------|------------|
| Búsqueda web no disponible con Bedrock | Presupuesto sin fuentes | Alta | Herramienta de búsqueda propia y configurable; sin ella, precios de referencia marcados «estimado» |
| SVG malicioso | Alto | Baja | Saneado en servidor, mostrar como `<img>` |
| El modelo no respeta el esquema JSON final | Bajo | Media | La respuesta final es solo un resumen; los datos van por la herramienta de escritura, validada |
| Propuesta con medidas inventadas | Medio | Media | Revisión humana obligatoria y evaluación automática |

## Open Questions

- [ ] ¿Endpoint y credenciales de Bedrock del equipo? Mientras tanto se usa el proxy LiteLLM.
- [ ] ¿Qué API de búsqueda se usará en producción si el modelo no trae búsqueda propia?

## Decision Log

| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-12-02 | Una sola aprobación sobre la propuesta completa | El diseñador revisa boceto, 3D y presupuesto juntos y no hay estados intermedios que limpiar |
| 2026-12-02 | Construir sobre el agente genérico de la plantilla | El bucle, la aprobación y los proveedores ya existen y están probados |
