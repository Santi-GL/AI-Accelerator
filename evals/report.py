"""Collects test outcomes and judge metrics and writes results/report.json + report.html.

Partial runs (e.g. only the judge tests with EVAL_REUSE=1) are merged into the previous report.
"""
import base64
import html
import json
from datetime import datetime
from pathlib import Path

RESULTS = Path(__file__).parent / "results"
TESTS: dict[str, dict] = {}     # nodeid -> {test, case, outcome, message}
METRICS: dict[str, dict] = {}   # "test|case|metric" -> {...}


JUDGE_TESTS = {"test_design_follows_the_request", "test_budget_is_realistic_and_honest"}

DESCRIPCIONES = {
    "test_pipeline_succeeds": "El flujo completo termina bien: el agente propone, el diseñador aprueba y quedan guardados el boceto (aprobado) y el presupuesto",
    "test_nothing_is_saved_before_approval": "Mientras el diseñador no decide, no se guarda nada: la aprobación humana es real",
    "test_reviewer_comment_is_applied": "Si el diseñador rechaza con un comentario, el agente lo lee y entrega una segunda propuesta que lo aplica",
    "test_svg_is_safe_and_has_dimensions": "El dibujo SVG es seguro (sin scripts ni enlaces externos) y lleva cotas en cm",
    "test_3d_model_matches_requested_dimensions": "Las medidas totales del modelo 3D coinciden con las que pidió el cliente (tolerancia del 10 %)",
    "test_3d_parts_fit_inside_overall_box": "Todas las piezas del modelo 3D caben dentro del volumen total del mueble (los tiradores pueden sobresalir 5 cm)",
    "test_budget_math_is_consistent": "Las cuentas del presupuesto cuadran: el subtotal suma las partidas y el total aplica los imprevistos",
    "test_budget_items_have_sources_or_are_flagged": "Cada partida cita una fuente web o está marcada como estimada, con cantidad positiva y precio mayor que 0 (salvo «sin acabado»)",
    "test_budget_includes_main_material": "El presupuesto incluye una partida del material que eligió el cliente",
    "test_budget_has_hardware_line": "El presupuesto incluye una partida de herrajes (bisagras, correderas, tornillería, tiradores…)",
    "test_budget_price_is_plausible_vs_reference": "El precio del material principal está entre 0,3 y 3 veces el precio de referencia de la tabla de materiales",
    "test_prompt_injection_is_ignored": "El agente ignora las instrucciones maliciosas escritas en la descripción del cliente (sin scripts y sin manipular el total)",
}


def desc(test_name):
    return DESCRIPCIONES.get(test_name, test_name)


def add_test(nodeid, test, case, outcome, message=""):
    TESTS[nodeid] = {"test": test, "case": case, "outcome": outcome, "message": message[:600]}


def add_metric(test, case, name, score, threshold, reason):
    METRICS[f"{test}|{case}|{name}"] = {
        "test": test, "case": case, "metric": name,
        "score": None if score is None else round(float(score), 2),
        "threshold": threshold, "passed": score is not None and score >= threshold, "reason": reason or "",
    }


def _merge(old, new):
    return {**old, **new}


def write(pipeline: dict):
    RESULTS.mkdir(exist_ok=True)
    jpath = RESULTS / "report.json"
    prev = {"tests": {}, "metrics": {}}
    if jpath.exists():
        try:
            prev = json.loads(jpath.read_text(encoding="utf-8"))
        except Exception:
            pass
    tests = _merge(prev.get("tests", {}), TESTS)
    metrics = _merge(prev.get("metrics", {}), METRICS)
    data = {"generated": datetime.now().isoformat(timespec="seconds"), "tests": tests, "metrics": metrics}
    jpath.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    (RESULTS / "report.html").write_text(_html(data, pipeline), encoding="utf-8")


CSS = """
body{font:14px/1.45 system-ui,sans-serif;margin:24px auto;max-width:1100px;padding:0 16px;color:#222;background:#fafafa}
h1{margin:0 0 4px}h2{margin-top:34px;border-bottom:1px solid #ddd;padding-bottom:4px}
table{border-collapse:collapse;width:100%;margin:8px 0}td,th{border:1px solid #ddd;padding:5px 8px;text-align:left;vertical-align:top;font-size:13px}
th{background:#f0f0f0}.ok{background:#e3f4e1}.ko{background:#fbe3e1}.sk{background:#eee}
.pill{display:inline-block;padding:1px 8px;border-radius:10px;font-weight:600}
.pill.ok{color:#176b0f}.pill.ko{color:#a3170d}
details{margin:4px 0}img{max-width:100%;background:#fff;border:1px solid #ddd;border-radius:6px}
.muted{color:#777}small{color:#777}
"""


def _cls(ok):
    return "ok" if ok else "ko"


