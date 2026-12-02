# ADR-0001: Workflow de agente genérico en Temporal y modelo vía proxy LiteLLM (Bedrock como destino)

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Santiago Gil, Claude (agente de programación)
- **Supersedes / Superseded by:** —

## Context

La funcionalidad «agente diseñador de muebles» ([spec](../specs/2026-12-02-disenador-muebles-agente.md)) debe ejecutar su lógica en un workflow de Temporal que llama a un modelo, con Supabase como backend y un frontend JavaScript. Hay dos decisiones difíciles de revertir:

1. **Estructura del workflow.** La plantilla ya trae `AgentWorkflow`, un bucle durable (modelo → lista permitida → herramienta → resultado) con aprobación humana por señal. Un prototipo anterior (Edge Functions de Deno sin orquestador) sirvió para validar el producto, pero no ofrece reintentos por paso, ni espera durable de la decisión humana, ni trazabilidad de pasos.
2. **Dónde se aloja el modelo.** El requisito es Amazon Bedrock. Hoy el equipo tiene un proxy LiteLLM operativo y no hay credenciales de AWS disponibles para esta cuenta. La plantilla tiene adaptadores `bedrock` y `litellm`.

Hechos medidos el 2026-12-02 con el adaptador `litellm` de la plantilla y `claude-sonnet-5-5`: la llamada con herramientas funciona (1–2 s por turno), pero el modelo responde en prosa y no respeta el esquema JSON estricto de la respuesta final, y la plantilla advierte de que Claude por LiteLLM pierde los bloques de razonamiento.

## Decision

Usamos el `AgentWorkflow` genérico de la plantilla sin modificar su bucle: el dominio se expresa como un agente YAML (`furniture_designer`) y herramientas Python, y la llamada al modelo es siempre la actividad `agent_llm_decide`. Hay una única aprobación humana, sobre la herramienta de escritura `propose_design`. El modelo se aloja ahora tras el proxy LiteLLM (`provider: litellm`, modelo `claude-sonnet-5-5`) y pasa a Bedrock cambiando `provider: bedrock` en el YAML cuando existan credenciales y permisos en la cuenta sandbox.

## Consequences

- **Más fácil:** reintentos y plazos por actividad, espera de la decisión humana que sobrevive a reinicios del worker, historial de cada paso en la UI de Temporal y en `agent_messages`, y añadir herramientas sin tocar el workflow.
- **Más difícil / obligaciones:**
  - La respuesta final no es fiable por LiteLLM; los datos útiles van por `propose_design`, que valida en servidor.
  - Se pierden los bloques de razonamiento de Claude mientras se use el proxy; con Bedrock se recuperan.
  - La búsqueda de precios usa la herramienta de búsqueda nativa de Anthropic a través del proxy; **no existe en Bedrock**. Al migrar hará falta una API de búsqueda propia detrás de `search_material_prices`; hasta entonces, sin búsqueda el agente usa precios de referencia marcados «estimado».
  - Se amplía mínimamente el framework: comentario en el rechazo y autenticación de los agentes protegidos (ver plan).
- **Riesgo operativo:** más piezas locales (Temporal, su base de datos, worker y API) junto a Supabase.

## Alternatives considered

- **Mantener las Edge Functions de Supabase:** más simple, pero sin orquestación durable y fuera del requisito de Temporal.
- **Workflow propio con una actividad por paso (boceto, 3D, presupuesto):** pipeline fijo, más predecible, pero cada cambio de producto toca el workflow y el modelo no puede decidir cuándo buscar más precios o rehacer el diseño. El bucle genérico ya incluye aprobación y trazabilidad.
- **Bedrock directo desde el primer día:** es el destino, pero hoy no hay credenciales ni permisos verificados; el adaptador existe y el cambio es de una línea.
- **Dos aprobaciones (boceto y presupuesto por separado):** más estados intermedios que limpiar; una revisión conjunta basta.

## Evidence

- Plantilla: `temporal/src/workflows/agent/agent_workflow.py`, `temporal/src/agent/llm/{litellm,claude}.py`, `docs/user-guide/agent.md`.
- Prueba de conexión: llamada con herramienta vía adaptador `litellm` desde el contenedor `temporal-worker` (2026-12-02), resultado descrito en Context.
- Implementación: rama `feature/disenador-muebles` (commits y PR por enlazar al abrir la PR).
