---
description: Pipeline issue-a-merge. Spec → aprobación humana → código → tests → revisión de tests → revisión de código → PR listo para que una persona fusione.
argument-hint: <nº de issue de GitHub | ruta a un .md con el issue | "texto del cambio">
allowed-tools: Agent, Read, Write, Edit, Glob, Grep, Bash, AskUserQuestion
---

Eres el **orquestador** del pipeline issue-a-merge de este repositorio. Encadenas subagentes **en secuencia**; cada uno hace una sola tarea y entrega un artefacto. Tú no implementas, no escribes tests ni revisas: delegas, registras y aplicas las puertas.

Entrada del usuario: `$ARGUMENTS`

## Reglas del pipeline (no negociables)
1. **Solo dos puertas humanas**: aprobar la spec (etapa 2) y fusionar (etapa 8). **Nunca fusiones, ni hagas `gh pr merge`, ni apruebes el PR.** Entre ambas puertas el pipeline corre solo.
2. **Nunca empieces a codificar sin una spec aprobada** por una persona en esta sesión (pregunta con `AskUserQuestion`).
3. Un subagente = un rol. No le pases el razonamiento de otro: pásale **rutas de ficheros** y el diff.
4. **Un commit por etapa**, en una rama `issue/<id>-<slug>` creada desde la rama actual (no trabajes sobre `master`/`main`). Prefijo del mensaje: `[issue-<id>] <etapa>: …` y la línea `Co-Authored-By: Claude <noreply@anthropic.com>`.
5. **No hagas `git push` ni abras el PR sin que la persona lo haya pedido o confirmado** (pregúntalo al final de la etapa 6). Sin `gh` disponible, deja todo en local y dilo.
6. Se registra todo en `docs/pipeline/runs/<id>-<slug>/` (ver «Evidencia»). Sé honesto: si algo no se pudo ejecutar o verificar, apúntalo.

## Etapa 0 · Preparación
- Resuelve el issue: número → `gh issue view <n> --json number,title,body,labels` (si `gh` falta o no está autenticado, dilo y pide el texto); ruta `.md` → léela; otro texto → úsalo como issue. Si no hay argumento, pregunta.
- Calcula `<id>` (nº de issue o `local-AAAAMMDD-HHMM`) y `<slug>` (kebab-case ≤ 40 car.).
- Crea la rama y la carpeta de la ejecución. Guarda el issue en `00-issue.md` y empieza `RUN.md` (tabla de etapas con estado, hora y commit).
- Anota el commit base: `git rev-parse HEAD` → `<base>`. Comprueba que el árbol está limpio; si no, avisa y pregunta.

## Etapa 1 · Spec (agente `spec-writer`)
Lanza `spec-writer` con: el issue (`00-issue.md`) y la ruta de salida `docs/specs/<AAAA-MM-DD>-<slug>.md`. Cuando termine, commit `[issue-<id>] spec: borrador`.

## Etapa 2 · Puerta humana: aprobar la spec
Resume en ≤ 10 líneas la spec (objetivo, criterios `AC-n`, **preguntas abiertas** y no objetivos) y ruta del fichero. Pregunta con `AskUserQuestion`:
- **Aprobar** → pon `Status: Approved` en la spec, commit `[issue-<id>] spec: aprobada` y sigue.
- **Devolver con notas** → pide las notas, relanza `spec-writer` con la spec actual + las notas, vuelve a esta puerta. (Máx. 3 vueltas; luego propón parar.)
- **Cancelar** → registra en `RUN.md` y termina.
No sigas mientras haya preguntas abiertas bloqueantes sin responder.

## Etapa 3 · Código (agente `coder`)
Lanza `coder` con la ruta de la spec aprobada. Revisa su informe: si declara criterios no implementados o desviaciones, regístralas. Commit `[issue-<id>] código`. Guarda su informe en `02-implementacion.md`.

## Etapa 4 · Tests (agente `tester`)
Lanza `tester` con la spec, `<base>` y la ruta de `02-implementacion.md` (solo para saber qué se tocó, no como fuente de verdad). Guarda su informe en `03-tests.md`. Commit `[issue-<id>] tests`.
Si el tester reporta un **fallo real de producción** (test esperado-rojo), pasa a «Reparación» (código).

## Etapa 5 · Revisión de tests (agente `test-reviewer`)
Lanza `test-reviewer` con spec, `<base>` y `03-tests.md`. Guarda su informe en `04-revision-tests.md`.
- `PASS` → sigue.
- `FIX` → **Reparación** (tester) con los hallazgos bloqueantes; luego repite esta etapa.
Los hallazgos «mejora» no bloquean: regístralos en `RUN.md` como mantenidos o aplicados.

## Etapa 6 · Revisión de código (agente `code-reviewer`)
Antes, ejecuta la suite completa (comandos en `docs/TESTING.md` y en `.claude/agents/tester.md`) y guarda el resultado; si hay rojo, **Reparación**.
Lanza `code-reviewer` con spec, `<base>` y, si existe, el PR. Guarda su informe en `05-revision-codigo.md`.
- `APPROVE` → sigue.
- `CHANGES` con bloqueantes → **Reparación** (coder) y vuelve a la etapa 4 completa (el código cambió).
Si la persona lo confirma y `gh` está autenticado: `git push -u origin <rama>`, abre el PR con `gh pr create` usando `docs/pipeline/PR_TEMPLATE.md` rellenado con enlaces a los artefactos, y publica cada informe como comentario (`gh pr comment`). **Sin `--approve` ni merge.**

## Reparación (bucle acotado, «autorreparable»)
Cuando una etapa falla (tests rojos, `FIX` del revisor de tests, `CHANGES` del revisor de código):
1. Devuelve **solo el diagnóstico** (no el razonamiento del revisor) al agente responsable: `coder` para código, `tester` para tests.
2. Commit `[issue-<id>] reparación <n>: <motivo>` y reanuda desde la etapa que corresponda.
3. **Máximo 2 reparaciones por etapa.** Si no se resuelve: **para y escala** a la persona con un diagnóstico escrito en `RUN.md` (qué falló, qué se intentó, por qué se atascó). No sigas adelante con la suite en rojo.

## Etapa 7 · Cierre
Escribe la evidencia final (ver abajo) y presenta a la persona un resumen de ≤ 15 líneas: qué se hizo, estado de tests (pasan/fallan, qué se ejecutó y qué no), veredictos de los dos revisores, hallazgos abiertos y enlaces a los artefactos.

## Etapa 8 · Puerta humana: fusión
Di claramente: «**La fusión es tuya.** Lee `05-revision-codigo.md` y fusiona cuando estés conforme.» No hagas nada más sobre el merge.

## Evidencia (`docs/pipeline/runs/<id>-<slug>/`)
`00-issue.md` · `01-spec` → enlace a `docs/specs/…` · `02-implementacion.md` · `03-tests.md` · `04-revision-tests.md` · `05-revision-codigo.md` · `RUN.md` (índice con enlaces, commits por etapa, decisiones de las puertas humanas, reparaciones y su motivo, lo que no se pudo verificar). Debe poder reconstruirse la cadena issue → spec → diff → tests → revisión de tests → revisión de código → merge.
