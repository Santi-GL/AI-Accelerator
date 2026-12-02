# Evaluaciones del agente diseñador (DeepEval)

Evalúan el flujo completo como caja negra, igual que lo vive un usuario:
formulario del cliente → API protegida `POST /furniture/runs` → agente en Temporal →
**aprobación del diseñador** → boceto y presupuesto guardados en Supabase.

- `dataset.json`: casos (mesa, estantería, escritorio de metal, armario, banco de plástico y un caso de *prompt injection*). El caso `mesa-roble` **rechaza** la primera propuesta con un comentario para comprobar que el agente lo lee y corrige.
- `helpers.py`: recorre el flujo real con el usuario semilla `designer@muebles.local` (solo local): crea la petición, se la asigna, arranca el agente, espera la propuesta pendiente en `agent_approvals`, decide (rechaza/aprueba) y lee lo guardado.
- `test_deterministic.py`: reglas sin juez (flujo completo, nada guardado antes de aprobar, comentario aplicado, SVG seguro, medidas pedidas vs. modelo 3D, piezas dentro del volumen, cuentas del presupuesto, fuentes, herrajes, precio vs. referencia, *prompt injection*).
- `test_llm_judge.py`: métricas GEval con juez (fidelidad al encargo, coherencia constructiva, realismo, honestidad, alcance).
- `judge.py`: juez = `claude-sonnet-5-5` vía el proxy LiteLLM (misma clave que el agente; sin OpenAI).

## Ejecutar

Requiere Docker, el stack levantado con `start-local.ps1` (`AGENT_PROVIDER=litellm` en `.env`) y `LITELLM_BASE_URL` / `LITELLM_API_KEY` en `.env`.

```bash
./evals/run.sh                          # todo (cada caso tarda unos minutos; 3 en paralelo)
./evals/run.sh test_deterministic.py    # solo reglas
EVAL_REUSE=1 ./evals/run.sh test_llm_judge.py   # reutiliza la última generación (evals/results/pipeline.json)
```

Cada ejecución completa crea 6 peticiones nuevas en la base local y consume llamadas al modelo. El juez es el mismo modelo que genera: tiene sesgo hacia su propio estilo, así que conviene priorizar las reglas deterministas.

## Informe

Cada ejecución escribe `evals/results/report.html` (ábrelo con el navegador) y `report.json`: matriz de reglas y de métricas por caso, boceto 2D, partidas del presupuesto y el motivo que da el juez para cada nota. Las ejecuciones parciales se fusionan con el informe anterior.
