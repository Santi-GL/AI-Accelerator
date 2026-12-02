# Pipeline issue-a-merge (agentes encadenados)

Implementa el flujo de la sesión 4 del día 2: **issue → spec → aprobación humana → código → tests → revisión de tests → revisión de código → fusión humana**.

```
issue ─▶ spec-writer ─▶ [HUMANO aprueba spec] ─▶ coder ─▶ tester ─▶ test-reviewer ─▶ code-reviewer ─▶ [HUMANO fusiona]
                              ▲                                ▲            │              │
                              └──── devolver con notas ────────┴── reparación (máx. 2 por etapa) ──┘
```

## Qué hay

| Pieza | Ruta | Función |
|---|---|---|
| Agente `spec-writer` | `.claude/agents/spec-writer.md` | Redacta la spec con criterios `AC-n` verificables |
| Agente `coder` | `.claude/agents/coder.md` | Implementa la spec aprobada (sin tests) |
| Agente `tester` | `.claude/agents/tester.md` | Genera pruebas desde la spec (pirámide) |
| Agente `test-reviewer` | `.claude/agents/test-reviewer.md` | Caza huecos, pruebas vanidosas y aserciones débiles (solo lectura) |
| Agente `code-reviewer` | `.claude/agents/code-reviewer.md` | Revisa el diff y comenta en el PR (solo lectura) |
| Comando `/ship-issue` | `.claude/commands/ship-issue.md` | Orquesta la cadena, aplica las puertas y la reparación |
| Evidencia | `docs/pipeline/runs/<id>-<slug>/` | Artefactos enlazados de cada ejecución |

Los agentes son los trabajadores; el comando los encadena. Cada agente tiene **una tarea, un prompt acotado y las herramientas mínimas** (los revisores no pueden editar).

## Uso

En Claude Code, abierto en la raíz de `agentics-project`:

```
/ship-issue 12                          # issue de GitHub (necesita gh autenticado)
/ship-issue docs/pipeline/issues/x.md   # issue en un fichero
/ship-issue "Mostrar el total con IVA en el presupuesto"
```

1. Se crea la rama `issue/<id>-<slug>` y la carpeta de evidencia.
2. `spec-writer` escribe la spec en `docs/specs/`. **Tú decides**: aprobar, devolver con notas o cancelar.
3. Con la spec aprobada, el pipeline corre solo: código → tests → revisión de tests → revisión de código. Un commit por etapa.
4. Si una etapa falla, el pipeline **vuelve atrás** (reparación). Tras 2 intentos en la misma etapa **escala** a una persona con un diagnóstico.
5. Termina con el PR (si lo confirmas) y el informe. **La fusión es tuya**; el pipeline nunca fusiona ni aprueba.

## Garantías

- Dos puertas humanas: aprobar la spec y fusionar.
- Sin spec aprobada no se escribe código.
- Sin `gh` autenticado o sin tu confirmación no se sube nada.
- Los revisores solo leen; los informes quedan en la evidencia.

## Límites conocidos

- Un solo repo local; no hay disparo automático al abrir un issue (haría falta un workflow de GitHub Actions; ver «Siguiente paso»).
- Las pruebas E2E requieren la pila levantada (`start-local.ps1`) y un navegador.
- La calidad depende de la spec: criterios vagos dan tests vagos.

## Siguiente paso (no incluido)

Disparar `/ship-issue` automáticamente al etiquetar un issue (`claude -p` en un workflow de Actions con las puertas como `environment` protegido) y alojarlo en la infraestructura del equipo.
