"""Acceso de caja negra al stack local: formulario del cliente -> agente (Temporal) -> aprobación humana.

Recorre exactamente el flujo real: el cliente envía la petición (clave anónima), el diseñador
se la asigna, la API protegida arranca el agente, el diseñador revisa la propuesta pendiente
(RECHAZA con comentario o APRUEBA) y solo entonces se guarda en Supabase.
"""
import os
import time
import uuid

import httpx

URL = os.environ.get("SUPABASE_URL", "http://host.docker.internal:54321")
AGENT_API = os.environ.get("AGENT_API_URL", "http://host.docker.internal:8000")
ANON = os.environ["SUPABASE_ANON_KEY"]
DESIGNER = ("designer@muebles.local", "Designer-Local-2026!")  # usuario semilla, solo local
POLL_SECONDS = 3
TIMEOUT_SECONDS = int(os.environ.get("EVAL_TIMEOUT", "900"))


class Designer:
    def __init__(self):
        self.http = httpx.Client(timeout=300)
        r = self.http.post(
            f"{URL}/auth/v1/token?grant_type=password",
            headers={"apikey": ANON},
            json={"email": DESIGNER[0], "password": DESIGNER[1]},
        )
        r.raise_for_status()
        s = r.json()
        self.token, self.user_id = s["access_token"], s["user"]["id"]

    def h(self, token=None):
        return {"apikey": ANON, "Authorization": f"Bearer {token or self.token}", "Content-Type": "application/json"}

    def lookup(self, table, name_part):
        r = self.http.get(f"{URL}/rest/v1/{table}", headers=self.h(ANON), params={"name": f"ilike.*{name_part}*", "select": "*"})
        r.raise_for_status()
        rows = r.json()
        assert rows, f"{table}: nada coincide con {name_part!r}"
        return rows[0]

    def submit_request(self, case):
        """Envío anónimo del cliente, con el mismo contenido que el formulario público."""
        mat = self.lookup("materials", case["material"])
        fin = self.lookup("finishes", case["finish"])
        rid = str(uuid.uuid4())
        payload = {
            "id": rid, "name": f"Eval {case['id']}", "email": "eval@example.com",
            "address": "Calle de prueba 1, Barcelona", "furniture_type": case["furniture_type"],
            "description": case["description"], "material": mat["name"],
            "material_id": mat["id"], "finish_id": fin["id"],
        }
        r = self.http.post(f"{URL}/rest/v1/quote_requests", headers={**self.h(ANON), "Prefer": "return=minimal"}, json=payload)
        assert r.status_code in (200, 201, 204), r.text
        r = self.http.patch(f"{URL}/rest/v1/quote_requests?id=eq.{rid}", headers=self.h(), json={"assigned_to": self.user_id, "status": "in_design"})
        r.raise_for_status()
        return rid, mat, fin

    def rows(self, table, **filters):
        r = self.http.get(f"{URL}/rest/v1/{table}", headers=self.h(), params={"select": "*", **filters})
        r.raise_for_status()
        return r.json()

    def start_run(self, request_id):
        r = self.http.post(f"{AGENT_API}/furniture/runs", headers=self.h(), json={"quote_request_id": request_id})
        assert r.status_code == 202, f"No se pudo arrancar el agente ({r.status_code}): {r.text}"
        return r.json()["run_id"]

    def decide(self, run_id, approval, approved, comment=None):
        body = {"tool_call_id": approval["tool_call_id"], "approved": approved}
        if comment:
            body["comment"] = comment
        r = self.http.post(f"{AGENT_API}/agent/runs/{run_id}/decisions", headers=self.h(), json=body)
        assert r.status_code == 204, f"Decisión rechazada ({r.status_code}): {r.text}"

    def wait(self, run_id, seen=()):
        """Espera a una aprobación pendiente nueva o al final de la ejecución."""
        deadline = time.time() + TIMEOUT_SECONDS
        while time.time() < deadline:
            run = self.rows("agent_runs", id=f"eq.{run_id}")[0]
            if run["status"] in ("completed", "failed"):
                return run["status"], run
            pending = [a for a in self.rows("agent_approvals", run_id=f"eq.{run_id}", status="eq.pending") if a["tool_call_id"] not in seen]
            if pending:
                return "approval", pending[0]
            time.sleep(POLL_SECONDS)
        raise TimeoutError(f"La ejecución {run_id} no terminó en {TIMEOUT_SECONDS}s")


def run_case(d: Designer, case: dict) -> dict:
    rid, mat, fin = d.submit_request(case)
    out = {"case": case, "request_id": rid, "material": mat, "finish": fin,
           "sketch_status": 0, "budget_status": 0, "sketch": None, "budget": None,
           "proposals": 0, "rejected_with": None, "saved_before_approval": None}
    t0 = time.time()
    run_id = d.start_run(rid)
    out["run_id"] = run_id
    seen: list[str] = []

    kind, item = d.wait(run_id, seen)
    out["sketch_seconds"] = time.time() - t0
    if kind != "approval":
        out["sketch_error"] = (item or {}).get("error") or f"La ejecución terminó en estado {kind} sin proponer nada"
        return out
    out["proposals"] = 1
    # Antes de decidir NO puede haber nada guardado: es la garantía de la aprobación humana.
    out["saved_before_approval"] = bool(d.rows("sketches", quote_request_id=f"eq.{rid}"))

    comment = case.get("reject_comment")
    if comment:
        d.decide(run_id, item, False, comment)
        out["rejected_with"] = comment
        seen.append(item["tool_call_id"])
        kind, item = d.wait(run_id, seen)
        if kind != "approval":
            out["sketch_error"] = (item or {}).get("error") or f"Tras el rechazo la ejecución terminó en {kind}"
            return out
        out["proposals"] = 2

    t1 = time.time()
    # Si el guardado falla tras aprobar, el agente corrige y pide otra aprobación: se concede (máx. 3).
    for _ in range(3):
        d.decide(run_id, item, True)
        seen.append(item["tool_call_id"])
        kind, run = d.wait(run_id, seen)
        if kind != "approval":
            break
        item = run
        out["proposals"] += 1
    out["budget_seconds"] = time.time() - t1
    out["run_status"] = kind
    if kind != "completed":
        out["sketch_error"] = (run or {}).get("error") or f"La ejecución terminó en estado {kind}"
        return out

    sketches = d.rows("sketches", quote_request_id=f"eq.{rid}", order="version.desc")
    if not sketches:
        out["sketch_error"] = "Se aprobó la propuesta pero no se guardó ningún boceto"
        return out
    out["sketch_status"] = 200
    out["sketch"] = sketches[0]
    budgets = d.rows("budgets", sketch_id=f"eq.{sketches[0]['id']}")
    out["budget"] = budgets[0] if budgets else None
    out["budget_status"] = 200 if budgets else 0
    return out
