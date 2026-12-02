# Diseñador de muebles a medida

Spec: [2026-12-02-disenador-muebles-agente](../specs/2026-12-02-disenador-muebles-agente.md) · Plan: [plan](../plans/2026-12-02-disenador-muebles-agente-plan.md) · Decisiones: [ADR-0001](../adrs/0001-workflow-agente-y-alojamiento-del-modelo.md).

Un agente (workflow de Temporal + modelo) prepara una **propuesta** para cada petición de cliente: boceto 2D, modelo 3D y presupuesto de materiales. **No se guarda nada hasta que un diseñador la aprueba.**

## Si eres cliente

1. Abre **Solicitar un mueble** (`/solicitar`).
2. Rellena nombre, email, dirección, tipo de mueble, material, acabado (solo salen los compatibles con el material) y la descripción con medidas y detalles.
3. Envía. Verás la confirmación; el equipo de diseño te contactará por email. Tu email y dirección no los ve el modelo.

## Si eres diseñador

1. **Acceso del equipo** (`/login`) con tu usuario.
2. En **Panel del diseñador** filtra por *Todas / Sin asignar / Mías* y abre una petición.
3. Pulsa **Asignármela** (solo puedes lanzar el agente sobre tus peticiones; un administrador puede sobre cualquiera).
4. Opcional: escribe indicaciones (medidas, estilo) y pulsa **Generar propuesta**. Verás el progreso paso a paso (lee la petición, consulta el catálogo, calcula cantidades, busca precios…). Tarda de uno a cuatro minutos.
5. Cuando esté lista aparece **Propuesta pendiente de tu aprobación** con tres pestañas:
   - **Boceto 2D** con cotas.
   - **Vista 3D** giratoria (arrastrar, rueda para acercar).
   - **Presupuesto**: partidas con cantidad, precio y fuente (o «estimado»), imprevistos, total sin IVA ni mano de obra, supuestos y fiabilidad.
6. Decide:
   - **Aprobar y guardar**: se guardan boceto y presupuesto como una versión nueva y la petición pasa a *Propuesta lista*.
   - **Rechazar y pedir cambios**: escribe antes el comentario («el cajón es demasiado profundo»). El agente lo lee, corrige y vuelve a pedirte aprobación.

## Si algo falla

| Síntoma | Causa probable | Qué hacer |
|--------|----------------|-----------|
| «Ya hay una ejecución activa» (409) | Hay una propuesta pendiente o en curso | Decide la pendiente. Si el worker se cayó, la ejecución queda en *trabajando*: reinicia el worker y vuelve a intentarlo |
| «Demasiadas ejecuciones» (429) | Límite de 10 por petición | Pide a un administrador revisar la petición |
| Ejecución *Falló* | El modelo o el proxy no respondieron | Mira el motivo en la tarjeta y la traza en Temporal UI (`http://localhost:8080`); vuelve a generar |
| Sin precios de la web | La búsqueda depende del proxy LiteLLM | La propuesta usa precios de referencia marcados como «estimado» |

## Para quien despliega

- Modelo: `temporal/agents/furniture_designer.yaml` (`provider: litellm`). Cambiar a Bedrock es cambiar `provider` y dar credenciales de AWS; la búsqueda de precios necesitaría otra API (ver ADR-0001).
- La API protegida (`/furniture/runs`, decisiones) valida el JWT de Supabase; el agente `furniture_designer` no puede lanzarse desde el endpoint genérico.
- Pruebas del backend: `docker compose run --rm -e AGENT_PROVIDER= -v "$(pwd -W)/temporal:/app" --entrypoint python temporal-worker -m pytest tests -q` (el `-e AGENT_PROVIDER=` evita que el proveedor real del `.env` altere los tests).
- Evaluación del agente con DeepEval: [evals/README.md](../../evals/README.md).