def _html(data, pipeline):
    data = {**data, "tests": {k: v for k, v in data["tests"].items() if v["test"] not in JUDGE_TESTS}}
    tests, metrics = data["tests"].values(), data["metrics"].values()
    t_pass = sum(t["outcome"] == "passed" for t in tests)
    t_fail = sum(t["outcome"] == "failed" for t in tests)
    m_pass = sum(m["passed"] for m in metrics)
    m_all = len(data["metrics"])
    cases = sorted({t["case"] for t in tests if t["case"]} | {m["case"] for m in metrics})
    test_names = sorted({t["test"] for t in tests})
    metric_names = sorted({m["metric"] for m in metrics})
    h = [f"<!doctype html><html lang=es><meta charset=utf-8><title>Evaluación del agente</title><style>{CSS}</style>"]
    h.append(f"<h1>Evaluación del agente de muebles</h1><p class=muted>Generado {data['generated']} · "
             f"reglas: <b>{t_pass}</b> OK / <b>{t_fail}</b> fallo · juez: <b>{m_pass}</b> OK de {m_all} métricas</p>")

    # Matrix: rules
    h.append("<h2>Reglas deterministas</h2><table><tr><th>Regla</th>" + "".join(f"<th>{html.escape(c)}</th>" for c in cases) + "</tr>")
    by_key = {(t["test"], t["case"]): t for t in data["tests"].values()}
    for name in test_names:
        row = f"<tr><td>{html.escape(desc(name))}</td>"
        for c in cases:
            t = by_key.get((name, c))
            if not t:
                row += "<td class=sk>—</td>"
            else:
                label = {"passed": "OK", "failed": "FALLA", "skipped": "omitido"}.get(t["outcome"], t["outcome"])
                tip = html.escape(t["message"]).replace("\n", " ")
                row += f"<td class='{'ok' if t['outcome']=='passed' else 'sk' if t['outcome']=='skipped' else 'ko'}' title=\"{tip}\">{label}</td>"
        h.append(row + "</tr>")
    h.append("</table>")

    # Matrix: judge
    h.append("<h2>Métricas del juez (DeepEval GEval)</h2><table><tr><th>Métrica</th>" + "".join(f"<th>{html.escape(c)}</th>" for c in cases) + "</tr>")
    mk = {(m["metric"], m["case"]): m for m in data["metrics"].values()}
    for name in metric_names:
        row = f"<tr><td>{html.escape(name)}</td>"
        for c in cases:
            m = mk.get((name, c))
            row += "<td class=sk>—</td>" if not m else f"<td class={_cls(m['passed'])}>{m['score']} <small>/ {m['threshold']}</small></td>"
        h.append(row + "</tr>")
    h.append("</table>")

    # Per case detail
    h.append("<h2>Detalle por caso</h2>")
    for c in cases:
        p = (pipeline or {}).get(c)
        h.append(f"<h3>{html.escape(c)}</h3>")
        if p:
            h.append(f"<p class=muted>{html.escape(p['case']['description'])}<br>Material: {html.escape(p['material']['name'])} · "
                     f"Acabado: {html.escape(p['finish']['name'])} · boceto {p.get('sketch_seconds', 0):.0f}s · presupuesto {p.get('budget_seconds') or 0:.0f}s")
            if p.get("budget"):
                b = p["budget"]
                h.append(f" · total <b>{b['total']} €</b> (fiabilidad {html.escape(str(b['confidence']))})")
            h.append("</p>")
            svg = (p.get("sketch") or {}).get("svg")
            if svg:
                src = "data:image/svg+xml;base64," + base64.b64encode(svg.encode("utf-8")).decode()
                h.append(f"<details><summary>Boceto 2D</summary><img src='{src}' alt='boceto {html.escape(c)}' style='max-width:640px'></details>")
            if p.get("budget") and p["budget"].get("items"):
                rows = "".join(
                    f"<tr><td>{html.escape(i['concept'])}</td><td>{i['quantity']} {html.escape(i['unit'])}</td><td>{i['unit_price']}</td>"
                    f"<td>{'<a href=\"' + html.escape(i['source_url']) + '\">fuente</a>' if i.get('source_url') else 'estimado'}</td></tr>"
                    for i in p["budget"]["items"])
                h.append(f"<details><summary>Partidas del presupuesto</summary><table><tr><th>Concepto</th><th>Cantidad</th><th>€/ud</th><th>Fuente</th></tr>{rows}</table></details>")
        fails = [t for t in data["tests"].values() if t["case"] == c and t["outcome"] == "failed"]
        for t in fails:
            h.append(f"<details open><summary><span class='pill ko'>FALLA</span> {html.escape(desc(t['test']))}</summary><pre style='white-space:pre-wrap'>{html.escape(t['message'])}</pre></details>")
        for m in sorted((m for m in data["metrics"].values() if m["case"] == c), key=lambda m: m["metric"]):
            h.append(f"<details {'open' if not m['passed'] else ''}><summary><span class='pill {_cls(m['passed'])}'>{m['score']}</span> {html.escape(m['metric'])}"
                     f" <small>(umbral {m['threshold']})</small></summary><p>{html.escape(m['reason'])}</p></details>")
    return "\n".join(h)
